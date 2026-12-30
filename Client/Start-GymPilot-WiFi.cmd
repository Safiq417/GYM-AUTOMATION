@echo off
setlocal
title GymPilot Pro - Wi-Fi QR Join enabled
cd /d "%~dp0"
where.exe node.exe >nul 2>nul
if errorlevel 1 goto neednode
node.exe -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)"
if errorlevel 1 goto neednode
set "GYMPILOT_JOIN_LAN=1"
node.exe "app\server.cjs" --open
if errorlevel 1 pause
exit /b
:neednode
echo Please install Node.js 24 or newer from https://nodejs.org/en/download
echo Then close this window and double-click Start-GymPilot-WiFi.cmd again.
pause
exit /b 1
