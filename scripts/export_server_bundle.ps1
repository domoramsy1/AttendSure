# AttendSure: Geofencing System for Attendance and Loafing Monitoring
# Host PC Handover Bundle Exporter (Database + Media + Live .env + Tunnel Token)
# File: D:\AttendSure\scripts\export_server_bundle.ps1
#
# Run this on the CURRENT server PC to package all live data privately for handover
# to a remote teammate's 24/7 server PC.
#
# Examples:
#   # Recommended full cutover (stops Cloudflared + backend first so zero writes are lost):
#   .\scripts\export_server_bundle.ps1 -StopLiveTraffic
#
#   # Export a snapshot without stopping current services (for rehearsal/testing):
#   .\scripts\export_server_bundle.ps1
#
#   # Export to a custom external directory:
#   .\scripts\export_server_bundle.ps1 -OutputDir "E:\AttendSure_Server_Handover" -StopLiveTraffic

[CmdletBinding()]
param(
    [string]$OutputDir = "",
    [string]$PgBinDir = "",
    [switch]$StopLiveTraffic,
    [switch]$SkipMedia,
    [switch]$ExcludeTunnelToken
)

$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$BackendDir = Join-Path $RootDir "backend"
$EnvFile = Join-Path $BackendDir ".env"
$MediaDir = Join-Path $BackendDir "media"
$ManageScript = Join-Path $PSScriptRoot "manage_backend_service.ps1"

