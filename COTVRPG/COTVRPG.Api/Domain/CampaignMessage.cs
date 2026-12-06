namespace COTVRPG.Api.Domain;

public sealed class CampaignMessage
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CampaignId { get; set; }
    public Guid AuthorId { get; set; }
    public string Content { get; set; } = string.Empty;
    public string? RollDetailsJson { get; set; }
    public string MessageType { get; set; } = "chat";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? EditedAt { get; set; }
    public bool IsDeleted { get; set; }
    public Campaign Campaign { get; set; } = null!;
    public User Author { get; set; } = null!;
}
