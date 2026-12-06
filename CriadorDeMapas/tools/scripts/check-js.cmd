@echo off
setlocal
set "ROOT=%~dp0..\.."
set "NODE=%ROOT%\tools\node\node.exe"

if not exist "%NODE%" (
  echo Runtime Node.js local ausente: "%NODE%"
  exit /b 1
)

for %%F in ("%ROOT%\wwwroot\src\*.js") do (
  "%NODE%" --check "%%~fF"
  if errorlevel 1 exit /b 1
)

echo Sintaxe JavaScript valida.
