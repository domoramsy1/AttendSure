# AttendSure Scripts - Install Silent Background Backend Auto-Start (Windows)
# File: D:\AttendSure\scripts\install_backend_autostart.ps1

param(
    [switch]$NoStart
)

$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$BackendDir = Join-Path $RootDir "backend"
$PythonwPath = Join-Path $BackendDir "venv\Scripts\pythonw.exe"
$RunnerScript = Join-Path $BackendDir "run_server.py"
$PidFile = Join-Path $BackendDir "logs\backend_server.pid"
$TaskName = "AttendSureBackendServer"
$StartupDir = [Environment]::GetFolderPath("Startup")
$ShortcutPath = Join-Path $StartupDir "AttendSure Backend Server.lnk"

if (-not (Test-Path $PythonwPath)) {
    throw "Could not find pythonw.exe at $PythonwPath"
}
if (-not (Test-Path $RunnerScript)) {
    throw "Could not find server runner at $RunnerScript"
}

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)

function Stop-ExistingBackend {
    try {
        $existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        if ($existingTask -and $existingTask.State -eq "Running") {
            Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        }
    } catch {
        # Ignore if task is not installed yet
    }

    if (Test-Path $PidFile) {
        $rawPid = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1).Trim()
        if ($rawPid -match '^\d+$') {
            Stop-Process -Id ([int]$rawPid) -Force -ErrorAction SilentlyContinue
        }
        Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
    }

    $runnerProcs = Get-CimInstance Win32_Process -Filter "Name='pythonw.exe' OR Name='python.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine -like "*run_server.py*" }
    foreach ($rp in $runnerProcs) {
        if ($rp.ProcessId -gt 0) {
            Stop-Process -Id ([int]$rp.ProcessId) -Force -ErrorAction SilentlyContinue
        }
    }

    $listeners = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue
    foreach ($conn in $listeners) {
        if ($conn.OwningProcess -gt 0) {
            $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)" -ErrorAction SilentlyContinue
            if ($proc -and $proc.Name -match '^pythonw?\.exe$') {
                Stop-Process -Id $conn.OwningProcess -Force -ErrorAction SilentlyContinue
            }
        }
    }
    Start-Sleep -Milliseconds 600
}

function Create-StartupShortcut {
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($ShortcutPath)
    $shortcut.TargetPath = $PythonwPath
    $shortcut.Arguments = "`"$RunnerScript`""
    $shortcut.WorkingDirectory = $BackendDir
    $shortcut.Description = "Starts the AttendSure backend server silently in the background"
    $shortcut.WindowStyle = 7
    $shortcut.Save()
}

Write-Host "============================================================"
Write-Host "  AttendSure Backend Auto-Start Setup (Windows)"
Write-Host "============================================================"
Write-Host "Server Runner : $RunnerScript"
Write-Host "Python Binary : $PythonwPath"

Stop-ExistingBackend

$registeredMode = ""
$action = New-ScheduledTaskAction -Execute $PythonwPath -Argument "`"$RunnerScript`"" -WorkingDirectory $BackendDir
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Seconds 0) `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -Hidden

if ($isAdmin) {
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $principal = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\SYSTEM" -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask `
        -TaskName $TaskName `
        -Action $action `
        -Trigger $trigger `
        -Principal $principal `
        -Settings $settings `
        -Description "Runs the AttendSure Django backend (Uvicorn + a2wsgi) silently on port 8000 at Windows startup." `
        -Force | Out-Null

    if (Test-Path $ShortcutPath) {
        Remove-Item $ShortcutPath -Force -ErrorAction SilentlyContinue
    }
    $registeredMode = "ScheduledTask-AtStartup"
    Write-Host "[OK] Registered Windows Scheduled Task '$TaskName' (starts automatically on PC boot before sign-in)."
} else {
    $taskRegistered = $false
    try {
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
        $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
        Register-ScheduledTask `
            -TaskName $TaskName `
            -Action $action `
            -Trigger $trigger `
            -Principal $principal `
            -Settings $settings `
            -Description "Runs the AttendSure Django backend (Uvicorn + a2wsgi) silently on port 8000 when Windows starts." `
            -Force | Out-Null
        $taskRegistered = $true
        if (Test-Path $ShortcutPath) {
            Remove-Item $ShortcutPath -Force -ErrorAction SilentlyContinue
        }
        $registeredMode = "ScheduledTask-AtLogOn"
        Write-Host "[OK] Registered Windows Scheduled Task '$TaskName' (starts silently when you sign in to Windows)."
    } catch {
        Create-StartupShortcut
        $registeredMode = "StartupShortcut"
        Write-Host "[OK] Installed silent Windows Startup shortcut at: $ShortcutPath"
    }
    Write-Host "[TIP] To start before Windows sign-in (for unattended reboots), re-run this script once as Administrator."
}

if (-not $NoStart) {
    Write-Host "Starting AttendSure backend silently in the background..."
    if ($registeredMode -like "ScheduledTask-*") {
        Start-ScheduledTask -TaskName $TaskName
    } else {
        Start-Process -FilePath $PythonwPath -ArgumentList "`"$RunnerScript`"" -WorkingDirectory $BackendDir -WindowStyle Hidden
    }

    $healthy = $false
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 750
        try {
            $resp = Invoke-RestMethod -Uri "http://127.0.0.1:8000/api/v1/health/db/" -TimeoutSec 3
            if ($resp.ok -eq $true -or $resp.status -eq "CONNECTED") {
                $healthy = $true
                break
            }
        } catch {
            # Waiting for Waitress to finish binding
        }
    }

    if ($healthy) {
        Write-Host "[PASS] Local backend is online: http://127.0.0.1:8000/api/v1/health/db/"
    } else {
        Write-Warning "Local backend did not answer yet. Check logs at $BackendDir\logs\backend_server.log"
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
                # Ignore malformed endpoints.json
            }
        }
    }

    if ($cloudflareUrl) {
        try {
            $pubResp = Invoke-RestMethod -Uri "$cloudflareUrl/api/v1/health/db/" -TimeoutSec 6
            if ($pubResp.ok -eq $true -or $pubResp.status -eq "CONNECTED") {
                Write-Host "[PASS] Cloudflare Tunnel HTTPS endpoint is online: $cloudflareUrl/api/v1/health/db/"
            }
        } catch {
            Write-Warning "Could not reach $cloudflareUrl/api/v1/health/db/ right now (start Cloudflare Tunnel if remote access is needed)."
        }
    } else {
        Write-Host "[INFO] Local LAN mode active (no Cloudflare Tunnel URL configured yet)."
    }
}
