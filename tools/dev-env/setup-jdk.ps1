<#
.SYNOPSIS
    下载一个便携版 JDK 17，放在开发目录里，供安卓构建使用。
.DESCRIPTION
    React Native 的 Gradle 插件要求用 JDK 17 编译。这里不依赖电脑上已经安装的 JDK，
    而是下载 Eclipse Adoptium 的官方构建，核对 SHA-256 后解压到开发目录的 jdk 子目录。
    免安装，删除开发目录即可清理。不写注册表，不改系统 PATH。
    运行前要先加载 env.ps1，脚本依赖它设置的代理。
.PARAMETER DevRoot
    开发目录，默认是 D:\PoseCamera-dev，也可以用环境变量 POSECAMERA_DEV_ROOT 指定。
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-env\setup-jdk.ps1
#>
[CmdletBinding()]
param(
    [string]$DevRoot = $(
        if ($env:POSECAMERA_DEV_ROOT) { $env:POSECAMERA_DEV_ROOT } else { 'D:\PoseCamera-dev' }
    )
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

$adoptiumReleaseMetadataUrl = 'https://api.adoptium.net/v3/assets/latest/17/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse&project=jdk'
$adoptiumMirrorBaseUrl = 'https://mirrors.tuna.tsinghua.edu.cn/Adoptium/17/jdk/x64/windows'
$downloadsPath = Join-Path $DevRoot 'downloads'
$portableJdkTargetPath = Join-Path $DevRoot 'jdk'

if (-not (Test-Path -LiteralPath (Join-Path $DevRoot '.posecamera-dev-root'))) {
    throw "$DevRoot 不是 PoseCamera 的开发目录（缺少标记文件）。请先加载 env.ps1。"
}

function Resolve-PortableJdkArchive {
    $releaseMetadataPath = Join-Path $downloadsPath 'adoptium-jdk17-release.json'
    Invoke-CurlDownload -Url $adoptiumReleaseMetadataUrl -OutputPath $releaseMetadataPath
    $releaseAssets = @(Get-Content -LiteralPath $releaseMetadataPath -Raw | ConvertFrom-Json)
    $windowsJdkAsset = $releaseAssets |
        Where-Object {
            $_.binary.os -eq 'windows' -and
            $_.binary.architecture -eq 'x64' -and
            $_.binary.image_type -eq 'jdk'
        } |
        Select-Object -First 1
    if (-not $windowsJdkAsset) {
        throw '在 Eclipse Adoptium 的发布信息里找不到 Windows x64 的 JDK 17。'
    }

    return [pscustomobject]@{
        DownloadUrl = $windowsJdkAsset.binary.package.link
        SizeBytes   = [long]$windowsJdkAsset.binary.package.size
        Sha256      = $windowsJdkAsset.binary.package.checksum
        FileName    = $windowsJdkAsset.binary.package.name
        ReleaseName = $windowsJdkAsset.release_name
    }
}

function Test-FileMatchesRelease {
    param([string]$FilePath, [pscustomobject]$ExpectedArchive)

    if (-not (Test-Path -LiteralPath $FilePath)) {
        return $false
    }
    $hasExpectedSize = (Get-Item -LiteralPath $FilePath).Length -eq $ExpectedArchive.SizeBytes
    $actualHash = (Get-FileHash -LiteralPath $FilePath -Algorithm SHA256).Hash
    $hasExpectedHash = $actualHash -eq $ExpectedArchive.Sha256
    return $hasExpectedSize -and $hasExpectedHash
}

if (-not (Test-Path -LiteralPath $downloadsPath)) {
    New-Item -ItemType Directory -Path $downloadsPath -Force | Out-Null
}

$portableJdkArchive = Resolve-PortableJdkArchive
$archivePath = Join-Path $downloadsPath $portableJdkArchive.FileName
$archiveVerification = @{
    FilePath       = $archivePath
    ExpectedArchive = $portableJdkArchive
}
$hasArchive = Test-Path -LiteralPath $archivePath
if ($hasArchive -and -not (Test-FileMatchesRelease @archiveVerification)) {
    Remove-Item -LiteralPath $archivePath -Force
}

if (-not (Test-Path -LiteralPath $archivePath)) {
    # GitHub 的附件在国内很慢，所以先走清华镜像。
    # 校验值来自 Adoptium 的官方接口，所以镜像只影响速度，不影响安全。
    $downloadUrls = @(
        "$adoptiumMirrorBaseUrl/$($portableJdkArchive.FileName)",
        $portableJdkArchive.DownloadUrl
    )
    $partialArchivePath = "$archivePath.part"
    $isDownloadedAndVerified = $false
    foreach ($downloadUrl in $downloadUrls) {
        if ($downloadUrl -eq $portableJdkArchive.DownloadUrl) {
            Remove-Item -LiteralPath $partialArchivePath -Force -ErrorAction SilentlyContinue
        }
        try {
            $archiveSizeMegabytes = [Math]::Round($portableJdkArchive.SizeBytes / 1MB)
            Write-Output "下载 $($portableJdkArchive.ReleaseName)（$archiveSizeMegabytes MB）"
            Write-Output "  $downloadUrl"
            Invoke-CurlDownload -Url $downloadUrl -OutputPath $partialArchivePath
        }
        catch {
            Write-Output "这个源没有下完：$($_.Exception.Message)"
        }
        $partialVerification = @{
            FilePath       = $partialArchivePath
            ExpectedArchive = $portableJdkArchive
        }
        $isDownloadedAndVerified = Test-FileMatchesRelease @partialVerification
        if ($isDownloadedAndVerified) {
            break
        }
    }
    if (-not $isDownloadedAndVerified) {
        Remove-Item -LiteralPath $partialArchivePath -Force -ErrorAction SilentlyContinue
        throw "JDK 下载失败，或者和官方发布信息对不上：$($portableJdkArchive.FileName)"
    }
    Move-Item -LiteralPath $partialArchivePath -Destination $archivePath -Force
}
else {
    Write-Output "$($portableJdkArchive.FileName) 已存在且校验通过，跳过下载。"
}

$portableJavaPath = Join-Path $portableJdkTargetPath 'bin\java.exe'
if (-not (Test-Path -LiteralPath $portableJavaPath)) {
    $extractionPath = Join-Path $downloadsPath ('extract-jdk-' + [Guid]::NewGuid().ToString('N'))
    Write-Output '解压 JDK……'
    Expand-Archive -LiteralPath $archivePath -DestinationPath $extractionPath -Force
    $extractedJdkDirectory = Get-ChildItem -LiteralPath $extractionPath -Directory |
        Select-Object -First 1
    $extractedJavaPath = if ($extractedJdkDirectory) {
        Join-Path $extractedJdkDirectory.FullName 'bin\java.exe'
    }
    if (-not $extractedJavaPath -or -not (Test-Path -LiteralPath $extractedJavaPath)) {
        throw '压缩包的结构和预期不符：找不到 bin\java.exe。'
    }
    if (Test-Path -LiteralPath $portableJdkTargetPath) {
        Remove-Item -LiteralPath $portableJdkTargetPath -Recurse -Force
    }
    Move-Item -LiteralPath $extractedJdkDirectory.FullName -Destination $portableJdkTargetPath
    Remove-Item -LiteralPath $extractionPath -Recurse -Force
}
else {
    Write-Output '便携 JDK 已存在，跳过解压。'
}

$trustStorePath = Join-Path $portableJdkTargetPath 'lib\security\cacerts'
if (-not (Test-Path -LiteralPath $trustStorePath)) {
    throw "便携 JDK 不完整：缺少证书信任库 $trustStorePath。"
}

Write-Output ''
& $portableJavaPath -version
Write-Output "便携 JDK 位于 $portableJdkTargetPath。"
