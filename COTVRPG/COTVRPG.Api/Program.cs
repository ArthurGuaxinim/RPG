using System.Security.Claims;
using COTVRPG.Api;
using COTVRPG.Api.Auth;
using COTVRPG.Api.Data;
using COTVRPG.Api.Domain;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using COTVRPG.Api.Realtime;
using Microsoft.AspNetCore.SignalR;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using System.Net;
using System.Security.Cryptography;
using System.Text;

var builder = WebApplication.CreateBuilder(args);

var connection = builder.Configuration.GetConnectionString("Default")
    ?? $"Data Source={Path.Combine(builder.Environment.ContentRootPath, "cotvrpg.db")}";
var sqlite = new SqliteConnectionStringBuilder(connection);
if (sqlite.DataSource != ":memory:" && !Path.IsPathRooted(sqlite.DataSource))
    sqlite.DataSource = Path.GetFullPath(Path.Combine(builder.Environment.ContentRootPath, sqlite.DataSource));
var lockDataSource = OperatingSystem.IsWindows()
    ? sqlite.DataSource.ToUpperInvariant()
    : sqlite.DataSource;
var instanceLockName = "COTVRPG.Api." + Convert.ToHexString(
    SHA256.HashData(Encoding.UTF8.GetBytes(lockDataSource)));
using var singleInstanceLock = new Semaphore(1, 1, instanceLockName);
if (!singleInstanceLock.WaitOne(0))
    throw new InvalidOperationException("Já existe uma instância da API usando este banco de dados.");

builder.Services.AddDbContext<AppDbContext>(options =>
{
    sqlite.DefaultTimeout = 30;
    options.UseSqlite(sqlite.ConnectionString, sqliteOptions => sqliteOptions.CommandTimeout(30));
});

var keyPath = builder.Configuration["DataProtection:KeysPath"];
var dataProtectionPath = string.IsNullOrWhiteSpace(keyPath)
    ? Path.Combine(builder.Environment.ContentRootPath, "App_Data", "DataProtectionKeys")
    : Path.IsPathRooted(keyPath)
        ? keyPath
        : Path.Combine(builder.Environment.ContentRootPath, keyPath);
if (builder.Environment.WebRootPath is { } webRoot &&
    (Path.GetFullPath(dataProtectionPath).Equals(Path.GetFullPath(webRoot), StringComparison.OrdinalIgnoreCase) ||
     Path.GetFullPath(dataProtectionPath).StartsWith(Path.GetFullPath(webRoot) + Path.DirectorySeparatorChar,
         StringComparison.OrdinalIgnoreCase)))
    throw new InvalidOperationException("DataProtection keys must be stored outside the web root.");
Directory.CreateDirectory(dataProtectionPath);
builder.Services.AddDataProtection().PersistKeysToFileSystem(new DirectoryInfo(dataProtectionPath));

builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(options =>
    {
        options.Cookie.Name = "cotvrpg_session";
        options.Cookie.HttpOnly = true;
        options.Cookie.SameSite = SameSiteMode.Strict;
        options.Cookie.SecurePolicy = builder.Environment.IsDevelopment()
            ? CookieSecurePolicy.SameAsRequest
            : CookieSecurePolicy.Always;
        options.ExpireTimeSpan = TimeSpan.FromDays(30);
        options.SlidingExpiration = false;
        options.LoginPath = "/api/auth/login";
        options.Events = new CookieAuthenticationEvents
        {
            OnRedirectToLogin = context =>
            {
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return Task.CompletedTask;
            },
            OnRedirectToAccessDenied = context =>
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                return Task.CompletedTask;
            },
            OnValidatePrincipal = async context =>
            {
                var tokenHash = context.Principal?.FindFirst("session_hash")?.Value;
                if (string.IsNullOrWhiteSpace(tokenHash))
                {
                    context.RejectPrincipal();
                    await context.HttpContext.SignOutAsync();
                    return;
                }

                var db = context.HttpContext.RequestServices.GetRequiredService<AppDbContext>();
                var session = await db.Sessions.Include(x => x.User)
                    .SingleOrDefaultAsync(x => x.TokenHash == tokenHash);
                if (session is null || session.RevokedAt is not null ||
                    session.ExpiresAt <= DateTimeOffset.UtcNow)
                {
                    context.RejectPrincipal();
                    await context.HttpContext.SignOutAsync();
                    return;
                }

                if (session.User.AccountState != "active")
                {
                    context.RejectPrincipal();
                    await context.HttpContext.SignOutAsync();
                }
            }
        };
    });

builder.Services.AddAuthorization();
builder.Services.AddSignalR();
builder.Services.AddSingleton<CampaignPresence>();
builder.Services.AddSingleton<AuthRateLimiter>();
builder.Services.AddAntiforgery();

