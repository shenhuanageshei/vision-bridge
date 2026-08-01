@echo off
REM Start the vision-bridge clipboard watchdog in a minimized window.
REM Shots auto-save to repo\caps\ as shot_1.png, shot_2.png, ...
REM Stop with stop-clipboard-watch.bat
start "" /min powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0clipboard-watch.ps1"
echo Clipboard watchdog started (minimized). Shots auto-save to repo\caps\.
