# AttendSure: Geofencing System for Attendance and Loafing Monitoring
# Cloudflare Tunnel Launcher (Quick Tunnel & Named Tunnel) + Local LAN Summary
# File: D:\AttendSure\scripts\start_cloudflare_tunnel.ps1

[CmdletBinding()]
param(
    [string]$TargetUrl = "",
    [switch]$ApiOnly,
    [string]$Token = "",
    [string]$ConfigPath = "",
    [string]$PublicUrl = "",
    [switch]$SyncMobileEnv,
    [switch]$Background
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
$LogsDir = Join-Path $ProjectRoot "backend\logs"
if (-not (Test-Path $LogsDir)) {
    New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null
}

$UrlFile = Join-Path $LogsDir "cloudflare_tunnel_url.txt"
$ErrLogFile = Join-Path $LogsDir "cloudflare_tunnel.err.log"
$OutLogFile = Join-Path $LogsDir "cloudflare_tunnel.out.log"

function Find-CloudflaredExe {
    $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) {
        return $cmd.Source
    }
    $candidates = @(
        "C:\Program Files (x86)\cloudflared\cloudflared.exe",
        "C:\Program Files\cloudflared\cloudflared.exe",
        (Join-Path $env:LOCALAPPDATA "cloudflared\cloudflared.exe")
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path $candidate)) {
            return $candidate
        }
    }
    return $null
}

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

function Test-LocalPortListening {
    param([int]$Port)
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $iar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
        $connected = $iar.AsyncWaitHandle.WaitOne(350, $false)
        if ($connected) {
            $client.EndConnect($iar)
            $client.Close()
            return $true
        }
        $client.Close()
    } catch {
        # Port not open
    }
    return $false
}

function Read-SharedFileText {
    param([string]$FilePath)
    if (-not (Test-Path $FilePath)) { return "" }
    $fs = $null
    $sr = $null
    try {
        $fs = [System.IO.File]::Open(
            $FilePath,
            [System.IO.FileMode]::Open,
            [System.IO.FileAccess]::Read,
            [System.IO.FileShare]::ReadWrite
        )
        $sr = New-Object System.IO.StreamReader($fs)
        return $sr.ReadToEnd()
    } catch {
        return ""
    } finally {
        if ($sr) { $sr.Dispose() }
        if ($fs) { $fs.Dispose() }
    }
}

function Sync-MobileEnvFile {
    param(
        [string]$RemoteUrl,
        [string]$LanIp
    )
    $mobileEnvPath = Join-Path $ProjectRoot "mobile\.env"
    $localApiUrl = "http://${LanIp}:8000"
    $lines = @()
    if (Test-Path $mobileEnvPath) {
        $lines = Get-Content -Path $mobileEnvPath -ErrorAction SilentlyContinue
    }

    $updatedRemote = $false
    $updatedLocal = $false
    $newLines = New-Object System.Collections.Generic.List[string]
    foreach ($line in $lines) {
        if ($line -match "^\s*EXPO_PUBLIC_API_BASE_URL=") {
            $newLines.Add("EXPO_PUBLIC_API_BASE_URL=$RemoteUrl")
            $updatedRemote = $true
        } elseif ($line -match "^\s*EXPO_PUBLIC_LOCAL_API_URL=") {
            $newLines.Add("EXPO_PUBLIC_LOCAL_API_URL=$localApiUrl")
            $updatedLocal = $true
        } else {
            $newLines.Add($line)
        }
    }
    if (-not $updatedRemote) {
        $newLines.Add("EXPO_PUBLIC_API_BASE_URL=$RemoteUrl")
    }
    if (-not $updatedLocal) {
        $newLines.Add("EXPO_PUBLIC_LOCAL_API_URL=$localApiUrl")
    }
    Set-Content -Path $mobileEnvPath -Value $newLines -Encoding UTF8
    Write-Host "  [SYNC] Updated mobile\.env with Remote ($RemoteUrl) and Local ($localApiUrl)" -ForegroundColor Green
}

function Sync-EndpointsJson {
    param(
        [string]$RemoteUrl,
        [string]$LanIp,
        [string]$ProdDomain = "https://attendsure.app"
    )
    try {
        $endpointsPath = Join-Path $ProjectRoot "endpoints.json"
        $lanList = @("http://127.0.0.1:8000", "http://localhost:8000")
        if ($LanIp -and $LanIp -ne "127.0.0.1") {
            $lanList = @("http://${LanIp}:8000") + $lanList
        }
        $payload = [ordered]@{
            active_tunnel_url = $RemoteUrl
            lan_servers       = $lanList
            production_domain = $ProdDomain
            tunnel_provider   = "cloudflare"
        }
        $payload | ConvertTo-Json -Depth 3 | Set-Content -Path $endpointsPath -Encoding UTF8
    } catch {
        # Non-fatal
    }
}

