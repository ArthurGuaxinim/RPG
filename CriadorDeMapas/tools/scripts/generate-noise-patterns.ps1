$ErrorActionPreference = "Stop"

$generator = @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class AtlasNoisePatternGenerator
{
    private const int Size = 512;

    private static double RandomValue(int x, int y, int seed)
    {
        unchecked
        {
            uint value = (uint)(x * 374761393 ^ y * 668265263 ^ seed * 1442695041);
            value = (value ^ (value >> 13)) * 1274126177;
            value ^= value >> 16;
            return value / (double)uint.MaxValue;
        }
    }

    private static double Smooth(double value)
    {
        return value * value * (3 - 2 * value);
    }

    private static double LatticeNoise(int x, int y, int width, int height, int cells, int seed)
    {
        int cellsX = Math.Max(1, (int)Math.Round(cells * width / (double)Size));
        int cellsY = Math.Max(1, (int)Math.Round(cells * height / (double)Size));
        double gridX = x * cellsX / (double)width;
        double gridY = y * cellsY / (double)height;
        int left = (int)Math.Floor(gridX);
        int top = (int)Math.Floor(gridY);
        double tx = Smooth(gridX - left);
        double ty = Smooth(gridY - top);
        double a = RandomValue(left % cellsX, top % cellsY, seed);
        double b = RandomValue((left + 1) % cellsX, top % cellsY, seed);
        double c = RandomValue(left % cellsX, (top + 1) % cellsY, seed);
        double d = RandomValue((left + 1) % cellsX, (top + 1) % cellsY, seed);
        return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }

    private static double FractalNoise(int x, int y, int width, int height, int[] cells, double[] amplitudes, int seed)
    {
        double total = 0;
        double amplitudeSum = 0;
        for (int index = 0; index < cells.Length; index++)
        {
            total += LatticeNoise(x, y, width, height, cells[index], seed + index * 7919) * amplitudes[index];
            amplitudeSum += amplitudes[index];
        }
        return total / amplitudeSum;
    }

    private static double CellularNoise(int x, int y, int width, int height, int cells, int seed)
    {
        int cellsX = Math.Max(1, (int)Math.Round(cells * width / (double)Size));
        int cellsY = Math.Max(1, (int)Math.Round(cells * height / (double)Size));
        double gridX = x * cellsX / (double)width;
        double gridY = y * cellsY / (double)height;
        int centerX = (int)Math.Floor(gridX);
        int centerY = (int)Math.Floor(gridY);
        double nearest = 2;
        for (int offsetY = -1; offsetY <= 1; offsetY++)
        {
            int cellY = centerY + offsetY;
            int wrappedY = ((cellY % cellsY) + cellsY) % cellsY;
            double pointY = cellY + RandomValue(0, wrappedY, seed + 17) * .8 + .1;
            for (int offsetX = -1; offsetX <= 1; offsetX++)
            {
                int cellX = centerX + offsetX;
                int wrappedX = ((cellX % cellsX) + cellsX) % cellsX;
                double pointX = cellX + RandomValue(wrappedX, wrappedY, seed + 31) * .8 + .1;
                nearest = Math.Min(nearest, Math.Sqrt(Math.Pow(gridX - pointX, 2) + Math.Pow(gridY - pointY, 2)));
            }
        }
        return Math.Min(1, nearest / .72);
    }

    private static double Field(string kind, int x, int y, int width, int height)
    {
        if (kind == "terrain-grain")
            return FractalNoise(x, y, width, height,
                new int[] { 4, 10, 24, 56, 120, 240 },
                new double[] { .24, .22, .20, .17, .11, .06 }, 104729);
        if (kind == "general-cloud")
            return FractalNoise(x, y, width, height,
                new int[] { 2, 4, 8, 16, 32, 64 },
                new double[] { .30, .25, .19, .13, .08, .05 }, 130363);
        if (kind == "transition-erosion")
        {
            double cells = CellularNoise(x, y, width, height, 14, 155921);
            double details = FractalNoise(x, y, width, height,
                new int[] { 5, 11, 23, 47 },
                new double[] { .42, .29, .18, .11 }, 196613);
            return cells * .58 + details * .42;
        }
        if (kind == "water-ripple")
        {
            double warp = FractalNoise(x, y, width, height,
                new int[] { 3, 6, 12 },
                new double[] { .48, .32, .20 }, 262147) - .5;
            double phase = y / (double)height * 8 + warp * .72 +
                Math.Sin(x / (double)width * Math.PI * 8) * .10;
            double waves = Math.Sin(Math.PI * 2 * phase) * .5 + .5;
            double details = FractalNoise(x, y, width, height,
                new int[] { 8, 20, 48, 112 },
                new double[] { .42, .30, .18, .10 }, 327673);
            return waves * .62 + details * .38;
        }
        throw new ArgumentException("Padrão de ruído desconhecido: " + kind);
    }

    public static void Generate(string kind, string path)
    {
        int contrast = kind == "transition-erosion" ? 138 : kind == "water-ripple" ? 96 :
            kind == "terrain-grain" ? 104 : 86;
        using (Bitmap bitmap = new Bitmap(Size, Size, PixelFormat.Format32bppArgb))
        {
            Rectangle bounds = new Rectangle(0, 0, Size, Size);
            BitmapData data = bitmap.LockBits(bounds, ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
            try
            {
                int stride = Math.Abs(data.Stride);
                byte[] pixels = new byte[stride * Size];
                for (int y = 0; y < Size; y++)
                {
                    int row = y * stride;
                    for (int x = 0; x < Size; x++)
                    {
                        int shade = Math.Max(0, Math.Min(255,
                            (int)Math.Round(128 + (Field(kind, x, y, Size, Size) - .5) * contrast)));
                        int index = row + x * 4;
                        pixels[index] = (byte)shade;
                        pixels[index + 1] = (byte)shade;
                        pixels[index + 2] = (byte)shade;
                        pixels[index + 3] = 255;
                    }
                }
                Marshal.Copy(pixels, 0, data.Scan0, pixels.Length);
            }
            finally { bitmap.UnlockBits(data); }
            bitmap.Save(path, ImageFormat.Png);
        }
    }
}
'@

Add-Type -TypeDefinition $generator -ReferencedAssemblies "System.Drawing.dll"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$patterns = @{
    "terrain-grain" = "wwwroot\assets\noise\terrain\grain.png"
    "water-ripple" = "wwwroot\assets\noise\water\ripple.png"
    "transition-erosion" = "wwwroot\assets\noise\transitions\erosion.png"
    "general-cloud" = "wwwroot\assets\noise\general\cloud.png"
}
foreach ($id in $patterns.Keys) {
    $path = Join-Path $root $patterns[$id]
    [AtlasNoisePatternGenerator]::Generate($id, $path)
    Write-Output "Generated $id ($path)"
}