var app = builder.Build();

app.UseDefaultFiles();
app.Use(async (context, next) =>
{
    if (context.Request.Path.Equals("/index.html") ||
        context.Request.Path.Equals("/") ||
        context.Request.Path.StartsWithSegments("/api"))
    {
        context.Response.Headers.CacheControl = "no-store, no-cache, must-revalidate";
        context.Response.Headers.Pragma = "no-cache";
        context.Response.Headers.Expires = "0";
    }
    else if (context.Request.Path.StartsWithSegments("/assets"))
    {
        context.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
    }
    await next();
});
app.Use(async (context, next) =>
{
    var path = context.Request.Path;
    var isPrivateStatic = path.StartsWithSegments("/maps") ||
                          path.StartsWithSegments("/tokens") ||
                          path.StartsWithSegments("/covers");
    if (isPrivateStatic)
    {
        context.Response.StatusCode = StatusCodes.Status404NotFound;
        return;
    }
    await next();
});
app.UseStaticFiles();
app.Use(async (context, next) =>
{
    if (context.Request.Path.StartsWithSegments("/api/auth") &&
        HttpMethods.IsPost(context.Request.Method))
    {
        string? identifier = null;
        if (context.Request.ContentLength is > 0 and <= 16 * 1024 &&
            context.Request.HasJsonContentType())
        {
            context.Request.EnableBuffering(bufferThreshold: 1024, bufferLimit: 16 * 1024);
            try
            {
                using var document = await JsonDocument.ParseAsync(context.Request.Body,
                    cancellationToken: context.RequestAborted);
                var root = document.RootElement;
                foreach (var property in new[] { "identifier", "email", "username" })
                {
                    if (root.ValueKind == JsonValueKind.Object &&
                        root.TryGetProperty(property, out var value) &&
                        value.ValueKind == JsonValueKind.String &&
                        !string.IsNullOrWhiteSpace(value.GetString()))
                    {
                        identifier = value.GetString();
                        break;
                    }
                }
            }
            catch (JsonException)
            {
                // The endpoint returns the JSON binding error; rate limiting remains IP-based.
            }
            catch (IOException)
            {
                // Oversized auth bodies remain subject to the IP-only limit and endpoint body limits.
            }
            finally
            {
                context.Request.Body.Position = 0;
            }
        }

        var limiter = context.RequestServices.GetRequiredService<AuthRateLimiter>();
        if (!limiter.TryAcquire(context.Connection.RemoteIpAddress?.ToString(), identifier, out var retryAfter))
        {
            context.Response.StatusCode = StatusCodes.Status429TooManyRequests;
            context.Response.Headers.RetryAfter = retryAfter.ToString();
            await context.Response.WriteAsJsonAsync(new ApiError("auth_rate_limit",
                "Muitas tentativas. Aguarde antes de tentar novamente."), context.RequestAborted);
            return;
        }
    }
    await next();
});
app.Use(async (context, next) =>
{
    var isUnsafeMethod = context.Request.Method is "POST" or "PUT" or "PATCH" or "DELETE";
    var isHubRequest = context.Request.Path.StartsWithSegments("/hubs");
    var hasSessionCookie = context.Request.Cookies.ContainsKey("cotvrpg_session");
    if (isUnsafeMethod || isHubRequest)
    {
        var origin = context.Request.Headers.Origin.ToString();
        if (string.IsNullOrWhiteSpace(origin))
        {
            if (hasSessionCookie)
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                await context.Response.WriteAsJsonAsync(new ApiError("invalid_origin", "A origem da requisição é obrigatória."));
                return;
            }
            await next();
            return;
        }

        var originUri = Uri.TryCreate(origin, UriKind.Absolute, out var parsedOrigin) ? parsedOrigin : null;
        var allowedOrigins = builder.Configuration.GetSection("AllowedOrigins").Get<string[]>() ?? [];
        var matchesConfiguredOrigin = originUri is not null && allowedOrigins.Any(value =>
            Uri.TryCreate(value, UriKind.Absolute, out var allowed) &&
            Uri.Compare(originUri, allowed, UriComponents.SchemeAndServer, UriFormat.Unescaped,
                StringComparison.OrdinalIgnoreCase) == 0);
        var sameOrigin = originUri is not null &&
                         Uri.Compare(originUri, new Uri($"{context.Request.Scheme}://{context.Request.Host}"),
                             UriComponents.SchemeAndServer, UriFormat.Unescaped,
                             StringComparison.OrdinalIgnoreCase) == 0;
        var devLocalOrigin = builder.Environment.IsDevelopment() && originUri is not null &&
                             (originUri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase) ||
                              IPAddress.TryParse(originUri.Host, out var originAddress) &&
                              IPAddress.IsLoopback(originAddress));
        if (originUri is null || (!sameOrigin && !matchesConfiguredOrigin && !devLocalOrigin))
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            await context.Response.WriteAsJsonAsync(new ApiError("invalid_origin", "Origem da requisição não autorizada."));
            return;
        }
    }
    await next();
});
app.UseAuthentication();
app.UseAuthorization();
app.Use(async (context, next) =>
{
    var path = context.Request.Path.Value;
    if ((context.Request.Method is "POST" or "PUT" or "PATCH" or "DELETE") &&
        path is not null &&
        path.StartsWith("/api/campaigns/", StringComparison.OrdinalIgnoreCase))
    {
        var segments = path.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length >= 3 && Guid.TryParse(segments[2], out var campaignId))
        {
            var db = context.RequestServices.GetRequiredService<AppDbContext>();
            var active = await db.Campaigns.AsNoTracking()
                .AnyAsync(x => x.Id == campaignId && x.Status == "active", context.RequestAborted);
            if (!active)
            {
                context.Response.StatusCode = StatusCodes.Status409Conflict;
                await context.Response.WriteAsJsonAsync(new ApiError("campaign_unavailable",
                    "Esta campanha não está ativa."), context.RequestAborted);
                return;
            }
        }
    }
    await next();
});

