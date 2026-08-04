@echo off
REM Stop the vision-bridge Codex vision proxy.
REM Sends --stop to dist/proxy/server.js, which reads the runtime state file
REM (~/.codex/vision-bridge-proxy.json) and terminates the proxy process.
node dist\proxy\server.js --stop
echo Codex proxy stopped.
