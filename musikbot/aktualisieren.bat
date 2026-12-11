@echo off
cd /d "%~dp0"
echo Hole die neuesten Bausteine ...
call npm install --omit=dev --no-audit --no-fund
pause
