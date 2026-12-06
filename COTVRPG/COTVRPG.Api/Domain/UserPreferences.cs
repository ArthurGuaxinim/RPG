namespace COTVRPG.Api.Domain;

public sealed class UserPreferences
{
    public Guid UserId { get; set; }
    public string Theme { get; set; } = "dark";
    public string Language { get; set; } = "pt-BR";
    public bool NotificationsEnabled { get; set; } = true;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}

