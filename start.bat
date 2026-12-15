@echo off
setlocal
cd /d "%~dp0"
if not defined OAR_EXE if exist "%~dp0runtime\oar.exe" set "OAR_EXE=%~dp0runtime\oar.exe"
if not defined OAR_EXE if exist "%~dp0oar.exe" set "OAR_EXE=%~dp0oar.exe"
if not defined OAR_HOME if exist "%~dp0runtime\models" set "OAR_HOME=%~dp0runtime\models"
call "%~dp0legacy\web\start.bat"
