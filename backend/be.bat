@echo off
@REM AttendSure Backend - Be
@REM File: D:\AttendSure\backend\be.bat

title AttendSure - Backend API
cd /d "%~dp0"

:: If port 8000 is held by AttendSure's silent background server, stop it cleanly first
netstat -ano | findstr /R /C:":8000 .*LISTENING" >nul 2>&1
if errorlevel 1 goto start_backend
echo [INFO] Port 8000 is already in use. Checking for AttendSure background server...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='SilentlyContinue'; $stopped=$false; $t=Get-ScheduledTask -TaskName 'AttendSureBackendServer'; if ($t -and $t.State -eq 'Running') { Stop-ScheduledTask -TaskName 'AttendSureBackendServer'; $stopped=$true }; $procs=Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'pythonw.exe' -or $_.Name -eq 'python.exe') -and $_.CommandLine -like '*run_server.py*' }; foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force; $stopped=$true }; if ($stopped) { Remove-Item 'logs\backend_server.pid' -Force; Write-Host '[INFO] Stopped silent AttendSure background server to free port 8000.'; Start-Sleep -Milliseconds 600 } else { Write-Host '[WARN] Port 8000 is held by another process. Close it or run on another port.' }"

:start_backend

:: Auto-detect virtual environment
if exist ".venv\Scripts\activate.bat" (
    call .venv\Scripts\activate.bat
) else if exist "venv\Scripts\activate.bat" (
    call venv\Scripts\activate.bat
) else if exist "..\.venv\Scripts\activate.bat" (
    call ..\.venv\Scripts\activate.bat
) else if exist "..\venv\Scripts\activate.bat" (
    call ..\venv\Scripts\activate.bat
)

echo Starting Django backend API on 0.0.0.0:8000...
python manage.py runserver 0.0.0.0:8000
pause
