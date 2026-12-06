$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$apiDirectory = Join-Path $root 'COTVRPG.Api'
$url = 'http://localhost:5226'
$mutex = New-Object System.Threading.Mutex($false, 'Local\COTVRPG.Launcher')
$ownsMutex = $false
$server = $null
$startedHere = $false
$stdoutLog = $null
$stderrLog = $null

function Test-CotvrpgReady {
    try {
        $response = Invoke-WebRequest -Uri "$url/api/health" -UseBasicParsing -TimeoutSec 2
        return $response.StatusCode -eq 200 -and $response.Content -match '"service"\s*:\s*"cotvrpg"'
    }
    catch {
        return $false
    }
}

function Wait-CotvrpgReady([int]$Seconds) {
    for ($attempt = 0; $attempt -lt $Seconds; $attempt++) {
        if (Test-CotvrpgReady) { return $true }
        Start-Sleep -Seconds 1
    }
    return $false
}

try {
    try {
        $ownsMutex = $mutex.WaitOne(0)
    }
    catch [System.Threading.AbandonedMutexException] {
        $ownsMutex = $true
    }
    if (-not $ownsMutex) {
        throw 'Outra instancia do launcher esta ativa. Ela nao sera reutilizada; feche-a pela janela proprietaria antes de tentar novamente.'
    }

    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort 5226 -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique)
    if ($listeners.Count -gt 0) {
        $listenerDetails = foreach ($processId in $listeners) {
            $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $processId" -ErrorAction SilentlyContinue
            if ($processInfo) {
                "$($processInfo.Name) PID $processId"
            }
            else {
                "PID $processId"
            }
        }
        throw "A porta 5226 ja esta ocupada ($($listenerDetails -join ', ')). O launcher nao reutiliza nem encerra processos existentes; feche a instancia pela janela proprietaria."
    }

    $dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
    if (-not $dotnet) {
        throw 'O .NET nao foi encontrado. Instale o runtime do .NET 8 e tente novamente.'
    }
    $runtimes = & $dotnet.Source --list-runtimes 2>$null
    if (-not ($runtimes | Where-Object { $_ -match '^Microsoft\.NETCore\.App 8\.' })) {
        throw 'O runtime Microsoft.NETCore.App 8.x nao esta instalado.'
    }

    $frontendDirectory = Join-Path $root 'COTVRPG.Web'
    $frontendIndex = Join-Path $apiDirectory 'wwwroot\index.html'
    $assembly = Join-Path $apiDirectory 'bin\Debug\net8.0\COTVRPG.Api.dll'

    $webSourceFiles = Get-ChildItem $frontendDirectory -Recurse -File -Include *.ts,*.tsx,*.css,*.html,*.json |
        Where-Object { $_.FullName -notmatch '\\(node_modules|dist)(\\|$)' }
    $latestWebSource = ($webSourceFiles | Measure-Object -Property LastWriteTimeUtc -Maximum).Maximum
    $needsFrontendBuild = -not (Test-Path $frontendIndex) -or
        ($latestWebSource -and $latestWebSource -gt (Get-Item $frontendIndex).LastWriteTimeUtc)

    $apiSourceFiles = Get-ChildItem $apiDirectory -Recurse -File -Include *.cs,*.csproj |
        Where-Object { $_.FullName -notmatch '\\(bin|obj|wwwroot)(\\|$)' }
    $latestApiSource = ($apiSourceFiles | Measure-Object -Property LastWriteTimeUtc -Maximum).Maximum
    $needsApiBuild = -not (Test-Path $assembly) -or
        ($latestApiSource -and (Test-Path $assembly) -and
            $latestApiSource -gt (Get-Item $assembly).LastWriteTimeUtc)

    if ($needsFrontendBuild) {
        $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
        if (-not $npm) {
            throw 'O frontend precisa ser compilado, mas o Node.js/npm nao foi encontrado.'
        }
        Push-Location $frontendDirectory
        try {
            if (-not (Test-Path (Join-Path $frontendDirectory 'node_modules'))) {
                Write-Host 'Instalando as dependencias do frontend pela primeira vez...'
                & $npm.Source ci
                if ($LASTEXITCODE -ne 0) { throw 'Falha ao instalar dependencias do frontend.' }
            }
            Write-Host 'Publicando o frontend integrado ao backend...'
            & $npm.Source run build
            if ($LASTEXITCODE -ne 0) { throw 'Falha ao compilar o frontend.' }
        }
        finally {
            Pop-Location
        }
    }

    if ($needsApiBuild) {
        $sdks = & $dotnet.Source --list-sdks 2>$null
        if (-not ($sdks | Where-Object { $_ -match '^8\.' })) {
            throw 'O codigo mudou e precisa ser compilado, mas o SDK do .NET 8 nao esta instalado.'
        }
        Write-Host 'Compilando o backend atualizado...'
        & $dotnet.Source build (Join-Path $root 'COTVRPG.sln') --configuration Debug
        if ($LASTEXITCODE -ne 0) { throw 'Falha ao compilar o backend.' }
        $assembly = Join-Path $apiDirectory 'bin\Debug\net8.0\COTVRPG.Api.dll'
    }

    if (-not (Test-Path $assembly)) {
        throw 'O backend compilado nao foi encontrado em bin\Debug ou bin\Release.'
    }
    if (-not (Test-Path $frontendIndex)) {
        throw 'O frontend integrado nao foi encontrado em COTVRPG.Api\wwwroot.'
    }

    $env:ASPNETCORE_ENVIRONMENT = 'Development'
    $env:ASPNETCORE_URLS = $url
    $logDirectory = Join-Path $env:TEMP 'COTVRPG'
    New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
    $logPrefix = Join-Path $logDirectory ("backend-$PID")
    $stdoutLog = "$logPrefix.stdout.log"
    $stderrLog = "$logPrefix.stderr.log"
    $server = Start-Process -FilePath $dotnet.Source `
        -ArgumentList @($assembly, '--urls', $url) `
        -WorkingDirectory $apiDirectory -NoNewWindow -PassThru `
        -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog
    $startedHere = $true
    Write-Host 'Iniciando o backend COTV RPG...'

    if (-not (Wait-CotvrpgReady 60)) {
        if ($server.HasExited) {
            throw "O backend encerrou durante a inicializacao (codigo $($server.ExitCode)). Logs: $stderrLog"
        }
        throw "O backend nao respondeu ao health check em 60 segundos. Logs: $stderrLog"
    }

    Write-Host "Aplicacao pronta em $url"
    Start-Process $url
    Write-Host 'O servidor permanecera ativo nesta janela. Pressione Ctrl+C para encerra-lo.'
    $server.WaitForExit()
    Write-Host 'Servidor COTV RPG encerrado.'
}
catch {
    Write-Host "Falha ao iniciar o COTV RPG: $($_.Exception.Message)" -ForegroundColor Red
    if ($stderrLog -and (Test-Path $stderrLog)) {
        Write-Host '--- erro de inicializacao do backend ---' -ForegroundColor Yellow
        Get-Content -LiteralPath $stderrLog -Tail 40
    }
    if ($stdoutLog -and (Test-Path $stdoutLog)) {
        Write-Host '--- saida do backend ---' -ForegroundColor Yellow
        Get-Content -LiteralPath $stdoutLog -Tail 40
    }
    exit 1
}
finally {
    if ($startedHere -and $server -and -not $server.HasExited) {
        Stop-Process -Id $server.Id -ErrorAction SilentlyContinue
    }
    if ($ownsMutex) {
        $mutex.ReleaseMutex()
    }
    $mutex.Dispose()
}
