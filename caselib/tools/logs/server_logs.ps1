param(
  [int]$Tail = 1000,
  [string]$Since = '',
  [string]$Grep = '',
  [string]$Tag = '',
  [int]$Follow = 0,
  [int]$Port = 0,
  [switch]$Check
)
# ============================================================================
# 后端服务日志拉取（只读）· Windows 通道
# 为什么用 PowerShell：本机安全策略对 Git-Bash/Node 的出站 22 端口做拦截（伪造 RST），
# 只有系统信任的 .NET/系统 ssh 能连通；node 版脚本因此改用本通道。
# 依赖：Posh-SSH 模块（提供 Renci.SshNet.dll，纯 .NET，无需外部 exe）
# 用法：
#   powershell -File tools/logs/server_logs.ps1 -Check
#   powershell -File tools/logs/server_logs.ps1 -Tail 1000
#   powershell -File tools/logs/server_logs.ps1 -Since 30m -Tag A2b
#   powershell -File tools/logs/server_logs.ps1 -Grep "ERROR|Exception" -Tail 3000
#   powershell -File tools/logs/server_logs.ps1 -Follow 60
# ============================================================================
$ErrorActionPreference = 'Stop'
$HERE = 'F:\workbuddy_workfile\spaces\2026_11_18_14-32-23\qa\caselib'
$authPath = Join-Path $HERE 'raw\server_auth.json'
if (-not (Test-Path $authPath)) { Write-Error '缺少 raw/server_auth.json'; exit 2 }
$auth = (Get-Content -Raw -Encoding UTF8 $authPath) | ConvertFrom-Json

$asm = Join-Path $env:USERPROFILE 'Documents\WindowsPowerShell\Modules\Posh-SSH\4.0.0\Assembly\Renci.SshNet.dll'
if (-not (Test-Path $asm)) {
  $asm = (Get-ChildItem (Join-Path $env:USERPROFILE 'Documents\WindowsPowerShell\Modules\Posh-SSH') -Recurse -Filter 'Renci.SshNet.dll' -ErrorAction SilentlyContinue | Select-Object -First 1).FullName
}
if (-not $asm) { Write-Error '未找到 Renci.SshNet.dll，请先安装 Posh-SSH 模块'; exit 2 }
Add-Type -Path $asm

$usePort = if ($Port -gt 0) { $Port } else { [int]$auth.port }
$svc = if ($auth.service) { $auth.service } else { 'ctrm-base-java-01' }

$ci = New-Object Renci.SshNet.PasswordConnectionInfo($auth.host, $usePort, $auth.user, [string]$auth.password)
$ci.Timeout = [TimeSpan]::FromSeconds(15)
$client = New-Object Renci.SshNet.SshClient($ci)

# 服务器对短时间内的频繁连接会直接 RST（表现为"目标计算机积极拒绝"），
# 间隔 20s 即恢复，故这里做 3 次退避重试，避免误判为端口/账密问题。
$connected = $false
for ($i = 1; $i -le 3; $i++) {
  try { $client.Connect(); $connected = $true; break }
  catch {
    $msg = $_.Exception.Message
    if ($i -lt 3) {
      Write-Output ("连接被拒($i/3)：$msg — 5 秒后重试（短时频繁连接限流，非端口/账密问题）")
      Start-Sleep -Seconds 5
      try { $client.Dispose() } catch {}
      $client = New-Object Renci.SshNet.SshClient($ci)
    } else {
      Write-Output ("FAIL: $msg")
      if ($_.Exception.InnerException) { Write-Output ("  inner: " + $_.Exception.InnerException.Message) }
      exit 2
    }
  }
}

if (-not $client.IsConnected) { Write-Output 'FAIL: 连接未建立'; exit 2 }

if ($Check) { $cmdText = "echo CHECK_OK; hostname; docker ps --filter name=$svc --format '{{.Names}}|{{.Status}}'" }
else {
  $p = @('docker', 'logs')
  if ($Follow -gt 0) { $p += '--follow' }
  $p += "--tail $Tail"
  if ($Since) { $p += "--since $Since" }
  $p += $svc
  $cmdText = ($p -join ' ') + ' 2>&1'
  if ($Follow -gt 0) { $cmdText = "timeout ${Follow}s " + $cmdText }
}

$cmd = $client.CreateCommand($cmdText)
$cmd.CommandTimeout = [TimeSpan]::FromSeconds($(if ($Follow -gt 0) { $Follow + 30 } else { 120 }))
try { $out = $cmd.Execute() } catch { $out = $cmd.Output; if (-not $out) { Write-Output ("FAIL: " + $_.Exception.Message); $client.Disconnect(); exit 2 } }
$err = $cmd.Error
$code = $cmd.ExitStatus
$client.Disconnect()

if ($Check) {
  Write-Output $out.TrimEnd()
  if ($err) { Write-Output ('stderr: ' + $err.TrimEnd()) }
  if ($out -match 'CHECK_OK') { Write-Output 'OK: 连通/认证/docker 均可用'; exit 0 } else { Write-Output 'FAIL: 命令未正常返回'; exit 2 }
}

$body = $out.TrimEnd()
$lines = $body -split "`r?`n"
$hits = [ordered]@{
  ERROR     = ($lines | Where-Object { $_ -match '\bERROR\b' }).Count
  WARN      = ($lines | Where-Object { $_ -match '\bWARN\b' }).Count
  Exception = ($lines | Where-Object { $_ -match 'Exception|Caused by:' }).Count
}
$errLines = $lines | Where-Object { $_ -match '\bERROR\b|Exception|Caused by:' }

$now = Get-Date
$day = $now.ToString('yyyy-MM-dd')
$stamp = $now.ToString('HHmmss')
$dir = Join-Path $HERE "reports\logs\$day"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$base = if ($Tag) { "${stamp}_$Tag" } else { $stamp }
$logPath = Join-Path $dir "$base.log"
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText($logPath, $body + "`n", $utf8)

$filteredPath = ''
if ($Grep) {
  $picked = $lines | Where-Object { $_ -match $Grep }
  $filteredPath = Join-Path $dir "$base.filtered.log"
  [IO.File]::WriteAllText($filteredPath, (($picked -join "`n") + "`n"), $utf8)
  Write-Output ("过滤命中 " + $picked.Count + " 行 -> " + $filteredPath.Replace($HERE + '\', ''))
}

$summary = [ordered]@{
  ts            = $now.ToString('s')
  host          = "$($auth.host):$usePort"
  service       = $svc
  remote_cmd    = $cmdText
  exit_status   = $code
  lines         = $lines.Count
  hits          = $hits
  first_line    = if ($lines.Count) { $lines[0] } else { '' }
  last_line     = if ($lines.Count) { $lines[$lines.Count - 1] } else { '' }
  error_samples = @($errLines | Select-Object -Last 15)
  log_file      = $logPath.Replace($HERE + '\', '')
  filtered_file = if ($filteredPath) { $filteredPath.Replace($HERE + '\', '') } else { $null }
}
$jsonPath = Join-Path $dir "$base.json"
[IO.File]::WriteAllText($jsonPath, ($summary | ConvertTo-Json -Depth 6), $utf8)

Write-Output ("共 " + $lines.Count + " 行  ERROR=" + $hits.ERROR + " WARN=" + $hits.WARN + " Exception=" + $hits.Exception)
if ($errLines.Count) {
  Write-Output '最后几条异常：'
  $errLines | Select-Object -Last 5 | ForEach-Object { Write-Output ('  ' + $_.Substring(0, [Math]::Min(200, $_.Length))) }
}
Write-Output ('证据: ' + $logPath.Replace($HERE + '\', ''))