app.MapGet("/api/health", async (AppDbContext db) =>
    await db.Database.CanConnectAsync()
        ? (IResult)Results.Ok(new { status = "ok", database = "ok", service = "cotvrpg" })
        : Results.Problem("Banco de dados indisponível.", statusCode: StatusCodes.Status503ServiceUnavailable))
    .AllowAnonymous();

using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    await db.Database.MigrateAsync();
    if (!await db.CharacterSheetTemplates.AnyAsync())
    {
        object[] genericSections =
        [
            new {
                id = "principal",
                title = "Informações principais",
                fields = new object[] {
                    new { key = "ancestry", label = "Ancestralidade/Conceito", type = "text", defaultValue = "", required = false },
                    new { key = "level", label = "Nível", type = "integer", defaultValue = 1, min = 0, max = 100, required = false },
                    new { key = "notes", label = "Notas", type = "longtext", defaultValue = "", required = false }
                }
            },
            new {
                id = "resources",
                title = "Recursos",
                fields = new object[] {
                    new { key = "resource_1", label = "Recurso", type = "resource", defaultValue = new { current = 0, max = 0 }, required = false }
                }
            }
        ];
        object[] fantasySections =
        [
            new {
                id = "attributes",
                title = "Atributos",
                fields = new object[] {
                    new { key = "strength", label = "Força", type = "attribute", defaultValue = 10, min = 0, max = 30, required = false },
                    new { key = "dexterity", label = "Destreza", type = "attribute", defaultValue = 10, min = 0, max = 30, required = false },
                    new { key = "constitution", label = "Constituição", type = "attribute", defaultValue = 10, min = 0, max = 30, required = false },
                    new { key = "intelligence", label = "Inteligência", type = "attribute", defaultValue = 10, min = 0, max = 30, required = false },
                    new { key = "wisdom", label = "Sabedoria", type = "attribute", defaultValue = 10, min = 0, max = 30, required = false },
                    new { key = "charisma", label = "Carisma", type = "attribute", defaultValue = 10, min = 0, max = 30, required = false }
                }
            },
            new {
                id = "life",
                title = "Recursos",
                fields = new object[] {
                    new { key = "hit_points", label = "Pontos de vida", type = "resource", defaultValue = new { current = 10, max = 10 }, required = false },
                    new { key = "armor", label = "Defesa/Armadura", type = "integer", defaultValue = 10, min = 0, max = 100, required = false }
                }
            },
            new {
                id = "details",
                title = "Detalhes",
                fields = new object[] {
                    new { key = "background", label = "Histórico", type = "longtext", defaultValue = "", required = false },
                    new { key = "skills", label = "Perícias/Skills", type = "longtext", defaultValue = "", required = false }
                }
            }
        ];
        db.CharacterSheetTemplates.AddRange(
            new CharacterSheetTemplate
            {
                Name = "Ficha personalizada",
                SystemName = "Personalizado",
                Description = "Modelo neutro com informações básicas e recursos extensíveis.",
                IsBuiltIn = true,
                SectionsJson = JsonSerializer.Serialize(genericSections)
            },
            new CharacterSheetTemplate
            {
                Name = "Fantasia básica",
                SystemName = "Fantasia",
                Description = "Modelo inicial com atributos, recursos e detalhes descritivos.",
                IsBuiltIn = true,
                SectionsJson = JsonSerializer.Serialize(fantasySections)
            });
        await db.SaveChangesAsync();
    }
}

