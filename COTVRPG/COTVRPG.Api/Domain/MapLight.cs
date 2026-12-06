namespace COTVRPG.Api.Domain;

public sealed class MapLight
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CampaignId { get; set; }
    public Guid MapId { get; set; }
    public decimal X { get; set; }
    public decimal Y { get; set; }
    public decimal Radius { get; set; } = 300;
    public decimal Intensity { get; set; } = 1;
    public string Color { get; set; } = "#ffcc88";
    public decimal Opacity { get; set; } = 0.65m;
    public string Type { get; set; } = "normal";
    public bool Enabled { get; set; } = true;
    public int Version { get; set; } = 1;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public CampaignMap Map { get; set; } = null!;
}
