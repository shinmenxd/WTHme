@echo off
title Wthme PC tracker
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tracker.ps1"
echo.
echo The tracker stopped. Press any key to close this window.
pause >nul
