namespace COTVRPG.Api.Domain;

public sealed class Campaign
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public string SystemName { get; set; } = string.Empty;
    public string? CoverUrl { get; set; }
    public Guid OwnerId { get; set; }
    public string Privacy { get; set; } = "private";
    public string Status { get; set; } = "active";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? EndedAt { get; set; }
    public User Owner { get; set; } = null!;
    public ICollection<CampaignMember> Members { get; set; } = new List<CampaignMember>();
    public ICollection<CampaignInvite> Invites { get; set; } = new List<CampaignInvite>();
}

