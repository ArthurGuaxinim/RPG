namespace COTVRPG.Api;

public static class PrivateUploadFiles
{
    public static string MapStoragePath(IWebHostEnvironment environment, Guid campaignId, string fileName) =>
        Path.Combine(Root(environment), "maps", campaignId.ToString("N"), Path.GetFileName(fileName));

    public static string TokenStoragePath(IWebHostEnvironment environment, Guid campaignId, string fileName) =>
        Path.Combine(Root(environment), "tokens", campaignId.ToString("N"), Path.GetFileName(fileName));

    public static string CoverStoragePath(IWebHostEnvironment environment, string fileName) =>
        Path.Combine(Root(environment), "covers", Path.GetFileName(fileName));

    public static string? ResolveMapPath(IWebHostEnvironment environment, Guid campaignId, string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;

        const string privatePrefix = "private://maps/";
        if (value.StartsWith(privatePrefix, StringComparison.Ordinal))
        {
            var storedPath = value[privatePrefix.Length..].Split('/', StringSplitOptions.RemoveEmptyEntries);
            if (storedPath.Length != 2 || storedPath[0] != campaignId.ToString("N"))
                return null;
            return MapStoragePath(environment, campaignId, storedPath[1]);
        }

        if (value.StartsWith("/maps/", StringComparison.OrdinalIgnoreCase))
            return Path.Combine(environment.WebRootPath ?? Path.Combine(environment.ContentRootPath, "wwwroot"),
                "maps", Path.GetFileName(value));
        return null;
    }

    public static string? ResolveTokenPath(IWebHostEnvironment environment, Guid campaignId,
        string fileName, string? imageUrl)
    {
        if (string.IsNullOrWhiteSpace(imageUrl))
            return null;
        if (imageUrl.StartsWith("private://tokens/", StringComparison.Ordinal))
            return TokenStoragePath(environment, campaignId, fileName);
        if (imageUrl.StartsWith($"/tokens/{campaignId:N}/", StringComparison.OrdinalIgnoreCase))
            return Path.Combine(environment.WebRootPath ?? Path.Combine(environment.ContentRootPath, "wwwroot"),
                "tokens", campaignId.ToString("N"), Path.GetFileName(fileName));
        return null;
    }

    public static string? ResolveCoverPath(IWebHostEnvironment environment, string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;
        if (value.StartsWith("private://covers/", StringComparison.Ordinal))
            return CoverStoragePath(environment, value["private://covers/".Length..]);
        if (value.StartsWith("/covers/", StringComparison.OrdinalIgnoreCase))
            return Path.Combine(environment.WebRootPath ?? Path.Combine(environment.ContentRootPath, "wwwroot"),
                "covers", Path.GetFileName(value));
        return null;
    }

    private static string Root(IWebHostEnvironment environment) =>
        Path.Combine(environment.ContentRootPath, "private-assets");
}
