@echo off
cd /d "%~dp0"
title Mercato - servidor (deja esta ventana abierta, puedes minimizarla)
where py >nul 2>nul
if %errorlevel%==0 ( py servidor.py ) else ( python servidor.py )
echo.
echo El servidor se ha parado. Lee el mensaje de arriba.
pause
