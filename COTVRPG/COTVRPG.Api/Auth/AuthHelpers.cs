using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Identity;

namespace COTVRPG.Api.Auth;

public static class AuthHelpers
{
    private static readonly PasswordHasher<object> PasswordHasher = new();
    private static readonly string DummyPasswordHash = PasswordHasher.HashPassword(new object(),
        "Invalid-login-placeholder-9841");

    public static string NormalizeUsername(string? value) => value?.Trim() ?? string.Empty;
    public static string NormalizeEmail(string? value) => value?.Trim().ToLowerInvariant() ?? string.Empty;

    public static string CreateToken()
    {
        return Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
            .Replace("+", "-").Replace("/", "_").TrimEnd('=');
    }

    public static string HashToken(string? token)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(token ?? string.Empty));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }

    public static bool IsStrongPassword(string? password)
    {
        return password is { Length: >= 10 and <= 128 } &&
               password.Any(char.IsUpper) &&
               password.Any(char.IsLower) &&
               password.Any(char.IsDigit);
    }

    public static bool IsValidUsername(string username)
    {
        return username.Length is >= 3 and <= 32 &&
               username.All(ch => char.IsLetterOrDigit(ch) || ch is '_' or '-');
    }

    public static bool IsValidExternalUrl(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return true;
        var normalized = value.Trim();
        return normalized.Length <= 2048 &&
               !normalized.Any(char.IsControl) &&
               Uri.TryCreate(normalized, UriKind.Absolute, out var uri) &&
               uri.Scheme == Uri.UriSchemeHttps &&
               !string.IsNullOrWhiteSpace(uri.Host) &&
               string.IsNullOrEmpty(uri.UserInfo);
    }

    public static string? SafeExternalUrl(string? value) =>
        string.IsNullOrWhiteSpace(value) || !IsValidExternalUrl(value) ? null : value.Trim();

    public static string HashPassword(string password) =>
        PasswordHasher.HashPassword(new object(), password);

    public static PasswordVerificationResult VerifyPassword(string? hash, string? password) =>
        PasswordHasher.VerifyHashedPassword(new object(), hash ?? DummyPasswordHash, password ?? string.Empty);
}