async Task<IResult> Register(RegisterRequest request, AppDbContext db, HttpContext context)
{
    var username = AuthHelpers.NormalizeUsername(request.Username);
    var email = AuthHelpers.NormalizeEmail(request.Email);
    var displayName = request.DisplayName?.Trim() ?? string.Empty;
    var password = request.Password ?? string.Empty;

    if (!AuthHelpers.IsValidUsername(username))
        return Results.BadRequest(new ApiError("invalid_username", "Use 3 a 32 caracteres: letras, números, '_' ou '-'."));
    if (displayName.Length is < 2 or > 64)
        return Results.BadRequest(new ApiError("invalid_display_name", "O nome de exibição deve ter entre 2 e 64 caracteres."));
    if (email.Length > 254 || !System.Net.Mail.MailAddress.TryCreate(email, out var address) ||
        !string.Equals(address.Address, email, StringComparison.OrdinalIgnoreCase))
        return Results.BadRequest(new ApiError("invalid_email", "Informe um e-mail válido."));
    if (!AuthHelpers.IsStrongPassword(password))
        return Results.BadRequest(new ApiError("weak_password", "Use ao menos 10 caracteres, com maiúscula, minúscula e número."));
    if (password != request.ConfirmPassword)
        return Results.BadRequest(new ApiError("password_mismatch", "A confirmação da senha não corresponde."));
    if (await db.Users.AnyAsync(x => x.Email == email) ||
        await db.Users.AnyAsync(x => x.Username.ToLower() == username.ToLower()))
        return Results.Conflict(new ApiError("registration_unavailable",
            "Não foi possível criar a conta com os dados informados."));

    var user = new User
    {
        Username = username,
        DisplayName = displayName,
        Email = email,
        PasswordHash = AuthHelpers.HashPassword(password)
    };
    user.Preferences = new UserPreferences { UserId = user.Id };
    db.Users.Add(user);
    try
    {
        await db.SaveChangesAsync();
    }
    catch (DbUpdateException exception) when (exception.InnerException is SqliteException { SqliteErrorCode: 19 })
    {
        return Results.Conflict(new ApiError("registration_unavailable",
            "Não foi possível criar a conta com os dados informados."));
    }

    var loginResult = await CreateSession(db, context, user);
    return Results.Created($"/api/profile", loginResult);
}

async Task<IResult> Login(LoginRequest request, AppDbContext db, HttpContext context)
{
    var identifier = request.Identifier?.Trim() ?? string.Empty;
    var isEmail = identifier.Contains('@');
    var user = isEmail
        ? await db.Users.Include(x => x.Preferences).SingleOrDefaultAsync(x => x.Email == AuthHelpers.NormalizeEmail(identifier))
        : await db.Users.Include(x => x.Preferences).SingleOrDefaultAsync(x => x.Username.ToLower() == identifier.ToLower());

    var verification = AuthHelpers.VerifyPassword(user?.PasswordHash, request.Password);
    if (user is null || verification is Microsoft.AspNetCore.Identity.PasswordVerificationResult.Failed)
        return Results.Unauthorized();

    if (user.AccountState != "active")
        return Results.Unauthorized();

    var result = await CreateSession(db, context, user);
    return Results.Ok(result);
}

async Task<object> CreateSession(AppDbContext db, HttpContext context, User user)
{
    var token = AuthHelpers.CreateToken();
    var tokenHash = AuthHelpers.HashToken(token);
    var session = new Session
    {
        UserId = user.Id,
        TokenHash = tokenHash,
        ExpiresAt = DateTimeOffset.UtcNow.AddDays(30),
        IpAddress = context.Connection.RemoteIpAddress?.ToString(),
        UserAgent = context.Request.Headers.UserAgent.ToString()[..Math.Min(context.Request.Headers.UserAgent.ToString().Length, 512)]
    };
    db.Sessions.Add(session);
    await db.SaveChangesAsync();

    var claims = new List<Claim>
    {
        new(ClaimTypes.NameIdentifier, user.Id.ToString()),
        new(ClaimTypes.Name, user.Username),
        new("session_hash", tokenHash)
    };
    var identity = new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme);
    await context.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme,
        new ClaimsPrincipal(identity),
        new AuthenticationProperties
        {
            IsPersistent = true,
            AllowRefresh = true,
            ExpiresUtc = session.ExpiresAt
        });

    return ProfileObject(user);
}

static object ProfileObject(User user) => new
{
    id = user.Id,
    username = user.Username,
    displayName = user.DisplayName,
    email = user.Email,
    avatarUrl = AuthHelpers.SafeExternalUrl(user.AvatarUrl),
    createdAt = user.CreatedAt,
    preferences = new
    {
        theme = user.Preferences?.Theme ?? "dark",
        language = user.Preferences?.Language ?? "pt-BR",
        notificationsEnabled = user.Preferences?.NotificationsEnabled ?? true
    }
};

