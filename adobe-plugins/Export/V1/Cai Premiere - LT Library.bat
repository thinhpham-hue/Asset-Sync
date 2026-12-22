@echo off
chcp 65001 >nul
if not exist "%~dp0files\install.ps1" (
  echo Hay giai nen toan bo thu muc truoc khi cai.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0files\install.ps1" -App pre
set RC=%ERRORLEVEL%
echo.
pause
exit /b %RC%
