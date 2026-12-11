# AttendSure: Geofencing System for Attendance and Loafing Monitoring
# Dual-Mode Remote (Cloudflare Tunnel) + Local School Network Launcher (Windows Native)
# File: D:\AttendSure\start_demo.ps1
#
# Examples:
#   .\start_demo.ps1                                   # Default: Local + Cloudflare Quick Tunnel (Web + API + Mobile)
#   .\start_demo.ps1 -SyncMobileEnv                    # Also updates mobile\.env with the live Cloudflare URL + LAN IP
#   .\start_demo.ps1 -Mode cloudflare -TunnelToken ... # Permanent Named Cloudflare Tunnel custom domain
#   .\start_demo.ps1 -Mode local                       # Local PC + School Wi-Fi (LAN) only, zero internet required
#   .\start_demo.ps1 -Mode tailscale                   # Legacy Tailscale Funnel mode
#   .\start_demo.ps1 -WithMobile                       # Also launches Expo Mobile dev server

[CmdletBinding()]
param(
    [ValidateSet("cloudflare", "local", "tailscale")]
    [string]$Mode = "cloudflare",
    [string]$TunnelToken = "",
    [string]$TunnelConfigPath = "",
    [string]$PublicUrl = "",
    [switch]$SyncMobileEnv,
    [switch]$WithMobile
)

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not (Test-Path (Join-Path $ProjectRoot "backend"))) {
    $ProjectRoot = "D:\AttendSure"
}

$BackendDir = Join-Path $ProjectRoot "backend"
$WebDir = Join-Path $ProjectRoot "web"
$MobileDir = Join-Path $ProjectRoot "mobile"
$TunnelScript = Join-Path $ProjectRoot "scripts\start_cloudflare_tunnel.ps1"
$TunnelUrlFile = Join-Path $BackendDir "logs\cloudflare_tunnel_url.txt"

function Get-PrimaryLanIp {
    try {
        $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object {
                $_.IPAddress -notlike "127.*" -and
                $_.IPAddress -notlike "169.254.*" -and
                $_.PrefixOrigin -ne "WellKnown" -and
                (
                    $_.IPAddress -like "192.168.*" -or
                    $_.IPAddress -like "10.*" -or
                    $_.IPAddress -match "^172\.(1[6-9]|2[0-9]|3[0-1])\."
                )
            } |
            Sort-Object InterfaceMetric
        if ($ips) {
            return ($ips | Select-Object -First 1).IPAddress
        }
    } catch {
        # Fallback below
    }
    return "127.0.0.1"
}

function Test-EndpointReady {
    param(
        [string]$Url,
        [int]$MaxAttempts = 10,
        [int]$DelaySeconds = 2
    )
    for ($i = 1; $i -le $MaxAttempts; $i++) {
        try {
            $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 6 -ErrorAction Stop
            return @{
                Ok         = ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400)
                StatusCode = [int]$resp.StatusCode
                Body       = [string]$resp.Content
                Error      = $null
            }
        } catch {
            if ($i -lt $MaxAttempts) {
                Start-Sleep -Seconds $DelaySeconds
            } else {
                return @{
                    Ok         = $false
                    StatusCode = 0
                    Body       = ""
                    Error      = $_.Exception.Message
                }
            }
        }
    }
}

# 1. Automatically detect Python virtual environment (venv or .venv)
$VenvPython = Join-Path $BackendDir "venv\Scripts\python.exe"
if (-not (Test-Path $VenvPython)) {
    $VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"
}
if (-not (Test-Path $VenvPython)) {
    Write-Host "[ERROR] Could not find venv or .venv inside $BackendDir." -ForegroundColor Red
    Write-Host "Create one with: python -m venv backend\venv" -ForegroundColor Yellow
    exit 1
}

$LanIp = Get-PrimaryLanIp
$LocalHealthUrl = "http://127.0.0.1:8000/api/v1/health/db/"
$LanHealthUrl = "http://${LanIp}:8000/api/v1/health/db/"
$LocalWebUrl = "http://macasandig.attendsure.com.ph/"
$LocalhostWebUrl = "http://localhost:5173/"
$ResolvedTunnelToken = $TunnelToken
if (-not $ResolvedTunnelToken -and $env:CLOUDFLARE_TUNNEL_TOKEN) {
    $ResolvedTunnelToken = $env:CLOUDFLARE_TUNNEL_TOKEN.Trim()
}

Write-Host ""
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "  AttendSure: Geofencing System for Attendance and Loafing Monitoring" -ForegroundColor Cyan
Write-Host "  Live Launcher (Mode: $($Mode.ToUpper()) + Local School Network)" -ForegroundColor Cyan
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "  Python  : $VenvPython" -ForegroundColor Gray
Write-Host "  LAN IP  : $LanIp" -ForegroundColor Gray

