@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0.." || exit /b 1
set "PYTHONNOUSERSITE=1"
set "PYTHONPATH="
set "RUNPY="
if exist "private\scan-deps\pycolmap" set "PYTHONPATH=%CD%\private\scan-deps"
if exist "private\scan-venv\Scripts\python.exe" set "RUNPY=%CD%\private\scan-venv\Scripts\python.exe"
if not defined RUNPY if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set "RUNPY=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not defined RUNPY goto setup
"%RUNPY%" -c "import pycolmap, tkinter, av, PIL, numpy" >nul 2>nul
if errorlevel 1 goto setup
"%RUNPY%" tools\scan_home.py
if errorlevel 1 pause
exit /b
:setup
echo Set up Python and the scan packages using tools\SCAN.md, then run this launcher again.
pause
exit /b 1
