import { pathVisualBleed } from "./renderer.js";

export const PATH_RASTER_TILE_SIZE = 512;
const MAX_PATH_RASTER_TILES = 40_000;
const MAX_PATH_RASTER_CHARACTERS = 100 * 1024 * 1024;
const MAX_PATH_RASTER_POINT_TILE_WORK = 5_000_000;

function encodePng(canvas) {
  let dataUrl;
  try {
    dataUrl = canvas.toDataURL("image/png");
  } catch (error) {
    throw new Error(`Falha ao codificar o caminho raster: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!dataUrl.startsWith("data:image/png;base64,") || dataUrl.length < 40) {
    throw new Error("O navegador não conseguiu produzir um PNG válido para o caminho.");
  }
  return dataUrl;
}

export async function rasterizeFreehandPath(path, {
  drawPath,
  project,
  assets = project.assets,
  layer
} = {}) {
  if (path?.type !== "path" || path.creationMode !== "freehand" ||
      typeof drawPath !== "function" || !project || !layer) {
    throw new Error("A operação não contém um caminho livre rasterizável.");
  }
  const margin = Math.ceil(pathVisualBleed(path));
  const minX = Math.floor(-margin / PATH_RASTER_TILE_SIZE) * PATH_RASTER_TILE_SIZE;
  const minY = Math.floor(-margin / PATH_RASTER_TILE_SIZE) * PATH_RASTER_TILE_SIZE;
  const maxX = Math.ceil((path.w + margin) / PATH_RASTER_TILE_SIZE) * PATH_RASTER_TILE_SIZE;
  const maxY = Math.ceil((path.h + margin) / PATH_RASTER_TILE_SIZE) * PATH_RASTER_TILE_SIZE;
  const tileCount = ((maxX - minX) / PATH_RASTER_TILE_SIZE) *
    ((maxY - minY) / PATH_RASTER_TILE_SIZE);
  if (!Number.isSafeInteger(tileCount) || tileCount < 1 || tileCount > MAX_PATH_RASTER_TILES) {
    throw new Error("Este caminho livre excede o limite local de 40.000 tiles raster. Divida o traçado em segmentos menores.");
  }
  if (tileCount * path.points.length > MAX_PATH_RASTER_POINT_TILE_WORK) {
    throw new Error("A rasterização deste caminho excederia o limite de processamento local. Divida o traçado em segmentos menores.");
  }

  const tiles = [];
  let encodedCharacters = 0;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PATH_RASTER_TILE_SIZE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("O navegador não conseguiu criar um tile do caminho.");
  try {
    for (let y = minY; y < maxY; y += PATH_RASTER_TILE_SIZE) {
      for (let x = minX; x < maxX; x += PATH_RASTER_TILE_SIZE) {
        context.clearRect(0, 0, PATH_RASTER_TILE_SIZE, PATH_RASTER_TILE_SIZE);
        context.save();
        try {
          context.translate(-path.x - x, -path.y - y);
          drawPath(context, { ...path, rotation: 0, opacity: 1, pathRaster: null }, project, assets, {
            ...layer, opacity: 1
          });
        } finally {
          context.restore();
        }
        const pixels = context.getImageData(0, 0, PATH_RASTER_TILE_SIZE, PATH_RASTER_TILE_SIZE).data;
        let visible = false;
        for (let index = 3; index < pixels.length; index += 4) {
          if (pixels[index]) { visible = true; break; }
        }
        if (!visible) continue;
        const dataUrl = encodePng(canvas);
        encodedCharacters += dataUrl.length;
        if (encodedCharacters > MAX_PATH_RASTER_CHARACTERS) {
          throw new Error("Os PNGs deste caminho excedem 100 MB. Reduza o tamanho do traçado e tente novamente.");
        }
        tiles.push({ x, y, dataUrl });
      }
    }
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
  if (!tiles.length) throw new Error("O caminho livre não produziu pixels visíveis para rasterizar.");
  return { version: 1, tileSize: PATH_RASTER_TILE_SIZE, tiles };
}