# 2. Start local Django backend server (0.0.0.0:8000) with appropriate proxy trust flags
Write-Host ""
Write-Host "[1/4] Starting Django Backend Server on 0.0.0.0:8000..." -ForegroundColor Cyan
$backendEnvLines = @(
    "`$env:ALLOW_LOCAL_LAN_ACCESS = 'True'"
)
if ($Mode -eq "cloudflare") {
    $backendEnvLines += "`$env:TRUST_CLOUDFLARE_HEADERS = 'True'"
    $backendEnvLines += "`$env:ALLOW_CLOUDFLARE_QUICK_TUNNEL = 'True'"
    if ($PublicUrl) {
        $backendEnvLines += "`$env:CLOUDFLARE_TUNNEL_URL = '$PublicUrl'"
    }
}
$backendEnvPrefix = ($backendEnvLines -join "; ")
Start-Process powershell -ArgumentList @(
    "-NoExit",
    "-Command",
    "`$Host.UI.RawUI.WindowTitle = 'AttendSure Django Server (Port 8000)'; $backendEnvPrefix; Set-Location '$BackendDir'; & '$VenvPython' manage.py runserver 0.0.0.0:8000"
)

# 3. Start React + Vite Desktop/Web Portal (Port 80 + companion Port 5173)
Write-Host "[2/4] Starting AttendSure Web Portal (Ports 80 & 5173)..." -ForegroundColor Cyan
$webEnvPrefix = ""
if ($PublicUrl) {
    $webEnvPrefix = "`$env:CLOUDFLARE_TUNNEL_URL = '$PublicUrl'; "
}
Start-Process powershell -ArgumentList @(
    "-NoExit",
    "-Command",
    "`$Host.UI.RawUI.WindowTitle = 'AttendSure Web Portal (Ports 80 & 5173)'; ${webEnvPrefix}Set-Location '$WebDir'; npm run dev"
)

Write-Host "  Waiting for Backend API and Web Portal to initialize..." -ForegroundColor Gray
$LocalDbCheck = Test-EndpointReady -Url $LocalHealthUrl -MaxAttempts 12 -DelaySeconds 2
$WebCheck = Test-EndpointReady -Url $LocalWebUrl -MaxAttempts 8 -DelaySeconds 2
if (-not $WebCheck.Ok) {
    $WebCheck = Test-EndpointReady -Url $LocalhostWebUrl -MaxAttempts 6 -DelaySeconds 2
    if ($WebCheck.Ok) {
        $LocalWebUrl = $LocalhostWebUrl
    }
}

# 4. Launch Remote Tunnel Bridge (Cloudflare Tunnel by default, or Tailscale, or skipped in local mode)
$ActiveRemoteOrigin = ""
if ($Mode -eq "cloudflare") {
    Write-Host ""
    Write-Host "[3/4] Starting Cloudflare Tunnel (Unified Web Portal + /api/v1/ + /media/)..." -ForegroundColor Cyan
    if (Test-Path $TunnelUrlFile) {
        Remove-Item -Path $TunnelUrlFile -Force -ErrorAction SilentlyContinue
    }

    $tunnelArgs = @(
        "-NoExit",
        "-ExecutionPolicy", "Bypass",
        "-File", $TunnelScript
    )
    if ($ResolvedTunnelToken) {
        $tunnelArgs += @("-Token", $ResolvedTunnelToken)
    } elseif ($TunnelConfigPath) {
        $tunnelArgs += @("-ConfigPath", $TunnelConfigPath)
    }
    if ($SyncMobileEnv) {
        $tunnelArgs += "-SyncMobileEnv"
    }

    Start-Process powershell -ArgumentList $tunnelArgs

    if ($ResolvedTunnelToken -or $TunnelConfigPath) {
        if ($PublicUrl) {
            $ActiveRemoteOrigin = $PublicUrl.TrimEnd("/")
        } else {
            Write-Host "  [INFO] Named Cloudflare Tunnel started. Pass -PublicUrl 'https://your-domain' to run automated remote health checks." -ForegroundColor Gray
        }
    } else {
        Write-Host "  Waiting for Cloudflare Quick Tunnel HTTPS URL..." -ForegroundColor Gray
        for ($w = 1; $w -le 35; $w++) {
            if (Test-Path $TunnelUrlFile) {
                $candidate = (Get-Content -Path $TunnelUrlFile -Raw -ErrorAction SilentlyContinue).Trim()
                if ($candidate -match "^https://[a-z0-9-]+\.trycloudflare\.com$") {
                    $ActiveRemoteOrigin = $candidate
                    break
                }
            }
            Start-Sleep -Seconds 1
        }
    }
} elseif ($Mode -eq "tailscale") {
    Write-Host ""
    Write-Host "[3/4] Publishing Django API (port 8000) via Tailscale Funnel..." -ForegroundColor Cyan
    $ActiveRemoteOrigin = if ($PublicUrl) { $PublicUrl.TrimEnd("/") } else { "https://attendsure.tailfda8ed.ts.net" }
    $TailscaleCmd = Get-Command tailscale -ErrorAction SilentlyContinue
    if (-not $TailscaleCmd) {
        Write-Host "  [WARN] 'tailscale' command not found in PATH. Public bridge skipped." -ForegroundColor Yellow
    } else {
        $prevPref = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            & tailscale funnel reset 2>$null | Out-Null
            & tailscale funnel --bg 8000
            if ($LASTEXITCODE -eq 0) {
                & tailscale funnel status
            } else {
                Write-Host "  [WARN] Tailscale Funnel could not start (exit $LASTEXITCODE)." -ForegroundColor Yellow
            }
        } finally {
            $ErrorActionPreference = $prevPref
        }
    }
} else {
    Write-Host ""
    Write-Host "[3/4] Local-only mode selected — skipping external internet tunnel." -ForegroundColor Gray
}