$CloudflaredExe = Find-CloudflaredExe
if (-not $CloudflaredExe) {
    Write-Host "[ERROR] cloudflared was not found on this PC." -ForegroundColor Red
    Write-Host "Install it with: winget install --id Cloudflare.cloudflared" -ForegroundColor Yellow
    exit 1
}

$LanIp = Get-PrimaryLanIp
$ResolvedToken = $Token
if (-not $ResolvedToken -and $env:CLOUDFLARE_TUNNEL_TOKEN) {
    $ResolvedToken = $env:CLOUDFLARE_TUNNEL_TOKEN.Trim()
}

# Remove stale tunnel URL marker before launch
if (Test-Path $UrlFile) { Remove-Item -Path $UrlFile -Force -ErrorAction SilentlyContinue }
if (Test-Path $ErrLogFile) { Remove-Item -Path $ErrLogFile -Force -ErrorAction SilentlyContinue }
if (Test-Path $OutLogFile) { Remove-Item -Path $OutLogFile -Force -ErrorAction SilentlyContinue }

Write-Host ""
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "  AttendSure: Geofencing System for Attendance and Loafing Monitoring" -ForegroundColor Cyan
Write-Host "  Cloudflare Tunnel + Local Network Access Bridge" -ForegroundColor Cyan
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "  cloudflared : $CloudflaredExe" -ForegroundColor Gray

# Mode A: Permanent Named Tunnel via Dashboard Token
if ($ResolvedToken) {
    Write-Host "  Tunnel Mode : Permanent Named Tunnel (Cloudflare Token)" -ForegroundColor Green
    if ($PublicUrl) {
        $cleanPub = $PublicUrl.TrimEnd("/")
        Set-Content -Path $UrlFile -Value $cleanPub -Encoding ASCII
        Sync-EndpointsJson -RemoteUrl $cleanPub -LanIp $LanIp -ProdDomain $cleanPub
        if ($SyncMobileEnv) {
            Sync-MobileEnvFile -RemoteUrl $cleanPub -LanIp $LanIp
        }
    }
    $cfArgs = @("tunnel", "--no-autoupdate", "run", "--token", $ResolvedToken)
    if ($Background) {
        Start-Process -FilePath $CloudflaredExe -ArgumentList $cfArgs -WindowStyle Minimized | Out-Null
        Write-Host "  [OK] Named Cloudflare Tunnel started in background." -ForegroundColor Green
        exit 0
    }
    Write-Host "  Press Ctrl+C to stop the tunnel." -ForegroundColor Yellow
    & $CloudflaredExe @cfArgs
    exit $LASTEXITCODE
}

# Mode B: Locally Managed Named Tunnel via config.yml
if ($ConfigPath) {
    if (-not (Test-Path $ConfigPath)) {
        Write-Host "[ERROR] Tunnel config file not found: $ConfigPath" -ForegroundColor Red
        exit 1
    }
    Write-Host "  Tunnel Mode : Permanent Named Tunnel ($ConfigPath)" -ForegroundColor Green
    if ($PublicUrl) {
        $cleanPub = $PublicUrl.TrimEnd("/")
        Set-Content -Path $UrlFile -Value $cleanPub -Encoding ASCII
        Sync-EndpointsJson -RemoteUrl $cleanPub -LanIp $LanIp -ProdDomain $cleanPub
        if ($SyncMobileEnv) {
            Sync-MobileEnvFile -RemoteUrl $cleanPub -LanIp $LanIp
        }
    }
    $cfArgs = @("tunnel", "--no-autoupdate", "--config", $ConfigPath, "run")
    if ($Background) {
        Start-Process -FilePath $CloudflaredExe -ArgumentList $cfArgs -WindowStyle Minimized | Out-Null
        Write-Host "  [OK] Named Cloudflare Tunnel started in background." -ForegroundColor Green
        exit 0
    }
    Write-Host "  Press Ctrl+C to stop the tunnel." -ForegroundColor Yellow
    & $CloudflaredExe @cfArgs
    exit $LASTEXITCODE
}

# Mode C: Zero-Account Cloudflare Quick Tunnel (Unified Web + API + Media)
if (-not $TargetUrl) {
    if ($ApiOnly) {
        $TargetUrl = "http://127.0.0.1:8000"
    } elseif (Test-LocalPortListening -Port 80) {
        $TargetUrl = "http://127.0.0.1:80"
    } elseif (Test-LocalPortListening -Port 5173) {
        $TargetUrl = "http://127.0.0.1:5173"
    } elseif (Test-LocalPortListening -Port 4173) {
        $TargetUrl = "http://127.0.0.1:4173"
    } else {
        $TargetUrl = "http://127.0.0.1:8000"
    }
}

