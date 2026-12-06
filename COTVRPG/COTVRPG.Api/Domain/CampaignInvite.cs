namespace COTVRPG.Api.Domain;

public sealed class CampaignInvite
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CampaignId { get; set; }
    public Guid InvitedById { get; set; }
    public Guid? RecipientId { get; set; }
    public string CodeHash { get; set; } = string.Empty;
    public string Status { get; set; } = "pending";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset ExpiresAt { get; set; } = DateTimeOffset.UtcNow.AddDays(7);
    public DateTimeOffset? ResolvedAt { get; set; }
    public Campaign Campaign { get; set; } = null!;
    public User InvitedBy { get; set; } = null!;
    public User? Recipient { get; set; }
}

