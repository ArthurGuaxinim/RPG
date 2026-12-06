namespace COTVRPG.Api.Auth;

public sealed record CreateCharacterRequest(
    string Name,
    string? Description,
    string? PortraitUrl,
    Guid? TemplateId,
    Dictionary<string, object?>? Data);

public sealed record UpdateCharacterRequest(
    string Name,
    string? Description,
    string? PortraitUrl,
    Guid? TemplateId,
    Dictionary<string, object?> Data,
    DateTimeOffset? ExpectedUpdatedAt = null);
