@echo off
setlocal
cd /d "%~dp0"
if exist "release\0.2.2\win-unpacked\栖读.exe" (
  start "" "release\0.2.2\win-unpacked\栖读.exe"
  exit /b 0
)
npm.cmd run dev
