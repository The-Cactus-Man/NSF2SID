@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo NSF2SID needs Node.js. Install it from https://nodejs.org and start again.
  pause
  exit /b 1
)
node server.js --open
pause
