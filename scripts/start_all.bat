@echo off
@REM AttendSure Scripts - Start All
@REM File: D:\AttendSure\scripts\start_all.bat

setlocal
title AttendSure - Full System Launcher
for %%I in ("%~dp0..") do set "ROOT_DIR=%%~fI"

set "LAUNCH_TUNNEL=0"
set "LAUNCH_MOBILE=0"
if /I "%~1"=="--remote" set "LAUNCH_TUNNEL=1"
if /I "%~1"=="--cloudflare" set "LAUNCH_TUNNEL=1"
if /I "%~1"=="--with-mobile" (
    set "LAUNCH_TUNNEL=1"
    set "LAUNCH_MOBILE=1"
)
if /I "%~2"=="--remote" set "LAUNCH_TUNNEL=1"
if /I "%~2"=="--cloudflare" set "LAUNCH_TUNNEL=1"
if /I "%~2"=="--with-mobile" (
    set "LAUNCH_TUNNEL=1"
    set "LAUNCH_MOBILE=1"
)

echo ====================================================================
echo   AttendSure: Geofencing System for Attendance and Loafing Monitoring
echo   Project Root: %ROOT_DIR%
echo ====================================================================
echo.

echo [1/4] Launching Django Backend API (0.0.0.0:8000)...
if "%LAUNCH_TUNNEL%"=="1" (
    start "AttendSure - Backend API" cmd /k "set TRUST_CLOUDFLARE_HEADERS=True&& set ALLOW_CLOUDFLARE_QUICK_TUNNEL=True&& set ALLOW_LOCAL_LAN_ACCESS=True&& cd /d "%ROOT_DIR%\backend" && call be.bat"
) else (
    start "AttendSure - Backend API" cmd /k "set ALLOW_LOCAL_LAN_ACCESS=True&& cd /d "%ROOT_DIR%\backend" && call be.bat"
)
timeout /t 3 /nobreak >nul

if exist "%ROOT_DIR%\web\wa.bat" (
    echo [2/4] Launching Web Portal ^(wa.bat^)...
    start "AttendSure - Web Portal" cmd /k "cd /d "%ROOT_DIR%\web" && call wa.bat"
) else if exist "%ROOT_DIR%\web\package.json" (
    echo [2/4] Launching Web Portal ^(npm run dev^)...
    start "AttendSure - Web Portal" cmd /k "cd /d "%ROOT_DIR%\web" && npm run dev"
)
timeout /t 3 /nobreak >nul

if "%LAUNCH_TUNNEL%"=="1" (
    echo [3/4] Launching Cloudflare Tunnel ^(Unified Web + API + Media^)...
    start "AttendSure - Cloudflare Tunnel" cmd /k "cd /d "%~dp0" && call start_tunnel.bat"
    timeout /t 2 /nobreak >nul
) else (
    echo [3/4] Local-only mode ^(no remote tunnel^).
    echo [TIP] Run "start_all.bat --remote" for Cloudflare Tunnel, or "start_all.bat --with-mobile" for Cloudflare + Expo Mobile.
)

if "%LAUNCH_MOBILE%"=="1" (
    if exist "%ROOT_DIR%\mobile\ma.bat" (
        echo [4/4] Launching Mobile App ^(ma.bat^)...
        start "AttendSure - Mobile App" cmd /k "cd /d "%ROOT_DIR%\mobile" && call ma.bat"
    ) else if exist "%ROOT_DIR%\mobile\package.json" (
        echo [4/4] Launching Mobile App ^(npx expo start^)...
        start "AttendSure - Mobile App" cmd /k "cd /d "%ROOT_DIR%\mobile" && npx expo start"
    )
) else (
    echo [4/4] Mobile launcher skipped ^(use --with-mobile to start Expo^).
)

echo.
echo Services launched in separate windows.
