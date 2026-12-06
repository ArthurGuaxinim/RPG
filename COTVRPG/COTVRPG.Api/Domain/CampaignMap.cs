namespace COTVRPG.Api.Domain;

public sealed class CampaignMap
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CampaignId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public int Width { get; set; } = 3000;
    public int Height { get; set; } = 2000;
    public string? ImageUrl { get; set; }
    public string Unit { get; set; } = "m";
    public decimal ScaleSize { get; set; } = 1.5m;
    public int GridSize { get; set; } = 50;
    public bool GridEnabled { get; set; } = true;
    public string GridColor { get; set; } = "#8f98aa";
    public decimal GridOpacity { get; set; } = 0.55m;
    public decimal GridThickness { get; set; } = 1m;
    public int GridOffsetX { get; set; }
    public int GridOffsetY { get; set; }
    public string BackgroundColor { get; set; } = "#171b28";
    public bool FogEnabled { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public Campaign Campaign { get; set; } = null!;
}
