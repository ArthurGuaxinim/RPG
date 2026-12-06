namespace COTVRPG.Api.Domain;

public sealed class MapFogArea
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CampaignId { get; set; }
    public Guid MapId { get; set; }
    public string Mode { get; set; } = "revealed";
    public decimal X { get; set; }
    public decimal Y { get; set; }
    public decimal Radius { get; set; } = 200;
    public int Version { get; set; } = 1;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public CampaignMap Map { get; set; } = null!;
}
