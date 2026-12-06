using System.Security.Claims;
using COTVRPG.Api.Auth;
using COTVRPG.Api.Data;
using COTVRPG.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using System.IO.Compression;
using System.Text.Json;
using System.Text;

namespace COTVRPG.Api;

public static class MapEndpoints
{
    private static Guid CurrentUser(ClaimsPrincipal principal) =>
        Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);

    public static void MapMapEndpoints(this WebApplication app)
    {
        var maps = app.MapGroup("/api/campaigns/{campaignId:guid}/maps").RequireAuthorization();

        maps.MapGet("", async (Guid campaignId, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var member = await db.CampaignMembers.SingleOrDefaultAsync(x =>
                x.CampaignId == campaignId && x.UserId == userId && x.Status == "active");
            if (member is null)
                return Results.Forbid();
            var items = await db.CampaignMaps.Where(x => x.CampaignId == campaignId)
                .ToListAsync();
            items.Sort((left, right) => right.UpdatedAt.CompareTo(left.UpdatedAt));
            return Results.Ok(items.Select(MapObject));
        });

        maps.MapPost("", async (Guid campaignId, CreateMapRequest request, AppDbContext db,
            ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == campaignId);
            if (campaign is null)
                return Results.NotFound(new ApiError("campaign_not_found", "Campanha não encontrada."));
            if (campaign.OwnerId != userId)
                return Results.Forbid();
            if (!ValidateMap(request.Name, request.Width, request.Height, request.GridSize,
                request.GridColor, request.BackgroundColor, request.GridOpacity,
                request.GridThickness, request.ScaleSize, out var error))
                return Results.BadRequest(error);
            if (string.IsNullOrWhiteSpace(request.Unit) || request.Unit.Length > 32)
                return Results.BadRequest(new ApiError("invalid_unit", "A unidade do mapa é inválida."));

            var map = new CampaignMap
            {
                CampaignId = campaignId,
                Name = request.Name.Trim(),
                Description = request.Description?.Trim(),
                Width = request.Width,
                Height = request.Height,
                ImageUrl = null,
                Unit = request.Unit.Trim(),
                ScaleSize = request.ScaleSize,
                GridEnabled = request.GridEnabled,
                GridSize = request.GridSize,
                GridColor = request.GridColor,
                GridOpacity = request.GridOpacity,
                GridThickness = request.GridThickness,
                GridOffsetX = request.GridOffsetX,
                GridOffsetY = request.GridOffsetY,
                BackgroundColor = request.BackgroundColor,
                FogEnabled = request.FogEnabled
            };
            db.CampaignMaps.Add(map);
            campaign.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
            return Results.Created($"/api/campaigns/{campaignId}/maps/{map.Id}", MapObject(map));
        });

        maps.MapGet("/{mapId:guid}", async (Guid campaignId, Guid mapId,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var member = await db.CampaignMembers.SingleOrDefaultAsync(x =>
                x.CampaignId == campaignId && x.UserId == userId && x.Status == "active");
            if (member is null)
                return Results.Forbid();
            var map = await db.CampaignMaps.SingleOrDefaultAsync(x =>
                x.Id == mapId && x.CampaignId == campaignId);
            return map is null
                ? Results.NotFound(new ApiError("map_not_found", "Mapa não encontrado."))
                : Results.Ok(MapObject(map));
        });

        maps.MapGet("/{mapId:guid}/image-file", async (Guid campaignId, Guid mapId,
            AppDbContext db, ClaimsPrincipal principal, IWebHostEnvironment environment) =>
        {
            var userId = CurrentUser(principal);
            if (!await db.CampaignMembers.AnyAsync(x =>
                    x.CampaignId == campaignId && x.UserId == userId && x.Status == "active"))
                return Results.Forbid();
            var map = await db.CampaignMaps.AsNoTracking().SingleOrDefaultAsync(x =>
                x.Id == mapId && x.CampaignId == campaignId);
            if (map is null)
                return Results.NotFound(new ApiError("map_not_found", "Mapa não encontrado."));
            var path = PrivateUploadFiles.ResolveMapPath(environment, campaignId, map.ImageUrl);
            if (path is null || !File.Exists(path))
                return Results.NotFound(new ApiError("map_image_not_found", "Imagem do mapa não encontrada."));
            var contentType = Path.GetExtension(path).ToLowerInvariant() switch
            {
                ".png" => "image/png",
                ".jpg" or ".jpeg" => "image/jpeg",
                ".webp" => "image/webp",
                _ => "application/octet-stream"
            };
            return Results.File(path, contentType);
        });

        maps.MapPut("/{mapId:guid}", async (Guid campaignId, Guid mapId,
            UpdateMapRequest request, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == campaignId);
            if (campaign is null)
                return Results.NotFound();
            if (campaign.OwnerId != userId)
                return Results.Forbid();
            var map = await db.CampaignMaps.SingleOrDefaultAsync(x =>
                x.Id == mapId && x.CampaignId == campaignId);
            if (map is null)
                return Results.NotFound(new ApiError("map_not_found", "Mapa não encontrado."));
            if (!ValidateMap(request.Name, request.Width, request.Height, request.GridSize,
                request.GridColor, request.BackgroundColor, request.GridOpacity,
                request.GridThickness, request.ScaleSize, out var error))
                return Results.BadRequest(error);
            if (string.IsNullOrWhiteSpace(request.Unit) || request.Unit.Length > 32)
                return Results.BadRequest(new ApiError("invalid_unit", "A unidade do mapa é inválida."));

            map.Name = request.Name.Trim();
            map.Description = request.Description?.Trim();
            map.Width = request.Width;
            map.Height = request.Height;
            map.Unit = request.Unit.Trim();
            map.ScaleSize = request.ScaleSize;
            map.GridEnabled = request.GridEnabled;
            map.GridSize = request.GridSize;
            map.GridColor = request.GridColor;
            map.GridOpacity = request.GridOpacity;
            map.GridThickness = request.GridThickness;
            map.GridOffsetX = request.GridOffsetX;
            map.GridOffsetY = request.GridOffsetY;
            map.BackgroundColor = request.BackgroundColor;
            map.FogEnabled = request.FogEnabled;
            map.UpdatedAt = DateTimeOffset.UtcNow;
            campaign.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(MapObject(map));
        });

        maps.MapDelete("/{mapId:guid}", async (Guid campaignId, Guid mapId,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == campaignId);
            if (campaign is null)
                return Results.NotFound();
            if (campaign.OwnerId != userId)
                return Results.Forbid();
            var map = await db.CampaignMaps.SingleOrDefaultAsync(x =>
                x.Id == mapId && x.CampaignId == campaignId);
            if (map is null)
                return Results.NotFound();
            var oldImageUrl = map.ImageUrl;
            var oldImagePath = PrivateUploadFiles.ResolveMapPath(app.Environment, campaignId, oldImageUrl);
            db.CampaignMaps.Remove(map);
            await db.SaveChangesAsync();
            if (!await db.CampaignMaps.AnyAsync(x => x.ImageUrl == oldImageUrl))
                DeleteIfExists(oldImagePath);
            return Results.Ok(new { message = "Mapa excluído." });
        });

        maps.MapPost("/{mapId:guid}/camera", async (Guid campaignId, Guid mapId,
            SaveCameraRequest request, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var member = await db.CampaignMembers.SingleOrDefaultAsync(x =>
                x.CampaignId == campaignId && x.UserId == userId && x.Status == "active");
            if (member is null)
                return Results.Forbid();
            var map = await db.CampaignMaps.SingleOrDefaultAsync(x =>
                x.Id == mapId && x.CampaignId == campaignId);
            if (map is null)
                return Results.NotFound();
            if (request.Zoom is < 0.1m or > 8m)
                return Results.BadRequest(new ApiError("invalid_zoom", "Zoom fora dos limites."));

            var camera = await db.MapCameras.SingleOrDefaultAsync(x =>
                x.MapId == mapId && x.UserId == userId);
            if (camera is null)
            {
                camera = new MapCamera { MapId = mapId, UserId = userId };
                db.MapCameras.Add(camera);
            }
            camera.CameraX = request.CameraX;
            camera.CameraY = request.CameraY;
            camera.Zoom = request.Zoom;
            camera.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(new { camera.CameraX, camera.CameraY, camera.Zoom });
        });

        maps.MapGet("/{mapId:guid}/camera", async (Guid campaignId, Guid mapId,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var member = await db.CampaignMembers.SingleOrDefaultAsync(x =>
                x.CampaignId == campaignId && x.UserId == userId && x.Status == "active");
            if (member is null)
                return Results.Forbid();
            var camera = await db.MapCameras.SingleOrDefaultAsync(x =>
                x.MapId == mapId && x.UserId == userId);
            return Results.Ok(camera is null
                ? new { cameraX = 0m, cameraY = 0m, zoom = 1m, hasSaved = false }
                : new { cameraX = camera.CameraX, cameraY = camera.CameraY, zoom = camera.Zoom, hasSaved = true });
        });

        maps.MapPost("/import-atlas", async (Guid campaignId, HttpRequest request,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == campaignId);
            if (campaign is null)
                return Results.NotFound(new ApiError("campaign_not_found", "Campanha não encontrada."));
            if (campaign.OwnerId != userId)
                return Results.Forbid();
            if (!request.HasFormContentType)
                return Results.BadRequest(new ApiError("invalid_upload", "Envie multipart/form-data."));
            var form = await request.ReadFormAsync();
            var file = form.Files.GetFile("file");
            if (file is null)
                return Results.BadRequest(new ApiError("missing_file", "Selecione um pacote .atlas-map.zip."));
            if (file.Length is <= 0 or > 128 * 1024 * 1024)
                return Results.BadRequest(new ApiError("invalid_size", "O pacote deve ter até 128 MB."));

            await using var stream = file.OpenReadStream();
            try
            {
                using var archive = new ZipArchive(stream, ZipArchiveMode.Read, false);
                if (archive.Entries.Count != 2)
                    return Results.BadRequest(new ApiError("invalid_atlas_package", "O pacote deve conter somente manifest.json e map.png."));
                var manifestEntry = archive.GetEntry("manifest.json");
                var pngEntry = archive.GetEntry("map.png");
                if (manifestEntry is null || pngEntry is null ||
                    manifestEntry.Length > 1024 * 1024 || pngEntry.Length > 128 * 1024 * 1024)
                    return Results.BadRequest(new ApiError("invalid_atlas_package", "Estrutura ou limites do pacote inválidos."));

                using var manifestReader = new StreamReader(manifestEntry.Open(), Encoding.UTF8);
                using var document = JsonDocument.Parse(await manifestReader.ReadToEndAsync());
                var root = document.RootElement;
                if (!root.TryGetProperty("contract", out var contract) ||
                    contract.GetString() != "atlas.map-export" ||
                    !root.TryGetProperty("contractVersion", out var version) ||
                    version.ValueKind != JsonValueKind.Number || version.GetInt32() != 1)
                    return Results.BadRequest(new ApiError("unsupported_atlas_contract", "Formato ATLAS não suportado."));
                if (!root.TryGetProperty("map", out var mapMetadata) ||
                    !mapMetadata.TryGetProperty("width", out var widthElement) ||
                    !mapMetadata.TryGetProperty("height", out var heightElement))
                    return Results.BadRequest(new ApiError("invalid_atlas_manifest", "Dimensões ausentes no manifesto."));

                var width = widthElement.GetInt32();
                var height = heightElement.GetInt32();
                if (width is < 64 or > 20000 || height is < 64 or > 20000)
                    return Results.BadRequest(new ApiError("invalid_dimensions", "Dimensões máximas: 20000 por 20000 pixels."));

                await using var pngMemory = new MemoryStream();
                await pngEntry.Open().CopyToAsync(pngMemory);
                var bytes = pngMemory.ToArray();
                if (!ImageInspector.TryGetFormat(bytes, out var extension, out _, out var pngWidth, out var pngHeight) ||
                    extension != ".png" || pngWidth is < 64 or > 20000 || pngHeight is < 64 or > 20000 ||
                    (long)pngWidth * pngHeight > 50_000_000)
                    return Results.BadRequest(new ApiError("invalid_atlas_image", "map.png não é um PNG válido dentro dos limites."));

                var pixelsPerMapPixel = 1;
                if (root.TryGetProperty("image", out var imageMetadata) &&
                    imageMetadata.TryGetProperty("pixelsPerMapPixel", out var scaleElement) &&
                    scaleElement.TryGetInt32(out var parsedScale) && parsedScale is >= 1 and <= 4)
                    pixelsPerMapPixel = parsedScale;
                if (pngWidth != width * pixelsPerMapPixel || pngHeight != height * pixelsPerMapPixel)
                    return Results.BadRequest(new ApiError("invalid_atlas_dimensions", "O PNG não corresponde às dimensões do manifesto."));

                var gridEnabled = false;
                var gridSize = 50;
                if (root.TryGetProperty("grid", out var gridMetadata))
                {
                    if (gridMetadata.TryGetProperty("sourceVisible", out var visibleElement))
                        gridEnabled = visibleElement.ValueKind == JsonValueKind.True;
                    if (gridMetadata.TryGetProperty("cellSize", out var cellElement) &&
                        cellElement.TryGetInt32(out var parsedGrid) && parsedGrid is >= 8 and <= 500)
                        gridSize = parsedGrid;
                }

                var mapId = Guid.NewGuid();
                var fileName = $"{mapId:N}-{Guid.NewGuid():N}.png";
                var imagePath = PrivateUploadFiles.MapStoragePath(app.Environment, campaignId, fileName);
                Directory.CreateDirectory(Path.GetDirectoryName(imagePath)!);
                await File.WriteAllBytesAsync(imagePath, bytes);
                var map = new CampaignMap
                {
                    Id = mapId,
                    CampaignId = campaignId,
                    Name = $"Mapa ATLAS {width} × {height}",
                    Width = width,
                    Height = height,
                    ImageUrl = $"private://maps/{campaignId:N}/{fileName}",
                    Unit = "map-pixel",
                    ScaleSize = pixelsPerMapPixel,
                    GridEnabled = gridEnabled,
                    GridSize = gridSize,
                    GridColor = "#8f98aa",
                    GridOpacity = 0.55m,
                    GridThickness = 1,
                    GridOffsetX = 0,
                    GridOffsetY = 0,
                    BackgroundColor = "#171b28"
                };
                db.CampaignMaps.Add(map);
                campaign.UpdatedAt = DateTimeOffset.UtcNow;
                try
                {
                    await db.SaveChangesAsync();
                }
                catch (DbUpdateException)
                {
                    DeleteIfExists(imagePath);
                    throw;
                }
                return Results.Created($"/api/campaigns/{campaignId}/maps/{map.Id}", new
                {
                    map = MapObject(map),
                    import = new
                    {
                        format = "atlas.map-export",
                        contractVersion = 1,
                        rasterWidth = pngWidth,
                        rasterHeight = pngHeight,
                        pixelsPerMapPixel,
                        warning = "O pacote ATLAS rasterizado não importa objetos editáveis, iluminação ou dependências estruturais."
                    }
                });
            }
            catch (InvalidDataException)
            {
                return Results.BadRequest(new ApiError("invalid_atlas_package", "Arquivo ZIP inválido."));
            }
            catch (JsonException)
            {
                return Results.BadRequest(new ApiError("invalid_atlas_manifest", "manifest.json inválido."));
            }
        }).DisableAntiforgery();

        maps.MapPost("/{mapId:guid}/image", async (Guid campaignId, Guid mapId,
            HttpRequest request, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == campaignId);
            if (campaign is null)
                return Results.NotFound();
            if (campaign.OwnerId != userId)
                return Results.Forbid();
            var map = await db.CampaignMaps.SingleOrDefaultAsync(x =>
                x.Id == mapId && x.CampaignId == campaignId);
            if (map is null)
                return Results.NotFound();
            if (!request.HasFormContentType)
                return Results.BadRequest(new ApiError("invalid_upload", "Envie multipart/form-data."));
            var form = await request.ReadFormAsync();
            var file = form.Files.GetFile("file");
            if (file is null)
                return Results.BadRequest(new ApiError("missing_file", "Selecione uma imagem."));
            if (file.Length is <= 0 or > 20 * 1024 * 1024)
                return Results.BadRequest(new ApiError("invalid_size", "A imagem deve ter até 20 MB."));
            await using var buffer = new MemoryStream();
            await file.CopyToAsync(buffer);
            var bytes = buffer.ToArray();
            if (!ImageInspector.TryGetFormat(bytes, out var extension, out _, out var width, out var height))
                return Results.BadRequest(new ApiError("invalid_format", "Arquivo não é uma imagem PNG, JPG ou WebP válida."));
            if (width is < 1 or > 20000 || height is < 1 or > 20000 ||
                (long)width * height > 50_000_000)
                return Results.BadRequest(new ApiError("invalid_dimensions", "Dimensões máximas: 20000 por 20000 pixels."));

            var oldImageUrl = map.ImageUrl;
            var oldImagePath = PrivateUploadFiles.ResolveMapPath(app.Environment, campaignId, oldImageUrl);
            var fileName = $"{mapId:N}-{Guid.NewGuid():N}{extension}";
            var imagePath = PrivateUploadFiles.MapStoragePath(app.Environment, campaignId, fileName);
            Directory.CreateDirectory(Path.GetDirectoryName(imagePath)!);
            await File.WriteAllBytesAsync(imagePath, bytes);
            map.ImageUrl = $"private://maps/{campaignId:N}/{fileName}";
            map.Width = width;
            map.Height = height;
            map.UpdatedAt = DateTimeOffset.UtcNow;
            try
            {
                await db.SaveChangesAsync();
            }
            catch (DbUpdateException)
            {
                DeleteIfExists(imagePath);
                throw;
            }
            if (!await db.CampaignMaps.AnyAsync(x => x.ImageUrl == oldImageUrl))
                DeleteIfExists(oldImagePath);
            return Results.Ok(MapObject(map));
        }).DisableAntiforgery();
    }

    private static object MapObject(CampaignMap map) => new
    {
        id = map.Id,
        campaignId = map.CampaignId,
        name = map.Name,
        description = map.Description,
        width = map.Width,
        height = map.Height,
        imageUrl = string.IsNullOrWhiteSpace(map.ImageUrl)
            ? null
            : $"/api/campaigns/{map.CampaignId}/maps/{map.Id}/image-file",
        unit = map.Unit,
        scaleSize = map.ScaleSize,
        gridEnabled = map.GridEnabled,
        gridSize = map.GridSize,
        gridColor = map.GridColor,
        gridOpacity = map.GridOpacity,
        gridThickness = map.GridThickness,
        gridOffsetX = map.GridOffsetX,
        gridOffsetY = map.GridOffsetY,
        backgroundColor = map.BackgroundColor,
        fogEnabled = map.FogEnabled,
        createdAt = map.CreatedAt,
        updatedAt = map.UpdatedAt
    };

    private static bool ValidateMap(string? name, int width, int height, int gridSize,
        string? gridColor, string? backgroundColor, decimal gridOpacity,
        decimal gridThickness, decimal scaleSize, out ApiError? error)
    {
        error = null;
        if (name?.Trim().Length is not (>= 2 and <= 100))
            error = new ApiError("invalid_name", "O nome deve ter entre 2 e 100 caracteres.");
        else if (width is < 64 or > 20000 || height is < 64 or > 20000)
            error = new ApiError("invalid_dimensions", "As dimensões devem ficar entre 64 e 20000.");
        else if (gridSize is < 8 or > 500)
            error = new ApiError("invalid_grid_size", "O grid deve ter entre 8 e 500 pixels.");
        else if (!IsHexColor(gridColor) || !IsHexColor(backgroundColor))
            error = new ApiError("invalid_color", "Use cores no formato hexadecimal.");
        else if (gridOpacity is < 0m or > 1m || gridThickness is < 0.5m or > 10m)
            error = new ApiError("invalid_grid_style", "Opacidade ou espessura inválida.");
        else if (scaleSize is < 0.1m or > 100m)
            error = new ApiError("invalid_scale", "Escala inválida.");
        return error is null;
    }

    private static bool IsHexColor(string? value) =>
        value is { Length: 7 } && value[0] == '#' &&
        value[1..].All(char.IsAsciiHexDigit);

    private static void DeleteIfExists(string? path)
    {
        if (path is not null && File.Exists(path))
            File.Delete(path);
    }
}
