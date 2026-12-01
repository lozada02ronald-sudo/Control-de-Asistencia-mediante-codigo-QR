@echo off
chcp 65001 >nul
title AcadeQR SENA - Servidor de Produccion MVP
echo ======================================================================
echo   ACADEQR SENA - DESPLIEGUE DE SERVIDOR UNIFICADO DE PRODUCCION (MVP)
echo ======================================================================
echo.

echo [1/3] Compilando interfaz React para produccion (dist/)...
call npm run build
if errorlevel 1 (
    echo [ERROR] Fallo la compilacion del frontend.
    pause
    exit /b 1
)

echo.
echo [2/3] Verificando entorno virtual Python FastAPI...
if not exist "backend\.venv\Scripts\python.exe" (
    python -m venv backend\.venv
    backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt email-validator
)

echo.
echo [3/3] Iniciando Servidor Unificado MVP en puerto 8000 (Red Local + Web + API)...
echo   - Aplicacion Web SENA:  http://localhost:8000
echo   - Swagger OpenAPI Docs: http://localhost:8000/docs
echo   - Estado de Salud API:  http://localhost:8000/api/health
echo ======================================================================
cd backend
.\.venv\Scripts\python.exe -m uvicorn app:app --host 0.0.0.0 --port 8000
