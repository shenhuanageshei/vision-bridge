@echo off
REM Start the vision-bridge Codex vision proxy in a minimized window.
REM Reads VISION_BRIDGE_PROXY_* from repo\.env or environment variables.
REM Stop with stop-codex-proxy.bat
start "" /min cmd /c "node dist\proxy\server.js > proxy.log 2>&1"
echo Codex proxy started (minimized). Log: repo\proxy.log
