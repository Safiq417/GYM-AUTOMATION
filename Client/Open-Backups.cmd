@echo off
setlocal
set "DATA=%USERPROFILE%\.gympilot-pro"
if defined GYMPILOT_HOME set "DATA=%GYMPILOT_HOME%"
if not exist "%DATA%\Backups" (
  echo Start GymPilot and set up or unlock the gym first.
  pause
  exit /b 1
)
explorer.exe "%DATA%\Backups"
