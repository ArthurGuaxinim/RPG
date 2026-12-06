using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace COTVRPG.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddChatRollDetails : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "RollDetailsJson",
                table: "CampaignMessages",
                type: "TEXT",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "RollDetailsJson",
                table: "CampaignMessages");
        }
    }
}