if (-not $OutputDir) {
    $ParentDir = Split-Path -Parent $RootDir
    if (-not $ParentDir) { $ParentDir = "C:\" }
    $OutputDir = Join-Path $ParentDir "AttendSure_Server_Handover"
}

$ResolvedOut = [System.IO.Path]::GetFullPath($OutputDir)
$ResolvedRoot = [System.IO.Path]::GetFullPath($RootDir).TrimEnd("\") + "\"
if ($ResolvedOut.TrimEnd("\") -eq $ResolvedRoot.TrimEnd("\") -or $ResolvedOut.StartsWith($ResolvedRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "OutputDir '$ResolvedOut' must be OUTSIDE the Git repository ('$RootDir') so private data and secrets are never committed to Git."
}

function Read-DotEnvMap {
    param([string]$Path)
    $map = @{}
    if (-not (Test-Path $Path)) {
        return $map
    }
    foreach ($rawLine in (Get-Content -Path $Path -Encoding UTF8)) {
        $line = $rawLine.Trim()
        if (-not $line -or $line.StartsWith("#")) { continue }
        $idx = $line.IndexOf("=")
        if ($idx -lt 1) { continue }
        $key = $line.Substring(0, $idx).Trim()
        $val = $line.Substring($idx + 1).Trim()
        if (
            ($val.StartsWith('"') -and $val.EndsWith('"') -and $val.Length -ge 2) -or
            ($val.StartsWith("'") -and $val.EndsWith("'") -and $val.Length -ge 2)
        ) {
            $val = $val.Substring(1, $val.Length - 2)
        }
        $map[$key] = $val
    }
    return $map
}

function Find-PgTool {
    param(
        [string]$ToolName,
        [string]$ExplicitBinDir
    )
    if ($ExplicitBinDir) {
        $explicitPath = Join-Path $ExplicitBinDir $ToolName
        if (Test-Path $explicitPath) { return $explicitPath }
    }
    $cmd = Get-Command $ToolName -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) {
        return $cmd.Source
    }
    $candidates = New-Object System.Collections.Generic.List[string]
    foreach ($fp in @(
        "D:\Apps_installed\bin\$ToolName",
        "C:\PostgreSQL\bin\$ToolName"
    )) {
        if (Test-Path $fp) { $candidates.Add($fp) }
    }
    foreach ($pattern in @(
        "C:\Program Files\PostgreSQL\*\bin\$ToolName",
        "D:\Program Files\PostgreSQL\*\bin\$ToolName",
        "D:\PostgreSQL\*\bin\$ToolName"
    )) {
        $found = Get-ChildItem -Path $pattern -ErrorAction SilentlyContinue | Sort-Object FullName -Descending
        foreach ($item in $found) {
            $candidates.Add($item.FullName)
        }
    }
    if ($candidates.Count -gt 0) {
        return $candidates[0]
    }
    return $null
}

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)

Write-Host ""
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "  AttendSure: Geofencing System for Attendance and Loafing Monitoring" -ForegroundColor Cyan
Write-Host "  Host PC Full Server Handover Bundle Exporter" -ForegroundColor Cyan
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "  Source Repo : $RootDir" -ForegroundColor Gray
Write-Host "  Output Dir  : $ResolvedOut" -ForegroundColor Gray
Write-Host ""

if (-not (Test-Path $EnvFile)) {
    throw "Could not find $EnvFile. Make sure backend\.env exists on this host PC."
}

# Step 1: Optionally freeze live traffic so no writes happen during cutover
$cfService = Get-Service -Name "Cloudflared" -ErrorAction SilentlyContinue
if ($StopLiveTraffic) {
    Write-Host "[1/6] Stopping live public traffic for a clean cutover..." -ForegroundColor Cyan
    if (-not $isAdmin) {
        Write-Warning "Not running as Administrator: stopping/disabling the Cloudflared Windows Service requires an elevated PowerShell window."
    }
    if ($cfService) {
        if ($cfService.Status -eq "Running") {
            Stop-Service -Name "Cloudflared" -Force
            Write-Host "  [OK] Stopped Cloudflared Windows Service." -ForegroundColor Green
        }
        Set-Service -Name "Cloudflared" -StartupType Disabled
        Write-Host "  [OK] Disabled Cloudflared auto-start on this PC (prevents split-brain traffic)." -ForegroundColor Green
    } else {
        Write-Host "  [INFO] No Cloudflared Windows Service installed on this PC." -ForegroundColor Gray
    }
    if (Test-Path $ManageScript) {
        & $ManageScript -Action stop
    }
} else {
    Write-Host "[1/6] Live traffic check..." -ForegroundColor Cyan
    if ($cfService -and $cfService.Status -eq "Running") {
        Write-Warning "Cloudflared is STILL RUNNING on this PC. For final production handover, re-run as Administrator with -StopLiveTraffic so no scans happen after the backup and both PCs never run the same tunnel at once."
    } else {
        Write-Host "  [OK] Cloudflared service is not running." -ForegroundColor Green
    }
}

# Prepare clean output directory
if (Test-Path $ResolvedOut) {
    Remove-Item -Path $ResolvedOut -Recurse -Force
}
New-Item -ItemType Directory -Path $ResolvedOut -Force | Out-Null

# Step 2: Export 100% of live PostgreSQL database
Write-Host "[2/6] Exporting live PostgreSQL database..." -ForegroundColor Cyan
$envMap = Read-DotEnvMap -Path $EnvFile
$dbEngine = if ($envMap.ContainsKey("DB_ENGINE")) { $envMap["DB_ENGINE"].ToLowerInvariant() } else { "postgresql" }
$dbName = if ($envMap.ContainsKey("DB_NAME") -and $envMap["DB_NAME"]) { $envMap["DB_NAME"] } else { "attendsure_v3_db" }
$dbUser = if ($envMap.ContainsKey("DB_USER") -and $envMap["DB_USER"]) { $envMap["DB_USER"] } else { "attendsure_admin" }
$dbPass = if ($envMap.ContainsKey("DB_PASSWORD")) { $envMap["DB_PASSWORD"] } else { "" }
$dbHost = if ($envMap.ContainsKey("DB_HOST") -and $envMap["DB_HOST"]) { $envMap["DB_HOST"] } else { "127.0.0.1" }
$dbPort = if ($envMap.ContainsKey("DB_PORT") -and $envMap["DB_PORT"]) { $envMap["DB_PORT"] } else { "5432" }

if ($dbEngine -notlike "*postgres*") {
    throw "Expected PostgreSQL in backend\.env (DB_ENGINE=postgresql), but found '$dbEngine'."
}

$pgDumpExe = Find-PgTool -ToolName "pg_dump.exe" -ExplicitBinDir $PgBinDir
if (-not $pgDumpExe) {
    throw "Could not locate pg_dump.exe. Pass -PgBinDir (for example: -PgBinDir 'D:\Apps_installed\bin')."
}

$pgVersionRaw = (& $pgDumpExe --version 2>&1 | Out-String).Trim()
$sqlFile = Join-Path $ResolvedOut "attendsure_live_db.sql"

$prevPgPass = $env:PGPASSWORD
try {
    $env:PGPASSWORD = $dbPass
    & $pgDumpExe -h $dbHost -p $dbPort -U $dbUser -d $dbName --format=plain --no-owner --no-privileges --encoding=UTF8 -f $sqlFile
    if ($LASTEXITCODE -ne 0) {
        throw "pg_dump failed with exit code $LASTEXITCODE. Verify PostgreSQL is running and backend\.env credentials are valid."
    }
} finally {
    if ($null -eq $prevPgPass) {
        Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    } else {
        $env:PGPASSWORD = $prevPgPass
    }
}

$sqlItem = Get-Item $sqlFile
if ($sqlItem.Length -lt 1024) {
    throw "Database dump file looks empty ($($sqlItem.Length) bytes). Aborting."
}
$sqlHash = (Get-FileHash -Path $sqlFile -Algorithm SHA256).Hash
$sqlMb = [math]::Round($sqlItem.Length / 1MB, 2)
Write-Host "  [OK] Exported PostgreSQL database '$dbName' -> attendsure_live_db.sql ($sqlMb MB)" -ForegroundColor Green
Write-Host "       Tool version: $pgVersionRaw" -ForegroundColor Gray

# Step 3: Archive all media files
Write-Host "[3/6] Archiving uploaded media files (backend\media\)..." -ForegroundColor Cyan
$mediaZip = Join-Path $ResolvedOut "attendsure_media.zip"
$mediaCount = 0
$mediaHash = ""
$mediaMb = 0

if ($SkipMedia) {
    Write-Host "  [SKIP] Skipped media export (-SkipMedia specified)." -ForegroundColor Yellow
} elseif (-not (Test-Path $MediaDir)) {
    Write-Warning "Media directory not found at $MediaDir. Skipping media archive."
} else {
    $mediaFiles = @(Get-ChildItem -Path $MediaDir -Recurse -File -ErrorAction SilentlyContinue)
    $mediaCount = $mediaFiles.Count
    if ($mediaCount -gt 0) {
        $mediaChildren = @(Get-ChildItem -Path $MediaDir -Force)
        Compress-Archive -Path ($mediaChildren | ForEach-Object { $_.FullName }) -DestinationPath $mediaZip -Force
        $mediaHash = (Get-FileHash -Path $mediaZip -Algorithm SHA256).Hash
        $mediaMb = [math]::Round((Get-Item $mediaZip).Length / 1MB, 2)
        Write-Host "  [OK] Packaged $mediaCount media files -> attendsure_media.zip ($mediaMb MB)" -ForegroundColor Green
    } else {
        Write-Host "  [INFO] backend\media\ has 0 files. Skipping zip." -ForegroundColor Gray
    }
}

# Step 4: Copy live backend/.env (keeps exact SECRET_KEY so printed QR IDs stay valid)
Write-Host "[4/6] Copying backend\.env (preserves SECRET_KEY for student QR cards & logins)..." -ForegroundColor Cyan
$destEnv = Join-Path $ResolvedOut "backend.env"
Copy-Item -Path $EnvFile -Destination $destEnv -Force
$envHash = (Get-FileHash -Path $destEnv -Algorithm SHA256).Hash
Write-Host "  [OK] Saved backend.env (secret values hidden from console)." -ForegroundColor Green

# Step 5: Capture Cloudflare Tunnel Token (if available and not excluded)
Write-Host "[5/6] Checking Cloudflare Tunnel token..." -ForegroundColor Cyan
$tokenCaptured = $false
$tokenDest = Join-Path $ResolvedOut "cloudflare_tunnel_token.txt"

if (-not $ExcludeTunnelToken) {
    $tokenValue = ""
    $systemTokenPath = "C:\ProgramData\cloudflared\token"
    if (Test-Path $systemTokenPath) {
        try {
            $tokenValue = (Get-Content -Path $systemTokenPath -Raw -ErrorAction Stop).Trim()
        } catch {
            Write-Warning "Found $systemTokenPath but could not read it (run PowerShell as Administrator to include it automatically)."
        }
    }
    if (-not $tokenValue -and $envMap.ContainsKey("CLOUDFLARE_TUNNEL_TOKEN") -and $envMap["CLOUDFLARE_TUNNEL_TOKEN"]) {
        $tokenValue = $envMap["CLOUDFLARE_TUNNEL_TOKEN"].Trim()
    }
    if ($tokenValue) {
        Set-Content -Path $tokenDest -Value $tokenValue -NoNewline -Encoding ASCII
        $tokenCaptured = $true
        Write-Host "  [OK] Saved cloudflare_tunnel_token.txt (token value hidden from console)." -ForegroundColor Green
    } else {
        Write-Host "  [INFO] Tunnel token not auto-detected. Copy it from Cloudflare Zero Trust Dashboard -> Networks -> Tunnels -> Configure." -ForegroundColor Yellow
    }
} else {
    Write-Host "  [SKIP] Excluded tunnel token (-ExcludeTunnelToken specified)." -ForegroundColor Yellow
}

# Step 6: Write manifest & private handover instructions
Write-Host "[6/6] Writing manifest and handover README..." -ForegroundColor Cyan
$appVersion = "1.0.0"
$versionFile = Join-Path $RootDir "VERSION"
if (Test-Path $versionFile) {
    $appVersion = (Get-Content -Path $versionFile -Raw).Trim()
}

$gitCommit = ""
try {
    $gitCommit = (& git -C $RootDir rev-parse --short HEAD 2>$null | Out-String).Trim()
} catch {
    $gitCommit = ""
}

$manifest = [ordered]@{
    system_name           = "AttendSure: Geofencing System for Attendance and Loafing Monitoring"
    app_version           = $appVersion
    git_commit            = $gitCommit
    exported_at_local     = (Get-Date -Format "yyyy-MM-dd hh:mm:ss tt")
    pg_dump_version       = $pgVersionRaw
    database_name         = $dbName
    database_user         = $dbUser
    sql_file              = "attendsure_live_db.sql"
    sql_size_mb           = $sqlMb
    sql_sha256            = $sqlHash
    media_zip             = if ($mediaCount -gt 0) { "attendsure_media.zip" } else { "" }
    media_file_count      = $mediaCount
    media_zip_size_mb     = $mediaMb
    media_sha256          = $mediaHash
    env_file              = "backend.env"
    env_sha256            = $envHash
    tunnel_token_included = $tokenCaptured
}
$manifestPath = Join-Path $ResolvedOut "BUNDLE_MANIFEST.json"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4), $utf8NoBom)

