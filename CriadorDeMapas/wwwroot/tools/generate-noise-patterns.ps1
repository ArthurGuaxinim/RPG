$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\assets\noise"))
$size = 256

function New-PeriodicField([int]$frequency, [int]$seed) {
    $random = [System.Random]::new($seed)
    $field = New-Object 'double[,]' $frequency, $frequency
    for ($y = 0; $y -lt $frequency; $y++) {
        for ($x = 0; $x -lt $frequency; $x++) {
            $field[$x, $y] = $random.NextDouble()
        }
    }
    return ,$field
}

function Get-SmoothNoise([double]$x, [double]$y, [double[,]]$field) {
    $frequency = $field.GetLength(0)
    $px = $x * $frequency / $size
    $py = $y * $frequency / $size
    $x0 = [int][Math]::Floor($px) % $frequency
    $y0 = [int][Math]::Floor($py) % $frequency
    $x1 = ($x0 + 1) % $frequency
    $y1 = ($y0 + 1) % $frequency
    $fx = $px - [Math]::Floor($px)
    $fy = $py - [Math]::Floor($py)
    $fx = $fx * $fx * (3 - 2 * $fx)
    $fy = $fy * $fy * (3 - 2 * $fy)
    $top = $field[$x0, $y0] * (1 - $fx) + $field[$x1, $y0] * $fx
    $bottom = $field[$x0, $y1] * (1 - $fx) + $field[$x1, $y1] * $fx
    return $top * (1 - $fy) + $bottom * $fy
}

function Write-Pattern([string]$relativePath, [string]$kind, [int]$seed) {
    $path = Join-Path $root $relativePath
    [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($path)) | Out-Null
    $bitmap = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
        $fields = @(
            (New-PeriodicField 4 ($seed + 1)),
            (New-PeriodicField 8 ($seed + 2)),
            (New-PeriodicField 16 ($seed + 3)),
            (New-PeriodicField 32 ($seed + 4))
        )
        $points = @()
        if ($kind -eq "cellular") {
            $random = [System.Random]::new($seed + 5)
            for ($index = 0; $index -lt 28; $index++) {
                $pointX = $random.NextDouble() * $size
                $pointY = $random.NextDouble() * $size
                $points += ,([double[]]@($pointX, $pointY))
            }
        }
        for ($y = 0; $y -lt $size; $y++) {
            for ($x = 0; $x -lt $size; $x++) {
                $n1 = Get-SmoothNoise $x $y $fields[0]
                $n2 = Get-SmoothNoise $x $y $fields[1]
                $n3 = Get-SmoothNoise $x $y $fields[2]
                $n4 = Get-SmoothNoise $x $y $fields[3]
                if ($kind -eq "ripple") {
                    $wave = 0.5 + 0.28 * [Math]::Sin(2 * [Math]::PI * (5 * $x + 3 * $y) / $size)
                    $value = 0.62 * $wave + 0.38 * $n3
                } elseif ($kind -eq "cellular") {
                    $closest = $size
                    foreach ($point in $points) {
                        $dx = [Math]::Abs($x - $point[0])
                        $dy = [Math]::Abs($y - $point[1])
                        $dx = [Math]::Min($dx, $size - $dx)
                        $dy = [Math]::Min($dy, $size - $dy)
                        $closest = [Math]::Min($closest, [Math]::Sqrt($dx * $dx + $dy * $dy))
                    }
                    $value = 0.7 * ($closest / 32) + 0.3 * $n2
                } else {
                    $value = 0.42 * $n1 + 0.3 * $n2 + 0.2 * $n3 + 0.08 * $n4
                }
                $gray = [Math]::Max(0, [Math]::Min(255, [int][Math]::Round(28 + $value * 204)))
                $bitmap.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(255, $gray, $gray, $gray))
            }
        }
        $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
        Write-Output "$relativePath $($bitmap.Width)x$($bitmap.Height) $((Get-Item -LiteralPath $path).Length) bytes"
    } finally {
        $bitmap.Dispose()
    }
}

Write-Pattern "terrain\grain.png" "grain" 7101
Write-Pattern "water\ripple.png" "ripple" 7102
Write-Pattern "transitions\erosion.png" "cellular" 7103
Write-Pattern "general\cloud.png" "cloud" 7104
