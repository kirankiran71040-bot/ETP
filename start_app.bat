@echo off
setlocal
cd /d "%~dp0"
if errorlevel 1 (
  echo [ERROR] Could not change to the application directory: %~dp0
  exit /b 1
)
if not exist "node_modules" (
  echo [ERROR] Dependencies are not installed. Run setup.bat first.
  exit /b 1
)
if not exist "dist\index.html" (
  echo [ERROR] Production build is missing. Run setup.bat first.
  exit /b 1
)
if not exist "scripts\start-app.ps1" (
  echo [ERROR] Startup helper is missing: scripts\start-app.ps1
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-app.ps1"
if errorlevel 1 (
  echo [ERROR] Application startup failed. Check logs\app_stdout.log and logs\app_stderr.log.
  exit /b 1
)
endlocal
exit /b 0
