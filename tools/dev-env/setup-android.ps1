<#
.SYNOPSIS
    下载并安装 PoseCamera 需要的安卓工具链，全部免安装，落在开发目录里。
.DESCRIPTION
    从 Google 的官方清单取命令行工具的下载地址和校验值，下载后校验，解压到开发目录，
    再用命令行工具自带的 Android CLI 安装平台工具和本项目 React Native 版本要求的 SDK 组件。
    许可协议由 Android CLI 在安装时自动写入。不写注册表，不改系统 PATH。
    NDK 和 CMake 不在这里安装：构建确实需要时，Gradle 会自己下载到同一个目录。
    运行前要先加载 env.ps1，脚本依赖它设置的代理和 JDK。
.PARAMETER DevRoot
    开发目录，默认是 D:\PoseCamera-dev，也可以用环境变量 POSECAMERA_DEV_ROOT 指定。
.PARAMETER ProjectRoot
    项目根目录，用来读取 React Native 要求的 SDK 版本，默认是脚本所在目录的上两级。
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-env\setup-android.ps1
#>
[CmdletBinding()]
param(
    [string]$DevRoot = $(
        if ($env:POSECAMERA_DEV_ROOT) { $env:POSECAMERA_DEV_ROOT } else { 'D:\PoseCamera-dev' }
    ),
    [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

$manifestUrl = 'https://dl.google.com/android/repository/repository2-3.xml'
$manifestDownloadBaseUrl = 'https://dl.google.com/android/repository/'
$androidSdkPath = Join-Path $DevRoot 'android-sdk'
$downloadsPath = Join-Path $DevRoot 'downloads'
$commandLineToolsTargetPath = Join-Path $androidSdkPath 'cmdline-tools\latest'
$androidCliPath = Join-Path $commandLineToolsTargetPath 'bin\android.exe'
$reactNativeVersionCatalogRelativePath = 'node_modules\react-native\gradle\libs.versions.toml'
$reactNativeVersionCatalogPath = Join-Path $ProjectRoot $reactNativeVersionCatalogRelativePath

if (-not (Test-Path -LiteralPath (Join-Path $DevRoot '.posecamera-dev-root'))) {
    throw "$DevRoot 不是 PoseCamera 的开发目录（缺少标记文件）。请先加载 env.ps1。"
}
$systemJavaPath = $null
if ($env:JAVA_HOME) {
    $systemJavaPath = Join-Path $env:JAVA_HOME 'bin\java.exe'
}
if (-not $systemJavaPath -or -not (Test-Path -LiteralPath $systemJavaPath)) {
    throw '没有可用的 JAVA_HOME。请先加载 env.ps1。'
}

function Resolve-CommandLineToolsArchive {
    param([string]$ManifestContent)

    $singleline = [Text.RegularExpressions.RegexOptions]::Singleline
    $latestPackagePattern = '<remotePackage path="cmdline-tools;latest"[^>]*>.*?</remotePackage>'
    $latestPackageBlock = [regex]::Match(
        $ManifestContent,
        $latestPackagePattern,
        $singleline
    ).Value
    $windowsArchivePattern =
        '<size>(\d+)</size>\s*<checksum type="sha1">([0-9a-f]+)</checksum>' +
        '\s*<url>(commandlinetools-win-\d+_latest\.zip)</url>'
    $windowsArchiveMatch = [regex]::Match(
        $latestPackageBlock,
        $windowsArchivePattern,
        $singleline
    )
    if (-not $windowsArchiveMatch.Success) {
        throw '在 Google 的 SDK 清单里找不到 Windows 版命令行工具。'
    }

    return [pscustomobject]@{
        SizeBytes = [long]$windowsArchiveMatch.Groups[1].Value
        Sha1      = $windowsArchiveMatch.Groups[2].Value
        FileName  = $windowsArchiveMatch.Groups[3].Value
    }
}

function Get-ReactNativeAndroidRequirements {
    if (-not (Test-Path -LiteralPath $reactNativeVersionCatalogPath)) {
        throw "找不到 $reactNativeVersionCatalogPath。请先在项目里执行 npm install。"
    }

    $catalogContent = Get-Content -LiteralPath $reactNativeVersionCatalogPath -Raw
    $compileSdkMatch = [regex]::Match($catalogContent, '(?m)^compileSdk\s*=\s*"(\d+)"')
    $buildToolsMatch = [regex]::Match($catalogContent, '(?m)^buildTools\s*=\s*"([^"]+)"')
    if (-not $compileSdkMatch.Success -or -not $buildToolsMatch.Success) {
        throw "无法从 $reactNativeVersionCatalogPath 读出 compileSdk 和 buildTools。"
    }

    return [pscustomobject]@{
        CompileSdk = $compileSdkMatch.Groups[1].Value
        BuildTools = $buildToolsMatch.Groups[1].Value
    }
}

function Invoke-AndroidCli {
    param([string[]]$CliArguments)

    & $androidCliPath "--sdk=$androidSdkPath" @CliArguments
    if ($LASTEXITCODE -ne 0) {
        throw "Android CLI 执行失败：$($CliArguments -join ' ')"
    }
}

function Resolve-PlatformPackageName {
    param([string]$CompileSdk)

    $availablePackages = @(Invoke-AndroidCli -CliArguments @('sdk', 'list', '--all'))
    $platformPackagePattern = "^\s*(platforms/android-$CompileSdk(\.\d+)?)\s"
    $matchingPackageNames = @(
        foreach ($availablePackageLine in $availablePackages) {
            $platformPackageMatch = [regex]::Match($availablePackageLine, $platformPackagePattern)
            if ($platformPackageMatch.Success) {
                $platformPackageMatch.Groups[1].Value
            }
        }
    )
    if ($matchingPackageNames.Count -eq 0) {
        throw "在 SDK 仓库里找不到 API $CompileSdk 的平台包。"
    }

    # API 36 起 Android 用带小版本号的包名（如 android-37.0），不带后缀或 .0 的就是基础版本。
    return @($matchingPackageNames | Sort-Object)[0]
}

function Assert-AndroidToolchainInstalled {
    param([string]$PlatformPackage, [string]$BuildToolsVersion)

    $platformDirectoryName = $PlatformPackage -replace '^platforms/', ''
    $expectedFilePaths = @(
        (Join-Path $androidSdkPath 'platform-tools\adb.exe'),
        (Join-Path $androidSdkPath "build-tools\$BuildToolsVersion\aapt2.exe"),
        (Join-Path $androidSdkPath "platforms\$platformDirectoryName\android.jar")
    )
    $missingFilePaths = @($expectedFilePaths | Where-Object { -not (Test-Path -LiteralPath $_) })
    if ($missingFilePaths.Count -gt 0) {
        throw ("安装后仍然缺少这些文件：`n" + ($missingFilePaths -join "`n"))
    }
}

function Test-ArchiveMatchesManifest {
    param([string]$FilePath, [pscustomobject]$ExpectedArchive)

    $archiveItem = Get-Item -LiteralPath $FilePath -ErrorAction SilentlyContinue
    $archiveMatchesManifest =
        $archiveItem -and
        $archiveItem.Length -eq $ExpectedArchive.SizeBytes -and
        (Get-FileHash -LiteralPath $FilePath -Algorithm SHA1).Hash -eq $ExpectedArchive.Sha1
    return [bool]$archiveMatchesManifest
}

foreach ($requiredDirectory in @($androidSdkPath, $downloadsPath)) {
    if (-not (Test-Path -LiteralPath $requiredDirectory)) {
        New-Item -ItemType Directory -Path $requiredDirectory -Force | Out-Null
    }
}

$manifestPath = Join-Path $downloadsPath 'repository2-3.xml'
Write-Output '读取 Google 的 SDK 清单……'
Invoke-CurlDownload -Url $manifestUrl -OutputPath $manifestPath
$manifestContent = Get-Content -LiteralPath $manifestPath -Raw
$commandLineToolsArchive = Resolve-CommandLineToolsArchive -ManifestContent $manifestContent

$archivePath = Join-Path $downloadsPath $commandLineToolsArchive.FileName
$archiveCheck = @{ FilePath = $archivePath; ExpectedArchive = $commandLineToolsArchive }
if (-not (Test-ArchiveMatchesManifest @archiveCheck)) {
    $archiveSizeMegabytes = [Math]::Round($commandLineToolsArchive.SizeBytes / 1MB)
    Write-Output "下载 $($commandLineToolsArchive.FileName)（$archiveSizeMegabytes MB）……"
    $partialArchivePath = "$archivePath.part"
    $archiveDownloadUrl = $manifestDownloadBaseUrl + $commandLineToolsArchive.FileName
    Invoke-CurlDownload -Url $archiveDownloadUrl -OutputPath $partialArchivePath
    $partialArchiveCheck = @{
        FilePath       = $partialArchivePath
        ExpectedArchive = $commandLineToolsArchive
    }
    if (-not (Test-ArchiveMatchesManifest @partialArchiveCheck)) {
        Remove-Item -LiteralPath $partialArchivePath -Force
        throw "下载的文件和官方清单对不上：$($commandLineToolsArchive.FileName)"
    }
    Move-Item -LiteralPath $partialArchivePath -Destination $archivePath -Force
}
else {
    Write-Output "$($commandLineToolsArchive.FileName) 已存在且校验通过，跳过下载。"
}

if (-not (Test-Path -LiteralPath $androidCliPath)) {
    $extractionPath = Join-Path $downloadsPath ('extract-' + [Guid]::NewGuid().ToString('N'))
    $extractedToolsPath = Join-Path $extractionPath 'cmdline-tools'
    Write-Output '解压命令行工具……'
    Expand-Archive -LiteralPath $archivePath -DestinationPath $extractionPath -Force
    $extractedCliPath = Join-Path $extractedToolsPath 'bin\android.exe'
    if (-not (Test-Path -LiteralPath $extractedCliPath)) {
        throw '压缩包的结构和预期不符：找不到 cmdline-tools\bin\android.exe。'
    }
    if (Test-Path -LiteralPath $commandLineToolsTargetPath) {
        Remove-Item -LiteralPath $commandLineToolsTargetPath -Recurse -Force
    }
    $commandLineToolsParentPath = Split-Path -Parent $commandLineToolsTargetPath
    New-Item -ItemType Directory -Path $commandLineToolsParentPath -Force | Out-Null
    Move-Item -LiteralPath $extractedToolsPath -Destination $commandLineToolsTargetPath
    Remove-Item -LiteralPath $extractionPath -Recurse -Force
}
else {
    Write-Output '命令行工具已存在，跳过解压。'
}

$androidRequirements = Get-ReactNativeAndroidRequirements
$platformPackage = Resolve-PlatformPackageName -CompileSdk $androidRequirements.CompileSdk
$buildToolsPackage = "build-tools/$($androidRequirements.BuildTools)"
Write-Output "安装 SDK 组件：$platformPackage、$buildToolsPackage、platform-tools……"
$sdkInstallArguments = @('sdk', 'install', 'platform-tools', $platformPackage, $buildToolsPackage)
Invoke-AndroidCli -CliArguments $sdkInstallArguments

# Android CLI 遇到不存在的包名时只打印提示，退出码仍然是 0，所以要在磁盘上核对。
$toolchainCheck = @{
    PlatformPackage   = $platformPackage
    BuildToolsVersion = $androidRequirements.BuildTools
}
Assert-AndroidToolchainInstalled @toolchainCheck

Write-Output ''
Write-Output '已安装的 SDK 组件：'
Invoke-AndroidCli -CliArguments @('sdk', 'list')
$androidSdkSizeBytes = (
    Get-ChildItem -LiteralPath $androidSdkPath -Recurse -File -ErrorAction SilentlyContinue |
        Measure-Object -Property Length -Sum
).Sum
$androidSdkSizeMegabytes = [Math]::Round($androidSdkSizeBytes / 1MB)
Write-Output "安卓 SDK 位于 $androidSdkPath，共 $androidSdkSizeMegabytes MB。"
