namespace COTVRPG.Api.Auth;

public sealed record CreateCampaignRequest(string Name, string Description, string SystemName, string? CoverUrl, string Privacy);
public sealed record UpdateCampaignRequest(string Name, string Description, string SystemName, string? CoverUrl, string Privacy);
public sealed record InviteCampaignRequest(string? Username, int? ExpirationDays);
public sealed record RespondInviteRequest(string Action);
public sealed record UpdateMemberRequest(string Role);
public sealed record CreateScheduleEventRequest(string? Title, DateTimeOffset StartsAt, DateTimeOffset? EndsAt, string? Description);
public sealed record FriendshipRequest(Guid RecipientId);
public sealed record FriendshipActionRequest(string Action);