Write-Host "  Tunnel Mode : Cloudflare Quick Tunnel (Zero-Account HTTPS)" -ForegroundColor Green
Write-Host "  Local Target: $TargetUrl" -ForegroundColor Gray
if ($TargetUrl -match ":8000/?$") {
    Write-Host "  Scope       : Django API & Media (start Web Portal on port 80/5173 for unified Web+API tunnel)" -ForegroundColor Yellow
} else {
    Write-Host "  Scope       : Unified Web Portal + /api/v1/ + /media/ over one HTTPS URL" -ForegroundColor Green
}

$cfArgs = @("tunnel", "--no-autoupdate", "--url", $TargetUrl)
$proc = Start-Process -FilePath $CloudflaredExe `
    -ArgumentList $cfArgs `
    -NoNewWindow `
    -PassThru `
    -RedirectStandardError $ErrLogFile `
    -RedirectStandardOutput $OutLogFile

$detectedUrl = $null
for ($attempt = 1; $attempt -le 50; $attempt++) {
    if ($proc.HasExited) {
        break
    }
    Start-Sleep -Milliseconds 500
    $logText = (Read-SharedFileText -FilePath $ErrLogFile) + "`n" + (Read-SharedFileText -FilePath $OutLogFile)
    if ($logText -match "https://[a-z0-9-]+\.trycloudflare\.com") {
        $detectedUrl = $Matches[0]
        break
    }
}

if (-not $detectedUrl) {
    Write-Host ""
    Write-Host "[ERROR] Cloudflare Quick Tunnel did not return a public URL within 25 seconds." -ForegroundColor Red
    $errPreview = Read-SharedFileText -FilePath $ErrLogFile
    if ($errPreview) {
        Write-Host $errPreview -ForegroundColor DarkGray
    }
    if (-not $proc.HasExited) {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    }
    exit 1
}

Set-Content -Path $UrlFile -Value $detectedUrl -Encoding ASCII
Sync-EndpointsJson -RemoteUrl $detectedUrl -LanIp $LanIp

if ($SyncMobileEnv) {
    Sync-MobileEnvFile -RemoteUrl $detectedUrl -LanIp $LanIp
}

# Verify health through the public Cloudflare HTTPS URL
$remoteHealthUrl = "$detectedUrl/api/v1/health/db/"
$remoteHealthy = $false
$remoteStatus = 0
for ($i = 1; $i -le 6; $i++) {
    try {
        $resp = Invoke-WebRequest -Uri $remoteHealthUrl -UseBasicParsing -TimeoutSec 6 -ErrorAction Stop
        $remoteStatus = [int]$resp.StatusCode
        if ($remoteStatus -ge 200 -and $remoteStatus -lt 400) {
            $remoteHealthy = $true
            break
        }
    } catch {
        Start-Sleep -Seconds 2
    }
}

Write-Host ""
Write-Host "================ ATTENDSURE ACCESS ADDRESSES ================" -ForegroundColor Cyan
Write-Host "  Remote Web & Mobile (Cloudflare HTTPS) : $detectedUrl" -ForegroundColor Green
if ($remoteHealthy) {
    Write-Host "  Remote Health Check                    : OK (HTTP $remoteStatus)" -ForegroundColor Green
} else {
    Write-Host "  Remote Health Check                    : Waiting for backend on port 8000 ($remoteHealthUrl)" -ForegroundColor Yellow
}
Write-Host "  Local School Wi-Fi Web (LAN)           : http://${LanIp}/ (or http://${LanIp}:5173/)" -ForegroundColor White
Write-Host "  Local School Wi-Fi API (LAN)           : http://${LanIp}:8000" -ForegroundColor White
Write-Host "  Local This PC                          : http://macasandig.attendsure.com.ph/" -ForegroundColor White
Write-Host "  Saved Tunnel URL File                  : $UrlFile" -ForegroundColor Gray
Write-Host "=============================================================" -ForegroundColor Cyan
Write-Host ""

if ($Background) {
    Write-Host "  Cloudflare Quick Tunnel is running in the background (PID $($proc.Id))." -ForegroundColor Gray
    Write-Host "  To stop it: Stop-Process -Id $($proc.Id)" -ForegroundColor Gray
    exit 0
}

Write-Host "  Tunnel is LIVE. Keep this window open for remote access. Press Ctrl+C to stop." -ForegroundColor Yellow
try {
    Wait-Process -Id $proc.Id
} finally {
    if (-not $proc.HasExited) {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    }
}
