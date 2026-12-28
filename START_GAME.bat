@echo off
title ROOM CLEANING SIMULATOR: THE FINAL BOSS
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed. Get the LTS version from https://nodejs.org and run this file again.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\three" (
  echo Installing game dependencies ^(first run only^)...
  call npm install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)

echo.
echo  ROOM CLEANING SIMULATOR: THE FINAL BOSS
echo  Opening http://localhost:5173 in your browser...
echo  Keep this window open while you play. Close it to stop the game.
echo.
call npx vite --open
pause