if ($WithMobile -and (Test-Path (Join-Path $MobileDir "package.json"))) {
    Write-Host "  Launching Expo Mobile Dev Server..." -ForegroundColor Cyan
    Start-Process powershell -ArgumentList @(
        "-NoExit",
        "-Command",
        "`$Host.UI.RawUI.WindowTitle = 'AttendSure Mobile (Expo)'; Set-Location '$MobileDir'; npx expo start"
    )
}

# 5. Live Health Checks
Write-Host ""
Write-Host "[4/4] Running live health verification..." -ForegroundColor Cyan

$LanDbCheck = if ($LanIp -ne "127.0.0.1") {
    Test-EndpointReady -Url $LanHealthUrl -MaxAttempts 3 -DelaySeconds 1
} else {
    $LocalDbCheck
}

$RemoteCheck = $null
if ($ActiveRemoteOrigin) {
    $RemoteCheck = Test-EndpointReady -Url "$ActiveRemoteOrigin/api/v1/health/db/" -MaxAttempts 8 -DelaySeconds 2
}

Write-Host ""
Write-Host "==================== LIVE ACCESS SUMMARY ====================" -ForegroundColor Cyan

if ($LocalDbCheck.Ok) {
    Write-Host "  [OK] Local API & DB       : $LocalHealthUrl (HTTP $($LocalDbCheck.StatusCode))" -ForegroundColor Green
} else {
    Write-Host "  [FAIL] Local API & DB     : $LocalHealthUrl - $($LocalDbCheck.Error)" -ForegroundColor Red
}

if ($LanDbCheck.Ok) {
    Write-Host "  [OK] School Wi-Fi API     : http://${LanIp}:8000 (HTTP $($LanDbCheck.StatusCode))" -ForegroundColor Green
} else {
    Write-Host "  [WARN] School Wi-Fi API   : http://${LanIp}:8000 - Check Windows Firewall rule for TCP 8000" -ForegroundColor Yellow
}

if ($WebCheck.Ok) {
    Write-Host "  [OK] Local Web Portal     : $LocalWebUrl (HTTP $($WebCheck.StatusCode))" -ForegroundColor Green
} else {
    Write-Host "  [FAIL] Local Web Portal   : $LocalWebUrl - $($WebCheck.Error)" -ForegroundColor Red
}

if ($Mode -eq "local") {
    Write-Host "  [INFO] Remote Tunnel      : Disabled (-Mode local)" -ForegroundColor Gray
} elseif ($ActiveRemoteOrigin -and $RemoteCheck -and $RemoteCheck.Ok) {
    Write-Host "  [OK] Remote Cloudflare    : $ActiveRemoteOrigin (HTTP $($RemoteCheck.StatusCode))" -ForegroundColor Green
} elseif ($ActiveRemoteOrigin) {
    Write-Host "  [WARN] Remote Tunnel      : $ActiveRemoteOrigin - $($RemoteCheck.Error)" -ForegroundColor Yellow
} elseif ($Mode -eq "cloudflare" -and ($ResolvedTunnelToken -or $TunnelConfigPath)) {
    Write-Host "  [OK] Named Tunnel Active  : Check the Cloudflare Tunnel window for your public domain." -ForegroundColor Green
} else {
    Write-Host "  [WARN] Remote Tunnel      : Check the Cloudflare Tunnel window for status." -ForegroundColor Yellow
}

Write-Host "=============================================================" -ForegroundColor Cyan
Write-Host "  Local PC Web       : $LocalWebUrl" -ForegroundColor White
Write-Host "  School Wi-Fi Web   : http://${LanIp}/ (or http://${LanIp}:5173/)" -ForegroundColor White
Write-Host "  School Wi-Fi Mobile: http://${LanIp}:8000" -ForegroundColor White
if ($ActiveRemoteOrigin) {
    Write-Host "  Remote Web & Mobile: $ActiveRemoteOrigin" -ForegroundColor Green
}
Write-Host ""