var auth = app.MapGroup("/api/auth").RequireRateLimiting("auth");
auth.MapPost("/register", Register);
auth.MapPost("/login", Login);
auth.MapPost("/logout", async (AppDbContext db, HttpContext context) =>
{
    var tokenHash = context.User.FindFirst("session_hash")?.Value;
    if (!string.IsNullOrWhiteSpace(tokenHash))
    {
        var session = await db.Sessions.SingleOrDefaultAsync(x => x.TokenHash == tokenHash);
        if (session is not null)
            session.RevokedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync();
    }
    await context.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    return Results.Ok(new { message = "Sessão encerrada." });
}).RequireAuthorization();

auth.MapPost("/forgot-password", async (ForgotPasswordRequest request, AppDbContext db, HttpContext context) =>
{
    var email = AuthHelpers.NormalizeEmail(request.Email);
    var user = await db.Users.SingleOrDefaultAsync(x => x.Email == email);
    string? developmentToken = null;
    if (user is not null)
    {
        var now = DateTimeOffset.UtcNow;
        foreach (var oldToken in db.PasswordResetTokens.Where(x => x.UserId == user.Id && x.UsedAt == null))
            oldToken.UsedAt = now;
        var rawToken = AuthHelpers.CreateToken();
        developmentToken = app.Environment.IsDevelopment() ? rawToken : null;
        db.PasswordResetTokens.Add(new PasswordResetToken
        {
            UserId = user.Id,
            TokenHash = AuthHelpers.HashToken(rawToken),
            ExpiresAt = DateTimeOffset.UtcNow.AddHours(1)
        });
        await db.SaveChangesAsync();
    }
    return Results.Ok(new
    {
        message = "Se o e-mail estiver cadastrado, enviaremos instruções de recuperação.",
        developmentToken
    });
}).AllowAnonymous();

auth.MapPost("/reset-password", async (ResetPasswordRequest request, AppDbContext db) =>
{
    var password = request.Password ?? string.Empty;
    if (!AuthHelpers.IsStrongPassword(password))
        return Results.BadRequest(new ApiError("weak_password", "Use ao menos 10 caracteres, com maiúscula, minúscula e número."));
    if (password != request.ConfirmPassword)
        return Results.BadRequest(new ApiError("password_mismatch", "A confirmação da senha não corresponde."));

    var tokenHash = AuthHelpers.HashToken(request.Token);
    await using var transaction = await db.Database.BeginTransactionAsync();
    var resetToken = await db.PasswordResetTokens.Include(x => x.User)
        .SingleOrDefaultAsync(x => x.TokenHash == tokenHash);
    if (resetToken is null || resetToken.UsedAt is not null ||
        resetToken.ExpiresAt <= DateTimeOffset.UtcNow)
        return Results.BadRequest(new ApiError("invalid_or_expired_token", "O token é inválido ou expirou."));

    var now = DateTimeOffset.UtcNow;
    resetToken.User.PasswordHash = AuthHelpers.HashPassword(password);
    resetToken.UsedAt = now;
    resetToken.User.UpdatedAt = DateTimeOffset.UtcNow;
    foreach (var token in db.PasswordResetTokens.Where(x => x.UserId == resetToken.UserId && x.UsedAt == null))
        token.UsedAt = now;
    foreach (var session in db.Sessions.Where(x => x.UserId == resetToken.UserId && x.RevokedAt == null))
        session.RevokedAt = now;
    await db.SaveChangesAsync();
    await transaction.CommitAsync();
    return Results.Ok(new { message = "Senha redefinida com sucesso." });
}).AllowAnonymous();

