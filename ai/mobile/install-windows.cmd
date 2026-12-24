@echo off
setlocal DisableDelayedExpansion
set "ROOT=%~1"
if not defined ROOT if exist "%~dp0..\..\android\app\src\main\AndroidManifest.xml" set "ROOT=%~dp0..\.."
if not defined ROOT set /p "ROOT=WhatToEat source folder (contains android and wechat): "
if not defined ROOT exit /b 1
set "ROOT=%ROOT:"=%"
set "NODE_BIN=node.exe"
where node.exe >nul 2>nul
if errorlevel 1 set "NODE_BIN=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
"%NODE_BIN%" "%~dp0install.mjs" "%ROOT%" --check
if errorlevel 1 goto fail
"%NODE_BIN%" "%~dp0install.mjs" "%ROOT%"
if errorlevel 1 goto fail
echo Done. Rebuild the Android app and open the updated project in WeChat DevTools.
pause
exit /b 0
:fail
echo Installation failed. Check the project folder and Node.js 22 or later.
pause
exit /b 1
