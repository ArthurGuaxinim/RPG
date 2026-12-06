namespace COTVRPG.Api.Auth;

public sealed record CreateMapTokenRequest(
    Guid AssetId,
    string Name,
    string Type,
    decimal X,
    decimal Y,
    decimal Size,
    decimal Rotation,
    Guid? OwnerUserId,
    Guid? ControllerUserId,
    bool VisionEnabled = false,
    decimal VisionRange = 0);

public sealed record UpdateMapTokenRequest(
    int ExpectedVersion,
    Guid AssetId,
    string Name,
    string Type,
    decimal X,
    decimal Y,
    decimal Size,
    decimal Rotation,
    bool Locked,
    bool Visible,
    Guid? OwnerUserId,
    Guid? ControllerUserId,
    bool VisionEnabled = false,
    decimal VisionRange = 0);
