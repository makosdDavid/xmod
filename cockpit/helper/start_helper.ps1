<#
Starts the X4 cockpit helper (helper.py, HTTP on port 8790, all interfaces) DETACHED, only if the port is free.

  powershell -NoProfile -ExecutionPolicy Bypass -File start_helper.ps1          # start (no-op if already up)
  powershell -NoProfile -ExecutionPolicy Bypass -File start_helper.ps1 -Stop    # stop

The helper is created through WMI (Win32_Process.Create), so it is not a child of this shell and keeps running
when the caller (a terminal, the X4 watcher) exits. It runs windowless with the venv's pythonw.exe.
Before starting, 'uv sync --locked' makes sure the venv exists (VGAMEPAD_SKIP_VIGEMBUS_INSTALL=true: vgamepad's
setup.py would otherwise launch its own old ViGEmBus installer - the 1.22 driver is already installed).
Logs: logs\start_helper.log (this script), logs\helper.log (the helper itself).
#>
[CmdletBinding()]
param(
    [switch]$Stop,
    [int]$Port = 8790,
    [int]$StartTimeoutSec = 15
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$logDir = Join-Path $here 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$myLog = Join-Path $logDir 'start_helper.log'
$helperLog = Join-Path $logDir 'helper.log'

function Write-Log([string]$msg) {
    $line = '{0} [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $PID, $msg
    try {
        if ((Test-Path $myLog) -and (Get-Item $myLog).Length -gt 1MB) { Move-Item -Force $myLog "$myLog.1" }
        [IO.File]::AppendAllText($myLog, $line + "`r`n", [Text.Encoding]::UTF8)
    } catch { }
    Write-Output $msg
}

function Get-ListenerPid {
    $c = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
    if ($c.Count) { return [int]$c[0].OwningProcess }
    return 0
}

# ---------------- stop ----------------
if ($Stop) {
    $lp = Get-ListenerPid
    if (-not $lp) { Write-Log "stop: nothing listens on port $Port"; exit 0 }
    try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://127.0.0.1:$Port/throttle/release" | Out-Null } catch { }
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$lp"
    $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)" -ErrorAction SilentlyContinue
    Stop-Process -Id $lp -Force -Confirm:$false
    # the venv's pythonw.exe is a small launcher whose child is the real interpreter; it exits with its child,
    # but end it too if it is still there
    if ($parent -and $parent.ExecutablePath -and $parent.ExecutablePath -like (Join-Path $here '.venv\Scripts\*')) {
        Stop-Process -Id $parent.ProcessId -Force -Confirm:$false -ErrorAction SilentlyContinue
    }
    Write-Log "stop: helper on port $Port stopped (pid $lp, $($p.Name))"
    exit 0
}

# ---------------- start ----------------
$lp = Get-ListenerPid
if ($lp) {
    $n = (Get-Process -Id $lp -ErrorAction SilentlyContinue).ProcessName
    Write-Log "port $Port already in use (pid $lp, $n) - not starting another helper"
    exit 0
}

# venv: make sure it is present and matches uv.lock (fast no-op when it already does)
$pyw = Join-Path $here '.venv\Scripts\pythonw.exe'
$uv = Get-Command uv -ErrorAction SilentlyContinue
if ($uv) {
    $env:VGAMEPAD_SKIP_VIGEMBUS_INSTALL = 'true'
    if (-not $env:UV_CACHE_DIR) { $env:UV_CACHE_DIR = 'D:\X4-tools\uv-cache' }
    Push-Location $here
    $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'   # PS 5.1: native stderr must not throw
    try {
        $out = & $uv.Source sync --locked --quiet 2>&1 | Out-String
        if ($LASTEXITCODE -ne 0) { Write-Log "uv sync failed (exit $LASTEXITCODE): $($out.Trim())" }
    } finally { $ErrorActionPreference = $eap; Pop-Location }
} elseif (-not (Test-Path $pyw)) {
    Write-Log "uv not found and no venv at $pyw - cannot start"; exit 1
}
if (-not (Test-Path $pyw)) { Write-Log "no venv python at $pyw - cannot start"; exit 1 }

$helper = Join-Path $here 'helper.py'
# Run the REAL interpreter path (resolve uv's version junction from pyvenv.cfg 'home'): Windows Firewall
# matches rules by program path, and the existing inbound Allow rule is for the real cpython-3.12.x path,
# not the 'cpython-3.12-...' junction the venv launcher would use - through the junction the tablet/phone
# could not reach the helper. helper.py adds the venv's site-packages itself.
$runPy = $pyw
try {
    $home_ = ((Get-Content (Join-Path $here '.venv\pyvenv.cfg') | Where-Object { $_ -match '^home\s*=' }) -replace '^home\s*=\s*', '').Trim()
    $item = Get-Item $home_ -ErrorAction Stop
    if ($item.Target) { $home_ = [string]($item.Target | Select-Object -First 1) }
    # python.exe (the firewall Allow rule names python.exe, not pythonw.exe), windowless via a headless conhost
    $cand = Join-Path $home_ 'python.exe'
    if (Test-Path $cand) { $runPy = $cand }
} catch { Write-Log "could not resolve the base interpreter, using the venv launcher: $($_.Exception.Message)" }
if ($runPy -like '*\python.exe') {
    $cl = '"{0}\System32\conhost.exe" --headless "{1}" "{2}" --port {3} --log "{4}"' -f $env:SystemRoot, $runPy, $helper, $Port, $helperLog
} else {
    $cl = '"{0}" "{1}" --port {2} --log "{3}"' -f $runPy, $helper, $Port, $helperLog
}
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cl; CurrentDirectory = $here }
if ($r.ReturnValue -ne 0) { Write-Log "Win32_Process.Create failed (code $($r.ReturnValue)): $cl"; exit 1 }
$launched = [int]$r.ProcessId

$sw = [Diagnostics.Stopwatch]::StartNew()
while ($sw.Elapsed.TotalSeconds -lt $StartTimeoutSec) {
    Start-Sleep -Milliseconds 300
    $lp = Get-ListenerPid
    if ($lp) { Write-Log ("helper started (launcher pid {0}, listener pid {1}) on port {2} after {3:N1}s" -f $launched, $lp, $Port, $sw.Elapsed.TotalSeconds); exit 0 }
    if (-not (Get-Process -Id $launched -ErrorAction SilentlyContinue)) { break }
}
Write-Log "helper did NOT start listening on port $Port (see $helperLog)"
exit 1
