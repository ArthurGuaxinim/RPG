using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace COTVRPG.Api.Migrations
{
    /// <inheritdoc />
    public partial class Stage7VisionLighting : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "FogEnabled",
                table: "CampaignMaps",
                type: "INTEGER",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "VisionEnabled",
                table: "MapTokens",
                type: "INTEGER",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<decimal>(
                name: "VisionRange",
                table: "MapTokens",
                type: "TEXT",
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.CreateTable(
                name: "MapFogAreas",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    CampaignId = table.Column<Guid>(type: "TEXT", nullable: false),
                    MapId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Mode = table.Column<string>(type: "TEXT", maxLength: 16, nullable: false),
                    X = table.Column<decimal>(type: "TEXT", nullable: false),
                    Y = table.Column<decimal>(type: "TEXT", nullable: false),
                    Radius = table.Column<decimal>(type: "TEXT", nullable: false),
                    Version = table.Column<int>(type: "INTEGER", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MapFogAreas", x => x.Id);
                    table.ForeignKey(
                        name: "FK_MapFogAreas_CampaignMaps_MapId",
                        column: x => x.MapId,
                        principalTable: "CampaignMaps",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "MapLights",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    CampaignId = table.Column<Guid>(type: "TEXT", nullable: false),
                    MapId = table.Column<Guid>(type: "TEXT", nullable: false),
                    X = table.Column<decimal>(type: "TEXT", nullable: false),
                    Y = table.Column<decimal>(type: "TEXT", nullable: false),
                    Radius = table.Column<decimal>(type: "TEXT", nullable: false),
                    Intensity = table.Column<decimal>(type: "TEXT", nullable: false),
                    Color = table.Column<string>(type: "TEXT", maxLength: 16, nullable: false),
                    Opacity = table.Column<decimal>(type: "TEXT", nullable: false),
                    Type = table.Column<string>(type: "TEXT", maxLength: 32, nullable: false),
                    Enabled = table.Column<bool>(type: "INTEGER", nullable: false),
                    Version = table.Column<int>(type: "INTEGER", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MapLights", x => x.Id);
                    table.ForeignKey(
                        name: "FK_MapLights_CampaignMaps_MapId",
                        column: x => x.MapId,
                        principalTable: "CampaignMaps",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "MapWalls",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    CampaignId = table.Column<Guid>(type: "TEXT", nullable: false),
                    MapId = table.Column<Guid>(type: "TEXT", nullable: false),
                    X1 = table.Column<decimal>(type: "TEXT", nullable: false),
                    Y1 = table.Column<decimal>(type: "TEXT", nullable: false),
                    X2 = table.Column<decimal>(type: "TEXT", nullable: false),
                    Y2 = table.Column<decimal>(type: "TEXT", nullable: false),
                    Thickness = table.Column<decimal>(type: "TEXT", nullable: false),
                    BlocksVision = table.Column<bool>(type: "INTEGER", nullable: false),
                    BlocksLight = table.Column<bool>(type: "INTEGER", nullable: false),
                    Version = table.Column<int>(type: "INTEGER", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MapWalls", x => x.Id);
                    table.ForeignKey(
                        name: "FK_MapWalls_CampaignMaps_MapId",
                        column: x => x.MapId,
                        principalTable: "CampaignMaps",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_MapFogAreas_CampaignId_MapId_UpdatedAt",
                table: "MapFogAreas",
                columns: new[] { "CampaignId", "MapId", "UpdatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_MapFogAreas_MapId",
                table: "MapFogAreas",
                column: "MapId");

            migrationBuilder.CreateIndex(
                name: "IX_MapLights_CampaignId_MapId_UpdatedAt",
                table: "MapLights",
                columns: new[] { "CampaignId", "MapId", "UpdatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_MapLights_MapId",
                table: "MapLights",
                column: "MapId");

            migrationBuilder.CreateIndex(
                name: "IX_MapWalls_CampaignId_MapId_UpdatedAt",
                table: "MapWalls",
                columns: new[] { "CampaignId", "MapId", "UpdatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_MapWalls_MapId",
                table: "MapWalls",
                column: "MapId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "FogEnabled",
                table: "CampaignMaps");

            migrationBuilder.DropTable(
                name: "MapFogAreas");

            migrationBuilder.DropTable(
                name: "MapLights");

            migrationBuilder.DropTable(
                name: "MapWalls");

            migrationBuilder.DropColumn(
                name: "VisionEnabled",
                table: "MapTokens");

            migrationBuilder.DropColumn(
                name: "VisionRange",
                table: "MapTokens");
        }
    }
}
