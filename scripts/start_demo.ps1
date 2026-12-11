# AttendSure: Geofencing System for Attendance and Loafing Monitoring
# Launcher Wrapper (Delegates to root start_demo.ps1 with all arguments)
# File: D:\AttendSure\scripts\start_demo.ps1

$RootLauncher = Join-Path (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)) "start_demo.ps1"
& $RootLauncher @args
