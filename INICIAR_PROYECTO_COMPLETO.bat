@echo off
cd /d "%~dp0"
title AcadeQR
call npm.cmd run dev
if errorlevel 1 pause
