using COTVRPG.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace COTVRPG.Api.Data;

public sealed class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<User> Users => Set<User>();
    public DbSet<UserPreferences> UserPreferences => Set<UserPreferences>();
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<PasswordResetToken> PasswordResetTokens => Set<PasswordResetToken>();
    public DbSet<Campaign> Campaigns => Set<Campaign>();
    public DbSet<CampaignMember> CampaignMembers => Set<CampaignMember>();
    public DbSet<CampaignInvite> CampaignInvites => Set<CampaignInvite>();
    public DbSet<Friendship> Friendships => Set<Friendship>();
    public DbSet<PlatformNotification> PlatformNotifications => Set<PlatformNotification>();
    public DbSet<CampaignMessage> CampaignMessages => Set<CampaignMessage>();
    public DbSet<CampaignMap> CampaignMaps => Set<CampaignMap>();
    public DbSet<MapCamera> MapCameras => Set<MapCamera>();
    public DbSet<CampaignTokenAsset> CampaignTokenAssets => Set<CampaignTokenAsset>();
    public DbSet<MapToken> MapTokens => Set<MapToken>();
    public DbSet<CampaignScheduleEvent> CampaignScheduleEvents => Set<CampaignScheduleEvent>();
    public DbSet<MapLight> MapLights => Set<MapLight>();
    public DbSet<MapWall> MapWalls => Set<MapWall>();
    public DbSet<MapFogArea> MapFogAreas => Set<MapFogArea>();
    public DbSet<CharacterSheetTemplate> CharacterSheetTemplates => Set<CharacterSheetTemplate>();
    public DbSet<CharacterSheet> CharacterSheets => Set<CharacterSheet>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<User>(e =>
        {
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.Email).IsUnique();
            e.HasIndex(x => x.Username).IsUnique();
            e.Property(x => x.Email).HasMaxLength(254);
            e.Property(x => x.Username).HasMaxLength(32);
            e.Property(x => x.DisplayName).HasMaxLength(64);
            e.Property(x => x.PasswordHash).HasMaxLength(512);
            e.HasOne(x => x.Preferences).WithOne().HasForeignKey<UserPreferences>(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<UserPreferences>(e =>
        {
            e.HasKey(x => x.UserId);
            e.Property(x => x.Theme).HasMaxLength(32);
            e.Property(x => x.Language).HasMaxLength(16);
        });

        model.Entity<Session>(e =>
        {
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.TokenHash).IsUnique();
            e.Property(x => x.TokenHash).HasMaxLength(64);
            e.Property(x => x.IpAddress).HasMaxLength(64);
            e.Property(x => x.UserAgent).HasMaxLength(512);
            e.HasOne(x => x.User).WithMany(x => x.Sessions).HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<PasswordResetToken>(e =>
        {
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.TokenHash).IsUnique();
            e.Property(x => x.TokenHash).HasMaxLength(64);
            e.HasOne(x => x.User).WithMany(x => x.PasswordResetTokens).HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<Campaign>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.Name).HasMaxLength(100);
            e.Property(x => x.Description).HasMaxLength(4000);
            e.Property(x => x.SystemName).HasMaxLength(100);
            e.Property(x => x.CoverUrl).HasMaxLength(2048);
            e.Property(x => x.Privacy).HasMaxLength(16);
            e.Property(x => x.Status).HasMaxLength(16);
            e.HasOne(x => x.Owner).WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Restrict);
        });

        model.Entity<CampaignMember>(e =>
        {
            e.HasKey(x => new { x.CampaignId, x.UserId });
            e.Property(x => x.Role).HasMaxLength(16);
            e.Property(x => x.Status).HasMaxLength(16);
            e.HasOne(x => x.Campaign).WithMany(x => x.Members).HasForeignKey(x => x.CampaignId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<CampaignInvite>(e =>
        {
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.CodeHash).IsUnique();
            e.Property(x => x.CodeHash).HasMaxLength(64);
            e.Property(x => x.Status).HasMaxLength(16);
            e.HasOne(x => x.Campaign).WithMany(x => x.Invites).HasForeignKey(x => x.CampaignId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.InvitedBy).WithMany().HasForeignKey(x => x.InvitedById).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Recipient).WithMany().HasForeignKey(x => x.RecipientId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<Friendship>(e =>
        {
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.RequesterId, x.RecipientId }).IsUnique();
            e.Property(x => x.Status).HasMaxLength(16);
            e.HasOne(x => x.Requester).WithMany().HasForeignKey(x => x.RequesterId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Recipient).WithMany().HasForeignKey(x => x.RecipientId).OnDelete(DeleteBehavior.Restrict);
        });

        model.Entity<PlatformNotification>(e =>
        {
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.RecipientId, x.IsRead, x.CreatedAt });
            e.Property(x => x.Type).HasMaxLength(64);
            e.Property(x => x.Title).HasMaxLength(160);
            e.Property(x => x.Message).HasMaxLength(1000);
            e.Property(x => x.ReferenceType).HasMaxLength(32);
            e.Property(x => x.ReferenceId).HasMaxLength(64);
            e.HasOne(x => x.Recipient).WithMany().HasForeignKey(x => x.RecipientId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<CampaignMessage>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.Content).HasMaxLength(2000);
            e.Property(x => x.MessageType).HasMaxLength(32);
            e.HasIndex(x => new { x.CampaignId, x.CreatedAt });
            e.HasOne(x => x.Campaign).WithMany().HasForeignKey(x => x.CampaignId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Author).WithMany().HasForeignKey(x => x.AuthorId).OnDelete(DeleteBehavior.Restrict);
        });

        model.Entity<CampaignMap>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.Name).HasMaxLength(100);
            e.Property(x => x.Description).HasMaxLength(2000);
            e.Property(x => x.ImageUrl).HasMaxLength(2048);
            e.Property(x => x.Unit).HasMaxLength(16);
            e.Property(x => x.GridColor).HasMaxLength(16);
            e.Property(x => x.BackgroundColor).HasMaxLength(16);
            e.HasIndex(x => new { x.CampaignId, x.UpdatedAt });
            e.HasOne(x => x.Campaign).WithMany().HasForeignKey(x => x.CampaignId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<MapCamera>(e =>
        {
            e.HasKey(x => new { x.MapId, x.UserId });
            e.HasOne(x => x.Map).WithMany().HasForeignKey(x => x.MapId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<CampaignTokenAsset>(e =>
        {
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.CampaignId, x.Sha256 }).IsUnique();
            e.Property(x => x.Sha256).HasMaxLength(64);
            e.Property(x => x.FileName).HasMaxLength(255);
            e.Property(x => x.ImageUrl).HasMaxLength(2048);
            e.Property(x => x.ContentType).HasMaxLength(32);
            e.HasOne(x => x.Campaign).WithMany().HasForeignKey(x => x.CampaignId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<MapToken>(e =>
        {
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.CampaignId, x.MapId, x.UpdatedAt });
            e.Property(x => x.Name).HasMaxLength(80);
            e.Property(x => x.Type).HasMaxLength(32);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasOne(x => x.Campaign).WithMany().HasForeignKey(x => x.CampaignId)
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Map).WithMany().HasForeignKey(x => x.MapId)
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Asset).WithMany().HasForeignKey(x => x.AssetId)
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.OwnerUserId)
                .OnDelete(DeleteBehavior.SetNull);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.ControllerUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        model.Entity<CampaignScheduleEvent>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.Title).HasMaxLength(160);
            e.Property(x => x.Description).HasMaxLength(4000);
            e.HasIndex(x => new { x.CampaignId, x.StartsAt });
            e.HasOne(x => x.Campaign).WithMany().HasForeignKey(x => x.CampaignId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<MapLight>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.Color).HasMaxLength(16);
            e.Property(x => x.Type).HasMaxLength(32);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasIndex(x => new { x.CampaignId, x.MapId, x.UpdatedAt });
            e.HasOne(x => x.Map).WithMany().HasForeignKey(x => x.MapId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<MapWall>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasIndex(x => new { x.CampaignId, x.MapId, x.UpdatedAt });
            e.HasOne(x => x.Map).WithMany().HasForeignKey(x => x.MapId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<MapFogArea>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.Mode).HasMaxLength(16);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasIndex(x => new { x.CampaignId, x.MapId, x.UpdatedAt });
            e.HasOne(x => x.Map).WithMany().HasForeignKey(x => x.MapId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<CharacterSheetTemplate>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.Name).HasMaxLength(100);
            e.Property(x => x.SystemName).HasMaxLength(100);
            e.Property(x => x.Description).HasMaxLength(2000);
            e.Property(x => x.SectionsJson).HasColumnType("TEXT");
            e.HasIndex(x => new { x.SystemName, x.Name });
        });

        model.Entity<CharacterSheet>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.Name).HasMaxLength(100);
            e.Property(x => x.Description).HasMaxLength(4000);
            e.Property(x => x.PortraitUrl).HasMaxLength(2048);
            e.Property(x => x.DataJson).HasColumnType("TEXT");
            e.HasIndex(x => new { x.CampaignId, x.OwnerUserId, x.UpdatedAt });
            e.HasOne(x => x.Campaign).WithMany().HasForeignKey(x => x.CampaignId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Owner).WithMany().HasForeignKey(x => x.OwnerUserId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Template).WithMany().HasForeignKey(x => x.TemplateId).OnDelete(DeleteBehavior.SetNull);
        });
    }
}
