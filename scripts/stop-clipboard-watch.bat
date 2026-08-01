@echo off
REM Stop the vision-bridge clipboard watchdog (kills the clipboard-watch.ps1 process).
REM Excludes its own PID: this query's command line contains 'clipboard-watch.ps1',
REM so without $PID -ne $_.ProcessId it would match (and kill) itself.
powershell.exe -NoProfile -Command ^
  "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*clipboard-watch.ps1*' -and $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
echo Clipboard watchdog stopped.
