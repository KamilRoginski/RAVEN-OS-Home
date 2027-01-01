@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0" || goto incomplete
rem Windows can unpack just this script when it is opened from a ZIP.
for %%F in (server.cjs homey.cjs brain.cjs localai.cjs release.cjs home\index.html home\app.js home\autolink.js home\homey-ui.js home\style.css home\assets\residence.png) do (
  if not exist "%%F" goto incomplete
)
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 && typeof require('node:zlib').crc32 === 'function' ? 0 : 1)" >nul 2>nul
if errorlevel 1 (
  echo RAVEN needs Node.js 22.2 or newer to connect hardware.
  echo Install the current LTS version from https://nodejs.org/ and run this file again.
  echo To explore the demo without Node.js, open home\index.html.
  pause
  exit /b 1
)
if /i "%~1"=="--no-browser" (
  node ".\server.cjs"
) else (
  node ".\server.cjs" --open
)
if errorlevel 1 (
  pause
  exit /b 1
)
exit /b 0

:incomplete
echo RAVEN OS cannot find all the app files.
echo.
echo 1. Close this window and return to the original ZIP in File Explorer.
echo 2. Right-click the ZIP, select Extract All, then select Extract.
echo 3. Open the extracted folder and run Start_RAVEN.cmd beside server.cjs.
echo.
echo Keep the home folder and the .cjs files together with the launcher.
pause
exit /b 1
