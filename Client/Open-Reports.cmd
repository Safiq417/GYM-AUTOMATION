@echo off
setlocal
set "DATA=%USERPROFILE%\.gympilot-pro"
if defined GYMPILOT_HOME set "DATA=%GYMPILOT_HOME%"
if not exist "%DATA%\Reports\GymPilot.xlsx" (
  echo Start GymPilot and set up or unlock the gym first.
  echo Check Settings in GymPilot for the current file status.
  pause
  exit /b 1
)
explorer.exe "%DATA%\Reports"
