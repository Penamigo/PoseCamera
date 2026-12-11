<#
.SYNOPSIS
    PoseCamera 开发环境变量。
.DESCRIPTION
    开发环境的唯一定义。它只修改当前会话的环境变量，不修改系统 PATH 和注册表。
    安卓 SDK 以及 Gradle、npm、Expo、adb 的缓存和临时文件都落在开发目录里，
    删除该目录就能把环境清理干净。这是公司电脑，不允许安装系统级开发环境，
    所以所有工具链都由这里指向 D 盘的免安装目录。
.PARAMETER DevRoot
    开发目录，默认是 D:\PoseCamera-dev，也可以用环境变量 POSECAMERA_DEV_ROOT 指定。
.PARAMETER EmitSh
    不修改变量，改为输出可供 Git Bash source 的 export 语句。
.EXAMPLE
    . .\tools\dev-env\env.ps1
    在当前 PowerShell 会话里生效。
.EXAMPLE
    source <(powershell -NoProfile -ExecutionPolicy Bypass -File tools/dev-env/env.ps1 -EmitSh)
    在 Git Bash 里生效。新开的 Bash 不会继承上一次的变量，所以每条命令前都要执行一次。
#>
[CmdletBinding()]
param(
    [string]$DevRoot = $(
        if ($env:POSECAMERA_DEV_ROOT) { $env:POSECAMERA_DEV_ROOT } else { 'D:\PoseCamera-dev' }
    ),
    [switch]$EmitSh
)

$ErrorActionPreference = 'Stop'

function ConvertTo-PosixPath {
    param([string]$WindowsPath)

    $withoutDriveLetter = $WindowsPath.Substring(2) -replace '\\', '/'
    return '/' + $WindowsPath.Substring(0, 1).ToLowerInvariant() + $withoutDriveLetter
}

function Resolve-ProxyUri {
    foreach ($proxyVariableName in @('HTTPS_PROXY', 'https_proxy')) {
        $proxyVariableValue = [Environment]::GetEnvironmentVariable($proxyVariableName, 'Process')
        if ($proxyVariableValue) {
            return $proxyVariableValue
        }
    }

    $internetSettingsPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    $internetSettings = Get-ItemProperty -Path $internetSettingsPath -ErrorAction SilentlyContinue
    $isSystemProxyEnabled =
        $internetSettings -and
        $internetSettings.ProxyEnable -eq 1 -and
        $internetSettings.ProxyServer
    if (-not $isSystemProxyEnabled) {
        return $null
    }

    $proxyServer = $internetSettings.ProxyServer
    if ($proxyServer -like '*=*') {
        $httpsEntry = $proxyServer -split ';' |
            Where-Object { $_ -like 'https=*' } |
            Select-Object -First 1
        if (-not $httpsEntry) {
            return $null
        }
        $proxyServer = $httpsEntry.Substring('https='.Length)
    }

    return "http://$proxyServer"
}

$androidSdkPath = Join-Path $DevRoot 'android-sdk'
$cacheRootPath = Join-Path $DevRoot 'cache'
$platformToolsPath = Join-Path $androidSdkPath 'platform-tools'

# 优先用开发目录里的便携 JDK。React Native 要求 JDK 17，而电脑上自带的 JDK
# 版本不一定合适，也可能不完整。POSECAMERA_JDK_HOME 可以强制指定别的 JDK。
$portableJdkPath = Join-Path $DevRoot 'jdk'
$portableJavaPath = Join-Path $portableJdkPath 'bin\java.exe'
$systemJavaPath = $null
if ($env:JAVA_HOME) {
    $systemJavaPath = Join-Path $env:JAVA_HOME 'bin\java.exe'
}
$jdkHome = $env:POSECAMERA_JDK_HOME
if (-not $jdkHome -and (Test-Path -LiteralPath $portableJavaPath)) {
    $jdkHome = $portableJdkPath
}
if (-not $jdkHome -and $systemJavaPath -and (Test-Path -LiteralPath $systemJavaPath)) {
    $jdkHome = $env:JAVA_HOME
}
if ($jdkHome) {
    $jdkTrustStorePath = Join-Path $jdkHome 'lib\security\cacerts'
    if (-not (Test-Path -LiteralPath $jdkTrustStorePath)) {
        $jdkWarning = "警告：$jdkHome 没有证书信任库，Gradle 无法下载依赖。" +
            '请先运行 tools\dev-env\setup-jdk.ps1 安装便携 JDK。'
        [Console]::Error.WriteLine($jdkWarning)
    }
}

# Expo CLI 只认 __UNSAFE_EXPO_HOME_DIRECTORY 这一个变量来重定向它的主目录。
# 登录状态和接口缓存都存在这里，所以删除开发目录之后要重新登录 Expo。
$environmentVariables = [ordered]@{
    POSECAMERA_DEV_ROOT          = $DevRoot
    ANDROID_HOME                 = $androidSdkPath
    ANDROID_USER_HOME            = (Join-Path $cacheRootPath 'android-user')
    GRADLE_USER_HOME             = (Join-Path $cacheRootPath 'gradle')
    npm_config_cache             = (Join-Path $cacheRootPath 'npm')
    __UNSAFE_EXPO_HOME_DIRECTORY = (Join-Path $cacheRootPath 'expo')
    EXPO_NO_TELEMETRY            = '1'
    TEMP                         = (Join-Path $cacheRootPath 'tmp')
    TMP                          = (Join-Path $cacheRootPath 'tmp')
}
$directoryVariableNames = @(
    'ANDROID_USER_HOME',
    'GRADLE_USER_HOME',
    'npm_config_cache',
    '__UNSAFE_EXPO_HOME_DIRECTORY',
    'TEMP'
)

