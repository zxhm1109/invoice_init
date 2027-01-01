param()
# Deploy check (read-only): container start time + jar mtime inside container.
# Same SSH channel as server_logs.ps1 (Posh-SSH / Renci.SshNet).
$ErrorActionPreference = 'Stop'
$HERE = 'F:\workbuddy_workfile\spaces\2026_11_18_14-32-23\qa\caselib'
$authPath = Join-Path $HERE 'raw\server_auth.json'
$auth = (Get-Content -Raw -Encoding UTF8 $authPath) | ConvertFrom-Json
$asm = Join-Path $env:USERPROFILE 'Documents\WindowsPowerShell\Modules\Posh-SSH\4.0.0\Assembly\Renci.SshNet.dll'
if (-not (Test-Path $asm)) {
  $asm = (Get-ChildItem (Join-Path $env:USERPROFILE 'Documents\WindowsPowerShell\Modules\Posh-SSH') -Recurse -Filter 'Renci.SshNet.dll' -ErrorAction SilentlyContinue | Select-Object -First 1).FullName
}
if (-not $asm) { Write-Error 'Renci.SshNet.dll not found'; exit 2 }
Add-Type -Path $asm
$svc = if ($auth.service) { $auth.service } else { 'ctrm-base-java-01' }
$ci = New-Object Renci.SshNet.PasswordConnectionInfo($auth.host, [int]$auth.port, $auth.user, [string]$auth.password)
$ci.Timeout = [TimeSpan]::FromSeconds(15)
$client = New-Object Renci.SshNet.SshClient($ci)
$connected = $false
for ($i = 1; $i -le 3; $i++) {
  try { $client.Connect(); $connected = $true; break }
  catch {
    if ($i -lt 3) { Start-Sleep -Seconds 20; try { $client.Dispose() } catch {}; $client = New-Object Renci.SshNet.SshClient($ci) }
    else { Write-Output ("FAIL: " + $_.Exception.Message); exit 2 }
  }
}
if (-not $client.IsConnected) { Write-Output 'FAIL: not connected'; exit 2 }
$cmdText = "docker inspect $svc --format 'container_started={{.State.StartedAt}}'; docker exec $svc ls -l / | head -20; echo ---HOST---; date '+host_now=%Y-%m-%d_%H:%M:%S'"
$cmd = $client.CreateCommand($cmdText)
$cmd.CommandTimeout = [TimeSpan]::FromSeconds(60)
try { $out = $cmd.Execute() } catch { $out = $cmd.Output }
$client.Disconnect()
Write-Output $out.TrimEnd()
