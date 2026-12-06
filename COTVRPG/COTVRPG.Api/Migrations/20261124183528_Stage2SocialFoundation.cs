using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace COTVRPG.Api.Migrations;

public partial class Stage2SocialFoundation : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name:"Campaigns",
            columns: table => new
            {
                Id=table.Column<Guid>(type:"TEXT",nullable:false),
                Name=table.Column<string>(type:"TEXT",maxLength:100,nullable:false),
                Description=table.Column<string>(type:"TEXT",maxLength:4000,nullable:false),
                SystemName=table.Column<string>(type:"TEXT",maxLength:100,nullable:false),
                CoverUrl=table.Column<string>(type:"TEXT",maxLength:2048,nullable:true),
                OwnerId=table.Column<Guid>(type:"TEXT",nullable:false),
                Privacy=table.Column<string>(type:"TEXT",maxLength:16,nullable:false),
                Status=table.Column<string>(type:"TEXT",maxLength:16,nullable:false),
                CreatedAt=table.Column<DateTimeOffset>(type:"TEXT",nullable:false),
                UpdatedAt=table.Column<DateTimeOffset>(type:"TEXT",nullable:false),
                EndedAt=table.Column<DateTimeOffset>(type:"TEXT",nullable:true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Campaigns",x=>x.Id);
                table.ForeignKey("FK_Campaigns_Users_OwnerId",x=>x.OwnerId,"Users","Id",onDelete:ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name:"CampaignInvites",
            columns: table=>new
            {
                Id=table.Column<Guid>(type:"TEXT",nullable:false),
                CampaignId=table.Column<Guid>(type:"TEXT",nullable:false),
                InvitedById=table.Column<Guid>(type:"TEXT",nullable:false),
                RecipientId=table.Column<Guid>(type:"TEXT",nullable:true),
                CodeHash=table.Column<string>(type:"TEXT",maxLength:64,nullable:false),
                Status=table.Column<string>(type:"TEXT",maxLength:16,nullable:false),
                CreatedAt=table.Column<DateTimeOffset>(type:"TEXT",nullable:false),
                ExpiresAt=table.Column<DateTimeOffset>(type:"TEXT",nullable:false),
                ResolvedAt=table.Column<DateTimeOffset>(type:"TEXT",nullable:true)
            },
            constraints: table=>{
                table.PrimaryKey("PK_CampaignInvites",x=>x.Id);
                table.ForeignKey("FK_CampaignInvites_Campaigns_CampaignId",x=>x.CampaignId,"Campaigns","Id",onDelete:ReferentialAction.Cascade);
                table.ForeignKey("FK_CampaignInvites_Users_InvitedById",x=>x.InvitedById,"Users","Id",onDelete:ReferentialAction.Restrict);
                table.ForeignKey("FK_CampaignInvites_Users_RecipientId",x=>x.RecipientId,"Users","Id",onDelete:ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name:"CampaignMembers",
            columns: table=>new
            {
                CampaignId=table.Column<Guid>(type:"TEXT",nullable:false),
                UserId=table.Column<Guid>(type:"TEXT",nullable:false),
                Role=table.Column<string>(type:"TEXT",maxLength:16,nullable:false),
                Status=table.Column<string>(type:"TEXT",maxLength:16,nullable:false),
                Favorite=table.Column<bool>(type:"INTEGER",nullable:false),
                JoinedAt=table.Column<DateTimeOffset>(type:"TEXT",nullable:false),
                LastAccessedAt=table.Column<DateTimeOffset>(type:"TEXT",nullable:true)
            },
            constraints: table=>{
                table.PrimaryKey("PK_CampaignMembers",x=>new{x.CampaignId,x.UserId});
                table.ForeignKey("FK_CampaignMembers_Campaigns_CampaignId",x=>x.CampaignId,"Campaigns","Id",onDelete:ReferentialAction.Cascade);
                table.ForeignKey("FK_CampaignMembers_Users_UserId",x=>x.UserId,"Users","Id",onDelete:ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name:"Friendships",
            columns: table=>new
            {
                Id=table.Column<Guid>(type:"TEXT",nullable:false),
                RequesterId=table.Column<Guid>(type:"TEXT",nullable:false),
                RecipientId=table.Column<Guid>(type:"TEXT",nullable:false),
                Status=table.Column<string>(type:"TEXT",maxLength:16,nullable:false),
                CreatedAt=table.Column<DateTimeOffset>(type:"TEXT",nullable:false),
                AcceptedAt=table.Column<DateTimeOffset>(type:"TEXT",nullable:true)
            },
            constraints: table=>{
                table.PrimaryKey("PK_Friendships",x=>x.Id);
                table.ForeignKey("FK_Friendships_Users_RequesterId",x=>x.RequesterId,"Users","Id",onDelete:ReferentialAction.Restrict);
                table.ForeignKey("FK_Friendships_Users_RecipientId",x=>x.RecipientId,"Users","Id",onDelete:ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name:"PlatformNotifications",
            columns: table=>new
            {
                Id=table.Column<Guid>(type:"TEXT",nullable:false),
                RecipientId=table.Column<Guid>(type:"TEXT",nullable:false),
                Type=table.Column<string>(type:"TEXT",maxLength:64,nullable:false),
                Title=table.Column<string>(type:"TEXT",maxLength:160,nullable:false),
                Message=table.Column<string>(type:"TEXT",maxLength:1000,nullable:false),
                ReferenceType=table.Column<string>(type:"TEXT",maxLength:32,nullable:true),
                ReferenceId=table.Column<string>(type:"TEXT",maxLength:64,nullable:true),
                IsRead=table.Column<bool>(type:"INTEGER",nullable:false),
                CreatedAt=table.Column<DateTimeOffset>(type:"TEXT",nullable:false)
            },
            constraints: table=>{
                table.PrimaryKey("PK_PlatformNotifications",x=>x.Id);
                table.ForeignKey("FK_PlatformNotifications_Users_RecipientId",x=>x.RecipientId,"Users","Id",onDelete:ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex("IX_CampaignInvites_CampaignId","CampaignInvites","CampaignId");
        migrationBuilder.CreateIndex("IX_CampaignInvites_CodeHash","CampaignInvites","CodeHash",unique:true);
        migrationBuilder.CreateIndex("IX_CampaignInvites_InvitedById","CampaignInvites","InvitedById");
        migrationBuilder.CreateIndex("IX_CampaignInvites_RecipientId","CampaignInvites","RecipientId");
        migrationBuilder.CreateIndex("IX_CampaignMembers_UserId","CampaignMembers","UserId");
        migrationBuilder.CreateIndex("IX_Campaigns_OwnerId","Campaigns","OwnerId");
        migrationBuilder.CreateIndex("IX_Friendships_RecipientId","Friendships","RecipientId");
        migrationBuilder.CreateIndex("IX_Friendships_RequesterId_RecipientId","Friendships",new[]{"RequesterId","RecipientId"},unique:true);
        migrationBuilder.CreateIndex("IX_PlatformNotifications_RecipientId_IsRead_CreatedAt","PlatformNotifications",new[]{"RecipientId","IsRead","CreatedAt"});
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable("CampaignInvites");
        migrationBuilder.DropTable("CampaignMembers");
        migrationBuilder.DropTable("Friendships");
        migrationBuilder.DropTable("PlatformNotifications");
        migrationBuilder.DropTable("Campaigns");
    }
}
