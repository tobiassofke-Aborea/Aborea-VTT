@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Aborea Musik-Bot
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js fehlt. Bitte von https://nodejs.org die LTS-Version installieren,
  echo danach dieses Fenster schliessen und start.bat nochmal doppelklicken.
  echo.
  pause
  exit /b
)
if not exist node_modules (
  echo Erster Start: lade die Bausteine herunter, das dauert einen Moment ...
  call npm install --omit=dev --no-audit --no-fund
  if errorlevel 1 ( pause & exit /b )
)
node bot.js
pause
