# AttendSure: Geofencing System for Attendance and Loafing Monitoring
# Automated PostgreSQL Daily Backup Script (Windows Native)
# File: D:\AttendSure\scripts\backup_database.ps1
#
# Examples:
#   .\scripts\backup_database.ps1
#   .\scripts\backup_database.ps1 -BackupDir "D:\AttendSure_Backups" -RetentionDays 14

[CmdletBinding()]
param(
    [string]$BackupDir = "",
    [int]$RetentionDays = 14,
    [string]$PgBinDir = ""
)

$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$BackendDir = Join-Path $RootDir "backend"
$EnvFile = Join-Path $BackendDir ".env"

if (-not $BackupDir) {
    $ParentDir = Split-Path -Parent $RootDir
    if (-not $ParentDir) { $ParentDir = $RootDir }
    $BackupDir = Join-Path $ParentDir "AttendSure_Backups"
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
    $fixedPaths = @(
        "D:\Apps_installed\bin\$ToolName",
        "C:\PostgreSQL\bin\$ToolName"
    )
    foreach ($fp in $fixedPaths) {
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

if (-not (Test-Path $EnvFile)) {
    throw "Could not find $EnvFile. Configure backend\.env before running backups."
}

$envMap = Read-DotEnvMap -Path $EnvFile
$dbEngine = if ($envMap.ContainsKey("DB_ENGINE")) { $envMap["DB_ENGINE"].ToLowerInvariant() } else { "postgresql" }
$dbName = if ($envMap.ContainsKey("DB_NAME") -and $envMap["DB_NAME"]) { $envMap["DB_NAME"] } else { "attendsure_v3_db" }
$dbUser = if ($envMap.ContainsKey("DB_USER") -and $envMap["DB_USER"]) { $envMap["DB_USER"] } else { "attendsure_admin" }
$dbPass = if ($envMap.ContainsKey("DB_PASSWORD")) { $envMap["DB_PASSWORD"] } else { "" }
$dbHost = if ($envMap.ContainsKey("DB_HOST") -and $envMap["DB_HOST"]) { $envMap["DB_HOST"] } else { "127.0.0.1" }
$dbPort = if ($envMap.ContainsKey("DB_PORT") -and $envMap["DB_PORT"]) { $envMap["DB_PORT"] } else { "5432" }

if ($dbEngine -notlike "*postgres*") {
    throw "Automated pg_dump backup requires DB_ENGINE=postgresql (found '$dbEngine')."
}

$pgDumpExe = Find-PgTool -ToolName "pg_dump.exe" -ExplicitBinDir $PgBinDir
if (-not $pgDumpExe) {
    throw "Could not find pg_dump.exe. Install PostgreSQL or pass -PgBinDir 'C:\Program Files\PostgreSQL\18\bin'."
}

if (-not (Test-Path $BackupDir)) {
    New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
}

$timestamp = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"
$sqlPath = Join-Path $BackupDir "attendsure_db_$timestamp.sql"
$zipPath = Join-Path $BackupDir "attendsure_db_$timestamp.zip"
$logFile = Join-Path $BackupDir "backup_history.log"

$prevPgPass = $env:PGPASSWORD
try {
    $env:PGPASSWORD = $dbPass
    & $pgDumpExe -h $dbHost -p $dbPort -U $dbUser -d $dbName --format=plain --no-owner --no-privileges --encoding=UTF8 -f $sqlPath
    if ($LASTEXITCODE -ne 0) {
        throw "pg_dump exited with code $LASTEXITCODE."
    }
} finally {
    if ($null -eq $prevPgPass) {
        Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    } else {
        $env:PGPASSWORD = $prevPgPass
    }
}

if (-not (Test-Path $sqlPath) -or (Get-Item $sqlPath).Length -lt 1024) {
    throw "Backup SQL file is missing or unexpectedly small: $sqlPath"
}

Compress-Archive -Path $sqlPath -DestinationPath $zipPath -Force
Remove-Item -Path $sqlPath -Force -ErrorAction SilentlyContinue

$sizeMb = [math]::Round((Get-Item $zipPath).Length / 1MB, 2)
$logLine = "[$(Get-Date -Format 'yyyy-MM-dd hh:mm:ss tt')] [OK] Created $zipPath ($sizeMb MB)"
Add-Content -Path $logFile -Value $logLine -Encoding UTF8
Write-Host $logLine -ForegroundColor Green

# Prune old backups beyond retention window
if ($RetentionDays -gt 0) {
    $cutoff = (Get-Date).AddDays(-$RetentionDays)
    $oldFiles = Get-ChildItem -Path $BackupDir -Filter "attendsure_db_*.zip" -File -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTime -lt $cutoff }
    foreach ($old in $oldFiles) {
        Remove-Item -Path $old.FullName -Force -ErrorAction SilentlyContinue
        Add-Content -Path $logFile -Value "[$(Get-Date -Format 'yyyy-MM-dd hh:mm:ss tt')] [PRUNE] Removed old backup $($old.Name)" -Encoding UTF8
    }
}
