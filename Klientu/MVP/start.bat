@echo off
chcp 65001 >nul
title Система проверок для сети кофеен — демо
cd /d "%~dp0"

echo.
echo   Система проверок для сети кофеен - демонстрационный стенд
echo   -------------------------------------------------------
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [!] Node.js не найден.
  echo.
  echo   Установите Node.js 20 или новее с сайта https://nodejs.org
  echo   и запустите этот файл снова.
  echo.
  pause
  exit /b 1
)

for /f "tokens=*" %%v in ('node -v') do set NODEVER=%%v
echo   Node.js: %NODEVER%
echo   Адрес:   http://127.0.0.1:3000
echo.
echo   Демо-доступы:
echo     администратор:  admin / admin123
echo     сотрудник:      anna  / 123456
echo.
echo   Чтобы остановить - закройте это окно или нажмите Ctrl+C.
echo.

rem браузер откроется через 2 секунды, когда сервер уже поднимется
start "" cmd /c "timeout /t 2 >nul & start "" http://127.0.0.1:3000"

node server.js

echo.
echo   Сервер остановлен.
pause
