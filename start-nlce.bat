@echo off
setlocal
set "ROOT=%~dp0"

if not exist "%ROOT%ai-desktop\package.json" (
  echo [NLCE] ai-desktop not found.
  pause
  exit /b 1
)
if not exist "%ROOT%ai-desktop\node_modules\electron\dist\electron.exe" (
  echo [NLCE] Electron dependencies are missing.
  echo Run: cd /d "%ROOT%ai-desktop" ^&^& npm install
  pause
  exit /b 1
)
if not exist "%ROOT%ai-test\bridge-server.js" (
  echo [NLCE] ai-test is missing.
  echo Put the ai-test folder next to ai-desktop before starting from source.
  pause
  exit /b 1
)
if not exist "%ROOT%ai-test\node_modules" (
  echo [NLCE] ai-test dependencies are missing.
  echo Run: cd /d "%ROOT%ai-test" ^&^& npm install
  pause
  exit /b 1
)

start "" "%ROOT%ai-desktop\node_modules\electron\dist\electron.exe" "%ROOT%ai-desktop"
endlocal
