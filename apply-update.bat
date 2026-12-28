@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "release-staging\win-unpacked\Raheeb Burger.exe" (
    echo No staged build found in release-staging.
    pause
    exit /b 1
)
taskkill /F /IM "Raheeb Burger.exe" >nul 2>&1
timeout /t 2 /nobreak >nul
if exist "release\win-unpacked.old" rmdir /s /q "release\win-unpacked.old"
ren "release\win-unpacked" "win-unpacked.old"
if errorlevel 1 (
    echo Could not replace the old build. Close Raheeb Burger and try again.
    pause
    exit /b 1
)
move "release-staging\win-unpacked" "release\win-unpacked" >nul
start "" "%~dp0release\win-unpacked\Raheeb Burger.exe"
exit /b 0
