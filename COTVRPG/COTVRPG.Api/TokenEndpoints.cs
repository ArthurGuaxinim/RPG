using System.Security.Claims;
using System.Security.Cryptography;
using COTVRPG.Api.Auth;
using COTVRPG.Api.Data;
using COTVRPG.Api.Domain;
using COTVRPG.Api.Realtime;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace COTVRPG.Api;

public static class TokenEndpoints
{
    private const long MaxAssetBytes = 20 * 1024 * 1024;
    private const int MaxTokenCountPerMap = 500;

    public static void MapTokenEndpoints(this WebApplication app)
    {
        var campaignRoutes = app.MapGroup("/api/campaigns/{campaignId:guid}")
            .RequireAuthorization();

        campaignRoutes.MapGet("/token-assets", async (Guid campaignId, AppDbContext db,
            ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsCampaignOwner(db, campaignId, userId))
                return Results.Forbid();
            var assets = await db.CampaignTokenAssets.Where(x => x.CampaignId == campaignId)
                .ToListAsync();
            assets.Sort((left, right) => right.CreatedAt.CompareTo(left.CreatedAt));
            return Results.Ok(assets.Select(AssetObject));
        });

        campaignRoutes.MapGet("/token-assets/{assetId:guid}/image-file", async (Guid campaignId,
            Guid assetId, AppDbContext db, ClaimsPrincipal principal, IWebHostEnvironment environment) =>
        {
            var userId = CurrentUser(principal);
            if (await ActiveMember(db, campaignId, userId) is null)
                return Results.Forbid();
            var asset = await db.CampaignTokenAssets.AsNoTracking().SingleOrDefaultAsync(x =>
                x.Id == assetId && x.CampaignId == campaignId);
            if (asset is null)
                return Results.NotFound(new ApiError("asset_not_found", "Imagem não encontrada."));
            var isOwner = await IsCampaignOwner(db, campaignId, userId);
            if (!isOwner && !await db.MapTokens.AnyAsync(x =>
                    x.CampaignId == campaignId && x.AssetId == assetId && x.Visible))
                return Results.Forbid();
            var path = PrivateUploadFiles.ResolveTokenPath(environment, campaignId,
                asset.FileName, asset.ImageUrl);
            if (path is null || !File.Exists(path))
                return Results.NotFound(new ApiError("asset_file_not_found", "Arquivo de imagem não encontrado."));
            return Results.File(path, asset.ContentType);
        });

