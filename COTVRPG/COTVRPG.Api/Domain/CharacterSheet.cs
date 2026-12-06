namespace COTVRPG.Api.Domain;

public sealed class CharacterSheet
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CampaignId { get; set; }
    public Guid OwnerUserId { get; set; }
    public Guid? TemplateId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public string? PortraitUrl { get; set; }
    public string DataJson { get; set; } = "{}";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Campaign Campaign { get; set; } = null!;
    public User Owner { get; set; } = null!;
    public CharacterSheetTemplate? Template { get; set; }
}
