using System.Collections.Concurrent;
using System.Threading;
using COTVRPG.Api.Domain;

namespace COTVRPG.Api.Auth;

public sealed record ChatSendRequest(
    string? Content,
    CampaignRollDetails? RollDetails = null,
    string? MessageType = null);

public sealed class ChatSpamWindow
{
    public List<DateTimeOffset> Timestamps { get; } = new();
    public DateTimeOffset LastAccessAt { get; set; }
}

public static class ChatSpam
{
    public static readonly ConcurrentDictionary<(Guid CampaignId, Guid UserId), ChatSpamWindow> Windows = new();
    private static long accesses;

    public static ChatSpamWindow GetWindow((Guid CampaignId, Guid UserId) key, DateTimeOffset now)
    {
        var window = Windows.GetOrAdd(key, _ => new ChatSpamWindow());
        lock (window)
            window.LastAccessAt = now;

        if (Interlocked.Increment(ref accesses) % 64 == 0)
            Prune(now);

        return window;
    }

    private static void Prune(DateTimeOffset now)
    {
        foreach (var pair in Windows)
        {
            lock (pair.Value)
            {
                if (pair.Value.LastAccessAt <= now.AddMinutes(-2))
                    ((ICollection<KeyValuePair<(Guid CampaignId, Guid UserId), ChatSpamWindow>>)Windows).Remove(pair);
            }
        }
    }
}
