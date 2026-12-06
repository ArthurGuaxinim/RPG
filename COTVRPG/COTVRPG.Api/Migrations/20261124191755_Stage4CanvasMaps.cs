using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace COTVRPG.Api.Migrations
{
    /// <inheritdoc />
    public partial class Stage4CanvasMaps : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "CampaignMaps",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    CampaignId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Name = table.Column<string>(type: "TEXT", maxLength: 100, nullable: false),
                    Description = table.Column<string>(type: "TEXT", maxLength: 2000, nullable: true),
                    Width = table.Column<int>(type: "INTEGER", nullable: false),
                    Height = table.Column<int>(type: "INTEGER", nullable: false),
                    ImageUrl = table.Column<string>(type: "TEXT", maxLength: 2048, nullable: true),
                    Unit = table.Column<string>(type: "TEXT", maxLength: 16, nullable: false),
                    ScaleSize = table.Column<decimal>(type: "TEXT", nullable: false),
                    GridSize = table.Column<int>(type: "INTEGER", nullable: false),
                    GridEnabled = table.Column<bool>(type: "INTEGER", nullable: false),
                    GridColor = table.Column<string>(type: "TEXT", maxLength: 16, nullable: false),
                    GridOpacity = table.Column<decimal>(type: "TEXT", nullable: false),
                    GridThickness = table.Column<decimal>(type: "TEXT", nullable: false),
                    GridOffsetX = table.Column<int>(type: "INTEGER", nullable: false),
                    GridOffsetY = table.Column<int>(type: "INTEGER", nullable: false),
                    BackgroundColor = table.Column<string>(type: "TEXT", maxLength: 16, nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_CampaignMaps", x => x.Id);
                    table.ForeignKey(
                        name: "FK_CampaignMaps_Campaigns_CampaignId",
                        column: x => x.CampaignId,
                        principalTable: "Campaigns",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "MapCameras",
                columns: table => new
                {
                    MapId = table.Column<Guid>(type: "TEXT", nullable: false),
                    UserId = table.Column<Guid>(type: "TEXT", nullable: false),
                    CameraX = table.Column<decimal>(type: "TEXT", nullable: false),
                    CameraY = table.Column<decimal>(type: "TEXT", nullable: false),
                    Zoom = table.Column<decimal>(type: "TEXT", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MapCameras", x => new { x.MapId, x.UserId });
                    table.ForeignKey(
                        name: "FK_MapCameras_CampaignMaps_MapId",
                        column: x => x.MapId,
                        principalTable: "CampaignMaps",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_MapCameras_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_CampaignMaps_CampaignId_UpdatedAt",
                table: "CampaignMaps",
                columns: new[] { "CampaignId", "UpdatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_MapCameras_UserId",
                table: "MapCameras",
                column: "UserId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "MapCameras");

            migrationBuilder.DropTable(
                name: "CampaignMaps");
        }
    }
}
