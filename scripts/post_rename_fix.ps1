# AttendSure: Geofencing System for Attendance and Loafing Monitoring
# Post-Rename Environment Repair & Full Verification Script (Windows Native)
# File: D:\AttendSure\scripts\post_rename_fix.ps1
#
# Run this immediately after renaming D:\AttendSure_V3 -> D:\AttendSure:
#   cd D:\
#   Rename-Item -Path "D:\AttendSure_V3" -NewName "AttendSure" -ErrorAction Stop
#   powershell -ExecutionPolicy Bypass -File "D:\AttendSure\scripts\post_rename_fix.ps1"

[CmdletBinding()]
param(
    [switch]$SkipVenvRebuild,
    [switch]$SkipTests,
    [switch]$StartBackend
)

$ErrorActionPreference = "Stop"

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$BackendDir = Join-Path $ProjectRoot "backend"
$WebDir = Join-Path $ProjectRoot "web"
$MobileDir = Join-Path $ProjectRoot "mobile"
$VenvDir = Join-Path $BackendDir "venv"
$VenvBackupRoot = Join-Path $BackendDir "venv.bak"
$LegacyVenvBackupDir = Join-Path $BackendDir "venv_old_backup"
$VenvPython = Join-Path $VenvDir "Scripts\python.exe"
$RequirementsFile = Join-Path $BackendDir "requirements.txt"
$AutoStartScript = Join-Path $PSScriptRoot "install_backend_autostart.ps1"
$PushSyncScript = Join-Path $PSScriptRoot "push_and_sync.ps1"
$AuditScript = Join-Path $PSScriptRoot "audit_codebase.py"

function Write-Section {
    param([string]$Title)
    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host "  $Title" -ForegroundColor Cyan
    Write-Host "============================================================" -ForegroundColor Cyan
}

function Find-BasePython {
    param([string]$PyVenvCfgPath)

    if (Test-Path $PyVenvCfgPath) {
        $cfgLines = Get-Content -Path $PyVenvCfgPath -ErrorAction SilentlyContinue
        foreach ($line in $cfgLines) {
            if ($line -match '^\s*executable\s*=\s*(.+)$') {
                $candidate = $Matches[1].Trim()
                if ($candidate -and (Test-Path $candidate) -and ($candidate -notlike "$ProjectRoot*")) {
                    return $candidate
                }
            }
        }
        foreach ($line in $cfgLines) {
            if ($line -match '^\s*home\s*=\s*(.+)$') {
                $candidate = Join-Path $Matches[1].Trim() "python.exe"
                if ((Test-Path $candidate) -and ($candidate -notlike "$ProjectRoot*")) {
                    return $candidate
                }
            }
        }
    }

    $candidates = @(
        "C:\Users\$env:USERNAME\AppData\Local\Programs\Python\Python314\python.exe",
        "C:\Users\$env:USERNAME\AppData\Local\Programs\Python\Python313\python.exe",
        "C:\Users\$env:USERNAME\AppData\Local\Programs\Python\Python312\python.exe"
    )
    foreach ($cand in $candidates) {
        if (Test-Path $cand) {
            return $cand
        }
    }

    $pyCmd = Get-Command python -ErrorAction SilentlyContinue
    if ($pyCmd -and $pyCmd.Source -and (Test-Path $pyCmd.Source) -and ($pyCmd.Source -notlike "$ProjectRoot*")) {
        return $pyCmd.Source
    }

    throw "Could not find a system Python installation outside $ProjectRoot to rebuild backend\venv."
}

function Invoke-StepCommand {
    param(
        [string]$Label,
        [string]$WorkingDir,
        [scriptblock]$Action
    )
    Write-Host "[RUN] $Label" -ForegroundColor Yellow
    Push-Location $WorkingDir
    try {
        $global:LASTEXITCODE = 0
        & $Action
        if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) {
            throw "$Label failed with exit code $LASTEXITCODE."
        }
    } finally {
        Pop-Location
    }
    Write-Host "[OK]  $Label" -ForegroundColor Green
}

Write-Section "AttendSure Post-Rename Repair & Verification"
Write-Host "Project Root : $ProjectRoot" -ForegroundColor White

$folderName = Split-Path -Leaf $ProjectRoot
if ($folderName -ieq "AttendSure_V3") {
    throw "Project folder is still named 'AttendSure_V3'. Close VS Code, rename D:\AttendSure_V3 to D:\AttendSure first, then run this script from D:\AttendSure\scripts\post_rename_fix.ps1."
}