if ($jdkHome) {
    $environmentVariables['JAVA_HOME'] = $jdkHome
}

$proxyUri = Resolve-ProxyUri
if ($proxyUri) {
    $environmentVariables['HTTP_PROXY'] = $proxyUri
    $environmentVariables['HTTPS_PROXY'] = $proxyUri
    $environmentVariables['NO_PROXY'] = 'localhost,127.0.0.1,::1'
}

$directoryPaths = @($DevRoot, $cacheRootPath, (Join-Path $cacheRootPath 'home')) + @(
    $directoryVariableNames | ForEach-Object { $environmentVariables[$_] }
)
foreach ($directoryPath in $directoryPaths) {
    if (-not (Test-Path -LiteralPath $directoryPath)) {
        New-Item -ItemType Directory -Path $directoryPath -Force | Out-Null
    }
}
$rootMarkerPath = Join-Path $DevRoot '.posecamera-dev-root'
if (-not (Test-Path -LiteralPath $rootMarkerPath)) {
    New-Item -ItemType File -Path $rootMarkerPath -Force | Out-Null
}

# Gradle 不读 HTTP_PROXY 环境变量，代理必须写进它的配置文件。
# 这个文件在开发目录里，不会碰用户目录下的 .gradle，也不会进仓库，所以云端构建不受影响。
#
# 还要把 Gradle 进程的 Java 家目录指到开发目录：安卓构建插件里有一个老的统计库，
# 不认 ANDROID_USER_HOME（另一个老变量 ANDROID_PREFS_ROOT 又不能和它同时设，
# 否则构建插件直接报错），只往 Java 家目录下的 .android 写设置文件。
# 它用的是 Java 的系统属性，所以改进程内的 user.home 就能把它引到 D 盘。
$gradleProxyLines = @()
if ($proxyUri) {
    $proxyAddress = [Uri]$proxyUri
    $gradleProxyLines = @(
        "systemProp.http.proxyHost=$($proxyAddress.Host)"
        "systemProp.http.proxyPort=$($proxyAddress.Port)"
        "systemProp.https.proxyHost=$($proxyAddress.Host)"
        "systemProp.https.proxyPort=$($proxyAddress.Port)"
        'systemProp.http.nonProxyHosts=localhost|127.0.0.1'
    )
}
$gradleJavaUserHome = Join-Path $cacheRootPath 'home'
$gradlePropertiesPath = Join-Path $environmentVariables['GRADLE_USER_HOME'] 'gradle.properties'
# gradle.properties 是 Java 属性文件，反斜杠是转义符，路径必须用正斜杠写，
# 否则 D:\x\y 会被读成 D:xy。
$gradleUserHomePropertyValue = $gradleJavaUserHome.Replace('\', '/')
$gradlePropertiesLines = @("systemProp.user.home=$gradleUserHomePropertyValue") + $gradleProxyLines
$gradlePropertiesContent = $gradlePropertiesLines -join [Environment]::NewLine
$currentGradlePropertiesContent = $null
if (Test-Path -LiteralPath $gradlePropertiesPath) {
    # 按行读再拼回来，不带文件末尾的换行。整段读会多出一个换行（Set-Content 写入时会补一个），
    # 和这里生成的内容永远不相等，结果每次运行都重写这个文件。
    $currentGradlePropertiesLines = @(Get-Content -LiteralPath $gradlePropertiesPath)
    $currentGradlePropertiesContent = $currentGradlePropertiesLines -join [Environment]::NewLine
}
if ($currentGradlePropertiesContent -ne $gradlePropertiesContent) {
    Set-Content -LiteralPath $gradlePropertiesPath -Value $gradlePropertiesContent -Encoding ASCII
}

$pathPrefixEntries = @(
    if (Test-Path -LiteralPath $platformToolsPath) { $platformToolsPath }
    if ($jdkHome) { Join-Path $jdkHome 'bin' }
)

if ($EmitSh) {
    foreach ($variableEntry in $environmentVariables.GetEnumerator()) {
        'export {0}="{1}"' -f $variableEntry.Key, ($variableEntry.Value -replace '"', '\"')
    }
    'export TMPDIR="{0}"' -f (ConvertTo-PosixPath $environmentVariables['TEMP'])
    $posixPathEntries = @($pathPrefixEntries | ForEach-Object { ConvertTo-PosixPath $_ })
    'export PATH="{0}:$PATH"' -f ($posixPathEntries -join ':')
    return
}

foreach ($variableEntry in $environmentVariables.GetEnumerator()) {
    [Environment]::SetEnvironmentVariable($variableEntry.Key, $variableEntry.Value, 'Process')
}
$remainingPathEntries = @(
    $env:PATH -split ';' | Where-Object { $_ -and ($pathPrefixEntries -notcontains $_) }
)
$env:PATH = (@($pathPrefixEntries) + $remainingPathEntries) -join ';'
