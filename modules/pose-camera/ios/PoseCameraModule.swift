import AVFoundation
import ExpoModulesCore

public class PoseCameraModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PoseCamera")

    AsyncFunction("requestCameraPermissionAsync") { (promise: Promise) in
      AVCaptureDevice.requestAccess(for: .video) { granted in
        promise.resolve(granted)
      }
    }

    AsyncFunction("takePhotoAsync") { (promise: Promise) in
      DispatchQueue.main.async {
        let base64 = PoseCameraView.lastActiveView?.takePhotoBase64()
        promise.resolve(base64)
      }
    }

    View(PoseCameraView.self) {
      Events("onPose")

      Prop("facing") { (view: PoseCameraView, facing: String) in
        view.setFacing(facing)
      }

      Prop("isActive") { (view: PoseCameraView, isActive: Bool) in
        view.setActive(isActive)
      }
    }
  }
}
