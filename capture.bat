@echo off
REM Capture clipboard image → caps/shot_N.png (auto-numbered)
setlocal
set CAPDIR=d:\workspace\vision-bridge\caps
if not exist "%CAPDIR%" mkdir "%CAPDIR%"

set N=1
:findnum
if exist "%CAPDIR%\shot_%N%.png" (
  set /a N+=1
  goto findnum
)

powershell -ExecutionPolicy Bypass -NoProfile -c ^
  "Add-Type -AssemblyName System.Windows.Forms; ^
   if (-not [System.Windows.Forms.Clipboard]::ContainsImage()) { ^
     Write-Error 'Clipboard has no image'; exit 1 ^
   }; ^
   [System.Windows.Forms.Clipboard]::GetImage().Save('%CAPDIR%\shot_%N%.png', [System.Drawing.Imaging.ImageFormat]::Png); ^
   Write-Output 'Saved: shot_%N%.png'"
