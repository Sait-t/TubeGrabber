@echo off
setlocal
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python was not found in PATH.
  echo Install it from https://www.python.org/downloads/ ^(check "Add python.exe to PATH"^) and try again.
  pause
  exit /b 1
)

where yt-dlp >nul 2>nul
if errorlevel 1 echo [WARN] yt-dlp not found in PATH - downloads will fail until you install it: winget install --id yt-dlp.yt-dlp

where ffmpeg >nul 2>nul
if errorlevel 1 echo [WARN] ffmpeg not found in PATH - MP3 conversion / merging will fail until you install it: winget install --id Gyan.FFmpeg

echo Starting TubeGrab helper on http://127.0.0.1:8765 ...
echo Keep this window open while downloading. Close it to stop the helper.
echo.
python server.py %*
pause
