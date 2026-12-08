@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\launch-windows.ps1"
if errorlevel 1 (
  echo.
  echo Vide could not start. Send launch.log to get help.
  pause
  exit /b 1
)
