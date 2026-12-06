$ErrorActionPreference = "Stop"
$root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "wwwroot"))
$prefix = "http://localhost:5175/"
$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add($prefix)

$contentTypes = @{
    ".html" = "text/html; charset=utf-8"
    ".css" = "text/css; charset=utf-8"
    ".js" = "text/javascript; charset=utf-8"
    ".mjs" = "text/javascript; charset=utf-8"
    ".json" = "application/json; charset=utf-8"
    ".svg" = "image/svg+xml"
    ".png" = "image/png"
    ".ico" = "image/x-icon"
}

try {
    $listener.Start()
    Write-Host "Atlas está disponível em $prefix"
    Write-Host "Pressione Ctrl+C para encerrar o servidor local."
    try {
        Start-Process -FilePath $prefix -ErrorAction Stop
    }
    catch {
        Write-Warning "Não foi possível abrir o navegador automaticamente. Acesse $prefix manualmente."
    }

    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $response = $context.Response
        try {
            if ($context.Request.HttpMethod -notin @("GET", "HEAD")) {
                $response.StatusCode = 405
                $response.Headers.Add("Allow", "GET, HEAD")
                continue
            }

            $relativePath = [System.Uri]::UnescapeDataString($context.Request.Url.AbsolutePath.TrimStart("/"))
            if ([string]::IsNullOrWhiteSpace($relativePath)) {
                $relativePath = "index.html"
            }

            $filePath = [System.IO.Path]::GetFullPath((Join-Path $root $relativePath.Replace("/", [System.IO.Path]::DirectorySeparatorChar)))
            if (-not $filePath.StartsWith($root + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase) -and
                -not $filePath.Equals((Join-Path $root "index.html"), [System.StringComparison]::OrdinalIgnoreCase)) {
                $response.StatusCode = 404
                continue
            }
            if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) {
                $response.StatusCode = 404
                continue
            }

            $extension = [System.IO.Path]::GetExtension($filePath).ToLowerInvariant()
            if (-not $contentTypes.ContainsKey($extension)) {
                $response.StatusCode = 415
                continue
            }

            $response.StatusCode = 200
            $response.ContentType = $contentTypes[$extension]
            $response.Headers.Add("Cache-Control", "no-store")
            $response.Headers.Add("X-Content-Type-Options", "nosniff")
            $response.Headers.Add("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: data:; script-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")

            if ($context.Request.HttpMethod -eq "GET") {
                $bytes = [System.IO.File]::ReadAllBytes($filePath)
                $response.ContentLength64 = $bytes.Length
                $response.OutputStream.Write($bytes, 0, $bytes.Length)
            }
        }
        catch {
            $response.StatusCode = 500
        }
        finally {
            $response.Close()
        }
    }
}
catch [System.Management.Automation.PipelineStoppedException] {
    Write-Host "Servidor local encerrado."
}
catch {
    Write-Host "Falha ao iniciar ou manter o servidor local: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
finally {
    if ($listener.IsListening) {
        $listener.Stop()
    }
    $listener.Close()
}
