@echo off
setlocal
cd /d "%~dp0"
if errorlevel 1 (
  echo [ERROR] Could not change to the application directory: %~dp0
  exit /b 1
)

echo ============================================================
echo   ETP SLUDGE INTELLIGENCE - Local Windows Setup
echo ============================================================

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 22.12 or newer is required.
  echo Vite 8 and node:sqlite require Node.js 22.12 or newer for this application.
  echo Install a supported Node.js LTS release from https://nodejs.org/
  exit /b 1
)
node -e "const [major,minor]=process.versions.node.split('.').map(Number); if (!(major >= 22 && (major > 22 || minor >= 12))) process.exit(1)"
if errorlevel 1 (
  echo [ERROR] Unsupported Node.js version: 
  node -v
  echo Node.js 22.12+ is required for the current Vite and SQLite dependencies.
  exit /b 1
)

if not exist "package-lock.json" (
  echo [ERROR] package-lock.json is missing. Cannot perform a reproducible npm ci install.
  exit /b 1
)

echo [1/6] Runtime versions...
node -v
call npm -v
if errorlevel 1 (
  echo [ERROR] npm is unavailable or failed to start.
  exit /b 1
)

echo [2/6] Installing locked npm dependencies...
call npm ci
if errorlevel 1 (
  echo [ERROR] npm ci failed. Review npm output above.
  exit /b 1
)

echo [3/6] Creating application data and log directories...
if not exist "data" mkdir "data"
if errorlevel 1 exit /b 1
if not exist "data\uploads" mkdir "data\uploads"
if errorlevel 1 exit /b 1
if not exist "data\backups" mkdir "data\backups"
if errorlevel 1 exit /b 1
if not exist "logs" mkdir "logs"
if errorlevel 1 exit /b 1
if not exist ".pids" mkdir ".pids"
if errorlevel 1 exit /b 1

echo [4/6] Type checking...
call npm run lint
if errorlevel 1 (
  echo [ERROR] Type checking failed. Setup is incomplete.
  exit /b 1
)

echo [5/6] Running tests...
call npm test
if errorlevel 1 (
  echo [ERROR] Tests failed. Setup is incomplete.
  exit /b 1
)

echo [6/6] Building the production frontend...
call npm run build
if errorlevel 1 (
  echo [ERROR] Production build failed. Setup is incomplete.
  exit /b 1
)

echo.
echo Setup completed successfully. Run start_app.bat to launch the local application.
endlocal
exit /b 0
