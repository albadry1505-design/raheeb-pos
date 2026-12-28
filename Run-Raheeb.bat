@echo off
chcp 65001 >nul
title Raheeb Burger - رهيب برجر

set "APP_DIR=%~dp0"
set "PACKAGED_EXE=%APP_DIR%release\win-unpacked\Raheeb Burger.exe"

if exist "%PACKAGED_EXE%" (
    start "" "%PACKAGED_EXE%"
    exit /b 0
)

cd /d "%APP_DIR%"
if exist "%APP_DIR%node_modules\electron\dist\electron.exe" (
    start "" "%APP_DIR%node_modules\electron\dist\electron.exe" "%APP_DIR%"
    exit /b 0
)

echo [Raheeb Burger] Could not find Raheeb Burger.exe or Electron runtime.
echo Please run "npm install" first.
pause
exit /b 1
