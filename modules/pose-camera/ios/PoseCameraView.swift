import AVFoundation
import CoreImage
import ExpoModulesCore
import QuartzCore
import UIKit
import Vision

/**
 * 摄像头取景加实时姿态识别。
 * 画面铺满视图（多出来的裁掉），前置摄像头像镜子一样显示。
 * 每一帧识别出的 17 个关键点用 onPose 事件发给 JS，坐标是画面里的比例坐标、左上角为原点，不做镜像。
 */
public final class PoseCameraView: ExpoView, AVCaptureVideoDataOutputSampleBufferDelegate {
  let onPose = EventDispatcher()

  // PoseCameraModule 拍照片时要拿到当前正在显示的视图，所以这里不能是 private。
  static weak var lastActiveView: PoseCameraView?

  private let session = AVCaptureSession()
  private let sessionQueue = DispatchQueue(label: "posecamera.session")
  private let videoQueue = DispatchQueue(label: "posecamera.video")
  private let previewLayer = AVCaptureVideoPreviewLayer()
  private let videoOutput = AVCaptureVideoDataOutput()
  private let ciContext = CIContext()

  private var facing = "front"
  private var activePosition: AVCaptureDevice.Position = .front
  private var isActive = true
  private var isVisible = false
  private var isConfigured = false
  private var isDetectionBusy = false
  private var lastDetectionTime: CFTimeInterval = 0
  private var lastSceneDetectionTime: CFTimeInterval = 0
  private var latestPixelBuffer: CVPixelBuffer?

  // 一秒识别十几次足够引导用，也给 JS 留出时间画界面。
  private let minimumDetectionInterval: CFTimeInterval = 1.0 / 12.0
  // 场景类型允许隔几秒刷新一次，每一帧都跑图像分类太浪费。
  private let minimumSceneDetectionInterval: CFTimeInterval = 3.0
  private let maximumSceneLabelCount = 12

