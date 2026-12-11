@echo off
@REM AttendSure Scripts - Download All System Files (Reports, Forms, Docs & Diagrams)
@REM File: D:\AttendSure\scripts\download_all_files.bat

setlocal EnableExtensions EnableDelayedExpansion
title AttendSure: Geofencing System for Attendance and Loafing Monitoring - Download All Files

for %%I in ("%~dp0..") do set "ROOT_DIR=%%~fI"
set "SCRIPT_PY=%~dp0download_all_files.py"

set "PYTHON_EXE="
if exist "%ROOT_DIR%\backend\venv\Scripts\python.exe" (
    set "PYTHON_EXE=%ROOT_DIR%\backend\venv\Scripts\python.exe"
) else if exist "%ROOT_DIR%\backend\.venv\Scripts\python.exe" (
    set "PYTHON_EXE=%ROOT_DIR%\backend\.venv\Scripts\python.exe"
) else (
    for /f "delims=" %%P in ('where python 2^>nul') do (
        if not defined PYTHON_EXE set "PYTHON_EXE=%%P"
    )
)

if not defined PYTHON_EXE (
    echo [ERROR] Python was not found. Create backend\venv or install Python 3 first.
    pause
    exit /b 1
)

set "NO_PAUSE=0"
set "PY_ARGS="
:parse_args
if "%~1"=="" goto run_export
if /I "%~1"=="--no-pause" (
    set "NO_PAUSE=1"
    shift
    goto parse_args
)
set "PY_ARGS=!PY_ARGS! "%~1""
shift
goto parse_args

:run_export
echo.
echo ============================================================================
echo   AttendSure: Geofencing System for Attendance and Loafing Monitoring
echo   Master Downloadable Files Exporter (.pdf, .xls, .csv, .doc, .json + Docs)
echo ============================================================================
echo   Project Root : %ROOT_DIR%
echo   Python       : %PYTHON_EXE%
echo.

"%PYTHON_EXE%" "%SCRIPT_PY%" %PY_ARGS%
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if "%EXIT_CODE%"=="0" (
    echo [SUCCESS] All downloadable AttendSure files were exported and verified.
) else (
    echo [ERROR] Export finished with errors ^(exit code %EXIT_CODE%^). Check DOWNLOAD_SUMMARY.txt.
)

if "%NO_PAUSE%"=="0" (
    echo.
    pause
)

exit /b %EXIT_CODE%
