<#
.SYNOPSIS
    检查构建工具有没有往用户目录里写东西。
.DESCRIPTION
    开发环境要求做到「删除开发目录就干净」，所以构建前后要对比用户目录、
    AppData\Roaming、AppData\Local 这三个目录的直属子项，找出新增或被修改的项。
    电脑上的其他程序也会写这些目录，结果需要人工判断哪些来自构建工具。
.PARAMETER DevRoot
    开发目录，快照保存在它的 cache\baseline 下，默认是 D:\PoseCamera-dev。
.PARAMETER SaveBaseline
    保存快照。不带这个开关时执行对比。
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass `
        -File tools\dev-env\check-residue.ps1 -SaveBaseline
    在第一次构建之前保存快照。
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-env\check-residue.ps1
    在构建之后列出变化。
#>
[CmdletBinding()]
param(
    [string]$DevRoot = $(
        if ($env:POSECAMERA_DEV_ROOT) { $env:POSECAMERA_DEV_ROOT } else { 'D:\PoseCamera-dev' }
    ),
    [switch]$SaveBaseline
)

$ErrorActionPreference = 'Stop'

$baselineDirectory = Join-Path $DevRoot 'cache\baseline'
$baselineFilePath = Join-Path $baselineDirectory 'user-profile-entries.csv'
$baselineTimePath = Join-Path $baselineDirectory 'user-profile-time.txt'
$profileRoots = [ordered]@{
    home    = $env:USERPROFILE
    roaming = $env:APPDATA
    local   = $env:LOCALAPPDATA
}

function Get-ProfileEntries {
    param([System.Collections.DictionaryEntry]$ProfileRoot)

    Get-ChildItem -LiteralPath $ProfileRoot.Value -Force -ErrorAction SilentlyContinue |
        ForEach-Object {
            [pscustomobject]@{
                Root             = $ProfileRoot.Key
                Name             = $_.Name
                LastWriteTimeUtc = $_.LastWriteTimeUtc.ToString('o')
            }
        }
}

if ($SaveBaseline) {
    if (-not (Test-Path -LiteralPath $baselineDirectory)) {
        New-Item -ItemType Directory -Path $baselineDirectory -Force | Out-Null
    }
    $snapshotEntries = @(
        $profileRoots.GetEnumerator() | ForEach-Object { Get-ProfileEntries -ProfileRoot $_ }
    )
    $snapshotEntries |
        Export-Csv -LiteralPath $baselineFilePath -NoTypeInformation -Encoding UTF8
    [DateTime]::UtcNow.ToString('o') |
        Set-Content -LiteralPath $baselineTimePath -Encoding UTF8
    Write-Output "已保存快照，共 $($snapshotEntries.Count) 项。"
    return
}

if (-not (Test-Path -LiteralPath $baselineFilePath)) {
    Write-Output '没有快照。请先带 -SaveBaseline 运行一次。'
    return
}

$baselineTimeValue = (Get-Content -LiteralPath $baselineTimePath -Raw).Trim()
$baselineTime = [DateTime]::Parse($baselineTimeValue).ToUniversalTime()
$baselineEntries = @(Import-Csv -LiteralPath $baselineFilePath)
$baselineLookup = @{}
foreach ($baselineEntry in $baselineEntries) {
    $baselineLookup["$($baselineEntry.Root)|$($baselineEntry.Name)"] = $true
}

$changedEntries = @(
    foreach ($profileRoot in $profileRoots.GetEnumerator()) {
        $currentProfileEntries = @(Get-ProfileEntries -ProfileRoot $profileRoot)
        foreach ($currentEntry in $currentProfileEntries) {
            $lookupKey = "$($currentEntry.Root)|$($currentEntry.Name)"
            $entryLastWriteUtc = $currentEntry.LastWriteTimeUtc
            $entryLastWriteTime = [DateTime]::Parse($entryLastWriteUtc).ToUniversalTime()
            $changeType = $null
            if (-not $baselineLookup.ContainsKey($lookupKey)) {
                $changeType = '新增'
            }
            elseif ($entryLastWriteTime -gt $baselineTime) {
                $changeType = '修改'
            }
            if ($changeType) {
                [pscustomobject]@{
                    变化         = $changeType
                    位置         = $profileRoot.Value
                    名称         = $currentEntry.Name
                    修改时间UTC = $currentEntry.LastWriteTimeUtc
                }
            }
        }
    }
)

if ($changedEntries.Count -eq 0) {
    Write-Output '快照之后三个目录的直属子项没有变化。'
}
else {
    $changedEntries |
        Sort-Object 位置, 名称 |
        Format-Table -AutoSize |
        Out-String -Width 4096 |
        Write-Output
}
