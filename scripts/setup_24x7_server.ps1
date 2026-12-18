# AttendSure: Geofencing System for Attendance and Loafing Monitoring
# Teammate PC One-Command Restore & 24/7 Home Wi-Fi Production Server Setup (Windows)
# File: D:\AttendSure\scripts\setup_24x7_server.ps1
#
# Run in an ADMINISTRATOR PowerShell window after cloning the repository and extracting
# the private handover bundle outside the Git folder.
#
# Examples:
#   .\scripts\setup_24x7_server.ps1 -BundleDir "C:\Temp\AttendSure_Server_Handover"
#   .\scripts\setup_24x7_server.ps1 -BundleDir "C:\Temp\AttendSure_Server_Handover" -TunnelToken "<TOKEN>"
#   .\scripts\setup_24x7_server.ps1 -BundleDir "C:\Temp\AttendSure_Server_Handover" -ForceResetDb

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$BundleDir,
    [string]$NginxDir = "C:\nginx",
    [string]$PgBinDir = "",
    [string]$PostgresSuperuser = "postgres",
    [string]$DbPassword = "",
    [string]$TunnelToken = "",
    [string]$PublicUrl = "https://attendsure.app",
    [string]$BackupDir = "",
    [switch]$ForceResetDb,
    [switch]$SkipWebBuild,
    [switch]$SkipPowerSettings,
    [switch]$SkipDailyBackupTask,
    [switch]$SkipCloudflared
)

$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $isAdmin) {
    throw "Please run this script in an ADMINISTRATOR PowerShell window (right-click PowerShell -> 'Run as Administrator')."
}

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$BackendDir = Join-Path $RootDir "backend"
$WebDir = Join-Path $RootDir "web"
$MediaDir = Join-Path $BackendDir "media"
$EnvPath = Join-Path $BackendDir ".env"
$NginxTemplate = Join-Path $RootDir "deploy\nginx.conf"
$InstallBackendScript = Join-Path $PSScriptRoot "install_backend_autostart.ps1"
$BackupScript = Join-Path $PSScriptRoot "backup_database.ps1"

if (-not (Test-Path $BundleDir)) {
    throw "Bundle directory not found: $BundleDir"
}
$BundleDir = (Resolve-Path $BundleDir).Path