$readmeText = @"
========================================================================
AttendSure: Geofencing System for Attendance and Loafing Monitoring
PRIVATE SERVER HANDOVER BUNDLE (DO NOT UPLOAD TO GITHUB)
========================================================================
Exported At     : $($manifest.exported_at_local)
App Version     : $appVersion (Git: $gitCommit)
PostgreSQL Tool : $pgVersionRaw

CONTENTS
  1. attendsure_live_db.sql       - Full live PostgreSQL database dump ($sqlMb MB)
  2. attendsure_media.zip         - All $mediaCount uploaded photos, logos & proof files ($mediaMb MB)
  3. backend.env                  - Live server settings & SECRET_KEY (keeps QR IDs valid)
  4. cloudflare_tunnel_token.txt  - $(if ($tokenCaptured) { "Included (Cloudflare Named Tunnel token)" } else { "NOT included - copy from Cloudflare Zero Trust dashboard" })
  5. BUNDLE_MANIFEST.json         - SHA-256 integrity checksums (no secrets)

HOST PC - BEFORE SENDING THIS FOLDER
  1. Compress this entire folder with 7-Zip using AES-256 encryption and a strong password.
  2. Send the encrypted archive and its password through TWO separate private channels.
  3. Make sure Cloudflared is STOPPED & DISABLED on the old PC before the teammate turns it on.

