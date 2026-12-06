using System.Security.Claims;
using COTVRPG.Api.Auth;
using COTVRPG.Api.Data;
using COTVRPG.Api.Domain;
using COTVRPG.Api.Realtime;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace COTVRPG.Api;

public static class VisionEndpoints
{
    private static Guid CurrentUser(ClaimsPrincipal principal) =>
        Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);

    private static async Task<bool> IsOwner(AppDbContext db, Guid campaignId, Guid userId)
    {
        return await db.Campaigns.AnyAsync(x => x.Id == campaignId && x.OwnerId == userId) &&
               await IsMember(db, campaignId, userId);
    }

    private static async Task<bool> IsMember(AppDbContext db, Guid campaignId, Guid userId) =>
        await db.CampaignMembers.AnyAsync(x => x.CampaignId == campaignId &&
            x.UserId == userId && x.Status == "active");

    private static Task<Guid> CampaignOwnerId(AppDbContext db, Guid campaignId) =>
        db.Campaigns.Where(x => x.Id == campaignId).Select(x => x.OwnerId).SingleAsync();

    private static object LightObject(MapLight light) => new
    {
        id = light.Id, campaignId = light.CampaignId, mapId = light.MapId,
        x = light.X, y = light.Y, radius = light.Radius, intensity = light.Intensity,
        color = light.Color, opacity = light.Opacity, type = light.Type,
        enabled = light.Enabled, version = light.Version, updatedAt = light.UpdatedAt
    };

    private static object WallObject(MapWall wall) => new
    {
        id = wall.Id, campaignId = wall.CampaignId, mapId = wall.MapId,
        x1 = wall.X1, y1 = wall.Y1, x2 = wall.X2, y2 = wall.Y2,
        thickness = wall.Thickness, blocksVision = wall.BlocksVision,
        blocksLight = wall.BlocksLight, version = wall.Version, updatedAt = wall.UpdatedAt
    };

    private static object FogObject(MapFogArea area) => new
    {
        id = area.Id, campaignId = area.CampaignId, mapId = area.MapId,
        mode = area.Mode, x = area.X, y = area.Y, radius = area.Radius,
        version = area.Version, updatedAt = area.UpdatedAt
    };

    private static bool ValidCoordinate(decimal value) => value is >= -1000000m and <= 1000000m;
    private static bool IsHexColor(string? value) =>
        value is { Length: 7 } && value[0] == '#' &&
        value[1..].All(ch => char.IsAsciiHexDigit(ch));

    public static void MapVisionEndpoints(this WebApplication app)
    {
        var routes = app.MapGroup("/api/campaigns/{campaignId:guid}/maps/{mapId:guid}")
            .RequireAuthorization();

        routes.MapGet("/vision-state", async (Guid campaignId, Guid mapId,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsMember(db, campaignId, userId))
                return Results.Forbid();
            var mapExists = await db.CampaignMaps.AnyAsync(x => x.Id == mapId && x.CampaignId == campaignId);
            if (!mapExists)
                return Results.NotFound(new ApiError("map_not_found", "Mapa não encontrado."));

            var isOwner = await IsOwner(db, campaignId, userId);
            var lightsQuery = db.MapLights.Where(x => x.CampaignId == campaignId && x.MapId == mapId);
            var fogQuery = db.MapFogAreas.Where(x => x.CampaignId == campaignId && x.MapId == mapId);
            if (!isOwner)
            {
                lightsQuery = lightsQuery.Where(x => x.Enabled);
                fogQuery = fogQuery.Where(x => x.Mode == "revealed");
            }
            var lights = await lightsQuery.ToListAsync();
            var walls = isOwner
                ? await db.MapWalls.Where(x => x.CampaignId == campaignId && x.MapId == mapId).ToListAsync()
                : new List<MapWall>();
            var fog = await fogQuery.ToListAsync();
            var map = await db.CampaignMaps.SingleAsync(x => x.Id == mapId);
            return Results.Ok(new
            {
                mapId,
                fogEnabled = map.FogEnabled,
                lights = lights.Select(LightObject),
                walls = walls.Select(WallObject),
                fog = fog.Select(FogObject)
            });
        });

        routes.MapPost("/lights", async (Guid campaignId, Guid mapId, UpsertMapLightRequest request,
            AppDbContext db, ClaimsPrincipal principal, IHubContext<CampaignHub> hub) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsOwner(db, campaignId, userId))
                return Results.Forbid();
            var map = await db.CampaignMaps.SingleOrDefaultAsync(x => x.Id == mapId && x.CampaignId == campaignId);
            if (map is null)
                return Results.NotFound(new ApiError("map_not_found", "Mapa não encontrado."));
            var lightType = request.Type?.Trim().ToLowerInvariant();
            if (!ValidCoordinate(request.X) || !ValidCoordinate(request.Y) ||
                request.Radius is < 1m or > 5000m || request.Intensity is < 0m or > 2m ||
                request.Opacity is < 0m or > 1m || lightType != "normal" ||
                !IsHexColor(request.Color))
                return Results.BadRequest(new ApiError("invalid_light", "Propriedades de luz inválidas."));

            var light = new MapLight
            {
                CampaignId = campaignId, MapId = mapId,
                X = request.X, Y = request.Y, Radius = request.Radius,
                Intensity = request.Intensity, Color = request.Color!,
                Opacity = request.Opacity, Type = lightType,
                Enabled = request.Enabled
            };
            db.MapLights.Add(light);
            await db.SaveChangesAsync();
            var result = LightObject(light);
            var recipients = light.Enabled
                ? hub.Clients.Group(CampaignHub.Room(campaignId))
                : hub.Clients.User(userId.ToString());
            await recipients.SendAsync("mapLightCreated", result);
            return Results.Created($"/api/campaigns/{campaignId}/maps/{mapId}/lights/{light.Id}", result);
        });

        routes.MapPut("/lights/{lightId:guid}", async (Guid campaignId, Guid mapId, Guid lightId,
            UpsertMapLightRequest request, AppDbContext db, ClaimsPrincipal principal,
            IHubContext<CampaignHub> hub) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsOwner(db, campaignId, userId))
                return Results.Forbid();
            var light = await db.MapLights.SingleOrDefaultAsync(x =>
                x.Id == lightId && x.CampaignId == campaignId && x.MapId == mapId);
            if (light is null)
                return Results.NotFound(new ApiError("light_not_found", "Luz não encontrada."));
            if (request.ExpectedVersion != light.Version)
                return Results.Conflict(new ApiError("vision_version_conflict", "O elemento foi alterado por outra pessoa."));
            var lightType = request.Type?.Trim().ToLowerInvariant();
            if (!ValidCoordinate(request.X) || !ValidCoordinate(request.Y) ||
                request.Radius is < 1m or > 5000m || request.Intensity is < 0m or > 2m ||
                request.Opacity is < 0m or > 1m || lightType != "normal" ||
                !IsHexColor(request.Color))
                return Results.BadRequest(new ApiError("invalid_light", "Propriedades de luz inválidas."));
            var wasEnabled = light.Enabled;
            light.X = request.X; light.Y = request.Y; light.Radius = request.Radius;
            light.Intensity = request.Intensity; light.Color = request.Color!;
            light.Opacity = request.Opacity; light.Type = lightType!;
            light.Enabled = request.Enabled; light.Version++; light.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
            var result = LightObject(light);
            if (light.Enabled)
                await hub.Clients.Group(CampaignHub.Room(campaignId)).SendAsync("mapLightUpdated", result);
            else if (wasEnabled)
            {
                await hub.Clients.Group(CampaignHub.Room(campaignId)).SendAsync("mapLightDeleted",
                    new { campaignId, mapId, id = light.Id });
                await hub.Clients.User(userId.ToString()).SendAsync("mapLightUpdated", result);
            }
            else
                await hub.Clients.User(userId.ToString()).SendAsync("mapLightUpdated", result);
            return Results.Ok(result);
        });

        routes.MapDelete("/lights/{lightId:guid}", async (Guid campaignId, Guid mapId, Guid lightId,
            AppDbContext db, ClaimsPrincipal principal, IHubContext<CampaignHub> hub) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsOwner(db, campaignId, userId))
                return Results.Forbid();
            var light = await db.MapLights.SingleOrDefaultAsync(x =>
                x.Id == lightId && x.CampaignId == campaignId && x.MapId == mapId);
            if (light is null)
                return Results.NotFound(new ApiError("light_not_found", "Luz não encontrada."));
            var wasEnabled = light.Enabled;
            db.MapLights.Remove(light);
            await db.SaveChangesAsync();
            var recipients = wasEnabled
                ? hub.Clients.Group(CampaignHub.Room(campaignId))
                : hub.Clients.User(userId.ToString());
            await recipients.SendAsync("mapLightDeleted", new { campaignId, mapId, id = lightId });
            return Results.Ok(new { message = "Luz removida." });
        });

        routes.MapPost("/walls", async (Guid campaignId, Guid mapId, UpsertMapWallRequest request,
            AppDbContext db, ClaimsPrincipal principal, IHubContext<CampaignHub> hub) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsOwner(db, campaignId, userId))
                return Results.Forbid();
            var mapExists = await db.CampaignMaps.AnyAsync(x => x.Id == mapId && x.CampaignId == campaignId);
            if (!mapExists)
                return Results.NotFound(new ApiError("map_not_found", "Mapa não encontrado."));
            if (!ValidCoordinate(request.X1) || !ValidCoordinate(request.Y1) ||
                !ValidCoordinate(request.X2) || !ValidCoordinate(request.Y2) ||
                request.Thickness is < 1m or > 100m)
                return Results.BadRequest(new ApiError("invalid_wall", "Segmento de parede inválido."));
            var wall = new MapWall
            {
                CampaignId = campaignId, MapId = mapId,
                X1 = request.X1, Y1 = request.Y1, X2 = request.X2, Y2 = request.Y2,
                Thickness = request.Thickness, BlocksVision = request.BlocksVision,
                BlocksLight = request.BlocksLight
            };
            db.MapWalls.Add(wall);
            await db.SaveChangesAsync();
            var result = WallObject(wall);
            await hub.Clients.User(userId.ToString()).SendAsync("mapWallCreated", result);
            return Results.Created($"/api/campaigns/{campaignId}/maps/{mapId}/walls/{wall.Id}", result);
        });

        routes.MapPut("/walls/{wallId:guid}", async (Guid campaignId, Guid mapId, Guid wallId,
            UpsertMapWallRequest request, AppDbContext db, ClaimsPrincipal principal,
            IHubContext<CampaignHub> hub) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsOwner(db, campaignId, userId))
                return Results.Forbid();
            var wall = await db.MapWalls.SingleOrDefaultAsync(x =>
                x.Id == wallId && x.CampaignId == campaignId && x.MapId == mapId);
            if (wall is null)
                return Results.NotFound(new ApiError("wall_not_found", "Parede não encontrada."));
            if (request.ExpectedVersion != wall.Version)
                return Results.Conflict(new ApiError("vision_version_conflict", "O elemento foi alterado por outra pessoa."));
            if (!ValidCoordinate(request.X1) || !ValidCoordinate(request.Y1) ||
                !ValidCoordinate(request.X2) || !ValidCoordinate(request.Y2) ||
                request.Thickness is < 1m or > 100m)
                return Results.BadRequest(new ApiError("invalid_wall", "Segmento de parede inválido."));
            wall.X1 = request.X1; wall.Y1 = request.Y1; wall.X2 = request.X2; wall.Y2 = request.Y2;
            wall.Thickness = request.Thickness; wall.BlocksVision = request.BlocksVision;
            wall.BlocksLight = request.BlocksLight; wall.Version++; wall.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
            var result = WallObject(wall);
            await hub.Clients.User(userId.ToString()).SendAsync("mapWallUpdated", result);
            return Results.Ok(result);
        });

        routes.MapDelete("/walls/{wallId:guid}", async (Guid campaignId, Guid mapId, Guid wallId,
            AppDbContext db, ClaimsPrincipal principal, IHubContext<CampaignHub> hub) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsOwner(db, campaignId, userId))
                return Results.Forbid();
            var wall = await db.MapWalls.SingleOrDefaultAsync(x =>
                x.Id == wallId && x.CampaignId == campaignId && x.MapId == mapId);
            if (wall is null)
                return Results.NotFound(new ApiError("wall_not_found", "Parede não encontrada."));
            db.MapWalls.Remove(wall);
            await db.SaveChangesAsync();
            await hub.Clients.User(userId.ToString()).SendAsync("mapWallDeleted",
                new { campaignId, mapId, id = wallId });
            return Results.Ok(new { message = "Parede removida." });
        });

        routes.MapPost("/fog", async (Guid campaignId, Guid mapId, UpsertMapFogRequest request,
            AppDbContext db, ClaimsPrincipal principal, IHubContext<CampaignHub> hub) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsOwner(db, campaignId, userId))
                return Results.Forbid();
            var map = await db.CampaignMaps.SingleOrDefaultAsync(x => x.Id == mapId && x.CampaignId == campaignId);
            if (map is null)
                return Results.NotFound(new ApiError("map_not_found", "Mapa não encontrado."));
            if (request.Mode is not ("revealed" or "hidden") ||
                !ValidCoordinate(request.X) || !ValidCoordinate(request.Y) ||
                request.Radius is < 1m or > 5000m)
                return Results.BadRequest(new ApiError("invalid_fog", "Área de névoa inválida."));
            var area = new MapFogArea
            {
                CampaignId = campaignId, MapId = mapId, Mode = request.Mode,
                X = request.X, Y = request.Y, Radius = request.Radius
            };
            db.MapFogAreas.Add(area);
            await db.SaveChangesAsync();
            var result = FogObject(area);
            var recipients = area.Mode == "revealed"
                ? hub.Clients.Group(CampaignHub.Room(campaignId))
                : hub.Clients.User(userId.ToString());
            await recipients.SendAsync("mapFogUpdated", result);
            return Results.Created($"/api/campaigns/{campaignId}/maps/{mapId}/fog/{area.Id}", result);
        });

        routes.MapDelete("/fog/{areaId:guid}", async (Guid campaignId, Guid mapId, Guid areaId,
            AppDbContext db, ClaimsPrincipal principal, IHubContext<CampaignHub> hub) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsOwner(db, campaignId, userId))
                return Results.Forbid();
            var area = await db.MapFogAreas.SingleOrDefaultAsync(x =>
                x.Id == areaId && x.CampaignId == campaignId && x.MapId == mapId);
            if (area is null)
                return Results.NotFound(new ApiError("fog_not_found", "Área de névoa não encontrada."));
            var wasRevealed = area.Mode == "revealed";
            db.MapFogAreas.Remove(area);
            await db.SaveChangesAsync();
            var recipients = wasRevealed
                ? hub.Clients.Group(CampaignHub.Room(campaignId))
                : hub.Clients.User(userId.ToString());
            await recipients.SendAsync("mapFogDeleted", new { campaignId, mapId, id = areaId });
            return Results.Ok(new { message = "Área de névoa removida." });
        });
    }
}
