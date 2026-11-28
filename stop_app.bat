@echo off
setlocal
cd /d "%~dp0"
if errorlevel 1 (
  echo [ERROR] Could not change to the application directory: %~dp0
  exit /b 1
)
if not exist "scripts\stop-app.ps1" (
  echo [ERROR] Shutdown helper is missing: scripts\stop-app.ps1
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-app.ps1"
if errorlevel 1 (
  echo [ERROR] Graceful shutdown could not be confirmed. Database files were not altered.
  exit /b 1
)
endlocal
exit /b 0
