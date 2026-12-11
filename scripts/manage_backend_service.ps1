# AttendSure Scripts - Manage Background Backend Server (Windows)
# File: D:\AttendSure\scripts\manage_backend_service.ps1

param(
    [ValidateSet("status", "start", "stop", "restart", "logs", "uninstall")]
    [string]$Action = "status"
)

$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$BackendDir = Join-Path $RootDir "backend"
$PythonwPath = Join-Path $BackendDir "venv\Scripts\pythonw.exe"
$RunnerScript = Join-Path $BackendDir "run_server.py"
$PidFile = Join-Path $BackendDir "logs\backend_server.pid"
$LogFile = Join-Path $BackendDir "logs\backend_server.log"
$TaskName = "AttendSureBackendServer"
$StartupDir = [Environment]::GetFolderPath("Startup")
$ShortcutPath = Join-Path $StartupDir "AttendSure Backend Server.lnk"

function Get-BackendProcessIds {
    $ids = @()
    if (Test-Path $PidFile) {
        $rawPid = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1).Trim()
        if ($rawPid -match '^\d+$') {
            $p = Get-Process -Id ([int]$rawPid) -ErrorAction SilentlyContinue
            if ($p) { $ids += $p.Id }
        }
    }
    $runnerProcs = Get-CimInstance Win32_Process -Filter "Name='pythonw.exe' OR Name='python.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine -like "*run_server.py*" }
    foreach ($rp in $runnerProcs) {
        if ($rp.ProcessId -gt 0 -and ($ids -notcontains [int]$rp.ProcessId)) {
            $ids += [int]$rp.ProcessId
        }
    }
    $listeners = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue
    foreach ($conn in $listeners) {
        if ($conn.OwningProcess -gt 0 -and ($ids -notcontains $conn.OwningProcess)) {
            $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)" -ErrorAction SilentlyContinue
            if ($proc -and $proc.Name -match '^pythonw?\.exe$') {
                $ids += [int]$conn.OwningProcess
            }
        }
    }
    return $ids
}

function Stop-BackendServer {
    try {
        $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        if ($task -and $task.State -eq "Running") {
            Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        }
    } catch {
        # Ignore
    }

    $pids = Get-BackendProcessIds
    foreach ($procId in $pids) {
        Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path $PidFile) {
        Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 500
    Write-Host "AttendSure backend server stopped."
}

function Start-BackendServer {
    $existing = Get-BackendProcessIds
    if ($existing.Count -gt 0) {
        Write-Host "AttendSure backend server is already running (PID: $($existing -join ', '))."
        return
    }

    $startedViaTask = $false
    try {
        $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        if ($task) {
            Start-ScheduledTask -TaskName $TaskName
            $startedViaTask = $true
        }
    } catch {
        $startedViaTask = $false
    }

    if (-not $startedViaTask) {
        Start-Process -FilePath $PythonwPath -ArgumentList "`"$RunnerScript`"" -WorkingDirectory $BackendDir -WindowStyle Hidden
    }

    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 750
        try {
            $resp = Invoke-RestMethod -Uri "http://127.0.0.1:8000/api/v1/health/db/" -TimeoutSec 3
            if ($resp.ok -eq $true -or $resp.status -eq "CONNECTED") {
                $pids = Get-BackendProcessIds
                Write-Host "AttendSure backend server is running (PID: $($pids -join ', ')) on port 8000."
                return
            }
        } catch {
            # Wait for startup
        }
    }
    Write-Warning "Server did not respond on port 8000 yet. Inspect logs with: .\scripts\manage_backend_service.ps1 -Action logs"
}

function Show-BackendStatus {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    $hasShortcut = Test-Path $ShortcutPath
    $pids = Get-BackendProcessIds

    Write-Host "Auto-Start Task     : $(if ($task) { "Installed ($($task.State))" } else { 'Not installed' })"
    Write-Host "Startup Shortcut    : $(if ($hasShortcut) { "Installed ($ShortcutPath)" } else { 'Not installed' })"
    Write-Host "Background Process  : $(if ($pids.Count -gt 0) { "Running (PID: $($pids -join ', '))" } else { 'Stopped' })"

    try {
        $local = Invoke-RestMethod -Uri "http://127.0.0.1:8000/api/v1/health/db/" -TimeoutSec 3
        Write-Host "Local Health (8000) : ONLINE (DB latency $($local.latency_ms) ms)"
    } catch {
        Write-Host "Local Health (8000) : OFFLINE"
    }

    $cloudflareUrl = ""
    $tunnelUrlFile = Join-Path $BackendDir "logs\cloudflare_tunnel_url.txt"
    if (Test-Path $tunnelUrlFile) {
        $cloudflareUrl = (Get-Content $tunnelUrlFile -Raw -ErrorAction SilentlyContinue).Trim().TrimEnd("/")
    }
    if (-not $cloudflareUrl) {
        $envFile = Join-Path $BackendDir ".env"
        if (Test-Path $envFile) {
            foreach ($line in (Get-Content $envFile -ErrorAction SilentlyContinue)) {
                if ($line -match '^\s*(?:CLOUDFLARE_TUNNEL_URL|PUBLIC_BASE_URL)\s*=\s*(.+)$') {
                    $candidate = $Matches[1].Trim().Trim('"').Trim("'").TrimEnd("/")
                    if ($candidate -match '^https://') {
                        $cloudflareUrl = $candidate
                        break
                    }
                }
            }
        }
    }
    if (-not $cloudflareUrl) {
        $endpointsPath = Join-Path $RootDir "endpoints.json"
        if (Test-Path $endpointsPath) {
            try {
                $ep = Get-Content $endpointsPath -Raw -ErrorAction Stop | ConvertFrom-Json
                if ($ep.active_tunnel_url -and ($ep.active_tunnel_url -match '^https://')) {
                    $cloudflareUrl = [string]$ep.active_tunnel_url.TrimEnd("/")
                }
            } catch {
                # Ignore
            }
        }
    }

    if ($cloudflareUrl) {
        try {
            $pub = Invoke-RestMethod -Uri "$cloudflareUrl/api/v1/health/db/" -TimeoutSec 6
            Write-Host "Cloudflare HTTPS    : ONLINE ($cloudflareUrl, DB latency $($pub.latency_ms) ms)"
        } catch {
            Write-Host "Cloudflare HTTPS    : OFFLINE ($cloudflareUrl)"
        }
    } else {
        Write-Host "Cloudflare HTTPS    : Not active (Local LAN mode)"
    }
}

switch ($Action) {
    "status" {
        Show-BackendStatus
    }
    "start" {
        Start-BackendServer
    }
    "stop" {
        Stop-BackendServer
    }
    "restart" {
        Stop-BackendServer
        Start-BackendServer
    }
    "logs" {
        if (Test-Path $LogFile) {
            Get-Content -Path $LogFile -Tail 40
        } else {
            Write-Host "No server log file yet at $LogFile"
        }
    }
    "uninstall" {
        Stop-BackendServer
        try {
            $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
            if ($task) {
                Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
                Write-Host "Removed Windows Scheduled Task '$TaskName'."
            }
        } catch {
            Write-Warning "Could not remove Scheduled Task '$TaskName': $_"
        }
        if (Test-Path $ShortcutPath) {
            Remove-Item $ShortcutPath -Force -ErrorAction SilentlyContinue
            Write-Host "Removed Windows Startup shortcut at $ShortcutPath"
        }
    }
}
