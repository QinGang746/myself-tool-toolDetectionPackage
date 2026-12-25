@echo off
rem EnvKit environment check / install tool launcher (Windows)
rem Double-click to open GUI. For CLI pass arguments, e.g.:
rem   start-envkit-tool.bat -Cli -CheckAll
chcp 65001 >nul 2>&1
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0envkit-tool.ps1" %*
if errorlevel 1 exit /b %errorlevel%
