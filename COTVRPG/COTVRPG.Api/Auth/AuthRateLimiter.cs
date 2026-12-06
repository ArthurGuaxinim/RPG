using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

namespace COTVRPG.Api.Auth;

public sealed class AuthRateLimiter
{
    private static readonly TimeSpan WindowLength = TimeSpan.FromMinutes(1);
    private readonly ConcurrentDictionary<string, RequestWindow> windows = new(StringComparer.Ordinal);

    public bool TryAcquire(string? ipAddress, string? identifier, out int retryAfterSeconds)
    {
        var now = DateTimeOffset.UtcNow;
        var ipKey = $"ip:{ipAddress ?? "unknown"}";
        if (!TryAcquireWindow(ipKey, 40, now, out retryAfterSeconds))
            return false;

        var normalizedIdentifier = identifier?.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(normalizedIdentifier))
            return true;

        var identifierHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(normalizedIdentifier)));
        return TryAcquireWindow($"account:{ipAddress ?? "unknown"}:{identifierHash}",
            10, now, out retryAfterSeconds);
    }

    private bool TryAcquireWindow(string key, int limit, DateTimeOffset now, out int retryAfterSeconds)
    {
        retryAfterSeconds = 0;
        var window = windows.GetOrAdd(key, _ => new RequestWindow());
        var acquired = true;
        lock (window)
        {
            window.Requests.RemoveAll(timestamp => timestamp <= now - WindowLength);
            window.LastUsedAt = now;
            if (window.Requests.Count >= limit)
            {
                retryAfterSeconds = Math.Max(1, (int)Math.Ceiling(
                    (window.Requests[0] + WindowLength - now).TotalSeconds));
                acquired = false;
            }
            else
                window.Requests.Add(now);
        }

        Prune(now);
        return acquired;
    }

    private void Prune(DateTimeOffset now)
    {
        if (windows.Count <= 4096)
            return;

        var snapshots = windows.Select(pair =>
        {
            lock (pair.Value)
                return (pair.Key, pair.Value.LastUsedAt);
        }).ToArray();
        foreach (var item in snapshots.Where(item => item.LastUsedAt <= now - TimeSpan.FromMinutes(2)))
            windows.TryRemove(item.Key, out _);

        var overflow = windows.Count - 4096;
        if (overflow > 0)
        {
            foreach (var item in snapshots.OrderBy(item => item.LastUsedAt).Take(overflow))
                windows.TryRemove(item.Key, out _);
        }
    }

    private sealed class RequestWindow
    {
        public List<DateTimeOffset> Requests { get; } = new();
        public DateTimeOffset LastUsedAt { get; set; }
    }
}
