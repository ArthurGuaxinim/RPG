namespace COTVRPG.Api.Domain;

public sealed class MapToken
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CampaignId { get; set; }
    public Guid MapId { get; set; }
    public Guid AssetId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Type { get; set; } = "decorative";
    public decimal X { get; set; }
    public decimal Y { get; set; }
    public decimal Size { get; set; } = 50;
    public decimal Rotation { get; set; }
    public bool Locked { get; set; }
    public bool Visible { get; set; } = true;
    public Guid? OwnerUserId { get; set; }
    public Guid? ControllerUserId { get; set; }
    public bool VisionEnabled { get; set; }
    public decimal VisionRange { get; set; }
    public int Version { get; set; } = 1;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Campaign Campaign { get; set; } = null!;
    public CampaignMap Map { get; set; } = null!;
    public CampaignTokenAsset Asset { get; set; } = null!;
}