var profile = app.MapGroup("/api/profile").RequireAuthorization();
profile.MapGet("", async (AppDbContext db, ClaimsPrincipal principal) =>
{
    var id = Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);
    var user = await db.Users.Include(x => x.Preferences).SingleOrDefaultAsync(x => x.Id == id);
    return user is null ? Results.NotFound() : Results.Ok(ProfileObject(user));
});
profile.MapPut("", async (UpdateProfileRequest request, AppDbContext db, ClaimsPrincipal principal) =>
{
    var displayName = request.DisplayName?.Trim() ?? string.Empty;
    if (displayName.Length is < 2 or > 64)
        return Results.BadRequest(new ApiError("invalid_display_name", "O nome de exibição deve ter entre 2 e 64 caracteres."));
    if (request.Theme is not ("dark" or "light"))
        return Results.BadRequest(new ApiError("invalid_theme", "Tema inválido."));
    if (request.Language is not ("pt-BR" or "en-US"))
        return Results.BadRequest(new ApiError("invalid_language", "Idioma inválido."));
    if (!AuthHelpers.IsValidExternalUrl(request.AvatarUrl))
        return Results.BadRequest(new ApiError("invalid_avatar", "URL de avatar inválida."));

    var id = Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);
    var user = await db.Users.Include(x => x.Preferences).SingleOrDefaultAsync(x => x.Id == id);
    if (user is null)
        return Results.Unauthorized();
    user.Preferences ??= new UserPreferences { UserId = user.Id };
    user.DisplayName = displayName;
    user.AvatarUrl = string.IsNullOrWhiteSpace(request.AvatarUrl) ? null : request.AvatarUrl.Trim();
    user.Preferences.Theme = request.Theme;
    user.Preferences.Language = request.Language;
    user.Preferences.NotificationsEnabled = request.NotificationsEnabled;
    user.Preferences.UpdatedAt = DateTimeOffset.UtcNow;
    user.UpdatedAt = DateTimeOffset.UtcNow;
    await db.SaveChangesAsync();
    return Results.Ok(ProfileObject(user));
});
profile.MapPut("/password", async (ChangePasswordRequest request, AppDbContext db, ClaimsPrincipal principal) =>
{
    var newPassword = request.NewPassword ?? string.Empty;
    if (!AuthHelpers.IsStrongPassword(newPassword))
        return Results.BadRequest(new ApiError("weak_password", "Use ao menos 10 caracteres, com maiúscula, minúscula e número."));
    if (newPassword != request.ConfirmNewPassword)
        return Results.BadRequest(new ApiError("password_mismatch", "A confirmação da senha não corresponde."));

    var id = Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);
    var user = await db.Users.SingleOrDefaultAsync(x => x.Id == id);
    if (user is null)
        return Results.Unauthorized();
    var verification = AuthHelpers.VerifyPassword(user.PasswordHash, request.CurrentPassword);
    if (verification is Microsoft.AspNetCore.Identity.PasswordVerificationResult.Failed)
        return Results.BadRequest(new ApiError("current_password_invalid", "A senha atual está incorreta."));

    user.PasswordHash = AuthHelpers.HashPassword(newPassword);
    user.UpdatedAt = DateTimeOffset.UtcNow;
    var currentHash = principal.FindFirstValue("session_hash");
    foreach (var session in db.Sessions.Where(x => x.UserId == id && x.RevokedAt == null && x.TokenHash != currentHash))
        session.RevokedAt = DateTimeOffset.UtcNow;
    await db.SaveChangesAsync();
    return Results.Ok(new { message = "Senha alterada com sucesso." });
});

app.MapStage2Endpoints();
app.MapMapEndpoints();
app.MapTokenEndpoints();
app.MapVisionEndpoints();
app.MapCharacterEndpoints();

app.MapHub<CampaignHub>("/hubs/campaign");

var campaignChat = app.MapGroup("/api/campaigns/{campaignId:guid}/chat").RequireAuthorization();
campaignChat.MapGet("", async (Guid campaignId, DateTimeOffset? before, int? take,
    AppDbContext db, ClaimsPrincipal principal) =>
{
    var userId = Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);
    var member = await db.CampaignMembers.SingleOrDefaultAsync(x =>
        x.CampaignId == campaignId && x.UserId == userId && x.Status == "active");
    if (member is null || !await db.Campaigns.AnyAsync(x => x.Id == campaignId && x.Status == "active"))
        return Results.Forbid();

    var pageSize = take is >= 1 and <= 100 ? take.Value : 50;
    var messagesQuery = before is null
        ? db.CampaignMessages.FromSqlInterpolated($"""
            SELECT * FROM "CampaignMessages"
            WHERE "CampaignId" = {campaignId} AND "IsDeleted" = 0
            ORDER BY "CreatedAt" DESC, "Id" DESC
            LIMIT {pageSize}
            """)
        : db.CampaignMessages.FromSqlInterpolated($"""
            SELECT * FROM "CampaignMessages"
            WHERE "CampaignId" = {campaignId} AND "IsDeleted" = 0
              AND "CreatedAt" < {before.Value.ToUniversalTime()}
            ORDER BY "CreatedAt" DESC, "Id" DESC
            LIMIT {pageSize}
            """);
    var messages = await messagesQuery.AsNoTracking().Include(x => x.Author).ToListAsync();
    messages.Reverse();
    return Results.Ok(messages.Select(x => new
    {
        id = x.Id,
        campaignId = x.CampaignId,
        authorId = x.AuthorId,
        authorName = x.Author.DisplayName,
        authorUsername = x.Author.Username,
        avatarUrl = AuthHelpers.SafeExternalUrl(x.Author.AvatarUrl),
        content = x.Content,
        rollDetails = x.RollDetailsJson is null
            ? null
            : JsonSerializer.Deserialize<CampaignRollDetails>(x.RollDetailsJson),
        messageType = x.MessageType,
        createdAt = x.CreatedAt
    }));
});