  // 顺序和引擎的 KeypointIndex 一致。
  private static let jointNames: [VNHumanBodyPoseObservation.JointName] = [
    .nose,
    .leftEye,
    .rightEye,
    .leftEar,
    .rightEar,
    .leftShoulder,
    .rightShoulder,
    .leftElbow,
    .rightElbow,
    .leftWrist,
    .rightWrist,
    .leftHip,
    .rightHip,
    .leftKnee,
    .rightKnee,
    .leftAnkle,
    .rightAnkle,
  ]

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    previewLayer.videoGravity = .resizeAspectFill
    previewLayer.session = session
    layer.addSublayer(previewLayer)
    videoOutput.alwaysDiscardsLateVideoFrames = true
    videoOutput.setSampleBufferDelegate(self, queue: videoQueue)
    PoseCameraView.lastActiveView = self
  }

  deinit {
    session.stopRunning()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    previewLayer.frame = bounds
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    isVisible = window != nil
    sessionQueue.async { [weak self] in
      self?.updateRunningState()
    }
  }

  public func setFacing(_ newFacing: String) {
    if newFacing == facing {
      return
    }
    facing = newFacing
    sessionQueue.async { [weak self] in
      self?.configureSession()
    }
  }

  public func setActive(_ newIsActive: Bool) {
    if newIsActive == isActive {
      return
    }
    isActive = newIsActive
    sessionQueue.async { [weak self] in
      self?.updateRunningState()
    }
  }

  /** 用最近一帧画面拍一张 JPEG，返回 base64。前置摄像头拍出来是镜像的，和屏幕上看到的一致。 */
  func takePhotoBase64() -> String? {
    guard let buffer = latestPixelBuffer else {
      return nil
    }
    var image = CIImage(cvPixelBuffer: buffer)
    if activePosition == .front {
      image = image.oriented(.upMirrored)
    }
    guard let cgImage = ciContext.createCGImage(image, from: image.extent) else {
      return nil
    }
    return UIImage(cgImage: cgImage).jpegData(compressionQuality: 0.9)?.base64EncodedString()
  }

  // 下面几个方法都在 sessionQueue 上执行。
  private func updateRunningState() {
    guard isActive, isVisible else {
      if session.isRunning {
        session.stopRunning()
      }
      return
    }
    if !isConfigured {
      configureSession()
      return
    }
    if !session.isRunning {
      session.startRunning()
    }
  }

  private func configureSession() {
    if session.isRunning {
      session.stopRunning()
    }
    session.beginConfiguration()
    session.sessionPreset = .hd1280x720
    session.inputs.forEach { session.removeInput($0) }
    if !session.outputs.contains(videoOutput), session.canAddOutput(videoOutput) {
      session.addOutput(videoOutput)
    }
    let position: AVCaptureDevice.Position = facing == "back" ? .back : .front
    if let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position),
       let input = try? AVCaptureDeviceInput(device: device),
       session.canAddInput(input) {
      session.addInput(input)
      activePosition = position
    }
    session.commitConfiguration()
    configureConnections()
    isConfigured = true
    if isActive, isVisible {
      session.startRunning()
    }
  }

  private func configureConnections() {
    if let previewConnection = previewLayer.connection {
      applyPortraitRotation(to: previewConnection)
      previewConnection.automaticallyAdjustsVideoMirroring = false
      if previewConnection.isVideoMirroringSupported {
        previewConnection.isVideoMirrored = activePosition == .front
      }
    }
    if let outputConnection = videoOutput.connection(with: .video) {
      applyPortraitRotation(to: outputConnection)
      outputConnection.automaticallyAdjustsVideoMirroring = false
      if outputConnection.isVideoMirroringSupported {
        outputConnection.isVideoMirrored = false
      }
    }
  }

  private func applyPortraitRotation(to connection: AVCaptureConnection) {
    if #available(iOS 17.0, *) {
      if connection.isVideoRotationAngleSupported(90) {
        connection.videoRotationAngle = 90
      }
    } else if connection.isVideoOrientationSupported {
      connection.videoOrientation = .portrait
    }
  }

  public func captureOutput(
    _ output: AVCaptureOutput,
    didOutput sampleBuffer: CMSampleBuffer,
    from connection: AVCaptureConnection
  ) {
    let now = CACurrentMediaTime()
    if isDetectionBusy || now - lastDetectionTime < minimumDetectionInterval {
      return
    }
    guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
      return
    }
    isDetectionBusy = true
    lastDetectionTime = now
    latestPixelBuffer = pixelBuffer
    let frameWidth = CVPixelBufferGetWidth(pixelBuffer)
    let frameHeight = CVPixelBufferGetHeight(pixelBuffer)
    let isSceneDetectionDue = now - lastSceneDetectionTime >= minimumSceneDetectionInterval

    let poseRequest = VNDetectHumanBodyPoseRequest()
    let classifyRequest = isSceneDetectionDue ? VNClassifyImageRequest() : nil
    var requests: [VNRequest] = [poseRequest]
    if let classifyRequest = classifyRequest {
      requests.append(classifyRequest)
    }
    let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .up, options: [:])
    var landmarks: [[String: Double]]?
    var sceneLabels: [[String: Any]]?
    var brightness: Double?
    if isSceneDetectionDue {
      lastSceneDetectionTime = now
    }
    do {
      try handler.perform(requests)
      if let observation = poseRequest.results?.first {
        landmarks = Self.extractLandmarks(from: observation)
      }
      if let classifyRequest = classifyRequest {
        let observations =
          ((classifyRequest.results ?? []) as? [VNClassificationObservation] ?? [])
            .sorted { $0.confidence > $1.confidence }
            .prefix(maximumSceneLabelCount)
        sceneLabels = observations.map { observation -> [String: Any] in
          [
            "identifier": observation.identifier,
            "confidence": Double(observation.confidence),
          ]
        }
        brightness = Self.averageBrightness(of: pixelBuffer, context: ciContext)
      }
    } catch {
      landmarks = nil
    }
    DispatchQueue.main.async { [weak self] in
      guard let self = self else {
        return
      }
      var payload: [String: Any] = [
        "frameWidth": frameWidth,
        "frameHeight": frameHeight,
      ]
      if let landmarks = landmarks {
        payload["landmarks"] = landmarks
      } else {
        payload["landmarks"] = NSNull()
      }
      if let sceneLabels = sceneLabels, let brightness = brightness {
        payload["sceneLabels"] = sceneLabels
        payload["brightness"] = brightness
      }
      self.onPose(payload)
      self.isDetectionBusy = false
    }
  }

  /** 画面平均亮度，0（纯黑）到 1（纯白）。用来判断是不是夜景。 */
  private static func averageBrightness(of pixelBuffer: CVPixelBuffer, context: CIContext) -> Double {
    let image = CIImage(cvPixelBuffer: pixelBuffer)
    let parameters: [String: Any] = [
      kCIInputImageKey: image,
      kCIInputExtentKey: CIVector(cgRect: image.extent),
    ]
    guard let filter = CIFilter(name: "CIAreaAverage", parameters: parameters),
          let outputImage = filter.outputImage else {
      return 0.5
    }
    var bitmap = [UInt8](repeating: 0, count: 4)
    context.render(
      outputImage,
      toBitmap: &bitmap,
      rowBytes: 4,
      bounds: CGRect(x: 0, y: 0, width: 1, height: 1),
      format: .RGBA8,
      colorSpace: CGColorSpaceCreateDeviceRGB()
    )
    let luminance =
      0.299 * Double(bitmap[0]) + 0.587 * Double(bitmap[1]) + 0.114 * Double(bitmap[2])
    return luminance / 255.0
  }

  private static func extractLandmarks(
    from observation: VNHumanBodyPoseObservation
  ) -> [[String: Double]] {
    let points = (try? observation.recognizedPoints(.all)) ?? [:]
    return jointNames.map { name in
      guard let point = points[name] else {
        return ["x": 0.0, "y": 0.0, "visibility": 0.0]
      }
      // Vision 的原点在左下角，这里换成左上角，和画面坐标一致。
      return [
        "x": Double(point.location.x),
        "y": Double(1.0 - point.location.y),
        "visibility": Double(point.confidence),
      ]
    }
  }
}
