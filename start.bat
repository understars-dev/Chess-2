@echo off
title Chess Server
cd /d "%~dp0"

if not exist node_modules (
    echo Installing dependencies...
    call npm install
    if errorlevel 1 (
        echo.
        echo npm install failed.
        pause
        exit /b 1
    )
)

echo.
echo Starting Chess Server...
echo Open http://localhost:3000
echo.
call npm start
pause