if (-not $BackupDir) {
    $ParentDir = Split-Path -Parent $RootDir
    if (-not $ParentDir) { $ParentDir = "C:\" }
    $BackupDir = Join-Path $ParentDir "AttendSure_Backups"
}

$PublicUrl = $PublicUrl.TrimEnd("/")

function Read-DotEnvLines {
    param([string]$Path)
    if (-not (Test-Path $Path)) { return @() }
    return @(Get-Content -Path $Path -Encoding UTF8)
}

function Parse-DotEnvMap {
    param([string[]]$Lines)
    $map = @{}
    foreach ($rawLine in $Lines) {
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

function Set-DotEnvKeys {
    param(
        [string]$Path,
        [hashtable]$Updates
    )
    $lines = Read-DotEnvLines -Path $Path
    $seen = @{}
    $out = New-Object System.Collections.Generic.List[string]
    foreach ($line in $lines) {
        $trimmed = $line.Trim()
        if ($trimmed -and -not $trimmed.StartsWith("#") -and $trimmed.Contains("=")) {
            $key = $trimmed.Substring(0, $trimmed.IndexOf("=")).Trim()
            if ($Updates.ContainsKey($key)) {
                $out.Add("$key=$($Updates[$key])")
                $seen[$key] = $true
                continue
            }
        }
        $out.Add($line)
    }
    foreach ($key in $Updates.Keys) {
        if (-not $seen.ContainsKey($key)) {
            $out.Add("$key=$($Updates[$key])")
        }
    }
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, ($out -join "`r`n") + "`r`n", $utf8NoBom)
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

function Find-CloudflaredExe {
    $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) {
        return $cmd.Source
    }
    foreach ($candidate in @(
        "C:\Program Files (x86)\cloudflared\cloudflared.exe",
        "C:\Program Files\cloudflared\cloudflared.exe",
        (Join-Path $env:LOCALAPPDATA "cloudflared\cloudflared.exe")
    )) {
        if ($candidate -and (Test-Path $candidate)) {
            return $candidate
        }
    }
    return $null
}

function Convert-SecureStringToPlainText {
    param([System.Security.SecureString]$Secure)
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
    try {
        return [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    } finally {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

Write-Host ""
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "  AttendSure: Geofencing System for Attendance and Loafing Monitoring" -ForegroundColor Cyan
Write-Host "  24/7 Windows Production Server Restore & Auto-Start Installer" -ForegroundColor Cyan
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "  Repo Path  : $RootDir" -ForegroundColor Gray
Write-Host "  Bundle Dir : $BundleDir" -ForegroundColor Gray
Write-Host "  Nginx Dir  : $NginxDir" -ForegroundColor Gray
Write-Host "  Public URL : $PublicUrl" -ForegroundColor Gray
Write-Host ""

# ------------------------------------------------------------------
# [1/9] Verify bundle files, checksums, and installed tools
# ------------------------------------------------------------------
Write-Host "[1/9] Verifying handover bundle & installed prerequisites..." -ForegroundColor Cyan

$sqlFile = Join-Path $BundleDir "attendsure_live_db.sql"
$mediaZip = Join-Path $BundleDir "attendsure_media.zip"
$bundleEnvFile = Join-Path $BundleDir "backend.env"
$manifestPath = Join-Path $BundleDir "BUNDLE_MANIFEST.json"
$bundleTokenFile = Join-Path $BundleDir "cloudflare_tunnel_token.txt"

if (-not (Test-Path $sqlFile)) { throw "Missing database dump in bundle: $sqlFile" }
if (-not (Test-Path $bundleEnvFile)) { throw "Missing backend.env in bundle: $bundleEnvFile" }

if (Test-Path $manifestPath) {
    $manifest = Get-Content -Path $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($manifest.sql_sha256) {
        $actualSqlHash = (Get-FileHash -Path $sqlFile -Algorithm SHA256).Hash
        if ($actualSqlHash -ne $manifest.sql_sha256) {
            throw "SHA-256 mismatch on attendsure_live_db.sql! The bundle may be corrupted. Re-download and try again."
        }
        Write-Host "  [OK] Verified attendsure_live_db.sql checksum." -ForegroundColor Green
    }
    if ($manifest.media_sha256 -and (Test-Path $mediaZip)) {
        $actualMediaHash = (Get-FileHash -Path $mediaZip -Algorithm SHA256).Hash
        if ($actualMediaHash -ne $manifest.media_sha256) {
            throw "SHA-256 mismatch on attendsure_media.zip! The bundle may be corrupted. Re-download and try again."
        }
        Write-Host "  [OK] Verified attendsure_media.zip checksum." -ForegroundColor Green
    }
    if ($manifest.pg_dump_version) {
        Write-Host "  [INFO] Bundle was exported using: $($manifest.pg_dump_version)" -ForegroundColor Gray
    }
}

$pythonCmd = Get-Command python -ErrorAction SilentlyContinue
if (-not $pythonCmd) { throw "Python is not installed or not in PATH. Install Python 3.12+ and check 'Add python.exe to PATH'." }

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$npmCmd = Get-Command npm -ErrorAction SilentlyContinue
if (-not $SkipWebBuild -and (-not $nodeCmd -or -not $npmCmd)) {
    throw "Node.js / npm not found in PATH. Install Node.js 20 LTS+ first."
}

$psqlExe = Find-PgTool -ToolName "psql.exe" -ExplicitBinDir $PgBinDir
if (-not $psqlExe) {
    throw "PostgreSQL psql.exe was not found. Install PostgreSQL 18 (or pass -PgBinDir 'C:\Program Files\PostgreSQL\18\bin')."
}
$detectedPgBin = Split-Path -Parent $psqlExe
Write-Host "  [OK] PostgreSQL CLI : $psqlExe" -ForegroundColor Green

$nginxExe = Join-Path $NginxDir "nginx.exe"
if (-not (Test-Path $nginxExe)) {
    throw "Nginx was not found at $nginxExe. Download Nginx for Windows and extract it to $NginxDir (or pass -NginxDir)."
}
Write-Host "  [OK] Nginx Binary   : $nginxExe" -ForegroundColor Green

$cloudflaredExe = Find-CloudflaredExe
if (-not $SkipCloudflared -and -not $cloudflaredExe) {
    Write-Warning "cloudflared was not found. Install it with: winget install --id Cloudflare.cloudflared"
} elseif ($cloudflaredExe) {
    Write-Host "  [OK] Cloudflared    : $cloudflaredExe" -ForegroundColor Green
}

# ------------------------------------------------------------------
# [2/9] Restore backend/.env with 24/7 Windows production settings
# ------------------------------------------------------------------
Write-Host "[2/9] Restoring backend\.env (preserving SECRET_KEY)..." -ForegroundColor Cyan

if (Test-Path $EnvPath) {
    $existingHash = (Get-FileHash -Path $EnvPath -Algorithm SHA256).Hash
    $bundleHash = (Get-FileHash -Path $bundleEnvFile -Algorithm SHA256).Hash
    if ($existingHash -ne $bundleHash) {
        $envBackup = "$EnvPath.pre_restore_$(Get-Date -Format 'yyyyMMdd_HHmmss').bak"
        Copy-Item -Path $EnvPath -Destination $envBackup -Force
        Write-Host "  [INFO] Backed up existing .env to $envBackup" -ForegroundColor Gray
    }
}
Copy-Item -Path $bundleEnvFile -Destination $EnvPath -Force

$envMap = Parse-DotEnvMap -Lines (Read-DotEnvLines -Path $EnvPath)
$dbName = if ($envMap.ContainsKey("DB_NAME") -and $envMap["DB_NAME"]) { $envMap["DB_NAME"] } else { "attendsure_v3_db" }
$dbUser = if ($envMap.ContainsKey("DB_USER") -and $envMap["DB_USER"]) { $envMap["DB_USER"] } else { "attendsure_admin" }
$dbHost = if ($envMap.ContainsKey("DB_HOST") -and $envMap["DB_HOST"]) { $envMap["DB_HOST"] } else { "127.0.0.1" }
$dbPort = if ($envMap.ContainsKey("DB_PORT") -and $envMap["DB_PORT"]) { $envMap["DB_PORT"] } else { "5432" }

$resolvedDbPass = $DbPassword
if (-not $resolvedDbPass -and $envMap.ContainsKey("DB_PASSWORD")) {
    $resolvedDbPass = $envMap["DB_PASSWORD"]
}
if (-not $resolvedDbPass -or $resolvedDbPass -like "replace-with-*") {
    $secDb = Read-Host -Prompt "Enter password to set for PostgreSQL user '$dbUser'" -AsSecureString
    $resolvedDbPass = Convert-SecureStringToPlainText -Secure $secDb
}
if (-not $resolvedDbPass) {
    throw "A non-empty PostgreSQL password is required for '$dbUser'."
}

$envUpdates = @{
    "DEBUG"                      = "False"
    "DB_ENGINE"                  = "postgresql"
    "DB_NAME"                    = $dbName
    "DB_USER"                    = $dbUser
    "DB_PASSWORD"                = $resolvedDbPass
    "DB_HOST"                    = $dbHost
    "DB_PORT"                    = $dbPort
    "TRUST_CLOUDFLARE_HEADERS"   = "True"
    "USE_NGINX_X_ACCEL_REDIRECT" = "True"
    "CLOUDFLARE_TUNNEL_URL"      = $PublicUrl
    "USE_REDIS_CACHE"            = "False"
    "CELERY_ENABLED"             = "False"
}
Set-DotEnvKeys -Path $EnvPath -Updates $envUpdates
Write-Host "  [OK] Configured backend\.env for native 24/7 Windows hosting (SECRET_KEY preserved)." -ForegroundColor Green

# ------------------------------------------------------------------
# [3/9] Restore uploaded media files
# ------------------------------------------------------------------
Write-Host "[3/9] Restoring uploaded media files into backend\media\..." -ForegroundColor Cyan
if (-not (Test-Path $MediaDir)) {
    New-Item -ItemType Directory -Path $MediaDir -Force | Out-Null
}
if (Test-Path $mediaZip) {
    Expand-Archive -Path $mediaZip -DestinationPath $MediaDir -Force
    $restoredMediaCount = @(Get-ChildItem -Path $MediaDir -Recurse -File -ErrorAction SilentlyContinue).Count
    Write-Host "  [OK] Restored $restoredMediaCount media files into $MediaDir" -ForegroundColor Green
} else {
    $existingMediaCount = @(Get-ChildItem -Path $MediaDir -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne ".gitkeep" }).Count
    if ($existingMediaCount -gt 0) {
        Write-Host "  [OK] Using $existingMediaCount media files already in place inside $MediaDir." -ForegroundColor Green
    } else {
        Write-Warning "attendsure_media.zip was not found in bundle and backend\media\ is empty. Skipping media extraction."
    }
}

# ------------------------------------------------------------------
# [4/9] Create PostgreSQL user/database and import live dump
# ------------------------------------------------------------------
Write-Host "[4/9] Preparing PostgreSQL database '$dbName' and importing live data..." -ForegroundColor Cyan

$pgServices = @(Get-Service | Where-Object { $_.Name -like "postgresql*" })
if ($pgServices.Count -gt 0) {
    foreach ($svc in $pgServices) {
        if ($svc.Status -ne "Running") {
            Write-Host "  Starting PostgreSQL service '$($svc.Name)'..." -ForegroundColor Gray
            Start-Service -Name $svc.Name
        }
        Set-Service -Name $svc.Name -StartupType Automatic
    }
    Write-Host "  [OK] PostgreSQL Windows Service is running and set to Automatic startup." -ForegroundColor Green
} else {
    Write-Warning "No Windows service matching 'postgresql*' was found. Ensure PostgreSQL is running on ${dbHost}:${dbPort}."
}

$secPgSuper = Read-Host -Prompt "Enter your LOCAL PostgreSQL '$PostgresSuperuser' superuser password (set during PostgreSQL installation)" -AsSecureString
$pgSuperPass = Convert-SecureStringToPlainText -Secure $secPgSuper

$escapedRolePass = $resolvedDbPass.Replace("'", "''")
$prevPgPass = $env:PGPASSWORD
$shouldImportDump = $true

try {
    $env:PGPASSWORD = $pgSuperPass

    # Verify superuser connection
    & $psqlExe -h $dbHost -p $dbPort -U $PostgresSuperuser -d postgres -tAc "SELECT 1;" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Could not connect to PostgreSQL as '$PostgresSuperuser'. Check your password and that PostgreSQL is listening on ${dbHost}:${dbPort}."
    }

    # Create or update application role
    $roleExists = (& $psqlExe -h $dbHost -p $dbPort -U $PostgresSuperuser -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname = '$dbUser';").Trim()
    if ($roleExists -eq "1") {
        & $psqlExe -h $dbHost -p $dbPort -U $PostgresSuperuser -d postgres -v ON_ERROR_STOP=1 -c "ALTER USER `"$dbUser`" WITH PASSWORD '$escapedRolePass';" | Out-Null
        Write-Host "  [OK] Updated password for existing PostgreSQL user '$dbUser'." -ForegroundColor Green
    } else {
        & $psqlExe -h $dbHost -p $dbPort -U $PostgresSuperuser -d postgres -v ON_ERROR_STOP=1 -c "CREATE USER `"$dbUser`" WITH PASSWORD '$escapedRolePass';" | Out-Null
        Write-Host "  [OK] Created PostgreSQL user '$dbUser'." -ForegroundColor Green
    }

    # Check if database already exists
    $dbExists = (& $psqlExe -h $dbHost -p $dbPort -U $PostgresSuperuser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$dbName';").Trim()
    if ($dbExists -eq "1") {
        if ($ForceResetDb) {
            Write-Host "  [WARN] -ForceResetDb specified: terminating connections and recreating '$dbName'..." -ForegroundColor Yellow
            & $psqlExe -h $dbHost -p $dbPort -U $PostgresSuperuser -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$dbName' AND pid <> pg_backend_pid();" | Out-Null
            & $psqlExe -h $dbHost -p $dbPort -U $PostgresSuperuser -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE `"$dbName`";" | Out-Null
            & $psqlExe -h $dbHost -p $dbPort -U $PostgresSuperuser -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE `"$dbName`" OWNER `"$dbUser`" ENCODING 'UTF8';" | Out-Null
        } else {
            $tableCountRaw = (& $psqlExe -h $dbHost -p $dbPort -U $PostgresSuperuser -d $dbName -tAc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';").Trim()
            if ([int]$tableCountRaw -gt 0) {
                Write-Warning "Database '$dbName' already exists with $tableCountRaw tables. Skipping SQL import to protect existing data. Re-run with -ForceResetDb if you want to wipe and re-import."
                $shouldImportDump = $false
            }
        }
    } else {
        & $psqlExe -h $dbHost -p $dbPort -U $PostgresSuperuser -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE `"$dbName`" OWNER `"$dbUser`" ENCODING 'UTF8';" | Out-Null
        Write-Host "  [OK] Created database '$dbName'." -ForegroundColor Green
    }

    & $psqlExe -h $dbHost -p $dbPort -U $PostgresSuperuser -d postgres -v ON_ERROR_STOP=1 -c "GRANT ALL PRIVILEGES ON DATABASE `"$dbName`" TO `"$dbUser`";" | Out-Null
    & $psqlExe -h $dbHost -p $dbPort -U $PostgresSuperuser -d $dbName -v ON_ERROR_STOP=1 -c "GRANT ALL ON SCHEMA public TO `"$dbUser`";" | Out-Null

    if ($shouldImportDump) {
        Write-Host "  Importing attendsure_live_db.sql (this usually takes 5-20 seconds)..." -ForegroundColor Gray
        $env:PGPASSWORD = $resolvedDbPass
        & $psqlExe -h $dbHost -p $dbPort -U $dbUser -d $dbName -v ON_ERROR_STOP=1 -f $sqlFile | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "SQL import failed with exit code $LASTEXITCODE. If your PostgreSQL version is older than the exported version, upgrade to PostgreSQL 18."
        }
        $studentCount = (& $psqlExe -h $dbHost -p $dbPort -U $dbUser -d $dbName -tAc "SELECT COUNT(*) FROM students;" 2>$null).Trim()
        $userCount = (& $psqlExe -h $dbHost -p $dbPort -U $dbUser -d $dbName -tAc "SELECT COUNT(*) FROM auth_user;" 2>$null).Trim()
        Write-Host "  [OK] Live database imported successfully ($userCount staff accounts, $studentCount students)." -ForegroundColor Green
    }
} finally {
    if ($null -eq $prevPgPass) {
        Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    } else {
        $env:PGPASSWORD = $prevPgPass
    }
}

# ------------------------------------------------------------------
# [5/9] Set up Python virtualenv, install packages, migrate & collectstatic
# ------------------------------------------------------------------
Write-Host "[5/9] Setting up Python backend environment..." -ForegroundColor Cyan
$venvDir = Join-Path $BackendDir "venv"
$venvPython = Join-Path $venvDir "Scripts\python.exe"
if (-not (Test-Path $venvPython)) {
    Push-Location $BackendDir
    try {
        & python -m venv venv
        if ($LASTEXITCODE -ne 0) { throw "Failed to create Python virtual environment." }
    } finally {
        Pop-Location
    }
}

Push-Location $BackendDir
try {
    & $venvPython -m pip install --upgrade pip --quiet
    & $venvPython -m pip install -r requirements.txt --quiet
    if ($LASTEXITCODE -ne 0) { throw "pip install -r requirements.txt failed." }
    & $venvPython manage.py migrate --noinput
    if ($LASTEXITCODE -ne 0) { throw "Django migrate failed." }
    & $venvPython manage.py collectstatic --noinput
    if ($LASTEXITCODE -ne 0) { throw "Django collectstatic failed." }
    & $venvPython manage.py check --deploy
    if ($LASTEXITCODE -ne 0) { Write-Warning "Django check --deploy reported warnings. Review output above." }
} finally {
    Pop-Location
}
Write-Host "  [OK] Backend dependencies, migrations, and static files are ready." -ForegroundColor Green

# ------------------------------------------------------------------
# [6/9] Build React production frontend (web/dist/)
# ------------------------------------------------------------------
if ($SkipWebBuild) {
    Write-Host "[6/9] Skipping web build (-SkipWebBuild specified)." -ForegroundColor Yellow
} else {
    Write-Host "[6/9] Building React production web portal (web\dist\)..." -ForegroundColor Cyan
    Push-Location $WebDir
    try {
        if (Test-Path (Join-Path $WebDir "package-lock.json")) {
            & npm ci
        } else {
            & npm install
        }
        if ($LASTEXITCODE -ne 0) { throw "npm dependency installation failed in web\." }
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw "npm run build failed in web\." }
    } finally {
        Pop-Location
    }
    if (-not (Test-Path (Join-Path $WebDir "dist\index.html"))) {
        throw "Web build did not produce web\dist\index.html."
    }
    Write-Host "  [OK] Built production web bundle at $WebDir\dist\" -ForegroundColor Green
}

# ------------------------------------------------------------------
# [7/9] Install & Start 24/7 Boot-Time Services (Backend + Nginx + Cloudflared)
# ------------------------------------------------------------------
Write-Host "[7/9] Installing boot-time 24/7 services (Backend + Nginx + Cloudflared)..." -ForegroundColor Cyan

# 7A. Django Backend (Port 8000) via existing installer
& $InstallBackendScript

# 7B. Nginx Reverse Proxy (Port 80)
if (-not (Test-Path $NginxTemplate)) {
    throw "Missing Nginx template at $NginxTemplate"
}

$rootPosix = $RootDir.Replace("\", "/").TrimEnd("/")
$nginxConfigText = Get-Content -Path $NginxTemplate -Raw -Encoding UTF8
$nginxConfigText = $nginxConfigText.Replace("D:/AttendSure", $rootPosix)
$nginxConfDest = Join-Path $NginxDir "conf\nginx.conf"
if (-not (Test-Path (Split-Path -Parent $nginxConfDest))) {
    throw "Expected Nginx conf folder at $(Split-Path -Parent $nginxConfDest)"
}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($nginxConfDest, $nginxConfigText, $utf8NoBom)

# Stop any running nginx process cleanly before reloading/installing task
$existingNginx = @(Get-Process -Name "nginx" -ErrorAction SilentlyContinue)
if ($existingNginx.Count -gt 0) {
    Push-Location $NginxDir
    try {
        & $nginxExe -s quit 2>$null | Out-Null
    } catch {
        # Fallback below
    } finally {
        Pop-Location
    }
    Start-Sleep -Milliseconds 600
    Get-Process -Name "nginx" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}

# Check for non-Nginx Port 80 conflicts (e.g., IIS or Vite dev server)
$port80 = @(Get-NetTCPConnection -LocalPort 80 -State Listen -ErrorAction SilentlyContinue)
if ($port80.Count -gt 0) {
    $holderPid = $port80[0].OwningProcess
    $holderProc = Get-Process -Id $holderPid -ErrorAction SilentlyContinue
    Write-Warning "Port 80 is currently held by '$($holderProc.ProcessName)' (PID $holderPid). Stop that program (or IIS via 'net stop w3svc') so Nginx can bind Port 80."
}

Push-Location $NginxDir
try {
    & $nginxExe -t
    if ($LASTEXITCODE -ne 0) {
        throw "Nginx config test failed. Inspect $nginxConfDest."
    }
} finally {
    Pop-Location
}

$nginxTaskName = "AttendSureNginx"
$nginxAction = New-ScheduledTaskAction -Execute $nginxExe -WorkingDirectory $NginxDir
$nginxTrigger = New-ScheduledTaskTrigger -AtStartup
$nginxPrincipal = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$nginxSettings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Seconds 0) `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -Hidden

Register-ScheduledTask `
    -TaskName $nginxTaskName `
    -Action $nginxAction `
    -Trigger $nginxTrigger `
    -Principal $nginxPrincipal `
    -Settings $nginxSettings `
    -Description "Runs Native Nginx on port 80 for AttendSure (Web Portal + /api/v1/ + protected /media/) at Windows boot." `
    -Force | Out-Null

Start-ScheduledTask -TaskName $nginxTaskName
Start-Sleep -Seconds 2
Write-Host "  [OK] Registered and started Windows Scheduled Task '$nginxTaskName' (auto-starts before login)." -ForegroundColor Green

# 7C. Cloudflare Tunnel Windows Service
$resolvedToken = $TunnelToken.Trim()
if (-not $resolvedToken -and (Test-Path $bundleTokenFile)) {
    $resolvedToken = (Get-Content -Path $bundleTokenFile -Raw -Encoding ASCII -ErrorAction SilentlyContinue).Trim()
}
if (-not $resolvedToken -and $envMap.ContainsKey("CLOUDFLARE_TUNNEL_TOKEN") -and $envMap["CLOUDFLARE_TUNNEL_TOKEN"]) {
    $resolvedToken = $envMap["CLOUDFLARE_TUNNEL_TOKEN"].Trim()
}

if ($SkipCloudflared) {
    Write-Host "  [SKIP] Skipped Cloudflare Tunnel service install (-SkipCloudflared specified)." -ForegroundColor Yellow
} elseif (-not $cloudflaredExe) {
    Write-Warning "cloudflared is not installed yet. Install it with 'winget install --id Cloudflare.cloudflared' and run: cloudflared service install <YOUR_TOKEN>"
} elseif (-not $resolvedToken) {
    Write-Warning "No Cloudflare Tunnel token was found in the bundle or parameters. Once ready, run: cloudflared service install <YOUR_TOKEN>"
} else {
    $existingCfSvc = Get-Service -Name "Cloudflared" -ErrorAction SilentlyContinue
    if ($existingCfSvc) {
        Write-Host "  Reinstalling existing Cloudflared Windows Service with the bundle token..." -ForegroundColor Gray
        Stop-Service -Name "Cloudflared" -Force -ErrorAction SilentlyContinue
        & $cloudflaredExe service uninstall 2>$null | Out-Null
        Start-Sleep -Seconds 2
    }
    & $cloudflaredExe service install $resolvedToken
    if ($LASTEXITCODE -ne 0) {
        throw "cloudflared service install failed (exit code $LASTEXITCODE). Verify the token and try again."
    }
    Set-Service -Name "Cloudflared" -StartupType Automatic -ErrorAction SilentlyContinue
    Start-Service -Name "Cloudflared" -ErrorAction SilentlyContinue
    Write-Host "  [OK] Installed and started Cloudflared Windows Service (auto-reconnects 24/7 over home Wi-Fi)." -ForegroundColor Green
}

# ------------------------------------------------------------------
# [8/9] Configure 24/7 Windows Power Settings & Daily Automated Backups
# ------------------------------------------------------------------
Write-Host "[8/9] Configuring 24/7 power settings & daily database backups..." -ForegroundColor Cyan

if (-not $SkipPowerSettings) {
    & powercfg /change standby-timeout-ac 0 | Out-Null
    & powercfg /change hibernate-timeout-ac 0 | Out-Null
    Write-Host "  [OK] Disabled Sleep and Hibernate when plugged into AC power." -ForegroundColor Green
} else {
    Write-Host "  [SKIP] Skipped Windows power settings (-SkipPowerSettings)." -ForegroundColor Yellow
}

if (-not $SkipDailyBackupTask -and (Test-Path $BackupScript)) {
    if (-not (Test-Path $BackupDir)) {
        New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
    }
    $backupTaskName = "AttendSureDailyDbBackup"
    $backupArgs = "-NoProfile -ExecutionPolicy Bypass -File `"$BackupScript`" -BackupDir `"$BackupDir`" -PgBinDir `"$detectedPgBin`" -RetentionDays 14"
    $backupAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $backupArgs -WorkingDirectory $RootDir
    $backupTrigger = New-ScheduledTaskTrigger -Daily -At 2:00AM
    $backupPrincipal = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\SYSTEM" -LogonType ServiceAccount -RunLevel Highest
    $backupSettings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries `
        -StartWhenAvailable `
        -Hidden
    Register-ScheduledTask `
        -TaskName $backupTaskName `
        -Action $backupAction `
        -Trigger $backupTrigger `
        -Principal $backupPrincipal `
        -Settings $backupSettings `
        -Description "Runs a daily 2:00 AM PostgreSQL backup of AttendSure into $BackupDir (14-day retention)." `
        -Force | Out-Null
    Write-Host "  [OK] Scheduled daily 2:00 AM database backups -> $BackupDir (keeps last 14 days)." -ForegroundColor Green
}

# ------------------------------------------------------------------
# [9/9] Live Local + Public Health Verification
# ------------------------------------------------------------------
Write-Host "[9/9] Running live health & security verification..." -ForegroundColor Cyan

$localBackendOk = $false
try {
    $r1 = Invoke-RestMethod -Uri "http://127.0.0.1:8000/api/v1/health/db/" -TimeoutSec 5
    $localBackendOk = ($r1.ok -eq $true -or $r1.status -eq "CONNECTED")
} catch {
    $localBackendOk = $false
}

$localNginxOk = $false
try {
    $r2 = Invoke-RestMethod -Uri "http://127.0.0.1/api/v1/health/db/" -TimeoutSec 5
    $localNginxOk = ($r2.ok -eq $true -or $r2.status -eq "CONNECTED")
} catch {
    $localNginxOk = $false
}

$publicOk = $false
for ($try = 1; $try -le 5; $try++) {
    try {
        $r3 = Invoke-RestMethod -Uri "$PublicUrl/api/v1/health/db/" -TimeoutSec 6
        if ($r3.ok -eq $true -or $r3.status -eq "CONNECTED") {
            $publicOk = $true
            break
        }
    } catch {
        Start-Sleep -Seconds 2
    }
}

Write-Host ""
Write-Host "=================== 24/7 SERVER STATUS SUMMARY ===================" -ForegroundColor Cyan
Write-Host "  Backend API (:8000)   : $(if ($localBackendOk) { 'ONLINE' } else { 'CHECK LOGS (backend\logs\backend_server.log)' })" -ForegroundColor $(if ($localBackendOk) { "Green" } else { "Red" })
Write-Host "  Nginx Proxy (:80)     : $(if ($localNginxOk) { 'ONLINE' } else { 'CHECK PORT 80 / C:\nginx\logs\error.log' })" -ForegroundColor $(if ($localNginxOk) { "Green" } else { "Red" })
Write-Host "  Public HTTPS          : $(if ($publicOk) { "ONLINE ($PublicUrl)" } else { "NOT REACHABLE YET ($PublicUrl - verify Cloudflared token & Cloudflare dashboard)" })" -ForegroundColor $(if ($publicOk) { "Green" } else { "Yellow" })
Write-Host "  Daily DB Backups      : $BackupDir (2:00 AM daily)" -ForegroundColor White
Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "FINAL 24/7 HOME WI-FI CHECKLIST:" -ForegroundColor Yellow
Write-Host "  1. Open Device Manager -> Network Adapters -> Wi-Fi -> Properties -> Power Management -> UNCHECK 'Allow the computer to turn off this device to save power'." -ForegroundColor Yellow
Write-Host "  2. If using a laptop: Control Panel -> Power Options -> 'Choose what closing the lid does' -> set Plugged In to 'Do nothing'." -ForegroundColor Yellow
Write-Host "  3. Optional (recommended): Plug PC + Wi-Fi router into a UPS and enable BIOS 'Restore on AC Power Loss -> Power On'." -ForegroundColor Yellow
Write-Host "  4. SECURITY: Delete the temporary extracted handover folder '$BundleDir' once confirmed live!" -ForegroundColor Yellow
Write-Host ""
