@echo off
setlocal
cd /d "%~dp0"
if not defined OAR_EXE if exist "%~dp0runtime\oar.exe" set "OAR_EXE=%~dp0runtime\oar.exe"
if not defined OAR_HOME if exist "%~dp0runtime\models" set "OAR_HOME=%~dp0runtime\models"
if not exist "%~dp0src-tauri\target\release\oar-ocr-app.exe" (
  echo Desktop build missing. Run: pnpm exec tauri build --no-bundle
  pause
  exit /b 1
)
"%~dp0src-tauri\target\release\oar-ocr-app.exe"
