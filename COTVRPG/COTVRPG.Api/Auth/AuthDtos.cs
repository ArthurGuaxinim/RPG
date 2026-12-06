namespace COTVRPG.Api.Auth;

public sealed record RegisterRequest(string? Username, string? DisplayName, string? Email, string? Password, string? ConfirmPassword);
public sealed record LoginRequest(string? Identifier, string? Password);
public sealed record ForgotPasswordRequest(string? Email);
public sealed record ResetPasswordRequest(string? Token, string? Password, string? ConfirmPassword);
public sealed record ChangePasswordRequest(string? CurrentPassword, string? NewPassword, string? ConfirmNewPassword);
public sealed record UpdateProfileRequest(string? DisplayName, string? AvatarUrl, string? Theme, string? Language, bool NotificationsEnabled);
public sealed record ApiError(string Code, string Message);
