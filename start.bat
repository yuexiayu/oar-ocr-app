@echo off
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo Python not found. Please install Python 3.8+ and add it to PATH.
  pause
  exit /b 1
)
python app.py
if errorlevel 1 pause