# 1. Stop any running AttendSure backend process before touching venv
Write-Section "1/6 Stopping Background Backend (If Running)"
try {
    $existingTask = Get-ScheduledTask -TaskName "AttendSureBackendServer" -ErrorAction SilentlyContinue
    if ($existingTask -and $existingTask.State -eq "Running") {
        Stop-ScheduledTask -TaskName "AttendSureBackendServer" -ErrorAction SilentlyContinue
        Write-Host "[OK] Stopped running Scheduled Task 'AttendSureBackendServer'." -ForegroundColor Green
    } else {
        Write-Host "[OK] Scheduled Task 'AttendSureBackendServer' is not running." -ForegroundColor Gray
    }
} catch {
    Write-Host "[INFO] Could not query Scheduled Task 'AttendSureBackendServer': $($_.Exception.Message)" -ForegroundColor DarkGray
}

$runnerProcs = Get-CimInstance Win32_Process -Filter "Name='pythonw.exe' OR Name='python.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
        $_.CommandLine -and (
            $_.CommandLine -like "*run_server.py*" -or
            $_.CommandLine -like "*$VenvDir*"
        )
    }
foreach ($rp in $runnerProcs) {
    if ($rp.ProcessId -gt 0) {
        Stop-Process -Id ([int]$rp.ProcessId) -Force -ErrorAction SilentlyContinue
        Write-Host "[OK] Stopped background Python process PID $($rp.ProcessId)." -ForegroundColor Green
    }
}

# 2. Rebuild Python virtual environment so pyvenv.cfg, activate scripts, and .exe launchers use the new path
Write-Section "2/6 Rebuilding Python Virtual Environment (backend\venv)"
if ($SkipVenvRebuild) {
    Write-Host "[SKIP] -SkipVenvRebuild was set." -ForegroundColor Yellow
} else {
    $pyVenvCfg = Join-Path $VenvDir "pyvenv.cfg"
    $basePython = Find-BasePython -PyVenvCfgPath $pyVenvCfg
    Write-Host "Base Python  : $basePython" -ForegroundColor Gray

    if (Test-Path $LegacyVenvBackupDir) {
        Remove-Item -Path $LegacyVenvBackupDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path $VenvBackupRoot) {
        Remove-Item -Path $VenvBackupRoot -Recurse -Force -ErrorAction SilentlyContinue
    }

    $movedBackupDir = $null
    if (Test-Path $VenvDir) {
        Write-Host "Backing up previous venv temporarily..." -ForegroundColor Gray
        if (-not (Test-Path $VenvBackupRoot)) {
            New-Item -ItemType Directory -Path $VenvBackupRoot -Force | Out-Null
        }
        $stamp = Get-Date -Format "yyyyMMdd_HHmmss"
        $movedBackupDir = Join-Path $VenvBackupRoot "prev_$stamp"
        Move-Item -Path $VenvDir -Destination $movedBackupDir -Force
    }

    try {
        Write-Host "Creating clean virtual environment at $VenvDir..." -ForegroundColor Yellow
        & $basePython -m venv $VenvDir
        if ($LASTEXITCODE -ne 0) {
            throw "python -m venv exited with code $LASTEXITCODE."
        }

        Write-Host "Installing dependencies from backend\requirements.txt..." -ForegroundColor Yellow
        & $VenvPython -m pip install -r $RequirementsFile
        if ($LASTEXITCODE -ne 0) {
            throw "pip install -r requirements.txt exited with code $LASTEXITCODE."
        }
    } catch {
        Write-Warning "Virtual environment rebuild failed: $($_.Exception.Message)"
        if (Test-Path $VenvDir) {
            Remove-Item -Path $VenvDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        if ($movedBackupDir -and (Test-Path $movedBackupDir)) {
            Move-Item -Path $movedBackupDir -Destination $VenvDir -Force
            Write-Warning "Restored previous backend\venv backup."
        }
        throw
    }

    # Clean up temporary backup AFTER the new venv is confirmed ready so locked files in the old venv never trigger rollback
    if (Test-Path $VenvBackupRoot) {
        Remove-Item -Path $VenvBackupRoot -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path $VenvBackupRoot) {
            Write-Warning "New backend\venv is ready, but a locked file in the old backup could not be deleted yet ($VenvBackupRoot). Stop any elevated Python process or reboot, then delete $VenvBackupRoot."
        }
    }
    Write-Host "[OK] Rebuilt $VenvDir cleanly with zero old path references." -ForegroundColor Green
}

# 3. Clean stale build/bundler caches that may hold old absolute paths
Write-Section "3/6 Clearing Stale Bundler & Python Bytecode Caches"
$cachePaths = @(
    (Join-Path $WebDir "node_modules\.vite"),
    (Join-Path $MobileDir ".expo"),
    (Join-Path $BackendDir "logs\backend_server.pid")
)
foreach ($cp in $cachePaths) {
    if (Test-Path $cp) {
        Remove-Item -Path $cp -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host "[OK] Cleared $cp" -ForegroundColor Green
    }
}

