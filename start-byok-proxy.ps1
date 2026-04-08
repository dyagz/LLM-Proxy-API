$ErrorActionPreference = "Stop"

$projectRoot = $PSScriptRoot
$localDir = Join-Path $projectRoot ".local"
$logsDir = Join-Path $localDir "logs"
$pidFile = Join-Path $localDir "server.pid"
$outFile = Join-Path $logsDir "server.out.log"
$errFile = Join-Path $logsDir "server.err.log"
$envFile = Join-Path $projectRoot ".env"
$port = 8327

function Get-ListenerPid {
  param([int]$LocalPort)

  $netstat = netstat -ano -p TCP | Select-String ":$LocalPort\s+.*LISTENING\s+(\d+)$" | Select-Object -First 1
  if (-not $netstat) {
    return $null
  }

  $match = [regex]::Match($netstat.Line, "LISTENING\s+(\d+)$")
  if ($match.Success) {
    return [int]$match.Groups[1].Value
  }

  return $null
}

if (Test-Path $envFile) {
  $portLine = Get-Content -LiteralPath $envFile | Where-Object { $_ -match '^PORT=' } | Select-Object -First 1
  if ($portLine) {
    $parsed = ($portLine -split '=', 2)[1]
    if ($parsed -match '^\d+$') {
      $port = [int]$parsed
    }
  }
}

New-Item -ItemType Directory -Force -Path $logsDir | Out-Null

$listenerPid = Get-ListenerPid -LocalPort $port
if ($listenerPid) {
  Write-Host "byok-browser-proxy already listening on port $port (PID $listenerPid)"
  exit 0
}

if (Test-Path $outFile) {
  Remove-Item -LiteralPath $outFile -Force -ErrorAction SilentlyContinue
}

if (Test-Path $errFile) {
  Remove-Item -LiteralPath $errFile -Force -ErrorAction SilentlyContinue
}

$proc = Start-Process -FilePath node `
  -ArgumentList "src/index.js" `
  -WorkingDirectory $projectRoot `
  -RedirectStandardOutput $outFile `
  -RedirectStandardError $errFile `
  -PassThru

Set-Content -LiteralPath $pidFile -Value $proc.Id
Start-Sleep -Seconds 3

$listenerPid = Get-ListenerPid -LocalPort $port
if (-not $listenerPid) {
  Write-Host "byok-browser-proxy failed to start"
  if (Test-Path $errFile) {
    Get-Content -LiteralPath $errFile
  }
  exit 1
}

Write-Host "byok-browser-proxy started"
Write-Host "PID: $($proc.Id)"
Write-Host "Health: http://localhost:$port/health"
Write-Host "Logs: $logsDir"