TEAMMATE PC - ONE-COMMAND 24/7 RESTORE (Administrator PowerShell)
  1. Install Python 3.12+, Node.js 20+, Git, PostgreSQL 18, Nginx (C:\nginx), and cloudflared.
  2. Clone repo:
       cd D:\
       git clone https://github.com/domoramsy1/AttendSure.git
       cd D:\AttendSure
  3. Extract this encrypted bundle to a folder outside the repo (e.g. C:\Temp\AttendSure_Server_Handover).
  4. Run the automated 24/7 setup script as Administrator:
       .\scripts\setup_24x7_server.ps1 -BundleDir "C:\Temp\AttendSure_Server_Handover"
  5. After verifying https://attendsure.app works, DELETE the extracted handover folder.

For full Cloudflare Web Dashboard & 24/7 Wi-Fi instructions, read:
  D:\AttendSure\SERVER_HANDOVER_24x7_GUIDE.md
========================================================================
"@
Set-Content -Path (Join-Path $ResolvedOut "HANDOVER_INSTRUCTIONS.txt") -Value $readmeText -Encoding UTF8

Write-Host ""
Write-Host "===================== HANDOVER BUNDLE READY =====================" -ForegroundColor Green
Write-Host "  Folder      : $ResolvedOut" -ForegroundColor White
Write-Host "  Database    : attendsure_live_db.sql ($sqlMb MB)" -ForegroundColor White
Write-Host "  Media       : attendsure_media.zip ($mediaCount files, $mediaMb MB)" -ForegroundColor White
Write-Host "  Live .env   : backend.env" -ForegroundColor White
Write-Host "  Tunnel Token: $(if ($tokenCaptured) { 'Included (cloudflare_tunnel_token.txt)' } else { 'Not included (get from Cloudflare dashboard)' })" -ForegroundColor White
Write-Host "=================================================================" -ForegroundColor Green
Write-Host ""
Write-Host "NEXT STEP (SECURITY):" -ForegroundColor Yellow
Write-Host "  1. Right-click '$ResolvedOut' -> 7-Zip -> Add to archive -> set a STRONG password (AES-256)." -ForegroundColor Yellow
Write-Host "  2. Share the encrypted archive privately and send the password in a separate message." -ForegroundColor Yellow
Write-Host "  3. Delete the unencrypted folder and cloud link once your teammate confirms https://attendsure.app is live." -ForegroundColor Yellow
Write-Host ""
