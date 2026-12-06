namespace COTVRPG.Api.Domain;

public sealed class MapCamera
{
    public Guid MapId { get; set; }
    public Guid UserId { get; set; }
    public decimal CameraX { get; set; }
    public decimal CameraY { get; set; }
    public decimal Zoom { get; set; } = 1m;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public CampaignMap Map { get; set; } = null!;
    public User User { get; set; } = null!;
}
