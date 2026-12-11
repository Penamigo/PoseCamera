# 多个环境脚本共用的函数。用点加载的方式引入：. (Join-Path $PSScriptRoot 'common.ps1')

function Invoke-CurlDownload {
    param([string]$Url, [string]$OutputPath)

    # 公司网络可能拦截证书吊销查询，所以要关闭吊销检查；证书链和主机名仍然校验。
    # 代理偶尔会把连接卡住，所以连续一分钟低于 1 KB/s 就当失败；支持断点续传，重试时接着下。
    $curlArguments = @(
        '--fail', '--silent', '--show-error', '--location', '--ssl-no-revoke'
        '--retry', '3', '--retry-all-errors'
        '--speed-limit', '1024', '--speed-time', '60'
        '--continue-at', '-', '--output', $OutputPath
        $Url
    )
    & curl.exe @curlArguments
    if ($LASTEXITCODE -ne 0) {
        throw "下载失败：$Url"
    }
}
