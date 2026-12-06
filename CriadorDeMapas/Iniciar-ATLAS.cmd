@echo off
setlocal
set "ROOT=%~dp0"

if not exist "%ROOT%Start-Atlas.ps1" (
  echo Arquivo de inicializacao ausente: "%ROOT%Start-Atlas.ps1"
  pause
  exit /b 1
)
if not exist "%ROOT%wwwroot\index.html" (
  echo Arquivo principal do ATLAS ausente: "%ROOT%wwwroot\index.html"
  pause
  exit /b 1
)

powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%ROOT%Start-Atlas.ps1"
set "RESULT=%ERRORLEVEL%"
if not "%RESULT%"=="0" (
  echo.
  echo O ATLAS nao foi iniciado. Verifique a mensagem acima.
  pause
)
exit /b %RESULT%
