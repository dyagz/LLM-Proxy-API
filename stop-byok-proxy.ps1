$ErrorActionPreference = "SilentlyContinue"

$projectRoot = $PSScriptRoot
$localDir = Join-Path $projectRoot ".local"
$pidFile = Join-Path $localDir "server.pid"
$envFile = Join-Path $projectRoot ".env"
$port = 8327
$stopped = $false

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

if (Test-Path $pidFile) {
  $savedPid = Get-Content -LiteralPath $pidFile | Select-Object -First 1
  if ($savedPid -match '^\d+$') {
    Stop-Process -Id ([int]$savedPid) -Force
    $stopped = $true
  }
  Remove-Item -LiteralPath $pidFile -Force
}

$listenerPid = Get-ListenerPid -LocalPort $port
if ($listenerPid) {
  Stop-Process -Id $listenerPid -Force
  $stopped = $true
}

if ($stopped) {
  Write-Host "byok-browser-proxy stopped"
} else {
  Write-Host "byok-browser-proxy was not running"
}