        campaignRoutes.MapPost("/token-assets", async (Guid campaignId, HttpRequest request,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsCampaignOwner(db, campaignId, userId))
                return Results.Forbid();
            if (!request.HasFormContentType)
                return Results.BadRequest(new ApiError("invalid_upload", "Envie multipart/form-data."));
            var form = await request.ReadFormAsync();
            var file = form.Files.GetFile("file");
            if (file is null)
                return Results.BadRequest(new ApiError("missing_file", "Selecione uma imagem."));
            if (file.Length is <= 0 or > MaxAssetBytes)
                return Results.BadRequest(new ApiError("invalid_size", "A imagem deve ter até 20 MB."));

            await using var buffer = new MemoryStream((int)file.Length);
            await file.CopyToAsync(buffer);
            var bytes = buffer.ToArray();
            if (!ImageInspector.TryGetFormat(bytes, out var extension, out var contentType,
                    out var width, out var height))
                return Results.BadRequest(new ApiError("invalid_format",
                    "Use uma imagem PNG, JPG ou WebP válida. GIF não é suportado."));
            if (width > 8192 || height > 8192 || (long)width * height > 50_000_000)
                return Results.BadRequest(new ApiError("invalid_dimensions",
                    "A imagem deve ter até 8192 pixels por lado e 50 milhões de pixels no total."));

            var sha256 = Convert.ToHexString(SHA256.HashData(bytes));
            var existing = await db.CampaignTokenAssets.SingleOrDefaultAsync(x =>
                x.CampaignId == campaignId && x.Sha256 == sha256);
            if (existing is not null)
                return Results.Ok(AssetObject(existing));

            var fileName = $"{sha256.ToLowerInvariant()}{extension}";
            var imagePath = PrivateUploadFiles.TokenStoragePath(app.Environment, campaignId, fileName);
            Directory.CreateDirectory(Path.GetDirectoryName(imagePath)!);
            await File.WriteAllBytesAsync(imagePath, bytes);

            var asset = new CampaignTokenAsset
            {
                CampaignId = campaignId,
                Sha256 = sha256,
                FileName = fileName,
                ImageUrl = $"private://tokens/{campaignId:N}/{fileName}",
                ContentType = contentType,
                Width = width,
                Height = height,
                Length = bytes.Length
            };
            db.CampaignTokenAssets.Add(asset);
            try
            {
                await db.SaveChangesAsync();
            }
            catch (DbUpdateException)
            {
                if (File.Exists(imagePath))
                    File.Delete(imagePath);
                throw;
            }
            return Results.Created($"/api/campaigns/{campaignId}/token-assets/{asset.Id}",
                AssetObject(asset));
        }).DisableAntiforgery();

        campaignRoutes.MapGet("/maps/{mapId:guid}/tokens", async (Guid campaignId, Guid mapId,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var member = await ActiveMember(db, campaignId, userId);
            if (member is null)
                return Results.Forbid();
            if (!await db.CampaignMaps.AnyAsync(x => x.Id == mapId && x.CampaignId == campaignId))
                return Results.NotFound(new ApiError("map_not_found", "Mapa não encontrado."));

            var query = db.MapTokens.Include(x => x.Asset)
                .Where(x => x.CampaignId == campaignId && x.MapId == mapId);
            if (!await IsCampaignOwner(db, campaignId, userId))
                query = query.Where(x => x.Visible);
            var tokens = await query.ToListAsync();
            tokens.Sort((left, right) => left.CreatedAt.CompareTo(right.CreatedAt));
            return Results.Ok(tokens.Select(TokenObject));
        });

        campaignRoutes.MapPost("/maps/{mapId:guid}/tokens", async (Guid campaignId, Guid mapId,
            CreateMapTokenRequest request, AppDbContext db, ClaimsPrincipal principal,
            IHubContext<CampaignHub> hub) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsCampaignOwner(db, campaignId, userId))
                return Results.Forbid();
            var mapExists = await db.CampaignMaps.AnyAsync(x =>
                x.Id == mapId && x.CampaignId == campaignId);
            if (!mapExists)
                return Results.NotFound(new ApiError("map_not_found", "Mapa não encontrado."));
            if (await db.MapTokens.CountAsync(x => x.MapId == mapId) >= MaxTokenCountPerMap)
                return Results.Conflict(new ApiError("token_limit", "O mapa atingiu o limite de 500 tokens."));
            var error = await ValidateTokenProperties(db, campaignId, request.AssetId, request.Name,
                request.Type, request.X, request.Y, request.Size, request.Rotation,
                request.OwnerUserId, request.ControllerUserId, request.VisionRange);
            if (error is not null)
                return Results.BadRequest(error);

            var token = new MapToken
            {
                CampaignId = campaignId,
                MapId = mapId,
                AssetId = request.AssetId,
                Name = request.Name.Trim(),
                Type = request.Type.Trim().ToLowerInvariant(),
                X = request.X,
                Y = request.Y,
                Size = request.Size,
                Rotation = NormalizeRotation(request.Rotation),
                OwnerUserId = request.OwnerUserId,
                ControllerUserId = request.ControllerUserId,
                VisionEnabled = request.VisionEnabled,
                VisionRange = request.VisionRange
            };
            db.MapTokens.Add(token);
            await db.SaveChangesAsync();
            await db.Entry(token).Reference(x => x.Asset).LoadAsync();
            var result = TokenObject(token);
            await hub.Clients.Group(CampaignHub.Room(campaignId))
                .SendAsync("mapTokenCreated", result);
            return Results.Created($"/api/campaigns/{campaignId}/maps/{mapId}/tokens/{token.Id}", result);
        });

        campaignRoutes.MapPut("/maps/{mapId:guid}/tokens/{tokenId:guid}",
            async (Guid campaignId, Guid mapId, Guid tokenId, UpdateMapTokenRequest request,
                AppDbContext db, ClaimsPrincipal principal, IHubContext<CampaignHub> hub) =>
            {
                var userId = CurrentUser(principal);
                var member = await ActiveMember(db, campaignId, userId);
                if (member is null)
                    return Results.Forbid();
                var token = await db.MapTokens.Include(x => x.Asset).SingleOrDefaultAsync(x =>
                    x.Id == tokenId && x.CampaignId == campaignId && x.MapId == mapId);
                if (token is null)
                    return Results.NotFound(new ApiError("token_not_found", "Token não encontrado."));

                var isOwner = await IsCampaignOwner(db, campaignId, userId);
                if (!isOwner && (!token.Visible || token.Locked || token.ControllerUserId != userId))
                    return Results.Forbid();
                if (!isOwner && (request.AssetId != token.AssetId ||
                    request.Name != token.Name || request.Type != token.Type ||
                    request.Locked != token.Locked || request.Visible != token.Visible ||
                    request.OwnerUserId != token.OwnerUserId ||
                    request.ControllerUserId != token.ControllerUserId ||
                    request.VisionEnabled != token.VisionEnabled ||
                    request.VisionRange != token.VisionRange))
                    return Results.Forbid();
                if (request.ExpectedVersion != token.Version)
                    return Results.Conflict(new ApiError("token_version_conflict",
                        "O token foi alterado por outra pessoa. Atualize o mapa e tente novamente."));
                if (request.VisionRange is < 0m or > 5000m)
                    return Results.BadRequest(new ApiError("invalid_vision_range",
                        "O alcance de visão deve ficar entre 0 e 5000."));
                var error = await ValidateTokenProperties(db, campaignId, request.AssetId, request.Name,
                    request.Type, request.X, request.Y, request.Size, request.Rotation,
                    request.OwnerUserId, request.ControllerUserId, request.VisionRange);
                if (error is not null)
                    return Results.BadRequest(error);

                var wasVisible = token.Visible;
                token.AssetId = request.AssetId;
                token.Name = request.Name.Trim();
                token.Type = request.Type.Trim().ToLowerInvariant();
                token.X = request.X;
                token.Y = request.Y;
                token.Size = request.Size;
                token.Rotation = NormalizeRotation(request.Rotation);
                token.Locked = request.Locked;
                token.Visible = request.Visible;
                token.OwnerUserId = request.OwnerUserId;
                token.ControllerUserId = request.ControllerUserId;
                token.VisionEnabled = request.VisionEnabled;
                token.VisionRange = request.VisionRange;
                token.Version++;
                token.UpdatedAt = DateTimeOffset.UtcNow;
                try
                {
                    await db.SaveChangesAsync();
                }
                catch (DbUpdateConcurrencyException)
                {
                    return Results.Conflict(new ApiError("token_version_conflict",
                        "O token foi alterado por outra pessoa. Atualize o mapa e tente novamente."));
                }

                await db.Entry(token).Reference(x => x.Asset).LoadAsync();
                var result = TokenObject(token);
                if (!token.Visible && wasVisible)
                    await hub.Clients.Group(CampaignHub.Room(campaignId)).SendAsync("mapTokenRemoved",
                        new { campaignId, mapId, id = token.Id });
                if (token.Visible)
                    await hub.Clients.Group(CampaignHub.Room(campaignId))
                        .SendAsync("mapTokenUpdated", result);
                else
                    await hub.Clients.User((await CampaignOwnerId(db, campaignId)).ToString())
                        .SendAsync("mapTokenUpdated", result);
                return Results.Ok(result);
            });

        campaignRoutes.MapDelete("/maps/{mapId:guid}/tokens/{tokenId:guid}",
            async (Guid campaignId, Guid mapId, Guid tokenId, AppDbContext db,
                ClaimsPrincipal principal, IHubContext<CampaignHub> hub) =>
            {
                var userId = CurrentUser(principal);
                if (!await IsCampaignOwner(db, campaignId, userId))
                    return Results.Forbid();
                var token = await db.MapTokens.SingleOrDefaultAsync(x =>
                    x.Id == tokenId && x.CampaignId == campaignId && x.MapId == mapId);
                if (token is null)
                    return Results.NotFound(new ApiError("token_not_found", "Token não encontrado."));
                db.MapTokens.Remove(token);
                await db.SaveChangesAsync();
                var deleted = new { campaignId, mapId, id = token.Id };
                if (token.Visible)
                    await hub.Clients.Group(CampaignHub.Room(campaignId))
                        .SendAsync("mapTokenDeleted", deleted);
                else
                    await hub.Clients.User((await CampaignOwnerId(db, campaignId)).ToString())
                        .SendAsync("mapTokenDeleted", deleted);
                return Results.Ok(new { message = "Token excluído." });
            });
    }

    private static Guid CurrentUser(ClaimsPrincipal principal) =>
        Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);

    private static Task<CampaignMember?> ActiveMember(AppDbContext db, Guid campaignId, Guid userId) =>
        db.CampaignMembers.SingleOrDefaultAsync(x =>
            x.CampaignId == campaignId && x.UserId == userId && x.Status == "active");

    private static async Task<bool> IsCampaignOwner(AppDbContext db, Guid campaignId, Guid userId) =>
        await db.Campaigns.AnyAsync(x => x.Id == campaignId && x.OwnerId == userId) &&
        (await ActiveMember(db, campaignId, userId)) is not null;

    private static async Task<Guid> CampaignOwnerId(AppDbContext db, Guid campaignId) =>
        await db.Campaigns.Where(x => x.Id == campaignId).Select(x => x.OwnerId).SingleAsync();

    private static async Task<ApiError?> ValidateTokenProperties(AppDbContext db, Guid campaignId,
        Guid assetId, string? name, string? type, decimal x, decimal y, decimal size,
        decimal rotation, Guid? ownerUserId, Guid? controllerUserId, decimal visionRange)
    {
        var normalizedType = type?.Trim() ?? string.Empty;
        if (name?.Trim().Length is not (>= 1 and <= 80))
            return new ApiError("invalid_token_name", "O nome deve ter de 1 a 80 caracteres.");
        if (normalizedType.Length is < 1 or > 32 || !normalizedType.All(ch =>
                     char.IsAsciiLetterOrDigit(ch) || ch == '-') ||
                 !char.IsAsciiLetter(normalizedType[0]))
            return new ApiError("invalid_token_type", "Tipo inválido.");
        if (x is < -1_000_000m or > 1_000_000m ||
            y is < -1_000_000m or > 1_000_000m)
            return new ApiError("invalid_token_position", "As coordenadas devem ficar entre -1.000.000 e 1.000.000.");
        if (size is < 1m or > 2000m)
            return new ApiError("invalid_token_size", "O tamanho deve ficar entre 1 e 2000 unidades do mapa.");
        if (rotation is < -36000m or > 36000m)
            return new ApiError("invalid_token_rotation", "A rotação está fora dos limites.");
        if (visionRange is < 0m or > 5000m)
            return new ApiError("invalid_vision_range", "O alcance de visão deve ficar entre 0 e 5000.");
        if (!await db.CampaignTokenAssets.AnyAsync(x =>
                x.Id == assetId && x.CampaignId == campaignId))
            return new ApiError("invalid_token_asset", "Imagem de token inválida para esta campanha.");
        if (ownerUserId is not null &&
            (await ActiveMember(db, campaignId, ownerUserId.Value)) is null)
            return new ApiError("invalid_token_owner", "O proprietário deve ser participante ativo da campanha.");
        if (controllerUserId is not null &&
            (await ActiveMember(db, campaignId, controllerUserId.Value)) is null)
            return new ApiError("invalid_token_controller", "O controlador deve ser participante ativo da campanha.");
        return null;
    }

    private static decimal NormalizeRotation(decimal rotation)
    {
        var normalized = rotation % 360m;
        return normalized < 0 ? normalized + 360m : normalized;
    }

    private static object AssetObject(CampaignTokenAsset asset) => new
    {
        id = asset.Id,
        campaignId = asset.CampaignId,
        fileName = asset.FileName,
        imageUrl = $"/api/campaigns/{asset.CampaignId}/token-assets/{asset.Id}/image-file",
        contentType = asset.ContentType,
        width = asset.Width,
        height = asset.Height,
        length = asset.Length,
        createdAt = asset.CreatedAt
    };

    private static object TokenObject(MapToken token) => new
    {
        id = token.Id,
        campaignId = token.CampaignId,
        mapId = token.MapId,
        assetId = token.AssetId,
        imageUrl = $"/api/campaigns/{token.CampaignId}/token-assets/{token.AssetId}/image-file",
        name = token.Name,
        type = token.Type,
        x = token.X,
        y = token.Y,
        size = token.Size,
        rotation = token.Rotation,
        locked = token.Locked,
        visible = token.Visible,
        ownerUserId = token.OwnerUserId,
        controllerUserId = token.ControllerUserId,
        visionEnabled = token.VisionEnabled,
        visionRange = token.VisionRange,
        version = token.Version,
        updatedAt = token.UpdatedAt
    };
}
