@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Please install Node.js from https://nodejs.org/
  pause
  exit /b 1
)
echo Starting LAN chess server...
echo Keep this window open while playing. Close it to stop the server.
echo.
node server.js
echo.
echo Server stopped.
pause
