namespace COTVRPG.Api.Domain;

public sealed class CampaignMember
{
    public Guid CampaignId { get; set; }
    public Guid UserId { get; set; }
    public string Role { get; set; } = "player";
    public string Status { get; set; } = "active";
    public bool Favorite { get; set; }
    public DateTimeOffset JoinedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? LastAccessedAt { get; set; }
    public Campaign Campaign { get; set; } = null!;
    public User User { get; set; } = null!;
}

