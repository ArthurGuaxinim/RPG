@echo off
setlocal EnableExtensions
title Iniciar COTV RPG

for %%I in ("%~dp0.") do set "ROOT=%%~fI"
set "API_DIR=%ROOT%\COTVRPG.Api"
set "WEB_DIR=%ROOT%\COTVRPG.Web"
set "DLL=%API_DIR%\bin\Debug\net8.0\COTVRPG.Api.dll"
set "URL=http://localhost:5226"
set "LOG_DIR=%TEMP%\COTVRPG"
set "LOG=%LOG_DIR%\backend-launcher.log"
set "HEALTH_FILE=%LOG_DIR%\health-%RANDOM%.json"
set "PORT_PID="
set "DOTNET_EXE="

if not exist "%API_DIR%\COTVRPG.Api.csproj" (
    set "FAIL=Projeto da API nao encontrado em %API_DIR%."
    goto :Fail
)
if not exist "%WEB_DIR%\package.json" (
    set "FAIL=Projeto do frontend nao encontrado em %WEB_DIR%."
    goto :Fail
)

for /f "delims=" %%I in ('where.exe dotnet 2^>nul') do if not defined DOTNET_EXE set "DOTNET_EXE=%%I"
if not defined DOTNET_EXE (
    set "FAIL=.NET nao encontrado. Instale o SDK do .NET 8 e o runtime ASP.NET Core 8."
    goto :Fail
)
"%DOTNET_EXE%" --list-runtimes | findstr /B /C:"Microsoft.AspNetCore.App 8." >nul
if errorlevel 1 (
    set "FAIL=O runtime Microsoft.AspNetCore.App 8.x nao esta instalado."
    goto :Fail
)
"%DOTNET_EXE%" --list-sdks | findstr /B /C:"8." >nul
if errorlevel 1 (
    set "FAIL=O SDK do .NET 8 e necessario para compilar o backend."
    goto :Fail
)
where.exe node.exe >nul 2>nul
if errorlevel 1 (
    set "FAIL=Node.js nao encontrado. Instale o Node.js e tente novamente."
    goto :Fail
)
where.exe npm.cmd >nul 2>nul
if errorlevel 1 (
    set "FAIL=npm.cmd nao encontrado. Reinstale ou corrija a instalacao do Node.js."
    goto :Fail
)
if not exist "%WEB_DIR%\node_modules" (
    set "FAIL=Dependencias do frontend ausentes. Execute npm.cmd ci em COTVRPG.Web e tente novamente."
    goto :Fail
)
where.exe curl.exe >nul 2>nul
if errorlevel 1 (
    set "FAIL=curl.exe nao encontrado; e necessario para verificar o health check."
    goto :Fail
)

for /f "tokens=5" %%P in ('netstat -ano -p tcp ^| findstr /R /C:":5226 .*LISTENING"') do set "PORT_PID=%%P"
if defined PORT_PID (
    echo A porta 5226 ja esta ocupada pelo PID %PORT_PID%.
    tasklist /FI "PID eq %PORT_PID%" /FO LIST
    set "FAIL=Feche a instancia existente pela janela que a iniciou; o launcher nao encerra processos."
    goto :Fail
)

if not exist "%LOG_DIR%" mkdir "%LOG_DIR%" >nul 2>nul

echo Compilando o frontend atualizado...
pushd "%WEB_DIR%"
call npm.cmd run build
if errorlevel 1 (
    popd
    set "FAIL=O build do frontend falhou."
    goto :Fail
)
popd

echo Compilando o backend...
pushd "%ROOT%"
call "%DOTNET_EXE%" build "%ROOT%\COTVRPG.sln" --configuration Debug --no-restore
if errorlevel 1 (
    popd
    set "FAIL=O build do backend falhou."
    goto :Fail
)
popd

if not exist "%DLL%" (
    set "FAIL=A DLL compilada nao foi encontrada: %DLL%."
    goto :Fail
)
if not exist "%API_DIR%\wwwroot\index.html" (
    set "FAIL=O frontend compilado nao foi encontrado em COTVRPG.Api\wwwroot."
    goto :Fail
)

set "ASPNETCORE_ENVIRONMENT=Development"
set "ASPNETCORE_URLS=%URL%"
cd /d "%API_DIR%"
echo Iniciando o backend. Log: %LOG%
start "COTV RPG API" /MIN cmd.exe /D /C ""%DOTNET_EXE%" "%DLL%" --urls "%URL%" > "%LOG%" 2>&1"

for /L %%I in (1,1,60) do (
    call :CheckReady
    if not errorlevel 1 goto :Ready
    call :CheckLoadFailure
    if not errorlevel 1 goto :BackendFailure
    ping -n 2 127.0.0.1 >nul
)
set "FAIL=O backend nao ficou pronto em 60 segundos. Verifique o log abaixo."
goto :FailWithLog

:Ready
del /Q "%HEALTH_FILE%" >nul 2>nul
echo Backend pronto em %URL%.
start "" "%URL%"
echo O backend permanece na janela minimizada "COTV RPG API".
echo Feche essa janela para encerrar o servidor.
ping -n 5 127.0.0.1 >nul
exit /b 0

:BackendFailure
set "FAIL=O runtime nao conseguiu iniciar a DLL. O log abaixo contem o erro."
goto :FailWithLog

:CheckReady
curl.exe --fail --silent --show-error --max-time 2 -o "%HEALTH_FILE%" "%URL%/api/health" >nul 2>nul
if errorlevel 1 exit /b 1
findstr /I /C:"cotvrpg" "%HEALTH_FILE%" >nul
if errorlevel 1 exit /b 1
exit /b 0

:CheckLoadFailure
if not exist "%LOG%" exit /b 1
findstr /I /C:"0x800711C7" /C:"FileLoadException" /C:"Code Integrity" "%LOG%" >nul
if errorlevel 1 exit /b 1
exit /b 0

:FailWithLog
echo.
echo --- Log do backend ---
if exist "%LOG%" type "%LOG%"
goto :Fail

:Fail
echo.
echo FALHA: %FAIL%
if defined HEALTH_FILE del /Q "%HEALTH_FILE%" >nul 2>nul
pause
exit /b 1
