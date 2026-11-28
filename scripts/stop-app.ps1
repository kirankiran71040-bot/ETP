$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$pidPath = Join-Path $root '.pids\etp_server.json'

if (-not (Test-Path -LiteralPath $pidPath)) {
  Write-Host 'No tracked ETP application process was found; no process was stopped.'
  exit 0
}

$record = Get-Content -LiteralPath $pidPath -Raw | ConvertFrom-Json
$process = Get-CimInstance Win32_Process -Filter "ProcessId=$($record.pid)" -ErrorAction SilentlyContinue
if (-not $process) {
  Remove-Item -LiteralPath $pidPath -Force
  Write-Host 'Tracked process is already stopped. Removed its stale PID record.'
  exit 0
}

$expectedPath = Join-Path $root 'scripts\start-production.mjs'
$isExpectedProcess =
  $process.ExecutablePath -and
  [IO.Path]::GetFileName($process.ExecutablePath) -ieq 'node.exe' -and
  $process.CommandLine -and
  $process.CommandLine.IndexOf($expectedPath, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
  $record.startupPath -and
  ([IO.Path]::GetFullPath([string]$record.startupPath) -ieq [IO.Path]::GetFullPath($expectedPath))

if (-not $isExpectedProcess) {
  Write-Error "PID $($record.pid) no longer identifies this application's Node process. It was not terminated; remove or inspect .pids\etp_server.json manually."
  exit 1
}

try {
  Invoke-RestMethod -Method Post -Uri "http://$($record.host):$($record.port)/__local/shutdown" `
    -Headers @{ Authorization = "Bearer $($record.shutdownToken)" } -TimeoutSec 3 | Out-Null
} catch {
  Write-Error "The verified application did not accept graceful shutdown. No forceful termination was attempted. Check logs\app_stderr.log."
  exit 1
}

for ($attempt = 0; $attempt -lt 20; $attempt++) {
  Start-Sleep -Seconds 1
  $process = Get-CimInstance Win32_Process -Filter "ProcessId=$($record.pid)" -ErrorAction SilentlyContinue
  if (-not $process) {
    Remove-Item -LiteralPath $pidPath -Force
    Write-Host 'Application stopped gracefully; SQLite was checkpointed and database files were preserved.'
    exit 0
  }
}

Write-Error "Graceful shutdown was requested but PID $($record.pid) is still running. No forced termination was attempted; database files were preserved."
exit 1