$pycacheDirs = @()
foreach ($scanDir in @($BackendDir, $PSScriptRoot)) {
    $pycacheDirs += Get-ChildItem -Path $scanDir -Directory -Recurse -Filter "__pycache__" -ErrorAction SilentlyContinue |
        Where-Object {
            $_.FullName -notlike "$VenvDir*" -and
            $_.FullName -notlike "$VenvBackupRoot*" -and
            $_.FullName -notlike "$LegacyVenvBackupDir*"
        }
}
foreach ($pc in $pycacheDirs) {
    Remove-Item -Path $pc.FullName -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "[OK] Cleared $($pycacheDirs.Count) Python __pycache__ directories." -ForegroundColor Green

# 4. Re-register Windows Scheduled Task AttendSureBackendServer to point to D:\AttendSure
Write-Section "4/6 Updating Windows Auto-Start Task (AttendSureBackendServer)"
if (Test-Path $AutoStartScript) {
    $existingTask = Get-ScheduledTask -TaskName "AttendSureBackendServer" -ErrorAction SilentlyContinue
    if ($existingTask) {
        $global:LASTEXITCODE = 0
        if ($StartBackend) {
            & $AutoStartScript
        } else {
            & $AutoStartScript -NoStart
        }
        if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) {
            throw "install_backend_autostart.ps1 failed with exit code $LASTEXITCODE."
        }
        $updatedTask = Get-ScheduledTask -TaskName "AttendSureBackendServer" -ErrorAction SilentlyContinue
        if ($updatedTask) {
            $act = $updatedTask.Actions[0]
            Write-Host "Updated Execute : $($act.Execute)" -ForegroundColor Gray
            Write-Host "Updated Args    : $($act.Arguments)" -ForegroundColor Gray
            Write-Host "Updated WorkDir : $($act.WorkingDirectory)" -ForegroundColor Gray
            if (($act.Execute -match 'AttendSure_V3') -or ($act.Arguments -match 'AttendSure_V3') -or ($act.WorkingDirectory -match 'AttendSure_V3')) {
                throw "Scheduled Task 'AttendSureBackendServer' still references AttendSure_V3."
            }
        }
        Write-Host "[OK] Scheduled Task 'AttendSureBackendServer' now points to $ProjectRoot." -ForegroundColor Green
    } else {
        Write-Host "[INFO] Scheduled Task 'AttendSureBackendServer' is not installed; skipping." -ForegroundColor Gray
    }
}

# 5. Verify Git remote and semantic version tag script
Write-Section "5/6 Verifying Git Remote & Release Tag Engine"
$remoteUrl = (& git -C $ProjectRoot remote get-url origin).Trim()
Write-Host "Git Origin : $remoteUrl" -ForegroundColor Gray
if ($remoteUrl -ne "https://github.com/domoramsy1/AttendSure.git") {
    throw "Unexpected git origin URL: $remoteUrl"
}
$global:LASTEXITCODE = 0
& $PushSyncScript -DryRunTag
if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) {
    throw "push_and_sync.ps1 -DryRunTag failed with exit code $LASTEXITCODE."
}
Write-Host "[OK] Git remote and tag engine verified." -ForegroundColor Green

# 6. Run all mandatory verification checks & production Web build
Write-Section "6/6 Running Full Test Suite, TypeScript Checks, Build & Audit"
if ($SkipTests) {
    Write-Host "[SKIP] -SkipTests was set." -ForegroundColor Yellow
} else {
    Invoke-StepCommand -Label "Django Test Suite (accounts, attendance, campus, school, reports)" -WorkingDir $ProjectRoot -Action {
        & $VenvPython (Join-Path $BackendDir "manage.py") test apps.accounts apps.attendance apps.campus apps.school apps.reports
    }

    Invoke-StepCommand -Label "Web TypeScript Check (npx tsc --noEmit)" -WorkingDir $WebDir -Action {
        & npx tsc --noEmit
    }

    Invoke-StepCommand -Label "Web Production Build (npm run build)" -WorkingDir $WebDir -Action {
        & npm run build
    }

    Invoke-StepCommand -Label "Mobile TypeScript Check (npx tsc --noEmit)" -WorkingDir $MobileDir -Action {
        & npx tsc --noEmit
    }

    Invoke-StepCommand -Label "Automated Codebase Audit (scripts\audit_codebase.py)" -WorkingDir $ProjectRoot -Action {
        & $VenvPython $AuditScript
    }
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  ALL POST-RENAME FIXES & VERIFICATION CHECKS PASSED!" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  Folder : $ProjectRoot" -ForegroundColor White
Write-Host "  Next   : Open $ProjectRoot\AttendSure.code-workspace in VS Code." -ForegroundColor White
Write-Host ""
