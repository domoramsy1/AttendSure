@echo off
@REM AttendSure Web - Wa
@REM File: D:\AttendSure\web\wa.bat

title AttendSure - Web App
cd /d "%~dp0"

echo Starting AttendSure Web Portal...
echo   School Domain : http://macasandig.attendsure.com.ph/
echo   Localhost     : http://localhost:5173/ (and http://localhost/)
echo   Custom Port   : run "wa.bat 3000" or "wa.bat --port 3000" to open another port too.
echo.

if "%~1"=="" (
    npm run dev
) else (
    echo(%~1| findstr /r "^[0-9][0-9]*$" >nul
    if not errorlevel 1 (
        npm run dev -- --port %~1
    ) else (
        npm run dev -- %*
    )
)
pause
