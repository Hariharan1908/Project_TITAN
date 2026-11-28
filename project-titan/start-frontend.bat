@echo off
cd /d "%~dp0frontend"
if not exist node_modules (call npm install || goto :error)
call npm run dev -- --open
:error
pause
