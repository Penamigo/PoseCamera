<#
.SYNOPSIS
    清理 PoseCamera 的开发环境，把这台电脑恢复原样。
.DESCRIPTION
    它依次做四件事：停掉构建留下的后台进程；列出用户目录里被写入的项；
    删除开发目录；删除项目里被 git 忽略的生成物（依赖包、安卓和 iOS 工程、构建输出）。
    只删除带 PoseCamera 标记文件的开发目录，以及确认被 git 忽略的项目目录，不动其他东西。
    用户目录里的残留只列出来不删除，因为同一个目录可能还有你其他项目在用。
.PARAMETER DevRoot
    开发目录，默认是 D:\PoseCamera-dev，也可以用环境变量 POSECAMERA_DEV_ROOT 指定。
.PARAMETER ProjectRoot
    项目根目录，默认是脚本所在目录的上两级。
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-env\cleanup.ps1 -WhatIf
    只看会删什么，不真的删。
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-env\cleanup.ps1
    执行清理。
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$DevRoot = $(
        if ($env:POSECAMERA_DEV_ROOT) { $env:POSECAMERA_DEV_ROOT } else { 'D:\PoseCamera-dev' }
    ),
    [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
)

$ErrorActionPreference = 'Stop'

$rootMarkerPath = Join-Path $DevRoot '.posecamera-dev-root'
$generatedProjectEntryNames = @('node_modules', 'android', 'ios', '.expo', 'dist', 'coverage')

function Stop-DevelopmentProcesses {
    $developmentRootPrefix = "$DevRoot\"
    $projectModulesPrefix = "$ProjectRoot\node_modules"
    # 查进程命令行要用 CIM。演练模式下自动加载这个模块会打印一堆无关的 WhatIf 行，所以先正常加载。
    $previousWhatIfPreference = $WhatIfPreference
    $WhatIfPreference = $false
    Import-Module CimCmdlets -ErrorAction Stop
    $WhatIfPreference = $previousWhatIfPreference

    $developmentProcesses = @(
        Get-CimInstance Win32_Process | Where-Object {
            $runsFromDevelopmentRoot =
                $_.ExecutablePath -and
                $_.ExecutablePath.StartsWith(
                    $developmentRootPrefix,
                    [StringComparison]::OrdinalIgnoreCase
                )
            $runsProjectModules =
                $_.Name -eq 'node.exe' -and
                $_.CommandLine -and
                $_.CommandLine.IndexOf(
                    $projectModulesPrefix,
                    [StringComparison]::OrdinalIgnoreCase
                ) -ge 0
            $_.ProcessId -ne $PID -and ($runsFromDevelopmentRoot -or $runsProjectModules)
        }
    )
    foreach ($developmentProcess in $developmentProcesses) {
        $processDescription = "$($developmentProcess.Name)（PID $($developmentProcess.ProcessId)）"
        if ($PSCmdlet.ShouldProcess($processDescription, '停止进程')) {
            Stop-Process -Id $developmentProcess.ProcessId -Force -ErrorAction SilentlyContinue
        }
    }
    if ($developmentProcesses.Count -eq 0) {
        Write-Output '没有需要停止的后台进程。'
    }
}

function Show-UserProfileResidue {
    $residueCheckPath = Join-Path $PSScriptRoot 'check-residue.ps1'
    $baselineFilePath = Join-Path $DevRoot 'cache\baseline\user-profile-entries.csv'
    if (-not (Test-Path -LiteralPath $baselineFilePath)) {
        Write-Output '没有用户目录快照，跳过残留检查。'
        return
    }
    $residueIntroduction = '快照之后用户目录里新增或被修改的项' +
        '（电脑上其他程序也会写这些目录，需要你判断）：'
    Write-Output $residueIntroduction
    & $residueCheckPath -DevRoot $DevRoot
}

function Remove-DevelopmentRoot {
    if (-not (Test-Path -LiteralPath $DevRoot)) {
        Write-Output "开发目录不存在，不用删：$DevRoot"
        return
    }
    if (-not (Test-Path -LiteralPath $rootMarkerPath)) {
        throw "$DevRoot 里没有 PoseCamera 的标记文件，拒绝删除，以免误删别的目录。"
    }
    if ($PSCmdlet.ShouldProcess($DevRoot, '删除开发目录')) {
        Remove-Item -LiteralPath $DevRoot -Recurse -Force
        Write-Output "已删除 $DevRoot"
    }
}

function Test-IsGitRepository {
    # 不调用 git 来判断，而是直接看 .git 在不在：目录不是仓库时 git 会往错误流写一行说明，
    # Windows PowerShell 5.1 在 Stop 模式下会把它当成异常，让清理脚本中途崩溃。
    return Test-Path -LiteralPath (Join-Path $ProjectRoot '.git')
}

function Remove-GeneratedProjectEntries {
    if (-not (Test-IsGitRepository)) {
        $skipReason = "$ProjectRoot 不是 git 仓库，无法确认哪些目录是生成物。"
        Write-Output "跳过项目生成物：$skipReason"
        return
    }

    Push-Location -LiteralPath $ProjectRoot
    try {
        foreach ($entryName in $generatedProjectEntryNames) {
            $entryPath = Join-Path $ProjectRoot $entryName
            if (-not (Test-Path -LiteralPath $entryPath)) {
                continue
            }
            & git check-ignore --quiet $entryName
            if ($LASTEXITCODE -ne 0) {
                $skipReason = '它没有被 git 忽略，里面可能有要保留的东西。'
                Write-Output "跳过 $entryName：$skipReason"
            }
            elseif ($PSCmdlet.ShouldProcess($entryPath, '删除项目生成物')) {
                Remove-Item -LiteralPath $entryPath -Recurse -Force
                Write-Output "已删除 $entryPath"
            }
        }
    }
    finally {
        Pop-Location
    }
}

Write-Output '一、停止后台进程'
Stop-DevelopmentProcesses
Write-Output ''
Write-Output '二、检查用户目录'
Show-UserProfileResidue
Write-Output ''
Write-Output '三、删除开发目录'
Remove-DevelopmentRoot
Write-Output ''
Write-Output '四、删除项目生成物'
Remove-GeneratedProjectEntries
Write-Output ''
Write-Output '清理结束。'
