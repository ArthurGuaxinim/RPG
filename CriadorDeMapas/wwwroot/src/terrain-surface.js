import { objectBounds, objectWorldPoints } from "./geometry.js";
import { exceedsTerrainSurfaceLimits } from "./model.js";

export const TERRAIN_SURFACE_TILE_SIZE = 512;
const MAX_TILE_MARGIN = 512;

function dataUrlFromCanvas(canvas) {
  let dataUrl;
  try {
    dataUrl = canvas.toDataURL("image/png");
  } catch (error) {
    throw new Error(`Falha ao codificar um tile persistente de terreno: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!dataUrl.startsWith("data:image/png;base64,") || dataUrl.length < 40) {
    throw new Error("O navegador não conseguiu produzir um PNG válido para o terreno.");
  }
  return dataUrl;
}

async function decodeTile(dataUrl) {
  try {
    const prefix = "data:image/png;base64,";
    if (!dataUrl.startsWith(prefix)) throw new Error("O tile não é um PNG embutido.");
    const encoded = atob(dataUrl.slice(prefix.length));
    const bytes = Uint8Array.from(encoded, character => character.charCodeAt(0));
    if (typeof createImageBitmap === "function") {
      try {
        return await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      } catch {
        // Image.decode provides a browser-native fallback for PNG data URLs.
      }
    }
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    return image;
  } catch (error) {
    throw new Error(`Não foi possível restaurar um tile salvo de terreno: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function strokeBounds(stroke) {
  const points = objectWorldPoints(stroke);
  let bounds = objectBounds(stroke);
  if (points.length) {
    let left = Number.POSITIVE_INFINITY;
    let top = Number.POSITIVE_INFINITY;
    let right = Number.NEGATIVE_INFINITY;
    let bottom = Number.NEGATIVE_INFINITY;
    for (const point of points) {
      left = Math.min(left, point.x);
      top = Math.min(top, point.y);
      right = Math.max(right, point.x);
      bottom = Math.max(bottom, point.y);
    }
    bounds = { x: left, y: top, w: right - left, h: bottom - top };
  }
  const radius = Math.max(1, (stroke.brushSize ?? stroke.strokeWidth ?? 8) *
    (1 + Math.max(0, stroke.roughness ?? 0) * 0.7) / 2);
  const blendWidth = Math.max(0, Math.min(120, stroke.terrainBlend?.width ?? 0));
  const blurMargin = Math.min(MAX_TILE_MARGIN,
    Math.ceil((stroke.softness ?? 0) * 3 + blendWidth + 8));
  const tileBleed = Math.ceil((stroke.softness ?? 0) * 3 + 2);
  const expansion = radius + tileBleed;
  return {
    left: bounds.x - expansion,
    top: bounds.y - expansion,
    right: bounds.x + bounds.w + expansion,
    bottom: bounds.y + bounds.h + expansion,
    margin: blurMargin
  };
}

function tileKeys(bounds) {
  const firstColumn = Math.floor(bounds.left / TERRAIN_SURFACE_TILE_SIZE);
  const lastColumn = Math.floor(bounds.right / TERRAIN_SURFACE_TILE_SIZE);
  const firstRow = Math.floor(bounds.top / TERRAIN_SURFACE_TILE_SIZE);
  const lastRow = Math.floor(bounds.bottom / TERRAIN_SURFACE_TILE_SIZE);
  const keys = [];
  for (let y = firstRow; y <= lastRow; y++) {
    for (let x = firstColumn; x <= lastColumn; x++) keys.push({ x, y });
  }
  return keys;
}

function makeCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("O navegador não conseguiu criar um tile de terreno.");
  return { canvas, context };
}

function drawEraseStroke(context, stroke) {
  const points = stroke.points.map(point => ({
    x: stroke.x + point.x * stroke.w,
    y: stroke.y + point.y * stroke.h
  }));
  if (!points.length) return;
  context.save();
  context.globalAlpha = stroke.opacity;
  context.strokeStyle = "#fff";
  context.fillStyle = "#fff";
  context.lineWidth = stroke.brushSize;
  context.lineCap = "round";
  context.lineJoin = "round";
  if (stroke.softness > 0) context.filter = `blur(${stroke.softness}px)`;
  if (stroke.brushShape === "square") {
    const halfSize = stroke.brushSize / 2;
    context.beginPath();
    for (const point of points) {
      context.rect(point.x - halfSize, point.y - halfSize, stroke.brushSize, stroke.brushSize);
    }
    context.fill();
  } else {
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    if (points.length === 1) {
      context.arc(points[0].x, points[0].y, stroke.brushSize / 2, 0, Math.PI * 2);
      context.fill();
    } else {
      for (const point of points.slice(1)) context.lineTo(point.x, point.y);
      context.stroke();
    }
  }
  context.restore();
}

async function rasterizeTile({ x, y }, strokes, previousDataUrl, drawStroke, project, assets, layer, erase) {
  const tileSize = TERRAIN_SURFACE_TILE_SIZE;
  const margin = strokes.reduce((maximum, stroke) =>
    Math.max(maximum, strokeBounds(stroke).margin), 8);
  const { canvas, context } = makeCanvas(tileSize + margin * 2, tileSize + margin * 2);
  let previousImage = null;
  let originalPixels = null;
  try {
    if (previousDataUrl) {
      previousImage = await decodeTile(previousDataUrl);
      context.drawImage(previousImage, margin, margin, tileSize, tileSize);
      if (erase) {
        originalPixels = context.getImageData(margin, margin, tileSize, tileSize).data;
      }
    }
    context.save();
    context.translate(margin - x * tileSize, margin - y * tileSize);
    context.globalCompositeOperation = erase ? "destination-out" : "source-over";
    const rasterLayer = { ...layer, opacity: 1 };
    for (const stroke of strokes) {
      if (erase) drawEraseStroke(context, stroke);
      else drawStroke(context, stroke, project, assets, rasterLayer);
    }
    context.restore();
    const output = makeCanvas(tileSize, tileSize);
    try {
      output.context.drawImage(canvas, margin, margin, tileSize, tileSize, 0, 0, tileSize, tileSize);
      if (erase || !previousDataUrl) {
        const pixels = output.context.getImageData(0, 0, tileSize, tileSize).data;
        if (erase) {
          let unchanged = Boolean(originalPixels);
          for (let index = 0; unchanged && index < pixels.length; index++) {
            unchanged = pixels[index] === originalPixels[index];
          }
          if (unchanged) return { dataUrl: previousDataUrl, changed: false };
          let hasAlpha = false;
          for (let index = 3; index < pixels.length; index += 4) {
            if (pixels[index]) {
              hasAlpha = true;
              break;
            }
          }
          if (!hasAlpha) return { dataUrl: null, changed: true };
        } else {
          let hasAlpha = false;
          for (let index = 3; index < pixels.length; index += 4) {
            if (pixels[index]) {
              hasAlpha = true;
              break;
            }
          }
          if (!hasAlpha) return null;
        }
      }
      const dataUrl = dataUrlFromCanvas(output.canvas);
      return erase ? { dataUrl, changed: true } : dataUrl;
    } finally {
      output.canvas.width = 1;
      output.canvas.height = 1;
    }
  } finally {
    if (previousImage && typeof previousImage.close === "function") previousImage.close();
    canvas.width = 1;
    canvas.height = 1;
  }
}

function assertSurfaceLimits(surfaces) {
  let tileCount = 0;
  let encodedCharacters = 0;
  for (const surface of surfaces) {
    tileCount += surface.tiles.length;
    for (const tile of surface.tiles) encodedCharacters += tile.dataUrl.length;
  }
  if (exceedsTerrainSurfaceLimits({
    surfaceCount: surfaces.length, tileCount, encodedCharacters
  })) {
    throw new Error("A rasterização excederia os limites locais de memória persistida do terreno.");
  }
}

function mutableSurface(surfaces, layerId, terrainMaterial) {
  const layerSurfaces = surfaces.filter(surface => surface.layerId === layerId &&
    (surface.beforeObjectId === null || surface.beforeObjectId === undefined));
  const existing = layerSurfaces.at(-1);
  if (existing?.terrainMaterial === terrainMaterial) return existing;
  return { id: crypto.randomUUID(), layerId, beforeObjectId: null, terrainMaterial, tiles: [] };
}

function strokeRuns(strokes) {
  const runs = [];
  for (const stroke of strokes) {
    const terrainMaterial = strokeMaterial(stroke);
    const lastRun = runs.at(-1);
    if (lastRun?.terrainMaterial === terrainMaterial) lastRun.strokes.push(stroke);
    else runs.push({ terrainMaterial, strokes: [stroke] });
  }
  return runs;
}

function strokeMaterial(stroke) {
  return stroke.texture ?? "procedural";
}

export async function rasterizeTerrainOperation(project, layerId, strokes, {
  assets = project.assets,
  drawStroke,
  erase = false
} = {}) {
  if (!Array.isArray(strokes) || !strokes.length || typeof drawStroke !== "function") {
    throw new Error("A operação de terreno não contém traços rasterizáveis.");
  }
  const layer = project.layers.find(item => item.id === layerId);
  if (!layer || layer.locked || !layer.visible) throw new Error("A camada de terreno não está disponível para edição.");

  const affected = new Map();
  for (const stroke of strokes) {
    for (const coordinate of tileKeys(strokeBounds(stroke))) {
      const key = `${coordinate.x},${coordinate.y}`;
      if (!affected.has(key)) affected.set(key, coordinate);
    }
  }
  let nextSurfaces = [...project.terrainSurfaces];
  let changedTiles = 0;
  let firstSurfaceId = null;
  const batches = erase
    ? nextSurfaces.filter(surface => surface.layerId === layerId &&
      (surface.beforeObjectId === null || surface.beforeObjectId === undefined))
      .map(surface => ({ surface, strokes }))
    : strokeRuns(strokes);

  for (const batch of batches) {
    const surface = batch.surface ??
      mutableSurface(nextSurfaces, layerId, batch.terrainMaterial);
    firstSurfaceId ??= surface.id;
    const surfaceStrokes = batch.strokes;
    const previousTiles = new Map(surface.tiles.map(tile => [`${tile.x},${tile.y}`, tile]));
    const surfaceAffected = erase
      ? new Map([...affected].filter(([key]) => previousTiles.has(key)))
      : affected;
    if (!surfaceAffected.size) continue;

    const replacements = [];
    const changedKeys = new Set();
    for (const [key, coordinate] of surfaceAffected) {
      const bounds = {
        left: coordinate.x * TERRAIN_SURFACE_TILE_SIZE,
        top: coordinate.y * TERRAIN_SURFACE_TILE_SIZE,
        right: (coordinate.x + 1) * TERRAIN_SURFACE_TILE_SIZE,
        bottom: (coordinate.y + 1) * TERRAIN_SURFACE_TILE_SIZE
      };
      const candidates = surfaceStrokes.filter(stroke => {
        const strokeArea = strokeBounds(stroke);
        return strokeArea.left < bounds.right && strokeArea.right > bounds.left &&
          strokeArea.top < bounds.bottom && strokeArea.bottom > bounds.top;
      });
      if (!candidates.length) continue;
      const previousDataUrl = previousTiles.get(key)?.dataUrl;
      const rasterized = await rasterizeTile(coordinate, candidates,
        previousDataUrl, drawStroke, project, assets, layer, erase);
      if (erase && !rasterized.changed) continue;
      if (!erase && !rasterized && !previousDataUrl) continue;
      changedKeys.add(key);
      const dataUrl = erase ? rasterized.dataUrl : rasterized;
      replacements.push(dataUrl ? { ...coordinate, dataUrl } : null);
    }

    if (!changedKeys.size) continue;
    const nextSurface = {
      ...surface,
      tiles: [...previousTiles.values()]
        .filter(tile => !changedKeys.has(`${tile.x},${tile.y}`))
        .concat(replacements.filter(Boolean))
    };
    const surfaceWasPersisted = project.terrainSurfaces.some(item => item.id === surface.id);
    if (erase || surfaceWasPersisted || nextSurface.tiles.length) {
      nextSurfaces = nextSurfaces.filter(item => item.id !== surface.id).concat(nextSurface);
    }
    changedTiles += changedKeys.size;
  }

  if (!changedTiles) return { surfaceId: firstSurfaceId, changedTiles: 0 };
  assertSurfaceLimits(nextSurfaces);
  project.terrainSurfaces = nextSurfaces;
  return { surfaceId: firstSurfaceId, changedTiles };
}

export async function migrateLegacyTerrain(project, {
  assets = project.assets,
  drawStroke
} = {}) {
  const legacy = project.objects.filter(object => object.type === "terrain");
  if (!legacy.length) return 0;
  if (typeof drawStroke !== "function") throw new Error("O renderizador não disponibilizou a conversão segura do terreno legado.");

  const existingSurfaces = [...project.terrainSurfaces];
  const migrated = [];
  const layers = project.layers;
  for (const layer of layers) {
    const ordered = project.objects.filter(object => object.layerId === layer.id);
    let group = [];
    const flush = beforeObjectId => {
      if (group.length) migrated.push({ beforeObjectId, layerId: layer.id, strokes: group });
      group = [];
    };
    for (const object of ordered) {
      if (object.type === "terrain") group.push(object);
      else if (group.length) flush(object.id);
    }
    flush(null);
  }

  const surfaces = [];
  for (const group of migrated) {
    const surface = { id: crypto.randomUUID(), layerId: group.layerId,
      beforeObjectId: group.beforeObjectId, tiles: [] };
    const coordinates = new Map();
    for (const stroke of group.strokes) {
      for (const coordinate of tileKeys(strokeBounds(stroke))) {
        coordinates.set(`${coordinate.x},${coordinate.y}`, coordinate);
      }
    }
    const layer = project.layers.find(item => item.id === group.layerId);
    for (const coordinate of coordinates.values()) {
      const bounds = {
        left: coordinate.x * TERRAIN_SURFACE_TILE_SIZE,
        top: coordinate.y * TERRAIN_SURFACE_TILE_SIZE,
        right: (coordinate.x + 1) * TERRAIN_SURFACE_TILE_SIZE,
        bottom: (coordinate.y + 1) * TERRAIN_SURFACE_TILE_SIZE
      };
      const candidates = group.strokes.filter(stroke => {
        const area = strokeBounds(stroke);
        return area.left < bounds.right && area.right > bounds.left &&
          area.top < bounds.bottom && area.bottom > bounds.top;
      });
      surface.tiles.push({
        ...coordinate,
        dataUrl: await rasterizeTile(coordinate, candidates, null, drawStroke,
          project, assets, layer, false)
      });
    }
    surfaces.push(surface);
  }

  const nextSurfaces = [...existingSurfaces, ...surfaces];
  assertSurfaceLimits(nextSurfaces);
  project.terrainSurfaces = nextSurfaces;
  project.objects = project.objects.filter(object => object.type !== "terrain");
  return legacy.length;
}
