using System.Security.Claims;
using COTVRPG.Api.Auth;
using COTVRPG.Api.Data;
using COTVRPG.Api.Domain;
using COTVRPG.Api.Realtime;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Data.Sqlite;

namespace COTVRPG.Api;

public static class Stage2Endpoints
{
    private static Guid CurrentUser(ClaimsPrincipal principal) =>
        Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);

    private static async Task<CampaignMember?> FindMembership(AppDbContext db, Guid campaignId, Guid userId) =>
        await db.CampaignMembers.SingleOrDefaultAsync(x =>
            x.CampaignId == campaignId && x.UserId == userId && x.Status == "active");

    private static async Task ActivateMembership(AppDbContext db, Guid campaignId, Guid userId)
    {
        var membership = await db.CampaignMembers.SingleOrDefaultAsync(x =>
            x.CampaignId == campaignId && x.UserId == userId);
        if (membership is null)
        {
            db.CampaignMembers.Add(new CampaignMember
            {
                CampaignId = campaignId,
                UserId = userId,
                Role = "player",
                Status = "active"
            });
            return;
        }

        membership.Role = "player";
        membership.Status = "active";
        membership.JoinedAt = DateTimeOffset.UtcNow;
    }

    private static void Notify(AppDbContext db, Guid recipientId, string type, string title,
        string message, string? referenceType = null, Guid? referenceId = null)
    {
        db.PlatformNotifications.Add(new PlatformNotification
        {
            RecipientId = recipientId,
            Type = type,
            Title = title,
            Message = message,
            ReferenceType = referenceType,
            ReferenceId = referenceId?.ToString()
        });
    }

    public static void MapStage2Endpoints(this WebApplication app)
    {
        var campaigns = app.MapGroup("/api/campaigns").RequireAuthorization();

        campaigns.MapGet("", async (AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var memberships = await db.CampaignMembers
                .Include(x => x.Campaign).ThenInclude(x => x.Owner)
                .Include(x => x.Campaign).ThenInclude(x => x.Members)
                .Where(x => x.UserId == userId && x.Status == "active")
                .ToListAsync();
            memberships.Sort((left, right) =>
            {
                var leftTime = left.LastAccessedAt ?? left.JoinedAt;
                var rightTime = right.LastAccessedAt ?? right.JoinedAt;
                return rightTime.CompareTo(leftTime);
            });

            return Results.Ok(memberships.Select(x => CampaignObject(x.Campaign, x.Role, x.Favorite, x.LastAccessedAt)));
        });

        campaigns.MapGet("/discover", async (AppDbContext db) =>
        {
            var publicCampaigns = await db.Campaigns
                .Include(x => x.Owner).Include(x => x.Members)
                .Where(x => x.Privacy == "public" && x.Status == "active")
                .OrderByDescending(x => x.UpdatedAt)
                .ThenBy(x => x.Id)
                .Take(100).ToListAsync();
            return Results.Ok(publicCampaigns.Select(x => CampaignObject(x, null, false, null)));
        });

        campaigns.MapGet("/{id:guid}/cover-file", async (Guid id, AppDbContext db,
            ClaimsPrincipal principal, IWebHostEnvironment environment) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null)
                return Results.NotFound();
            if (campaign.Privacy != "public" && await FindMembership(db, id, userId) is null)
                return Results.Forbid();
            var path = PrivateUploadFiles.ResolveCoverPath(environment, campaign.CoverUrl);
            if (path is null || !File.Exists(path))
                return Results.NotFound(new ApiError("cover_not_found", "Capa não encontrada."));
            var contentType = Path.GetExtension(path).ToLowerInvariant() switch
            {
                ".png" => "image/png",
                ".jpg" or ".jpeg" => "image/jpeg",
                ".webp" => "image/webp",
                _ => "application/octet-stream"
            };
            return Results.File(path, contentType);
        });

        campaigns.MapPost("", async (CreateCampaignRequest request, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var name = request.Name?.Trim() ?? string.Empty;
            var description = request.Description?.Trim() ?? string.Empty;
            var systemName = request.SystemName?.Trim() ?? string.Empty;
            if (name.Length is < 3 or > 100)
                return Results.BadRequest(new ApiError("invalid_name", "O nome deve ter entre 3 e 100 caracteres."));
            if (description.Length > 4000)
                return Results.BadRequest(new ApiError("invalid_description", "A descrição é muito longa."));
            if (systemName.Length is < 2 or > 100)
                return Results.BadRequest(new ApiError("invalid_system", "Informe o sistema de RPG."));
            if (request.Privacy is not ("private" or "public"))
                return Results.BadRequest(new ApiError("invalid_privacy", "Privacidade inválida."));
            if (!AuthHelpers.IsValidExternalUrl(request.CoverUrl))
                return Results.BadRequest(new ApiError("invalid_cover", "URL de capa inválida."));

            var userId = CurrentUser(principal);
            var campaign = new Campaign
            {
                Name = name,
                Description = description,
                SystemName = systemName,
                CoverUrl = NormalizeCoverUrl(request.CoverUrl),
                OwnerId = userId,
                Privacy = request.Privacy
            };
            campaign.Members.Add(new CampaignMember
            {
                CampaignId = campaign.Id,
                UserId = userId,
                Role = "owner",
                Status = "active",
                JoinedAt = DateTimeOffset.UtcNow
            });
            db.Campaigns.Add(campaign);
            await db.SaveChangesAsync();
            return Results.Created($"/api/campaigns/{campaign.Id}", await CampaignDetail(db, campaign.Id, userId));
        });

        campaigns.MapGet("/{id:guid}", async (Guid id, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.Include(x => x.Owner).Include(x => x.Members).ThenInclude(x => x.User)
                .SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null)
                return Results.NotFound(new ApiError("campaign_not_found", "Campanha não encontrada."));
            var member = await FindMembership(db, id, userId);
            if (campaign.Privacy == "private" && member is null)
                return Results.Forbid();
            if (member is not null)
            {
                member.LastAccessedAt = DateTimeOffset.UtcNow;
                await db.SaveChangesAsync();
            }
            return Results.Ok(await CampaignDetail(db, id, userId));
        });

        campaigns.MapPut("/{id:guid}", async (Guid id, UpdateCampaignRequest request, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null)
                return Results.NotFound(new ApiError("campaign_not_found", "Campanha não encontrada."));
            if (campaign.OwnerId != userId)
                return Results.Forbid();

            var name = request.Name?.Trim() ?? string.Empty;
            var systemName = request.SystemName?.Trim() ?? string.Empty;
            if (name.Length is < 3 or > 100)
                return Results.BadRequest(new ApiError("invalid_name", "O nome deve ter entre 3 e 100 caracteres."));
            var description = request.Description?.Trim() ?? string.Empty;
            if (description.Length > 4000)
                return Results.BadRequest(new ApiError("invalid_description", "A descrição é muito longa."));
            if (systemName.Length is < 2 or > 100)
                return Results.BadRequest(new ApiError("invalid_system", "Informe o sistema de RPG."));
            if (request.Privacy is not ("private" or "public"))
                return Results.BadRequest(new ApiError("invalid_privacy", "Privacidade inválida."));

            campaign.Name = name;
            campaign.Description = description;
            campaign.SystemName = systemName;
            if (!AuthHelpers.IsValidExternalUrl(request.CoverUrl))
                return Results.BadRequest(new ApiError("invalid_cover", "URL de capa inválida."));
            campaign.CoverUrl = NormalizeCoverUrl(request.CoverUrl);
            campaign.Privacy = request.Privacy;
            campaign.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(await CampaignDetail(db, id, userId));
        });

        campaigns.MapPost("/{id:guid}/cover", async (Guid id, HttpRequest httpRequest, AppDbContext db,
            ClaimsPrincipal principal, IWebHostEnvironment environment) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null)
                return Results.NotFound(new ApiError("campaign_not_found", "Campanha não encontrada."));
            if (campaign.OwnerId != userId)
                return Results.Forbid();
            if (!httpRequest.HasFormContentType)
                return Results.BadRequest(new ApiError("invalid_upload", "Envie um arquivo multipart/form-data."));

            var form = await httpRequest.ReadFormAsync();
            var file = form.Files.GetFile("file");
            if (file is null)
                return Results.BadRequest(new ApiError("missing_file", "Selecione uma imagem de capa."));
            if (file.Length is <= 0 or > 2 * 1024 * 1024)
                return Results.BadRequest(new ApiError("invalid_cover_size", "A imagem deve ter até 2 MB."));

            await using var buffer = new MemoryStream((int)file.Length);
            await file.CopyToAsync(buffer);
            var bytes = buffer.ToArray();
            if (!ImageInspector.TryGetFormat(bytes, out var extension, out _, out var width, out var height) ||
                width is < 1 or > 8192 || height is < 1 or > 8192 ||
                (long)width * height > 50_000_000)
                return Results.BadRequest(new ApiError("invalid_cover_format", "Use uma imagem JPG, PNG ou WebP válida."));

            var oldCoverUrl = campaign.CoverUrl;
            var oldPath = PrivateUploadFiles.ResolveCoverPath(environment, oldCoverUrl);
            var fileName = $"{id:N}-{Guid.NewGuid():N}{extension}";
            var imagePath = PrivateUploadFiles.CoverStoragePath(environment, fileName);
            Directory.CreateDirectory(Path.GetDirectoryName(imagePath)!);
            await File.WriteAllBytesAsync(imagePath, bytes);
            campaign.CoverUrl = $"private://covers/{fileName}";
            campaign.UpdatedAt = DateTimeOffset.UtcNow;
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
            if (oldPath is not null && !await db.Campaigns.AnyAsync(x => x.CoverUrl == oldCoverUrl) &&
                File.Exists(oldPath))
                File.Delete(oldPath);
            return Results.Ok(await CampaignDetail(db, id, userId));
        }).DisableAntiforgery();

        campaigns.MapPost("/{id:guid}/favorite", async (Guid id, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var member = await FindMembership(db, id, userId);
            if (member is null)
                return Results.Forbid();
            member.Favorite = !member.Favorite;
            await db.SaveChangesAsync();
            return Results.Ok(new { member.Favorite });
        });

        campaigns.MapDelete("/{id:guid}", async (Guid id, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.Include(x => x.Members).SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null)
                return Results.NotFound(new ApiError("campaign_not_found", "Campanha não encontrada."));
            if (campaign.OwnerId != userId)
                return Results.Forbid();
            foreach (var member in campaign.Members.Where(x => x.UserId != userId))
                Notify(db, member.UserId, "campaign_removed", "Campanha encerrada",
                    $"{campaign.Name} foi encerrada pelo mestre.", "campaign", campaign.Id);
            campaign.Status = "ended";
            campaign.EndedAt = DateTimeOffset.UtcNow;
            campaign.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(new { message = "Campanha encerrada." });
        });

        campaigns.MapPost("/{id:guid}/transfer/{userId:guid}", async (Guid id, Guid userId,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var currentUserId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null)
                return Results.NotFound(new ApiError("campaign_not_found", "Campanha não encontrada."));
            if (campaign.OwnerId != currentUserId)
                return Results.Forbid();
            var recipient = await FindMembership(db, id, userId);
            if (recipient is null)
                return Results.BadRequest(new ApiError("not_member", "O novo mestre precisa ser membro da campanha."));
            var current = await FindMembership(db, id, currentUserId);
            if (current is not null) current.Role = "player";
            recipient.Role = "owner";
            campaign.OwnerId = userId;
            campaign.UpdatedAt = DateTimeOffset.UtcNow;
            Notify(db, userId, "role_changed", "Você virou mestre",
                $"Você recebeu a propriedade da campanha {campaign.Name}.", "campaign", campaign.Id);
            await db.SaveChangesAsync();
            return Results.Ok(await CampaignDetail(db, id, userId));
        });

        campaigns.MapGet("/{id:guid}/members", async (Guid id, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null)
                return Results.NotFound();
            var member = await FindMembership(db, id, userId);
            if (campaign.Privacy == "private" && member is null)
                return Results.Forbid();
            var members = await db.CampaignMembers.Include(x => x.User)
                .Where(x => x.CampaignId == id && x.Status == "active").ToListAsync();
            return Results.Ok(members.Select(x => new
            {
                id = x.UserId,
                username = x.User.Username,
                displayName = x.User.DisplayName,
                avatarUrl = AuthHelpers.SafeExternalUrl(x.User.AvatarUrl),
                role = x.Role,
                joinedAt = x.JoinedAt
            }));
        });

        campaigns.MapPut("/{id:guid}/members/{memberId:guid}", async (Guid id, Guid memberId,
            UpdateMemberRequest request, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null || campaign.OwnerId != userId)
                return Results.Forbid();
            if (request.Role != "player")
                return Results.BadRequest(new ApiError("invalid_role", "Papel inválido."));
            if (memberId == campaign.OwnerId)
                return Results.BadRequest(new ApiError("owner_change", "Use a transferência de propriedade."));
            var member = await FindMembership(db, id, memberId);
            if (member is null)
                return Results.NotFound(new ApiError("member_not_found", "Participante não encontrado."));
            member.Role = request.Role;
            Notify(db, memberId, "role_changed", "Permissões atualizadas",
                $"Seu papel na campanha {campaign.Name} foi atualizado.", "campaign", campaign.Id);
            await db.SaveChangesAsync();
            return Results.Ok(new { message = "Participante atualizado." });
        });

        campaigns.MapDelete("/{id:guid}/members/{memberId:guid}", async (Guid id, Guid memberId,
            AppDbContext db, ClaimsPrincipal principal, IHubContext<CampaignHub> hub,
            CampaignPresence presence) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null)
                return Results.NotFound();
            var membership = await FindMembership(db, id, memberId);
            if (membership is null)
                return Results.NotFound();
            if (memberId == campaign.OwnerId)
                return Results.BadRequest(new ApiError("owner_cannot_leave", "O mestre não pode sair; transfira ou encerre a campanha."));
            if (memberId != userId && campaign.OwnerId != userId)
                return Results.Forbid();
            membership.Status = "removed";
            campaign.UpdatedAt = DateTimeOffset.UtcNow;
            Notify(db, memberId, "membership_removed", "Participação alterada",
                $"Você foi removido da campanha {campaign.Name}.", "campaign", campaign.Id);
            await db.SaveChangesAsync();
            var removal = presence.RemoveUser(id, memberId);
            foreach (var connectionId in removal.Connections)
                await hub.Groups.RemoveFromGroupAsync(connectionId, CampaignHub.Room(id));
            await hub.Clients.Group(CampaignHub.Room(id)).SendAsync("presenceUpdated", new
            {
                users = removal.Users,
                eventId = Guid.NewGuid(),
                campaignId = id,
                type = "presence.left",
                timestamp = DateTimeOffset.UtcNow,
                userId = memberId
            });
            return Results.Ok(new { message = "Participante removido." });
        });

        campaigns.MapGet("/{id:guid}/schedule", async (Guid id, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var member = await FindMembership(db, id, userId);
            if (member is null)
                return Results.Forbid();
            var events = await db.CampaignScheduleEvents
                .Where(x => x.CampaignId == id)
                .ToListAsync();
            events.Sort((left, right) => left.StartsAt.CompareTo(right.StartsAt));
            return Results.Ok(events.Select(ScheduleObject));
        });

        campaigns.MapPost("/{id:guid}/schedule", async (Guid id, CreateScheduleEventRequest request,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null)
                return Results.NotFound(new ApiError("campaign_not_found", "Campanha não encontrada."));
            if (campaign.OwnerId != userId)
                return Results.Forbid();
            var title = request.Title?.Trim() ?? string.Empty;
            var description = request.Description?.Trim();
            if (title.Length > 160 || description?.Length > 4000)
                return Results.BadRequest(new ApiError("invalid_schedule", "Dados da agenda inválidos."));
            if (request.EndsAt is not null && request.EndsAt <= request.StartsAt)
                return Results.BadRequest(new ApiError("invalid_schedule_time", "O término deve ser posterior ao início."));
            var eventItem = new CampaignScheduleEvent
            {
                CampaignId = id,
                Title = title,
                StartsAt = request.StartsAt,
                EndsAt = request.EndsAt,
                Description = description
            };
            db.CampaignScheduleEvents.Add(eventItem);
            campaign.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
            return Results.Created($"/api/campaigns/{id}/schedule/{eventItem.Id}", ScheduleObject(eventItem));
        });

        campaigns.MapPut("/{id:guid}/schedule/{eventId:guid}", async (Guid id, Guid eventId,
            CreateScheduleEventRequest request, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null)
                return Results.NotFound(new ApiError("campaign_not_found", "Campanha não encontrada."));
            if (campaign.OwnerId != userId)
                return Results.Forbid();
            var eventItem = await db.CampaignScheduleEvents.SingleOrDefaultAsync(x =>
                x.Id == eventId && x.CampaignId == id);
            if (eventItem is null)
                return Results.NotFound(new ApiError("schedule_not_found", "Evento não encontrado."));
            var title = request.Title?.Trim() ?? string.Empty;
            var description = request.Description?.Trim();
            if (title.Length > 160 || description?.Length > 4000)
                return Results.BadRequest(new ApiError("invalid_schedule", "Dados da agenda inválidos."));
            if (request.EndsAt is not null && request.EndsAt <= request.StartsAt)
                return Results.BadRequest(new ApiError("invalid_schedule_time", "O término deve ser posterior ao início."));
            eventItem.Title = title;
            eventItem.StartsAt = request.StartsAt;
            eventItem.EndsAt = request.EndsAt;
            eventItem.Description = description;
            eventItem.UpdatedAt = DateTimeOffset.UtcNow;
            campaign.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(ScheduleObject(eventItem));
        });

        campaigns.MapDelete("/{id:guid}/schedule/{eventId:guid}", async (Guid id, Guid eventId,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null)
                return Results.NotFound();
            if (campaign.OwnerId != userId)
                return Results.Forbid();
            var eventItem = await db.CampaignScheduleEvents.SingleOrDefaultAsync(x =>
                x.Id == eventId && x.CampaignId == id);
            if (eventItem is null)
                return Results.NotFound(new ApiError("schedule_not_found", "Evento não encontrado."));
            db.CampaignScheduleEvents.Remove(eventItem);
            campaign.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(new { message = "Evento removido." });
        });

        campaigns.MapPost("/{id:guid}/invites", async (Guid id, InviteCampaignRequest request,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null)
                return Results.NotFound(new ApiError("campaign_not_found", "Campanha não encontrada."));
            if (campaign.OwnerId != userId)
                return Results.Forbid();

            var now = DateTimeOffset.UtcNow;
            User? recipient = null;
            if (!string.IsNullOrWhiteSpace(request.Username))
            {
                var username = request.Username.Trim();
                recipient = await db.Users.SingleOrDefaultAsync(x => x.Username.ToLower() == username.ToLower());
                if (recipient is null)
                    return Results.BadRequest(new ApiError("user_not_found", "Usuário não encontrado."));
                if (recipient.Id == userId)
                    return Results.BadRequest(new ApiError("self_invite", "Não é possível convidar a si mesmo."));
                if (await FindMembership(db, id, recipient.Id) is not null)
                    return Results.Conflict(new ApiError("already_member", "O usuário já participa da campanha."));
                var pendingInviteExpirations = await db.CampaignInvites
                    .Where(x => x.CampaignId == id && x.RecipientId == recipient.Id && x.Status == "pending")
                    .Select(x => x.ExpiresAt)
                    .ToListAsync();
                if (pendingInviteExpirations.Any(expiresAt => expiresAt > now))
                    return Results.Conflict(new ApiError("invite_exists", "Já existe um convite pendente."));
            }

            var rawCode = AuthHelpers.CreateToken();
            var days = request.ExpirationDays is >= 1 and <= 30 ? request.ExpirationDays.Value : 7;
            var invite = new CampaignInvite
            {
                CampaignId = id,
                InvitedById = userId,
                RecipientId = recipient?.Id,
                CodeHash = AuthHelpers.HashToken(rawCode),
                ExpiresAt = now.AddDays(days)
            };
            db.CampaignInvites.Add(invite);
            if (recipient is not null)
                Notify(db, recipient.Id, "campaign_invite", "Convite para campanha",
                    $"Você foi convidado para participar de {campaign.Name}.", "campaign_invite", invite.Id);
            await db.SaveChangesAsync();
            return Results.Ok(new { id = invite.Id, code = rawCode, expiresAt = invite.ExpiresAt });
        });

        campaigns.MapGet("/{id:guid}/invites", async (Guid id, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == id);
            if (campaign is null || campaign.OwnerId != userId)
                return Results.Forbid();
            var invites = await db.CampaignInvites.Include(x => x.Recipient)
                .Where(x => x.CampaignId == id).ToListAsync();
            invites.Sort((left, right) => right.CreatedAt.CompareTo(left.CreatedAt));
            return Results.Ok(invites.Select(x => new
            {
                id = x.Id,
                recipient = x.Recipient == null ? null : new { x.Recipient.Id, x.Recipient.Username, x.Recipient.DisplayName },
                status = x.Status,
                createdAt = x.CreatedAt,
                expiresAt = x.ExpiresAt
            }));
        });

        var invites = app.MapGroup("/api/invites").RequireAuthorization();
        invites.MapGet("", async (AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var invites = await db.CampaignInvites.Include(x => x.Campaign).ThenInclude(x => x.Owner).Include(x => x.InvitedBy)
                .Where(x => x.RecipientId == userId && x.Status == "pending").ToListAsync();
            invites.Sort((left, right) => right.CreatedAt.CompareTo(left.CreatedAt));
            return Results.Ok(invites.Select(x => new
            {
                id = x.Id,
                campaignId = x.CampaignId,
                campaignName = x.Campaign.Name,
                coverUrl = CampaignCoverUrl(x.Campaign),
                inviter = x.InvitedBy.DisplayName,
                expiresAt = x.ExpiresAt
            }));
        });

        invites.MapPost("/{id:guid}/respond", async (Guid id, RespondInviteRequest request,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var invite = await db.CampaignInvites.Include(x => x.Campaign).SingleOrDefaultAsync(x => x.Id == id);
            if (invite is null)
                return Results.NotFound(new ApiError("invite_not_found", "Convite não encontrado."));
            if (invite.RecipientId != userId)
                return Results.Forbid();
            if (request.Action is not ("accept" or "decline"))
                return Results.BadRequest(new ApiError("invalid_action", "Ação inválida."));
            if (invite.Status != "pending")
                return Results.Conflict(new ApiError("invite_resolved", "Este convite já foi respondido."));
            var now = DateTimeOffset.UtcNow;
            if (invite.ExpiresAt <= now)
            {
                await db.CampaignInvites.Where(x => x.Id == id && x.Status == "pending")
                    .ExecuteUpdateAsync(setters => setters
                        .SetProperty(x => x.Status, "expired")
                        .SetProperty(x => x.ResolvedAt, now));
                return Results.BadRequest(new ApiError("invite_expired", "Este convite expirou."));
            }
            if (request.Action == "accept")
            {
                if (invite.Campaign.Status != "active")
                    return Results.Conflict(new ApiError("campaign_unavailable", "Esta campanha não está disponível."));
            }

            await using var transaction = await db.Database.BeginTransactionAsync();
            var status = request.Action == "accept" ? "accepted" : "declined";
            var inviteClaim = db.CampaignInvites.Where(x =>
                x.Id == id && x.RecipientId == userId && x.Status == "pending");
            if (request.Action == "accept")
                inviteClaim = inviteClaim.Where(x => x.Campaign.Status == "active");
            var claimed = await inviteClaim
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(x => x.Status, status)
                    .SetProperty(x => x.ResolvedAt, now));
            if (claimed == 0)
                return Results.Conflict(new ApiError("invite_resolved", "Este convite já foi respondido ou não está mais disponível."));
            if (request.Action == "accept")
            {
                await ActivateMembership(db, invite.CampaignId, userId);
                Notify(db, invite.InvitedById, "campaign_invite_accepted", "Convite aceito",
                    $"Um jogador entrou na campanha {invite.Campaign.Name}.", "campaign", invite.CampaignId);
            }
            try
            {
                await db.SaveChangesAsync();
            }
            catch (DbUpdateException exception) when
                (exception.InnerException is SqliteException { SqliteErrorCode: 19 })
            {
                return Results.Conflict(new ApiError("membership_conflict",
                    "A participação foi atualizada simultaneamente. Atualize e tente novamente."));
            }
            await transaction.CommitAsync();
            return Results.Ok(new { status });
        });

        invites.MapDelete("/{id:guid}", async (Guid id, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var invite = await db.CampaignInvites.Include(x => x.Campaign).SingleOrDefaultAsync(x => x.Id == id);
            if (invite is null)
                return Results.NotFound();
            var campaign = invite.Campaign;
            if (campaign.OwnerId != userId)
                return Results.Forbid();
            invite.Status = "revoked";
            invite.ResolvedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(new { message = "Convite cancelado." });
        });

        invites.MapPost("/code/{code}/accept", async (string code, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var hash = AuthHelpers.HashToken(code);
            var invite = await db.CampaignInvites.Include(x => x.Campaign).SingleOrDefaultAsync(x => x.CodeHash == hash);
            if (invite is null)
                return Results.NotFound(new ApiError("invite_not_found", "Convite não encontrado."));
            if (invite.Status != "pending")
                return Results.Conflict(new ApiError("invite_resolved", "Este convite não está mais disponível."));
            var now = DateTimeOffset.UtcNow;
            if (invite.ExpiresAt <= now)
            {
                await db.CampaignInvites.Where(x => x.Id == invite.Id &&
                        x.Status == "pending")
                    .ExecuteUpdateAsync(setters => setters
                        .SetProperty(x => x.Status, "expired")
                        .SetProperty(x => x.ResolvedAt, now));
                return Results.BadRequest(new ApiError("invite_expired", "Este convite expirou."));
            }
            if (invite.RecipientId is not null && invite.RecipientId != userId)
                return Results.Forbid();
            if (invite.Campaign.Status != "active")
                return Results.BadRequest(new ApiError("campaign_unavailable", "Esta campanha não está disponível."));
            await using var transaction = await db.Database.BeginTransactionAsync();
            var claimed = await db.CampaignInvites.Where(x =>
                    x.Id == invite.Id && x.Status == "pending" &&
                    (x.RecipientId == null || x.RecipientId == userId) && x.Campaign.Status == "active")
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(x => x.Status, "accepted")
                    .SetProperty(x => x.RecipientId, userId)
                    .SetProperty(x => x.ResolvedAt, now));
            if (claimed == 0)
                return Results.Conflict(new ApiError("invite_resolved", "Este convite já foi aceito ou não está mais disponível."));
            await ActivateMembership(db, invite.CampaignId, userId);
            Notify(db, invite.InvitedById, "campaign_invite_accepted", "Convite aceito",
                $"Um jogador entrou na campanha {invite.Campaign.Name}.", "campaign", invite.CampaignId);
            try
            {
                await db.SaveChangesAsync();
            }
            catch (DbUpdateException exception) when
                (exception.InnerException is SqliteException { SqliteErrorCode: 19 })
            {
                return Results.Conflict(new ApiError("membership_conflict",
                    "A participação foi atualizada simultaneamente. Atualize e tente novamente."));
            }
            await transaction.CommitAsync();
            return Results.Ok(new { campaignId = invite.CampaignId });
        });

        var friends = app.MapGroup("/api/friends").RequireAuthorization();
        friends.MapGet("/search", async (string query, AppDbContext db, ClaimsPrincipal principal) =>
        {
            if (string.IsNullOrWhiteSpace(query) || query.Trim().Length < 2)
                return Results.Ok(Array.Empty<object>());
            var term = query.Trim().ToLower();
            var userId = CurrentUser(principal);
            var users = await db.Users.Where(x => x.Id != userId &&
                (x.Username.ToLower().Contains(term) || x.DisplayName.ToLower().Contains(term)))
                .OrderBy(x => x.Username).Take(20).ToListAsync();
            return Results.Ok(users.Select(x => new
            {
                id = x.Id,
                username = x.Username,
                displayName = x.DisplayName,
                avatarUrl = AuthHelpers.SafeExternalUrl(x.AvatarUrl)
            }));
        });

        friends.MapGet("", async (AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var relations = await db.Friendships.Include(x => x.Requester).Include(x => x.Recipient)
                .Where(x => x.Status == "accepted" && (x.RequesterId == userId || x.RecipientId == userId))
                .ToListAsync();
            var users = relations.Select(x => x.RequesterId == userId ? x.Recipient : x.Requester);
            return Results.Ok(users.Select(x => new
            {
                id = x.Id,
                username = x.Username,
                displayName = x.DisplayName,
                avatarUrl = AuthHelpers.SafeExternalUrl(x.AvatarUrl)
            }));
        });

        friends.MapGet("/requests", async (AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var requests = await db.Friendships.Include(x => x.Requester).Include(x => x.Recipient)
                .Where(x => x.Status == "pending" && (x.RequesterId == userId || x.RecipientId == userId))
                .ToListAsync();
            return Results.Ok(requests.Select(x => new
            {
                id = x.Id,
                direction = x.RequesterId == userId ? "sent" : "received",
                user = x.RequesterId == userId
                    ? new
                    {
                        x.Recipient.Id,
                        x.Recipient.Username,
                        x.Recipient.DisplayName,
                        AvatarUrl = AuthHelpers.SafeExternalUrl(x.Recipient.AvatarUrl)
                    }
                    : new
                    {
                        x.Requester.Id,
                        x.Requester.Username,
                        x.Requester.DisplayName,
                        AvatarUrl = AuthHelpers.SafeExternalUrl(x.Requester.AvatarUrl)
                    },
                createdAt = x.CreatedAt
            }));
        });

        friends.MapPost("/requests", async (FriendshipRequest request, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            if (request.RecipientId == userId)
                return Results.BadRequest(new ApiError("self_friend", "Não é possível enviar amizade para si mesmo."));
            if (!await db.Users.AnyAsync(x => x.Id == request.RecipientId))
                return Results.NotFound(new ApiError("user_not_found", "Usuário não encontrado."));
            var existing = await db.Friendships.Where(x =>
                (x.RequesterId == userId && x.RecipientId == request.RecipientId) ||
                (x.RequesterId == request.RecipientId && x.RecipientId == userId)).ToListAsync();
            if (existing.Any(x => x.Status is "pending" or "accepted"))
                return Results.Conflict(new ApiError("friendship_exists", "Já existe uma relação ou solicitação."));

            var friendship = existing.FirstOrDefault(x => x.RequesterId == userId) ?? existing.FirstOrDefault();
            if (friendship is null)
            {
                friendship = new Friendship { RequesterId = userId, RecipientId = request.RecipientId };
                db.Friendships.Add(friendship);
            }
            else
            {
                friendship.RequesterId = userId;
                friendship.RecipientId = request.RecipientId;
                friendship.Status = "pending";
                friendship.CreatedAt = DateTimeOffset.UtcNow;
                friendship.AcceptedAt = null;
            }
            Notify(db, request.RecipientId, "friend_request", "Solicitação de amizade",
                "Você recebeu uma nova solicitação de amizade.", "friend_request", friendship.Id);
            try
            {
                await db.SaveChangesAsync();
            }
            catch (DbUpdateException exception) when
                (exception.InnerException is SqliteException { SqliteErrorCode: 19 })
            {
                return Results.Conflict(new ApiError("friendship_exists", "Já existe uma relação ou solicitação."));
            }
            return Results.Ok(new { id = friendship.Id, status = friendship.Status });
        });

        friends.MapPost("/requests/{id:guid}/respond", async (Guid id, FriendshipActionRequest request,
            AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var friendship = await db.Friendships.Include(x => x.Requester).Include(x => x.Recipient)
                .SingleOrDefaultAsync(x => x.Id == id);
            if (friendship is null)
                return Results.NotFound();
            if (request.Action == "cancel")
            {
                if (friendship.RequesterId != userId)
                    return Results.Forbid();
            }
            else if (friendship.RecipientId != userId)
                return Results.Forbid();
            if (friendship.Status != "pending")
                return Results.Conflict(new ApiError("friendship_resolved", "Esta solicitação já foi respondida."));
            if (request.Action is not ("accept" or "decline" or "cancel"))
                return Results.BadRequest(new ApiError("invalid_action", "Ação inválida."));

            friendship.Status = request.Action == "accept" ? "accepted" :
                request.Action == "decline" ? "declined" : "cancelled";
            friendship.AcceptedAt = request.Action == "accept" ? DateTimeOffset.UtcNow : null;
            if (request.Action == "accept")
                Notify(db, friendship.RequesterId, "friend_accepted", "Solicitação aceita",
                    "Sua solicitação de amizade foi aceita.", "friendship", friendship.Id);
            await db.SaveChangesAsync();
            return Results.Ok(new { status = friendship.Status });
        });

        friends.MapDelete("/{friendId:guid}", async (Guid friendId, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var friendship = await db.Friendships.SingleOrDefaultAsync(x => x.Status == "accepted" &&
                ((x.RequesterId == userId && x.RecipientId == friendId) ||
                 (x.RequesterId == friendId && x.RecipientId == userId)));
            if (friendship is null)
                return Results.NotFound();
            db.Friendships.Remove(friendship);
            await db.SaveChangesAsync();
            return Results.Ok(new { message = "Amizade removida." });
        });

        var notifications = app.MapGroup("/api/notifications").RequireAuthorization();
        notifications.MapGet("", async (AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var items = await db.PlatformNotifications.FromSqlInterpolated($"""
                SELECT * FROM "PlatformNotifications"
                WHERE "RecipientId" = {userId}
                ORDER BY "CreatedAt" DESC, "Id" DESC
                LIMIT 100
                """).AsNoTracking().ToListAsync();
            return Results.Ok(new
            {
                unreadCount = items.Count(x => !x.IsRead),
                items = items.Select(x => new
                {
                    id = x.Id,
                    type = x.Type,
                    title = x.Title,
                    message = x.Message,
                    referenceType = x.ReferenceType,
                    referenceId = x.ReferenceId,
                    isRead = x.IsRead,
                    createdAt = x.CreatedAt
                })
            });
        });
        notifications.MapPost("/{id:guid}/read", async (Guid id, AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            var notification = await db.PlatformNotifications.SingleOrDefaultAsync(x => x.Id == id && x.RecipientId == userId);
            if (notification is null)
                return Results.NotFound();
            notification.IsRead = true;
            await db.SaveChangesAsync();
            return Results.Ok(new { notification.IsRead });
        });
        notifications.MapPost("/read-all", async (AppDbContext db, ClaimsPrincipal principal) =>
        {
            var userId = CurrentUser(principal);
            foreach (var notification in db.PlatformNotifications.Where(x => x.RecipientId == userId && !x.IsRead))
                notification.IsRead = true;
            await db.SaveChangesAsync();
            return Results.Ok(new { message = "Notificações marcadas como lidas." });
        });
    }

    private static object ScheduleObject(CampaignScheduleEvent eventItem) => new
    {
        id = eventItem.Id,
        campaignId = eventItem.CampaignId,
        title = eventItem.Title,
        startsAt = eventItem.StartsAt,
        endsAt = eventItem.EndsAt,
        description = eventItem.Description,
        createdAt = eventItem.CreatedAt,
        updatedAt = eventItem.UpdatedAt
    };

    private static string? NormalizeCoverUrl(string? url) =>
        string.IsNullOrWhiteSpace(url) ? null : url.Trim();

    private static string? CampaignCoverUrl(Campaign campaign) =>
        string.IsNullOrWhiteSpace(campaign.CoverUrl)
            ? null
            : campaign.CoverUrl.StartsWith("/covers/", StringComparison.OrdinalIgnoreCase) ||
              campaign.CoverUrl.StartsWith("private://covers/", StringComparison.Ordinal)
                ? $"/api/campaigns/{campaign.Id}/cover-file"
                : AuthHelpers.SafeExternalUrl(campaign.CoverUrl);

    private static object CampaignObject(Campaign campaign, string? role, bool favorite, DateTimeOffset? lastAccess)
    {
        return new
        {
            id = campaign.Id,
            name = campaign.Name,
            description = campaign.Description,
            systemName = campaign.SystemName,
            coverUrl = CampaignCoverUrl(campaign),
            privacy = campaign.Privacy,
            status = campaign.Status,
            owner = campaign.Owner == null ? null : new
            {
                id = campaign.Owner.Id,
                username = campaign.Owner.Username,
                displayName = campaign.Owner.DisplayName,
                avatarUrl = AuthHelpers.SafeExternalUrl(campaign.Owner.AvatarUrl)
            },
            memberCount = campaign.Members?.Count ?? 0,
            role,
            favorite,
            lastAccessedAt = lastAccess,
            updatedAt = campaign.UpdatedAt,
            createdAt = campaign.CreatedAt
        };
    }

    private static async Task<object> CampaignDetail(AppDbContext db, Guid campaignId, Guid userId)
    {
        var campaign = await db.Campaigns.Include(x => x.Owner).Include(x => x.Members).ThenInclude(x => x.User)
            .SingleAsync(x => x.Id == campaignId);
        var member = campaign.Members.SingleOrDefault(x => x.UserId == userId && x.Status == "active");
        return new
        {
            id = campaign.Id,
            name = campaign.Name,
            description = campaign.Description,
            systemName = campaign.SystemName,
            coverUrl = CampaignCoverUrl(campaign),
            privacy = campaign.Privacy,
            status = campaign.Status,
            createdAt = campaign.CreatedAt,
            updatedAt = campaign.UpdatedAt,
            owner = new
            {
                id = campaign.Owner.Id,
                username = campaign.Owner.Username,
                displayName = campaign.Owner.DisplayName,
                avatarUrl = AuthHelpers.SafeExternalUrl(campaign.Owner.AvatarUrl)
            },
            role = member?.Role,
            favorite = member?.Favorite ?? false,
            memberCount = campaign.Members.Count(x => x.Status == "active"),
            members = campaign.Members.Where(x => x.Status == "active").Select(x => new
            {
                id = x.UserId,
                username = x.User.Username,
                displayName = x.User.DisplayName,
                avatarUrl = AuthHelpers.SafeExternalUrl(x.User.AvatarUrl),
                role = x.Role,
                joinedAt = x.JoinedAt
            })
        };
    }
}
