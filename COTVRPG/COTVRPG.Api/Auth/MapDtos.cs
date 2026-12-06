namespace COTVRPG.Api.Auth;

public sealed record CreateMapRequest(string Name, string? Description, int Width, int Height,
    string? ImageUrl, string Unit, decimal ScaleSize, bool GridEnabled, int GridSize,
    string GridColor, decimal GridOpacity, decimal GridThickness, int GridOffsetX,
    int GridOffsetY, string BackgroundColor, bool FogEnabled = false);

public sealed record UpdateMapRequest(string Name, string? Description, int Width, int Height,
    string? ImageUrl, string Unit, decimal ScaleSize, bool GridEnabled, int GridSize,
    string GridColor, decimal GridOpacity, decimal GridThickness, int GridOffsetX,
    int GridOffsetY, string BackgroundColor, bool FogEnabled = false);

public sealed record SaveCameraRequest(decimal CameraX, decimal CameraY, decimal Zoom);

public sealed record UpsertMapLightRequest(
    int ExpectedVersion,
    decimal X,
    decimal Y,
    decimal Radius,
    decimal Intensity,
    string Color,
    decimal Opacity,
    string Type,
    bool Enabled);

public sealed record UpsertMapWallRequest(
    int ExpectedVersion,
    decimal X1,
    decimal Y1,
    decimal X2,
    decimal Y2,
    decimal Thickness,
    bool BlocksVision,
    bool BlocksLight);

public sealed record UpsertMapFogRequest(
    int ExpectedVersion,
    string Mode,
    decimal X,
    decimal Y,
    decimal Radius);
