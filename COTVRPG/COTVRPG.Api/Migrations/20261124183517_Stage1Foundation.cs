using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace COTVRPG.Api.Migrations;

public partial class Stage1Foundation : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "Users",
            columns: table => new
            {
                Id = table.Column<Guid>(type:"TEXT", nullable:false),
                Username = table.Column<string>(type:"TEXT", maxLength:32, nullable:false),
                DisplayName = table.Column<string>(type:"TEXT", maxLength:64, nullable:false),
                Email = table.Column<string>(type:"TEXT", maxLength:254, nullable:false),
                PasswordHash = table.Column<string>(type:"TEXT", maxLength:512, nullable:false),
                AvatarUrl = table.Column<string>(type:"TEXT", nullable:true),
                AccountState = table.Column<string>(type:"TEXT", nullable:false),
                CreatedAt = table.Column<DateTimeOffset>(type:"TEXT", nullable:false),
                UpdatedAt = table.Column<DateTimeOffset>(type:"TEXT", nullable:false)
            },
            constraints: table => table.PrimaryKey("PK_Users", x => x.Id));

        migrationBuilder.CreateTable(
            name: "PasswordResetTokens",
            columns: table => new
            {
                Id = table.Column<Guid>(type:"TEXT", nullable:false),
                UserId = table.Column<Guid>(type:"TEXT", nullable:false),
                TokenHash = table.Column<string>(type:"TEXT", maxLength:64, nullable:false),
                CreatedAt = table.Column<DateTimeOffset>(type:"TEXT", nullable:false),
                ExpiresAt = table.Column<DateTimeOffset>(type:"TEXT", nullable:false),
                UsedAt = table.Column<DateTimeOffset>(type:"TEXT", nullable:true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_PasswordResetTokens", x => x.Id);
                table.ForeignKey("FK_PasswordResetTokens_Users_UserId", x => x.UserId, "Users", "Id", onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Sessions",
            columns: table => new
            {
                Id = table.Column<Guid>(type:"TEXT", nullable:false),
                UserId = table.Column<Guid>(type:"TEXT", nullable:false),
                TokenHash = table.Column<string>(type:"TEXT", maxLength:64, nullable:false),
                CreatedAt = table.Column<DateTimeOffset>(type:"TEXT", nullable:false),
                ExpiresAt = table.Column<DateTimeOffset>(type:"TEXT", nullable:false),
                RevokedAt = table.Column<DateTimeOffset>(type:"TEXT", nullable:true),
                IpAddress = table.Column<string>(type:"TEXT", maxLength:64, nullable:true),
                UserAgent = table.Column<string>(type:"TEXT", maxLength:512, nullable:true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Sessions", x => x.Id);
                table.ForeignKey("FK_Sessions_Users_UserId", x => x.UserId, "Users", "Id", onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "UserPreferences",
            columns: table => new
            {
                UserId = table.Column<Guid>(type:"TEXT", nullable:false),
                Theme = table.Column<string>(type:"TEXT", maxLength:32, nullable:false),
                Language = table.Column<string>(type:"TEXT", maxLength:16, nullable:false),
                NotificationsEnabled = table.Column<bool>(type:"INTEGER", nullable:false),
                UpdatedAt = table.Column<DateTimeOffset>(type:"TEXT", nullable:false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_UserPreferences", x => x.UserId);
                table.ForeignKey("FK_UserPreferences_Users_UserId", x => x.UserId, "Users", "Id", onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex("IX_PasswordResetTokens_TokenHash", "PasswordResetTokens", "TokenHash", unique:true);
        migrationBuilder.CreateIndex("IX_PasswordResetTokens_UserId", "PasswordResetTokens", "UserId");
        migrationBuilder.CreateIndex("IX_Sessions_TokenHash", "Sessions", "TokenHash", unique:true);
        migrationBuilder.CreateIndex("IX_Sessions_UserId", "Sessions", "UserId");
        migrationBuilder.CreateIndex("IX_Users_Email", "Users", "Email", unique:true);
        migrationBuilder.CreateIndex("IX_Users_Username", "Users", "Username", unique:true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable("PasswordResetTokens");
        migrationBuilder.DropTable("Sessions");
        migrationBuilder.DropTable("UserPreferences");
        migrationBuilder.DropTable("Users");
    }
}
