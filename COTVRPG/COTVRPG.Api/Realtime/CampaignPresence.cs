namespace COTVRPG.Api.Realtime;

public sealed class CampaignPresence
{
    private readonly object gate = new();
    private readonly Dictionary<Guid, Dictionary<string, PresenceConnection>> rooms = new();
    private readonly Dictionary<string, Dictionary<Guid, PresenceConnection>> connections = new(StringComparer.Ordinal);

    public IReadOnlyList<PresenceUser> Join(Guid campaignId, Guid userId, string connectionId,
        string displayName, string username, string? avatarUrl, string role)
    {
        lock (gate)
        {
            var connection = new PresenceConnection(userId, displayName, username, avatarUrl, role);
            if (!rooms.TryGetValue(campaignId, out var users))
                users = rooms[campaignId] = new Dictionary<string, PresenceConnection>(StringComparer.Ordinal);
            if (!connections.TryGetValue(connectionId, out var campaigns))
                campaigns = connections[connectionId] = new Dictionary<Guid, PresenceConnection>();
            users[connectionId] = connection;
            campaigns[campaignId] = connection;
            return Snapshot(users);
        }
    }

    public (IReadOnlyList<PresenceUser> Users, bool UserDisconnected) Leave(Guid campaignId,
        Guid userId, string connectionId)
    {
        lock (gate)
        {
            RemoveConnection(campaignId, connectionId);
            if (!rooms.TryGetValue(campaignId, out var users))
                return (Array.Empty<PresenceUser>(), false);
            var disconnected = !users.Values.Any(x => x.UserId == userId);
            return (Snapshot(users), disconnected);
        }
    }

    public IReadOnlyList<PresenceChange> LeaveConnection(string connectionId)
    {
        lock (gate)
        {
            if (!connections.TryGetValue(connectionId, out var campaigns))
                return Array.Empty<PresenceChange>();
            var memberships = campaigns.ToArray();
            var changes = new List<PresenceChange>(memberships.Length);
            foreach (var (campaignId, connection) in memberships)
            {
                RemoveConnection(campaignId, connectionId);
                var users = rooms.TryGetValue(campaignId, out var room)
                    ? Snapshot(room)
                    : Array.Empty<PresenceUser>();
                var disconnected = !room?.Values.Any(x => x.UserId == connection.UserId) ?? true;
                changes.Add(new PresenceChange(campaignId, connection.UserId, disconnected, users));
            }
            return changes;
        }
    }

    public (IReadOnlyList<string> Connections, IReadOnlyList<PresenceUser> Users, bool UserDisconnected)
        RemoveUser(Guid campaignId, Guid userId)
    {
        lock (gate)
        {
            if (!rooms.TryGetValue(campaignId, out var users))
                return (Array.Empty<string>(), Array.Empty<PresenceUser>(), true);
            var connectionIds = users.Where(x => x.Value.UserId == userId).Select(x => x.Key).ToArray();
            foreach (var connectionId in connectionIds)
                RemoveConnection(campaignId, connectionId);
            var remaining = rooms.TryGetValue(campaignId, out var room)
                ? Snapshot(room)
                : Array.Empty<PresenceUser>();
            return (connectionIds, remaining, true);
        }
    }

    public bool IsJoined(string connectionId, Guid campaignId)
    {
        lock (gate)
            return connections.TryGetValue(connectionId, out var campaigns) && campaigns.ContainsKey(campaignId);
    }

    public IReadOnlyList<PresenceUser> Snapshot(Guid campaignId)
    {
        lock (gate)
            return rooms.TryGetValue(campaignId, out var users)
                ? Snapshot(users)
                : Array.Empty<PresenceUser>();
    }

    private void RemoveConnection(Guid campaignId, string connectionId)
    {
        if (rooms.TryGetValue(campaignId, out var users))
        {
            users.Remove(connectionId);
            if (users.Count == 0)
                rooms.Remove(campaignId);
        }
        if (connections.TryGetValue(connectionId, out var campaigns))
        {
            campaigns.Remove(campaignId);
            if (campaigns.Count == 0)
                connections.Remove(connectionId);
        }
    }

    private static IReadOnlyList<PresenceUser> Snapshot(Dictionary<string, PresenceConnection> users) =>
        users.Values
            .GroupBy(x => x.UserId)
            .Select(group =>
            {
                var first = group.First();
                return new PresenceUser(first.UserId, first.DisplayName, first.Username,
                    first.AvatarUrl, first.Role, "connected");
            })
            .OrderBy(x => x.DisplayName)
            .ToArray();

    private sealed record PresenceConnection(Guid UserId, string DisplayName, string Username,
        string? AvatarUrl, string Role);

    public sealed record PresenceUser(Guid Id, string DisplayName, string Username,
        string? AvatarUrl, string Role, string State);

    public sealed record PresenceChange(Guid CampaignId, Guid UserId, bool UserDisconnected,
        IReadOnlyList<PresenceUser> Users);
}
