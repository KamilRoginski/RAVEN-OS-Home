@echo off
setlocal
cd /d "%~dp0"
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 && typeof require('node:zlib').crc32 === 'function' ? 0 : 1)" >nul 2>nul
if errorlevel 1 (
  echo RAVEN needs Node.js 22.2 or newer to connect hardware.
  echo Install the current LTS version from https://nodejs.org/ and run this file again.
  echo To explore the demo without Node.js, open home\index.html.
  pause
  exit /b 1
)
node server.cjs --open
if errorlevel 1 (
  pause
  exit /b 1
)
