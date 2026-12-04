@echo off
cd /d "%~dp0"
title AcadeQR - Servidor de cuentas
set "PYTHON=python"
if exist "backend\.venv\Scripts\python.exe" set "PYTHON=backend\.venv\Scripts\python.exe"
"%PYTHON%" -m uvicorn --app-dir backend app:app --host 127.0.0.1 --port 4180
if errorlevel 1 pause
