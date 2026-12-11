@echo off
@REM AttendSure Scripts - Start Cloudflare Tunnel
@REM File: D:\AttendSure\scripts\start_tunnel.bat

title AttendSure - Cloudflare Tunnel
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_cloudflare_tunnel.ps1" %*
pause
