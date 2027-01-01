@echo off
setlocal
chcp 65001 >nul
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"
set "ROOT_DIR=%~dp0"

where python >nul 2>&1
if %errorlevel%==0 (
  python "%ROOT_DIR%platform\start_local.py" %*
  goto :eof
)

where py >nul 2>&1
if %errorlevel%==0 (
  py -3 "%ROOT_DIR%platform\start_local.py" %*
  goto :eof
)

if exist "%USERPROFILE%\.workbuddy\binaries\python\envs\default\Scripts\python.exe" (
  "%USERPROFILE%\.workbuddy\binaries\python\envs\default\Scripts\python.exe" "%ROOT_DIR%platform\start_local.py" %*
  goto :eof
)

echo [ERROR] Python 3.10+ not found in PATH.
echo Please install Python and dependencies: pip install fastapi uvicorn langgraph httpx pytest
pause
exit /b 1
