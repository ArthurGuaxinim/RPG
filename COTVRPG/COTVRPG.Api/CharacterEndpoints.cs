using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using COTVRPG.Api.Auth;
using COTVRPG.Api.Data;
using COTVRPG.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.SignalR;
using COTVRPG.Api.Realtime;
using System.Text.Json.Serialization;

namespace COTVRPG.Api;

public static class CharacterEndpoints
{
    private static Guid CurrentUser(ClaimsPrincipal principal) =>
        Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);

    private static async Task<bool> IsMember(AppDbContext db, Guid campaignId, Guid userId) =>
        await db.CampaignMembers.AnyAsync(x =>
            x.CampaignId == campaignId && x.UserId == userId && x.Status == "active");

    private static async Task<bool> IsOwner(AppDbContext db, Guid campaignId, Guid userId)
    {
        var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == campaignId);
        return campaign?.OwnerId == userId;
    }

    private static object TemplateObject(CharacterSheetTemplate template) => new
    {
        id = template.Id,
        name = template.Name,
        systemName = template.SystemName,
        description = template.Description,
        isBuiltIn = template.IsBuiltIn,
        sections = ParseJson(template.SectionsJson),
        createdAt = template.CreatedAt,
        updatedAt = template.UpdatedAt
    };

    private static object CharacterObject(CharacterSheet character, CharacterSheetTemplate? template) => new
    {
        id = character.Id,
        campaignId = character.CampaignId,
        ownerUserId = character.OwnerUserId,
        templateId = character.TemplateId,
        name = character.Name,
        description = character.Description,
        portraitUrl = AuthHelpers.SafeExternalUrl(character.PortraitUrl),
        data = ParseJson(character.DataJson),
        createdAt = character.CreatedAt,
        updatedAt = character.UpdatedAt,
        template = template is null ? null : TemplateObject(template)
    };

    private static object ParseJson(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    private static bool ValidateData(Dictionary<string, object?>? data, out ApiError? error)
    {
        error = null;
        if (data is null)
            return true;
        if (data.Count > 500)
        {
            error = new ApiError("too_many_fields", "A ficha excede o limite de campos.");
            return false;
        }
        foreach (var (key, value) in data)
        {
            if (key.Length is < 1 or > 128)
            {
                error = new ApiError("invalid_field_key", "A chave de um campo da ficha é inválida.");
                return false;
            }
            if (value is JsonElement element)
            {
                if (element.ValueKind == JsonValueKind.String &&
                    element.GetString()?.Length > 20000)
                {
                    error = new ApiError("invalid_field_value", "Um campo de texto excede o limite permitido.");
                    return false;
                }
            }
        }
        var json = JsonSerializer.Serialize(data);
        if (json.Length > 200 * 1024)
        {
            error = new ApiError("sheet_too_large", "Os dados da ficha excedem 200 KB.");
            return false;
        }
        return true;
    }

    public static void MapCharacterEndpoints(this WebApplication app)
    {
        var routes = app.MapGroup("/api/campaigns/{campaignId:guid}/characters").RequireAuthorization();

        routes.MapGet("/initiative", async (Guid campaignId, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsMember(db, campaignId, userId))
                return Results.Forbid();
            var isOwner = await IsOwner(db, campaignId, userId);
            var characters = await db.CharacterSheets.Include(x => x.Template)
                .Where(x => x.CampaignId == campaignId)
                .Where(x => isOwner || x.OwnerUserId == userId)
                .ToListAsync();
            var entries = characters.Select(character =>
            {
                JsonNode? data = null;
                try { data = JsonNode.Parse(character.DataJson); } catch { data = null; }
                var tracker = data?["initiativeTracker"]?.AsObject();
                return new
                {
                    characterId = character.Id,
                    name = character.Name,
                    portraitUrl = AuthHelpers.SafeExternalUrl(character.PortraitUrl),
                    result = tracker?["result"]?.GetValue<int?>(),
                    rolledAt = tracker?["rolledAt"]?.GetValue<string?>(),
                    rolls = tracker?["rolls"] is JsonArray rolls
                        ? rolls.Select(x => x?.GetValue<int>() ?? 0).ToArray()
                        : Array.Empty<int>(),
                    modifiers = tracker?["modifiers"] is JsonArray modifiers
                        ? modifiers.Select(x => new
                        {
                            label = x?["label"]?.GetValue<string>() ?? string.Empty,
                            value = x?["value"]?.GetValue<int>() ?? 0
                        }).ToArray()
                        : Array.Empty<object>()
                };
            }).Where(entry => entry.result is not null)
              .ToArray();
            return Results.Ok(entries);
        });

        routes.MapPost("/initiative/{characterId:guid}/roll",
            async (Guid campaignId, Guid characterId, AppDbContext db,
                ClaimsPrincipal principal, IHubContext<CampaignHub> hub) =>
            {
                var userId = CurrentUser(principal);
                if (!await IsMember(db, campaignId, userId))
                    return Results.Forbid();
                var isOwner = await IsOwner(db, campaignId, userId);
                var character = await db.CharacterSheets
                    .SingleOrDefaultAsync(x => x.Id == characterId && x.CampaignId == campaignId);
                if (character is null)
                    return Results.NotFound(new ApiError("character_not_found", "Personagem não encontrado."));
                if (!isOwner && character.OwnerUserId != userId)
                    return Results.Forbid();

                JsonNode? submittedData;
                try { submittedData = JsonNode.Parse(character.DataJson); }
                catch { submittedData = new JsonObject(); }
                submittedData ??= new JsonObject();
                using var sheetDocument = JsonDocument.Parse(character.DataJson);
                var rollRequest = new CampaignRollDetails(
                    character.Name, "Iniciativa", "1d20", [], [], [], 0, "normal",
                    CharacterSheetId: character.Id);
                if (!RollModifierAuthority.TryResolve(rollRequest, sheetDocument.RootElement,
                        out var trustedModifiers) ||
                    !rollRequest.TryGenerateServerRoll(trustedModifiers, out var generatedRoll))
                    return Results.BadRequest(new ApiError("invalid_initiative_roll",
                        "Não foi possível calcular a iniciativa desta ficha."));

                var tracker = new JsonObject
                {
                    ["result"] = generatedRoll.Total,
                    ["rolledAt"] = DateTimeOffset.UtcNow,
                    ["rolls"] = new JsonArray(generatedRoll.Rolls
                        .Select(x => (JsonNode?)JsonValue.Create(x)).ToArray()),
                    ["modifiers"] = new JsonArray(generatedRoll.Modifiers
                        .Select(modifier => new JsonObject
                        {
                            ["label"] = modifier.Label,
                            ["value"] = modifier.Value
                        }).Cast<JsonNode>().ToArray())
                };
                submittedData["initiativeTracker"] = tracker;
                character.DataJson = submittedData.ToJsonString();
                character.UpdatedAt = DateTimeOffset.UtcNow;
                await db.SaveChangesAsync();

                var entry = new
                {
                    characterId = character.Id,
                    name = character.Name,
                    portraitUrl = AuthHelpers.SafeExternalUrl(character.PortraitUrl),
                    result = generatedRoll.Total,
                    rolledAt = character.UpdatedAt,
                    rolls = generatedRoll.Rolls,
                    modifiers = generatedRoll.Modifiers.Select(modifier =>
                        new { label = modifier.Label, value = modifier.Value })
                };
                await hub.Clients.Group(CampaignHub.Room(campaignId)).SendAsync("initiativeUpdated", entry);
                await hub.Clients.Group(CampaignHub.Room(campaignId)).SendAsync("characterSheetUpdated",
                    CharacterObject(character, character.Template));
                return Results.Ok(entry);
            });

        routes.MapGet("/templates", async (Guid campaignId, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsMember(db, campaignId, userId))
                return Results.Forbid();
            var templates = await db.CharacterSheetTemplates
                .OrderBy(x => x.SystemName)
                .ThenBy(x => x.Name)
                .ToListAsync();
            return Results.Ok(templates.Select(TemplateObject));
        });

        routes.MapGet("", async (Guid campaignId, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsMember(db, campaignId, userId))
                return Results.Forbid();
            var isOwner = await IsOwner(db, campaignId, userId);
            var query = db.CharacterSheets.Include(x => x.Template)
                .Where(x => x.CampaignId == campaignId);
            if (!isOwner)
                query = query.Where(x => x.OwnerUserId == userId);
            var characters = await query.ToListAsync();
            characters.Sort((left, right) => right.UpdatedAt.CompareTo(left.UpdatedAt));
            return Results.Ok(characters.Select(x => CharacterObject(x, x.Template)));
        });

        routes.MapPost("", async (Guid campaignId, CreateCharacterRequest request,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsMember(db, campaignId, userId))
                return Results.Forbid();
            var name = request.Name?.Trim() ?? string.Empty;
            var description = request.Description?.Trim() ?? string.Empty;
            if (name.Length is < 2 or > 100)
                return Results.BadRequest(new ApiError("invalid_character_name", "O nome deve ter entre 2 e 100 caracteres."));
            if (description.Length > 4000)
                return Results.BadRequest(new ApiError("invalid_character_description", "A descrição é muito longa."));
            if (!AuthHelpers.IsValidExternalUrl(request.PortraitUrl))
                return Results.BadRequest(new ApiError("invalid_portrait", "URL do retrato inválida."));
            if (!ValidateData(request.Data, out var dataError))
                return Results.BadRequest(dataError);

            CharacterSheetTemplate? template = null;
            if (request.TemplateId is not null)
            {
                template = await db.CharacterSheetTemplates
                    .SingleOrDefaultAsync(x => x.Id == request.TemplateId.Value);
                if (template is null)
                    return Results.NotFound(new ApiError("template_not_found", "Modelo de ficha não encontrado."));
            }

            var character = new CharacterSheet
            {
                CampaignId = campaignId,
                OwnerUserId = userId,
                TemplateId = template?.Id,
                Name = name,
                Description = description,
                PortraitUrl = string.IsNullOrWhiteSpace(request.PortraitUrl) ? null : request.PortraitUrl.Trim(),
                DataJson = JsonSerializer.Serialize(request.Data ?? new Dictionary<string, object?>())
            };
            db.CharacterSheets.Add(character);
            await db.SaveChangesAsync();
            return Results.Created($"/api/campaigns/{campaignId}/characters/{character.Id}",
                CharacterObject(character, template));
        });

        routes.MapGet("/{characterId:guid}", async (Guid campaignId, Guid characterId,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsMember(db, campaignId, userId))
                return Results.Forbid();
            var character = await db.CharacterSheets.Include(x => x.Template)
                .SingleOrDefaultAsync(x => x.Id == characterId && x.CampaignId == campaignId);
            if (character is null)
                return Results.NotFound(new ApiError("character_not_found", "Personagem não encontrado."));
            var isOwner = await IsOwner(db, campaignId, userId);
            if (!isOwner && character.OwnerUserId != userId)
                return Results.Forbid();
            return Results.Ok(CharacterObject(character, character.Template));
        });

        routes.MapPut("/{characterId:guid}", async (Guid campaignId, Guid characterId,
            UpdateCharacterRequest request, AppDbContext db, ClaimsPrincipal principal,
            IHubContext<CampaignHub> hub) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsMember(db, campaignId, userId))
                return Results.Forbid();
            var character = await db.CharacterSheets.Include(x => x.Template)
                .SingleOrDefaultAsync(x => x.Id == characterId && x.CampaignId == campaignId);
            if (character is null)
                return Results.NotFound(new ApiError("character_not_found", "Personagem não encontrado."));
            var isOwner = await IsOwner(db, campaignId, userId);
            if (!isOwner && character.OwnerUserId != userId)
                return Results.Forbid();
            if (request.ExpectedUpdatedAt is DateTimeOffset expected &&
                character.UpdatedAt.ToUniversalTime() != expected.ToUniversalTime())
            {
                return Results.Json(new
                {
                    message = "A ficha foi alterada em outra aba. Reabra os dados mais recentes antes de salvar.",
                    code = "character_conflict",
                    character = CharacterObject(character, character.Template)
                }, statusCode: StatusCodes.Status409Conflict);
            }

            var name = request.Name?.Trim() ?? string.Empty;
            var description = request.Description?.Trim() ?? string.Empty;
            if (name.Length is < 2 or > 100)
                return Results.BadRequest(new ApiError("invalid_character_name", "O nome deve ter entre 2 e 100 caracteres."));
            if (description.Length > 4000)
                return Results.BadRequest(new ApiError("invalid_character_description", "A descrição é muito longa."));
            if (!AuthHelpers.IsValidExternalUrl(request.PortraitUrl))
                return Results.BadRequest(new ApiError("invalid_portrait", "URL do retrato inválida."));
            if (!ValidateData(request.Data, out var dataError))
                return Results.BadRequest(dataError);

            var submittedData = JsonSerializer.SerializeToNode(request.Data) as JsonObject;
            if (submittedData is null)
                return Results.BadRequest(new ApiError("invalid_character_data", "Os dados da ficha são inválidos."));
            if (!isOwner)
            {
                if (!DeathSaveAuthority.TryPreservePlayerState(character.DataJson, submittedData, out var preservedData))
                    return Results.BadRequest(new ApiError("death_save_state_server_managed",
                        "Os marcadores de testes contra a morte só podem ser alterados por uma rolagem autorizada ou pelo mestre."));
                submittedData = preservedData;
            }

            CharacterSheetTemplate? template = character.Template;
            if (request.TemplateId is not null)
            {
                template = await db.CharacterSheetTemplates
                    .SingleOrDefaultAsync(x => x.Id == request.TemplateId.Value);
                if (template is null)
                    return Results.NotFound(new ApiError("template_not_found", "Modelo de ficha não encontrado."));
            }
            else
            {
                template = null;
            }

            character.TemplateId = template?.Id;
            character.Name = name;
            character.Description = description;
            character.PortraitUrl = string.IsNullOrWhiteSpace(request.PortraitUrl) ? null : request.PortraitUrl.Trim();
            character.DataJson = submittedData.ToJsonString();
            character.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
            var updated = CharacterObject(character, template);
            await hub.Clients.Group(CampaignHub.Room(campaignId)).SendAsync("characterSheetUpdated", updated);
            return Results.Ok(updated);
        });

        routes.MapDelete("/{characterId:guid}", async (Guid campaignId, Guid characterId,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            if (!await IsMember(db, campaignId, userId))
                return Results.Forbid();
            var character = await db.CharacterSheets
                .SingleOrDefaultAsync(x => x.Id == characterId && x.CampaignId == campaignId);
            if (character is null)
                return Results.NotFound(new ApiError("character_not_found", "Personagem não encontrado."));
            var isOwner = await IsOwner(db, campaignId, userId);
            if (!isOwner && character.OwnerUserId != userId)
                return Results.Forbid();
            db.CharacterSheets.Remove(character);
            await db.SaveChangesAsync();
            return Results.Ok(new { message = "Personagem excluído." });
        });
    }
}
