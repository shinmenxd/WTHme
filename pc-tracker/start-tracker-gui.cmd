@echo off
title Wthme PC tracker setup
powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0WthmeTrackerGui.ps1"
