namespace COTVRPG.Api.Domain;

public sealed class MapWall
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CampaignId { get; set; }
    public Guid MapId { get; set; }
    public decimal X1 { get; set; }
    public decimal Y1 { get; set; }
    public decimal X2 { get; set; }
    public decimal Y2 { get; set; }
    public decimal Thickness { get; set; } = 8;
    public bool BlocksVision { get; set; } = true;
    public bool BlocksLight { get; set; } = true;
    public int Version { get; set; } = 1;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public CampaignMap Map { get; set; } = null!;
}