campaignChat.MapPost("", async (Guid campaignId, ChatSendRequest request, AppDbContext db,
    ClaimsPrincipal principal, IHubContext<CampaignHub> hub) =>
{
    var userId = Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);
    var member = await db.CampaignMembers.Include(x => x.User)
        .SingleOrDefaultAsync(x => x.CampaignId == campaignId && x.UserId == userId && x.Status == "active");
    if (member is null ||
        !await db.Campaigns.AnyAsync(x => x.Id == campaignId && x.Status == "active"))
        return Results.Forbid();

    if (request.MessageType is not null && request.MessageType is not ("chat" or "card"))
        return Results.BadRequest(new ApiError("invalid_message_type", "O tipo da mensagem é inválido."));

    CampaignRollDetails? rollDetails = null;
    DeathSaveApplication? deathSaveApplication = null;
    HitDiceApplication? hitDiceApplication = null;
    CharacterSheet? managedCharacter = null;
    string? originalCharacterDataJson = null;
    string? managedCharacterDataJson = null;
    object? serverManagedHp = null;
    var now = DateTimeOffset.UtcNow;
    if (request.RollDetails is not null)
    {
        var rollRequest = request.RollDetails with
        {
            Name = request.RollDetails.Name.Trim(),
            RollType = request.RollDetails.RollType.Trim()
        };
        var isDeathSave = rollRequest.RollType == "Teste Contra a Morte";
        var isHitDice = rollRequest.RollType == "Dados de Vida";
        if ((isDeathSave || isHitDice) && rollRequest.CharacterSheetId is null)
            return Results.BadRequest(new ApiError(
                isDeathSave ? "death_save_requires_character" : "hit_dice_requires_character",
                "A rolagem precisa identificar a ficha do personagem."));

        var trustedModifiers = Array.Empty<CampaignRollModifier>();
        CharacterSheet? rollCharacter = null;
        if (rollRequest.CharacterSheetId is Guid characterSheetId)
        {
            rollCharacter = await db.CharacterSheets.SingleOrDefaultAsync(x =>
                x.Id == characterSheetId && x.CampaignId == campaignId);
            if (rollCharacter is null)
                return Results.BadRequest(new ApiError("invalid_roll_character", "A ficha da rolagem não pertence a esta campanha."));
            if (rollCharacter.OwnerUserId != userId &&
                !await db.Campaigns.AnyAsync(x => x.Id == campaignId && x.OwnerId == userId))
                return Results.Forbid();

            using var sheetDocument = JsonDocument.Parse(rollCharacter.DataJson);
            if (!RollModifierAuthority.TryResolve(rollRequest, sheetDocument.RootElement,
                    out trustedModifiers))
                return Results.BadRequest(new ApiError("unverified_roll_modifiers",
                    "Os modificadores não correspondem à ficha salva."));
        }
        else if (rollRequest.Modifiers is null || rollRequest.Modifiers.Length != 0)
        {
            return Results.BadRequest(new ApiError("unverified_roll_modifiers",
                "A rolagem precisa usar modificadores verificados pela ficha salva."));
        }

        if (!rollRequest.TryGenerateServerRoll(trustedModifiers, out var generatedRoll))
            return Results.BadRequest(new ApiError("invalid_roll_details", "Os detalhes da rolagem são inválidos."));
        if (isDeathSave)
        {
            if (rollCharacter is null || generatedRoll.NaturalRoll is not int naturalRoll ||
                !DeathSaveAuthority.TryApplyServerRoll(rollCharacter.DataJson, naturalRoll,
                    out var application))
                return Results.BadRequest(new ApiError("invalid_death_save",
                    "O personagem não pode realizar outro teste contra a morte neste momento."));
            deathSaveApplication = application;
            managedCharacter = rollCharacter;
            originalCharacterDataJson = rollCharacter.DataJson;
            managedCharacterDataJson = application.DataJson;
            serverManagedHp = new
            {
                characterSheetId = rollCharacter.Id,
                updatedAt = now,
                currentHp = application.CurrentHp,
                hitDice = (int?)null,
                deathSuccesses = (int?)application.Successes,
                deathFailures = (int?)application.Failures,
                deathState = application.State,
                recoveredHp = (int?)null
            };
        }
        else if (isHitDice)
        {
            if (rollCharacter is null || generatedRoll.Rolls.Length != 1 ||
                !HitDiceAuthority.TryApplyServerRoll(rollCharacter.DataJson, generatedRoll.Rolls[0],
                    generatedRoll.Modifiers.Sum(x => x.Value), out var application))
                return Results.BadRequest(new ApiError("invalid_hit_dice",
                    "Não há dado de vida disponível para esta rolagem."));
            hitDiceApplication = application;
            managedCharacter = rollCharacter;
            originalCharacterDataJson = rollCharacter.DataJson;
            managedCharacterDataJson = application.DataJson;
            serverManagedHp = new
            {
                characterSheetId = rollCharacter.Id,
                updatedAt = now,
                currentHp = application.CurrentHp,
                hitDice = (int?)application.Remaining,
                deathSuccesses = (int?)null,
                deathFailures = (int?)null,
                deathState = (string?)null,
                recoveredHp = (int?)application.RecoveredHp
            };
        }
        rollDetails = generatedRoll;
    }
    var content = rollDetails is null
        ? request.Content?.Trim() ?? string.Empty
        : $"{rollDetails.Name}: {string.Join(", ", rollDetails.Rolls)}" +
          (rollDetails.Modifiers.Length == 0 ? string.Empty :
              $" {string.Join(" ", rollDetails.Modifiers.Select(x => $"{(x.Value < 0 ? "−" : "+")} {Math.Abs(x.Value)}"))}") +
          $" = {rollDetails.Total}";
    if (deathSaveApplication is not null)
        content += $". {deathSaveApplication.Consequence}";
    if (hitDiceApplication is not null)
        content += $". Recupera {hitDiceApplication.RecoveredHp} PV; Dados de Vida disponíveis: {hitDiceApplication.Remaining}.";
    if (content.Length is < 1 or > 2000)
        return Results.BadRequest(new ApiError("invalid_message", "A mensagem deve ter entre 1 e 2000 caracteres."));
    var key = (campaignId, userId);
    var recent = ChatSpam.GetWindow(key, now);
    lock (recent)
    {
        recent.Timestamps.RemoveAll(x => x <= now.AddSeconds(-10));
        if (recent.Timestamps.Count >= 8)
        {
            return Results.Json(new ApiError("chat_rate_limit", "Você está enviando mensagens rápido demais."),
                statusCode: StatusCodes.Status429TooManyRequests);
        }
        recent.Timestamps.Add(now);
    }

    var message = new CampaignMessage
    {
        CampaignId = campaignId,
        AuthorId = userId,
        Content = content,
        RollDetailsJson = rollDetails is null ? null : JsonSerializer.Serialize(rollDetails),
        MessageType = rollDetails is not null ? "roll" : request.MessageType ?? "chat"
    };
    db.CampaignMessages.Add(message);
    if (managedCharacter is not null)
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        var updatedRows = await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE "CharacterSheets"
            SET "DataJson" = {managedCharacterDataJson}, "UpdatedAt" = {now}
            WHERE "Id" = {managedCharacter.Id}
              AND "CampaignId" = {campaignId}
              AND "DataJson" = {originalCharacterDataJson}
            """);
        if (updatedRows != 1)
            return Results.Conflict(new ApiError("character_state_changed",
                "A ficha mudou durante a rolagem. Confira os dados e tente novamente."));
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
    }
    else
    {
        await db.SaveChangesAsync();
    }

    var payload = new
    {
        id = message.Id,
        campaignId,
        authorId = userId,
        authorName = member.User.DisplayName,
        authorUsername = member.User.Username,
        avatarUrl = AuthHelpers.SafeExternalUrl(member.User.AvatarUrl),
        content,
        rollDetails,
        messageType = message.MessageType,
        serverManagedHp,
        createdAt = message.CreatedAt,
        eventId = Guid.NewGuid(),
        type = "chat.message",
        timestamp = message.CreatedAt
    };
    await hub.Clients.Group(CampaignHub.Room(campaignId)).SendAsync("chatMessage", payload);
    return Results.Ok(payload);
});

app.MapFallback(async context =>
{
    if (context.Request.Path.StartsWithSegments("/api") ||
        context.Request.Path.StartsWithSegments("/hubs"))
    {
        context.Response.StatusCode = StatusCodes.Status404NotFound;
        await context.Response.WriteAsJsonAsync(new ApiError("route_not_found", "Rota não encontrada."),
            context.RequestAborted);
        return;
    }

    var webRoot = app.Environment.WebRootPath ?? Path.Combine(app.Environment.ContentRootPath, "wwwroot");
    var indexPath = Path.Combine(webRoot, "index.html");
    if (!File.Exists(indexPath))
    {
        context.Response.StatusCode = StatusCodes.Status404NotFound;
        return;
    }
    context.Response.ContentType = "text/html";
    await context.Response.SendFileAsync(indexPath, context.RequestAborted);
});
try
{
    app.Run();
}
finally
{
    singleInstanceLock.Release();
}
