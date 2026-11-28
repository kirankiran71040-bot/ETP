$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$envFile = Join-Path $root '.env'
if (Test-Path -LiteralPath $envFile) {
  foreach ($line in Get-Content -LiteralPath $envFile) {
    if ($line -match '^\s*(HOST|PORT|ETP_ALLOW_EXTERNAL|ETP_LOGS_DIR)\s*=\s*(.*?)\s*$') {
      $name = $Matches[1]
      $value = $Matches[2].Trim('"').Trim("'")
      if (-not [Environment]::GetEnvironmentVariable($name, 'Process')) {
        [Environment]::SetEnvironmentVariable($name, $value, 'Process')
      }
    }
  }
}

$pidPath = Join-Path $root '.pids\etp_server.json'
$startupPath = Join-Path $root 'scripts\start-production.mjs'
$hostName = if ($env:HOST) { $env:HOST } else { '127.0.0.1' }
$port = if ($env:PORT) { [int]$env:PORT } else { 3000 }
$healthUrl = "http://$hostName`:$port/api/v1/health"
$logsDir = if ($env:ETP_LOGS_DIR) {
  if ([IO.Path]::IsPathRooted($env:ETP_LOGS_DIR)) {
    [IO.Path]::GetFullPath($env:ETP_LOGS_DIR)
  } else {
    [IO.Path]::GetFullPath((Join-Path $root $env:ETP_LOGS_DIR))
  }
} else {
  Join-Path $root 'logs'
}
$stdout = Join-Path $logsDir 'app_stdout.log'
$stderr = Join-Path $logsDir 'app_stderr.log'
New-Item -ItemType Directory -Force -Path (Join-Path $root '.pids'), $logsDir | Out-Null

if ($port -lt 1 -or $port -gt 65535) {
  throw "Invalid PORT '$port'. Use a port from 1 to 65535."
}

if (Test-Path -LiteralPath $pidPath) {
  try {
    $tracked = Get-Content -LiteralPath $pidPath -Raw | ConvertFrom-Json
    $trackedProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$($tracked.pid)" -ErrorAction SilentlyContinue
    if ($trackedProcess -and
        $trackedProcess.ExecutablePath -and
        [IO.Path]::GetFileName($trackedProcess.ExecutablePath) -ieq 'node.exe' -and
        $trackedProcess.CommandLine -and
        $trackedProcess.CommandLine.IndexOf($startupPath, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
      try {
        $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
        if ($health.status -eq 'ok') {
          Write-Host "ETP Sludge Intelligence is already running (PID $($tracked.pid))."
          Write-Host "Local URL: http://$hostName`:$port"
          exit 0
        }
      } catch {
        throw "The tracked application (PID $($tracked.pid)) is running but its health endpoint is unavailable. Check logs\app_stderr.log before restarting."
      }
    }
    Remove-Item -LiteralPath $pidPath -Force
  } catch {
    if ($_.Exception.Message -like 'The tracked application*') { throw }
    Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue
  }
}

try {
  $existingHealth = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
  if ($existingHealth.status -eq 'ok' -and $existingHealth.database -eq 'sqlite') {
    Write-Error "A healthy ETP application is already listening at $healthUrl but is not tracked by this launcher. No second process was started; use its owning shutdown procedure."
    exit 1
  }
} catch {
  if ($_.Exception.Message -like 'A healthy ETP application*') { throw }
}

$listener = $null
try {
  $ip = [Net.IPAddress]::Parse($hostName)
  $listener = [Net.Sockets.TcpListener]::new($ip, $port)
  $listener.Start()
} catch {
  throw "Port $port on $hostName is unavailable or HOST is not an IP address. No application process was started."
} finally {
  if ($listener) { $listener.Stop() }
}

$node = (Get-Command node.exe -ErrorAction Stop).Source
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$randomBytes = New-Object byte[] 32
$rng.GetBytes($randomBytes)
$rng.Dispose()
$token = [Convert]::ToBase64String($randomBytes)
$env:ETP_SHUTDOWN_TOKEN = $token
$env:HOST = $hostName
$env:PORT = [string]$port
$startInfo = @{
  FilePath = $node
  ArgumentList = @('--import', 'tsx', "`"$startupPath`"")
  WorkingDirectory = $root
  RedirectStandardOutput = $stdout
  RedirectStandardError = $stderr
  WindowStyle = 'Hidden'
  PassThru = $true
}
$process = Start-Process @startInfo
$record = @{
  pid = $process.Id
  startupPath = $startupPath
  startedAt = [DateTime]::UtcNow.ToString('o')
  host = $hostName
  port = $port
  shutdownToken = $token
}
$record | ConvertTo-Json | Set-Content -LiteralPath $pidPath -Encoding ascii
Remove-Item Env:\ETP_SHUTDOWN_TOKEN -ErrorAction SilentlyContinue

for ($attempt = 0; $attempt -lt 30; $attempt++) {
  Start-Sleep -Seconds 1
  $process.Refresh()
  if ($process.HasExited) {
    throw "Application process exited during startup (code $($process.ExitCode)). See logs\app_stderr.log and logs\app_stdout.log."
  }
  try {
    $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
    if ($health.status -eq 'ok' -and $health.database -eq 'sqlite') {
      Write-Host "ETP Sludge Intelligence is ready (PID $($process.Id))."
      Write-Host "Local URL: http://$hostName`:$port"
      Write-Host "Health: $healthUrl"
      Write-Host "Logs: $stdout, $stderr, $(Join-Path $logsDir 'backend.log')"
      exit 0
    }
  } catch {
    Start-Sleep -Milliseconds 250
  }
}

throw "Application did not become healthy within 30 seconds. Process PID $($process.Id) is tracked in .pids\etp_server.json. See logs\app_stderr.log and logs\app_stdout.log."
