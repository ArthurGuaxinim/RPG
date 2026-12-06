using System.Security.Claims;
using COTVRPG.Api.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using COTVRPG.Api.Auth;
using COTVRPG.Api.Domain;

namespace COTVRPG.Api.Realtime;

[Authorize]
public sealed class CampaignHub(AppDbContext db, CampaignPresence presence) : Hub
{
    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        foreach (var change in presence.LeaveConnection(Context.ConnectionId))
        {
            await Clients.Group(Room(change.CampaignId)).SendAsync("presenceUpdated", new
            {
                users = change.Users,
                eventId = Guid.NewGuid(),
                campaignId = change.CampaignId,
                type = change.UserDisconnected ? "presence.left" : "presence.connection.closed",
                timestamp = DateTimeOffset.UtcNow,
                userId = change.UserId
            });
        }
        await base.OnDisconnectedAsync(exception);
    }

    public async Task JoinCampaign(Guid campaignId)
    {
        var userId = CurrentUser();
        var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == campaignId && x.Status == "active");
        if (campaign is null)
            throw new HubException("Campanha não encontrada.");

        var member = await db.CampaignMembers.Include(x => x.User)
            .SingleOrDefaultAsync(x => x.CampaignId == campaignId &&
                                       x.UserId == userId &&
                                       x.Status == "active");
        if (member is null)
            throw new HubException("Você não participa desta campanha.");

        await Groups.AddToGroupAsync(Context.ConnectionId, Room(campaignId));
        var users = presence.Join(campaignId, userId, Context.ConnectionId,
            member.User.DisplayName, member.User.Username,
            AuthHelpers.SafeExternalUrl(member.User.AvatarUrl), member.Role);
        var stillAuthorized = await db.CampaignMembers.AnyAsync(x =>
            x.CampaignId == campaignId && x.UserId == userId && x.Status == "active") &&
            await db.Campaigns.AnyAsync(x => x.Id == campaignId && x.Status == "active");
        if (!stillAuthorized)
        {
            var removal = presence.RemoveUser(campaignId, userId);
            foreach (var connectionId in removal.Connections)
                await Groups.RemoveFromGroupAsync(connectionId, Room(campaignId));
            await Clients.Group(Room(campaignId)).SendAsync("presenceUpdated", new
            {
                users = removal.Users,
                eventId = Guid.NewGuid(),
                campaignId,
                type = "presence.left",
                timestamp = DateTimeOffset.UtcNow,
                userId
            });
            throw new HubException("Você não participa mais desta campanha ativa.");
        }

        await Clients.Group(Room(campaignId)).SendAsync("presenceUpdated", new
        {
            users,
            eventId = Guid.NewGuid(),
            campaignId,
            type = "presence.updated",
            timestamp = DateTimeOffset.UtcNow
        });
    }

    public async Task LeaveCampaign(Guid campaignId)
    {
        if (!presence.IsJoined(Context.ConnectionId, campaignId))
            return;
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, Room(campaignId));
        await BroadcastLeave(campaignId);
    }

    public async Task SetSessionAudio(Guid campaignId, string? url, bool playing, double volume)
    {
        var userId = CurrentUser();
        var member = await db.CampaignMembers
            .SingleOrDefaultAsync(x => x.CampaignId == campaignId &&
                                       x.UserId == userId &&
                                       x.Status == "active");
        if (member is null)
            throw new HubException("Você não participa desta campanha.");
        var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == campaignId && x.Status == "active");
        if (campaign is null || !presence.IsJoined(Context.ConnectionId, campaignId))
            throw new HubException("Você não está conectado a uma campanha ativa.");
        if (member.Role != "owner")
            throw new HubException("Somente o mestre pode controlar o áudio compartilhado.");
        if (!double.IsFinite(volume) || url?.Length > 2048)
            throw new HubException("Configuração de áudio inválida.");
        if (!string.IsNullOrWhiteSpace(url) &&
            (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var audioUri) ||
             audioUri.Scheme != Uri.UriSchemeHttps && !(Context.GetHttpContext()?.Request.IsHttps == false &&
                                                        audioUri.IsLoopback && audioUri.Scheme == Uri.UriSchemeHttp) ||
             !string.IsNullOrEmpty(audioUri.UserInfo)))
            throw new HubException("URL de áudio inválida.");

        await Clients.OthersInGroup(Room(campaignId)).SendAsync("sessionAudioUpdated", new
        {
            campaignId,
            url = url?.Trim() ?? string.Empty,
            playing,
            volume = Math.Clamp(volume, 0, 1),
            timestamp = DateTimeOffset.UtcNow
        });
    }

    public async Task SendChat(Guid campaignId, string content)
    {
        var userId = CurrentUser();
        var campaign = await db.Campaigns.SingleOrDefaultAsync(x => x.Id == campaignId && x.Status == "active");
        if (campaign is null || !presence.IsJoined(Context.ConnectionId, campaignId))
            throw new HubException("Você não está conectado a uma campanha ativa.");
        var text = content?.Trim() ?? string.Empty;
        if (text.Length is < 1 or > 2000)
            throw new HubException("Mensagem inválida.");
        var member = await db.CampaignMembers.Include(x => x.User)
            .SingleOrDefaultAsync(x => x.CampaignId == campaignId &&
                                       x.UserId == userId &&
                                       x.Status == "active");
        if (member is null)
            throw new HubException("Você não participa desta campanha.");

        var key = (campaignId, userId);
        var now = DateTimeOffset.UtcNow;
        var recent = ChatSpam.GetWindow(key, now);
        lock (recent)
        {
            recent.Timestamps.RemoveAll(x => x <= now.AddSeconds(-10));
            if (recent.Timestamps.Count >= 8)
                throw new HubException("Você está enviando mensagens rápido demais.");
            recent.Timestamps.Add(now);
        }

        var message = new CampaignMessage
        {
            CampaignId = campaignId,
            AuthorId = userId,
            Content = text,
            MessageType = "chat"
        };
        db.CampaignMessages.Add(message);
        await db.SaveChangesAsync();
        await Clients.Group(Room(campaignId)).SendAsync("chatMessage", new
        {
            id = message.Id,
            campaignId,
            authorId = userId,
            authorName = member.User.DisplayName,
            authorUsername = member.User.Username,
            avatarUrl = member.User.AvatarUrl,
            content = text,
            messageType = "chat",
            createdAt = message.CreatedAt,
            eventId = Guid.NewGuid(),
            type = "chat.message",
            timestamp = message.CreatedAt
        });
    }

    private async Task BroadcastLeave(Guid campaignId)
    {
        var userId = CurrentUser();
        var (users, disconnected) = presence.Leave(campaignId, userId, Context.ConnectionId);
        if (disconnected)
        {
            await Clients.Group(Room(campaignId)).SendAsync("presenceUpdated", new
            {
                users,
                eventId = Guid.NewGuid(),
                campaignId,
                type = "presence.left",
                timestamp = DateTimeOffset.UtcNow,
                userId
            });
        }
        else
        {
            await Clients.Group(Room(campaignId)).SendAsync("presenceUpdated", new
            {
                users,
                eventId = Guid.NewGuid(),
                campaignId,
                type = "presence.connection.closed",
                timestamp = DateTimeOffset.UtcNow,
                userId
            });
        }
    }

    private Guid CurrentUser()
    {
        var userId = Context.User?.FindFirstValue(ClaimTypes.NameIdentifier);
        if (!Guid.TryParse(userId, out var parsed))
            throw new HubException("Sessão inválida.");
        return parsed;
    }

    public static string Room(Guid campaignId) => $"campaign:{campaignId:N}";
}
