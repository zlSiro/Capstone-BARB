@echo off
rem Lanzador de instalar.ps1 (evita problemas de ExecutionPolicy). Uso: instalar.bat [-SinDb]
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1" %*
pause
