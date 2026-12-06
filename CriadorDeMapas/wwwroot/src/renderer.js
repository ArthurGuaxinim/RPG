import {
  createAngularSegmentQuery, createSegmentSpatialIndex, hexGridSegments, objectBounds, objectCorners,
  objectWorldPoints, smoothCurveSegments, visibilityPolygon
} from "./geometry.js";
import { MAX_MAP_DIMENSION, sortLayers } from "./model.js";
import { getCachedNoisePattern, loadNoisePattern } from "./noise-patterns.js";
import { flattenWallPath, wallJunctionGeometry, wallTextureQuads } from "./wall-geometry.js";
import {
  clearRepeatableTextureCache, getRepeatableTextureDiagnostics,
  prepareRepeatableTexture, releaseRepeatableTexture
} from "./texture-patterns.js";
import { supportsLightOcclusion } from "./light-occlusion.js";

const tileCache = new Map();
const proceduralTileCacheMaxEntries = 64;
const canvasPatternCacheMaxEntries = 64;
const canvasPatternCache = new Map();
const canvasPatternContextIds = new WeakMap();
const canvasPatternSourceIds = new WeakMap();
let nextCanvasPatternContextId = 1;
let nextCanvasPatternSourceId = 1;
const viewportTileCache = new Map();
let viewportTileSize = 256;
const viewportTileBleed = 16;
const viewportTileCacheMaxBytes = 32 * 1024 * 1024;
const viewportTileCacheMaxEntries = 128;
const decodedImageCacheTargetBytes = 128 * 1024 * 1024;
const noiseCompositeCacheMaxBytes = 16 * 1024 * 1024;
const noiseCompositeCacheMaxEntries = 32;
const noiseDestinationReadbackMaxBytes = 16 * 1024 * 1024;
const terrainTileSize = 512;
const terrainTileCacheMaxBytes = 48 * 1024 * 1024;
const MAX_EXPORT_ESTIMATED_BYTES = 768 * 1024 * 1024;
const EXPORT_SAFETY_MARGIN_BYTES = 32 * 1024 * 1024;
const terrainTileCache = new Map();
const terrainTileBuildQueue = new Map();
let renderSceneCache = new WeakMap();
let renderSceneRevisions = new WeakMap();
let noiseCompositeViewSignatures = new WeakMap();
const noiseCompositeCache = new Map();
const noiseCompositeObjectIds = new WeakMap();
const emptyWallJunctions = new Map();
let noiseCompositeCacheBytes = 0;
let noiseDestinationReadbackCanvas = null;
let noiseDestinationReadbackBytes = 0;
let nextNoiseCompositeObjectId = 1;
let lastNoiseCompositeProject = null;
let viewportTileCacheBytes = 0;
let terrainTileCacheBytes = 0;
let terrainTileCacheWorkingSetBytes = 0;
let terrainTileBuildScheduled = false;
let terrainTileBuildScheduleId = 0;
let viewportTileCacheEnabled = false;
const loadedImages = new Map();
let lastRenderedAssetIds = new Set();
let activeMapImageIds = new Set();
const alphaOcclusionCache = new Map();
const visibilityCache = new Map();
const localVisibilityCache = new Map();
const localVisibilityCacheMaxBytes = 8 * 1024 * 1024;
const localVisibilityCacheMaxEntries = 128;
let localVisibilityCacheBytes = 0;
const projectCacheIds = new WeakMap();
let nextProjectCacheId = 1;
let dayNightShadowCache = new WeakMap();
const dayNightShadowMaskCache = new Map();
const dayNightShadowMaskCacheMaxBytes = 32 * 1024 * 1024;
const dayNightShadowMaskCacheMaxEntries = 16;
let dayNightShadowMaskCacheBytes = 0;
const segmentSetIds = new WeakMap();
let nextSegmentSetId = 1;
let blockingSegmentCache = new WeakMap();
let blockingSegmentCacheByProjectId = new Map();
const blockingSegmentCacheMaxProjectIds = 8;
let segmentIndexes = new WeakMap();
let lastImageCleanup = 0;
let invalidateCanvas = () => {};
let activeRenderBlockers = null;
let activeRenderScene = null;
let activePatternCacheContext = null;
let activeNoiseCompositeCacheEnabled = false;
let activeNoiseCompositeLayerLimit = null;
const rendererDiagnostics = {
  enabled: false,
  counters: new Map(),
  phases: new Map(),
  noiseReadbackRegions: { pattern: [], destination: [] },
  noiseActiveRegions: []
};

function diagnosticCount(name, amount = 1) {
  if (!rendererDiagnostics.enabled) return;
  rendererDiagnostics.counters.set(name, (rendererDiagnostics.counters.get(name) ?? 0) + amount);
}

function recordNoiseReadbackRegion(kind, width, height) {
  if (!rendererDiagnostics.enabled) return;
  const pixels = width * height;
  const regions = rendererDiagnostics.noiseReadbackRegions[kind];
  regions.push({ width, height, pixels });
  if (regions.length > 200) regions.shift();
  diagnosticCount(`noise${kind === "pattern" ? "Pattern" : "Destination"}ReadbackCalls`);
  diagnosticCount(`noise${kind === "pattern" ? "Pattern" : "Destination"}ReadPixels`, pixels);
}

function recordNoiseActiveRegion(width, height, noisePixels, destinationPixels) {
  if (!rendererDiagnostics.enabled) return;
  let activePixels = 0;
  let compositedPixels = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let index = 3; index < noisePixels.length; index += 4) {
    if (noisePixels[index] === 0) continue;
    const pixelIndex = index >> 2;
    const x = pixelIndex % width;
    const y = Math.floor(pixelIndex / width);
    activePixels++;
    if (destinationPixels[index] !== 0) compositedPixels++;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const bounds = activePixels > 0
    ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
    : null;
  rendererDiagnostics.noiseActiveRegions.push({
    width,
    height,
    activePixels,
    bounds,
    boundsPixels: bounds ? bounds.width * bounds.height : 0
  });
  if (rendererDiagnostics.noiseActiveRegions.length > 200) {
    rendererDiagnostics.noiseActiveRegions.shift();
  }
  diagnosticCount("noisePixelsWithAlpha", activePixels);
  diagnosticCount("noisePixelsComposited", compositedPixels);
}

function recordPhaseElapsed(name, startedAt) {
  if (!rendererDiagnostics.enabled) return;
  const elapsed = performance.now() - startedAt;
  let phase = rendererDiagnostics.phases.get(name);
  if (!phase) {
    phase = { calls: 0, totalMs: 0, maximumMs: 0, samples: [] };
    rendererDiagnostics.phases.set(name, phase);
  }
  phase.calls++;
  phase.totalMs += elapsed;
  phase.maximumMs = Math.max(phase.maximumMs, elapsed);
  phase.samples.push(elapsed);
  if (phase.samples.length > 200) phase.samples.shift();
}

function canvasPatternIdentity(identities, source, nextId) {
  let id = identities.get(source);
  if (!id) {
    id = nextId();
    identities.set(source, id);
  }
  return id;
}

function cachedProceduralPattern(ctx, tile, object = {}, scaleFactor = 0.45) {
  const source = prepareRepeatableTexture(tile, { assumeOpaque: true });
  const transform = typeof DOMMatrix === "undefined"
    ? null
    : {
        offsetX: object.noisePatternOffsetX ?? object.textureOffsetX ?? 0,
        offsetY: object.noisePatternOffsetY ?? object.textureOffsetY ?? 0,
        rotation: object.textureRotation ?? 0,
        scale: scaleFactor * (object.textureScale ?? 1)
      };
  const transformKey = transform
    ? JSON.stringify([transform.offsetX, transform.offsetY, transform.rotation, transform.scale])
    : "identity";
  const cacheableTransform = !transform ||
    [transform.offsetX, transform.offsetY, transform.rotation, transform.scale].every(Number.isFinite);
  if (ctx !== activePatternCacheContext || !cacheableTransform) {
    const pattern = measurePhase("canvasPatternCreate", () => ctx.createPattern(source, "repeat"));
    if (!pattern) return null;
    diagnosticCount("proceduralPatternsCreated");
    if (transform) {
      pattern.setTransform(new DOMMatrix()
        .translate(transform.offsetX, transform.offsetY)
        .rotate(transform.rotation)
        .scale(transform.scale));
    }
    return pattern;
  }
  const contextId = canvasPatternIdentity(canvasPatternContextIds, ctx,
    () => nextCanvasPatternContextId++);
  const sourceId = canvasPatternIdentity(canvasPatternSourceIds, source,
    () => nextCanvasPatternSourceId++);
  const key = `${contextId}:${sourceId}:repeat:${transformKey}`;
  let entry = canvasPatternCache.get(key);
  if (entry) {
    canvasPatternCache.delete(key);
    canvasPatternCache.set(key, entry);
    diagnosticCount("canvasPatternCacheHits");
    return entry.pattern;
  }

  diagnosticCount("canvasPatternCacheMisses");
  const pattern = measurePhase("canvasPatternCreate", () => ctx.createPattern(source, "repeat"));
  if (!pattern) return null;
  diagnosticCount("proceduralPatternsCreated");
  if (transform) {
    pattern.setTransform(new DOMMatrix()
      .translate(transform.offsetX, transform.offsetY)
      .rotate(transform.rotation)
      .scale(transform.scale));
  }
  canvasPatternCache.set(key, { pattern, source, ownerSource: tile });
  while (canvasPatternCache.size > canvasPatternCacheMaxEntries) {
    canvasPatternCache.delete(canvasPatternCache.keys().next().value);
    diagnosticCount("canvasPatternCacheEvictions");
  }
  return pattern;
}

function releaseProceduralPatternsForSource(source) {
  for (const [key, entry] of canvasPatternCache) {
    if (entry.ownerSource !== source) continue;
    canvasPatternCache.delete(key);
  }
}

function clearNoiseCompositeCache(project = null) {
  const projectPrefix = project ? `${projectCacheIdentity(project)}:` : null;
  for (const [key, entry] of noiseCompositeCache) {
    if (projectPrefix && !key.startsWith(projectPrefix)) continue;
    noiseCompositeCache.delete(key);
    noiseCompositeCacheBytes -= entry.bytes;
  }
}

function noiseCompositeKey(ctx, object, project, left, top, width, height) {
  if (!object || typeof object !== "object" || !project || typeof project !== "object") return null;
  if (activeNoiseCompositeLayerLimit !== null) {
    const layerOrder = activeRenderScene?.project === project
      ? activeRenderScene.layers.find(layer => layer.id === object.layerId)?.order
      : project.layers.find(layer => layer.id === object.layerId)?.order;
    if (!Number.isFinite(layerOrder) || layerOrder > activeNoiseCompositeLayerLimit) {
      diagnosticCount("noiseCompositeCacheLayerBypasses");
      return null;
    }
  }
  let objectId = noiseCompositeObjectIds.get(object);
  if (!objectId) {
    objectId = nextNoiseCompositeObjectId++;
    noiseCompositeObjectIds.set(object, objectId);
  }
  const transform = ctx.getTransform();
  return `${projectCacheIdentity(project)}:${JSON.stringify([
    renderSceneRevisions.get(project) ?? 0,
    objectId,
    ctx.canvas.width, ctx.canvas.height, ctx.globalAlpha,
    transform.a, transform.b, transform.c, transform.d, transform.e, transform.f,
    ctx.globalCompositeOperation, ctx.filter, ctx.shadowColor, ctx.shadowBlur,
    ctx.shadowOffsetX, ctx.shadowOffsetY, ctx.lineCap, ctx.lineJoin, ctx.lineWidth,
    ctx.miterLimit,
    Math.round((left - transform.e) * 1e6) / 1e6,
    Math.round((top - transform.f) * 1e6) / 1e6,
    width, height
  ])}`;
}

function applyCachedNoiseComposite(ctx, key, left, top) {
  if (!activeNoiseCompositeCacheEnabled || !key) return false;
  const entry = noiseCompositeCache.get(key);
  if (!entry) {
    diagnosticCount("noiseCompositeCacheMisses");
    return false;
  }
  noiseCompositeCache.delete(key);
  noiseCompositeCache.set(key, entry);
  ctx.putImageData(entry.imageData, left, top);
  diagnosticCount("noiseCompositeCacheHits");
  return true;
}

function rememberNoiseComposite(key, imageData) {
  if (!activeNoiseCompositeCacheEnabled || !key) return;
  const bytes = imageData.width * imageData.height * 4;
  if (bytes > noiseCompositeCacheMaxBytes) {
    diagnosticCount("noiseCompositeCacheBypasses");
    return;
  }
  const existing = noiseCompositeCache.get(key);
  if (existing) {
    noiseCompositeCache.delete(key);
    noiseCompositeCacheBytes -= existing.bytes;
  }
  while (noiseCompositeCache.size >= noiseCompositeCacheMaxEntries ||
      noiseCompositeCacheBytes + bytes > noiseCompositeCacheMaxBytes) {
    const oldest = noiseCompositeCache.entries().next().value;
    if (!oldest) break;
    noiseCompositeCache.delete(oldest[0]);
    noiseCompositeCacheBytes -= oldest[1].bytes;
    diagnosticCount("noiseCompositeCacheEvictions");
  }
  noiseCompositeCache.set(key, { imageData, bytes });
  noiseCompositeCacheBytes += bytes;
}

function noiseCompositeViewSignature(ctx, project, options, floorId = options.floorId ?? null) {
  const camera = options.camera ?? { x: 0, y: 0, zoom: 1 };
  return {
    x: camera.x, y: camera.y, zoom: camera.zoom,
    floorId,
    width: options.width ?? ctx.canvas.clientWidth,
    height: options.height ?? ctx.canvas.clientHeight,
    canvasWidth: ctx.canvas.width,
    canvasHeight: ctx.canvas.height,
    grid: options.grid ?? project.grid.visible,
    includeLighting: options.includeLighting ?? project.lighting.enabled,
    bypassTerrainTiles: options.bypassTerrainTiles === true
  };
}

function sameNoiseCompositeView(first, second) {
  return first && second && first.x === second.x && first.y === second.y &&
    first.floorId === second.floorId &&
    first.zoom === second.zoom && first.width === second.width &&
    first.height === second.height && first.canvasWidth === second.canvasWidth &&
    first.canvasHeight === second.canvasHeight && first.grid === second.grid &&
    first.includeLighting === second.includeLighting &&
    first.bypassTerrainTiles === second.bypassTerrainTiles;
}

export function drawTerrainStrokeToContext(ctx, object, project, assets, layer,
  { previewScale = 1, deferNoise = false } = {}) {
  if (!object.terrainBlend) {
    drawObject(ctx, object, project, assets, layer, deferNoise);
    return;
  }
  const points = objectWorldPoints(object);
  let bounds = objectBounds(object);
  if (points.length) {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const point of points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
    bounds = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }
  const transform = ctx.getTransform();
  const radius = (object.brushSize ?? 8) * (1 + Math.max(0, object.roughness ?? 0) * 0.7) / 2 +
    Math.max(0, object.softness ?? 0) * 3 + 4;
  const corners = [
    [bounds.x - radius, bounds.y - radius],
    [bounds.x + bounds.w + radius, bounds.y - radius],
    [bounds.x + bounds.w + radius, bounds.y + bounds.h + radius],
    [bounds.x - radius, bounds.y + bounds.h + radius]
  ].map(([x, y]) => ({
    x: transform.a * x + transform.c * y + transform.e,
    y: transform.b * x + transform.d * y + transform.f
  }));
  const left = Math.max(0, Math.floor(Math.min(...corners.map(point => point.x))));
  const top = Math.max(0, Math.floor(Math.min(...corners.map(point => point.y))));
  const right = Math.min(ctx.canvas.width, Math.ceil(Math.max(...corners.map(point => point.x))));
  const bottom = Math.min(ctx.canvas.height, Math.ceil(Math.max(...corners.map(point => point.y))));
  if (right <= left || bottom <= top) return;
  const rasterScale = Math.max(0.25, Math.min(1, previewScale));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil((right - left) * rasterScale));
  canvas.height = Math.max(1, Math.ceil((bottom - top) * rasterScale));
  const blendContext = canvas.getContext("2d", { willReadFrequently: true });
  if (!blendContext) throw new Error("O navegador não conseguiu criar a máscara alfa da mistura de terrenos.");
  blendContext.setTransform(
    transform.a * rasterScale, transform.b * rasterScale,
    transform.c * rasterScale, transform.d * rasterScale,
    (transform.e - left) * rasterScale, (transform.f - top) * rasterScale
  );
  blendContext.globalAlpha = ctx.globalAlpha;
  drawObject(blendContext, object, project, assets, layer, deferNoise);

  const image = blendContext.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = image.data;
  const distances = new Float32Array(canvas.width * canvas.height);
  const infinity = Number.POSITIVE_INFINITY;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const index = y * canvas.width + x;
      distances[index] = pixels[index * 4 + 3] === 0 ? 0 :
        x === 0 || y === 0 || x === canvas.width - 1 || y === canvas.height - 1 ? 1 : infinity;
    }
  }
  const diagonal = Math.SQRT2;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const index = y * canvas.width + x;
      if (distances[index] === 0) continue;
      if (x > 0) distances[index] = Math.min(distances[index], distances[index - 1] + 1);
      if (y > 0) distances[index] = Math.min(distances[index], distances[index - canvas.width] + 1);
      if (x > 0 && y > 0) {
        distances[index] = Math.min(distances[index], distances[index - canvas.width - 1] + diagonal);
      }
      if (x + 1 < canvas.width && y > 0) {
        distances[index] = Math.min(distances[index], distances[index - canvas.width + 1] + diagonal);
      }
    }
  }
  for (let y = canvas.height - 1; y >= 0; y--) {
    for (let x = canvas.width - 1; x >= 0; x--) {
      const index = y * canvas.width + x;
      if (distances[index] === 0) continue;
      if (x + 1 < canvas.width) distances[index] = Math.min(distances[index], distances[index + 1] + 1);
      if (y + 1 < canvas.height) distances[index] = Math.min(distances[index], distances[index + canvas.width] + 1);
      if (x + 1 < canvas.width && y + 1 < canvas.height) {
        distances[index] = Math.min(distances[index], distances[index + canvas.width + 1] + diagonal);
      }
      if (x > 0 && y + 1 < canvas.height) {
        distances[index] = Math.min(distances[index], distances[index + canvas.width - 1] + diagonal);
      }
    }
  }

  const width = Math.max(1, Math.min(120, object.terrainBlend.width ?? 32));
  const screenWidth = width * Math.hypot(transform.a, transform.b) * rasterScale;
  const intensity = Math.max(0, Math.min(1, object.terrainBlend.intensity ?? 0.8));
  const seed = (object.seed ?? 1) >>> 0;
  const determinant = transform.a * transform.d - transform.b * transform.c;
  const hashNoise = (x, y, salt) => {
    let value = (Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seed ^ salt) >>> 0;
    value = Math.imul(value ^ (value >>> 13), 1274126177);
    return ((value ^ (value >>> 16)) >>> 0) / 0xffffffff;
  };
  const smoothstep = value => {
    const t = Math.max(0, Math.min(1, value));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const index = y * canvas.width + x;
      const pixel = index * 4;
      if (pixels[pixel + 3] === 0) continue;
      if (distances[index] >= screenWidth * 1.36) continue;
      const screenX = x / rasterScale + left + 0.5 / rasterScale - transform.e;
      const screenY = y / rasterScale + top + 0.5 / rasterScale - transform.f;
      const worldX = Math.floor((transform.d * screenX - transform.c * screenY) / determinant);
      const worldY = Math.floor((-transform.b * screenX + transform.a * screenY) / determinant);
      const coarse = hashNoise(Math.floor(worldX / 28), Math.floor(worldY / 28), 0x9e3779b9);
      const fine = hashNoise(Math.floor(worldX / 9), Math.floor(worldY / 9), 0x85ebca6b);
      const variedWidth = screenWidth * (0.72 + coarse * 0.48 + fine * 0.16);
      const coverage = smoothstep(distances[index] / variedWidth);
      pixels[pixel + 3] = Math.round(pixels[pixel + 3] * (1 - intensity * (1 - coverage)));
    }
  }
  blendContext.putImageData(image, 0, 0);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.drawImage(canvas, left, top, right - left, bottom - top);
  ctx.restore();
  canvas.width = 1;
  canvas.height = 1;
}

function drawPreviewObject(ctx, object, project, assets, layer, deferNoise = false) {
  if (object.type === "terrain" && object.terrainBlend) {
    drawTerrainStrokeToContext(ctx, object, project, assets, layer,
      { previewScale: 0.5, deferNoise });
  } else drawObject(ctx, object, project, assets, layer, deferNoise);
}

function terrainTileAssetId(project, surface, tile) {
  return `terrain-surface:${project.id}:${surface.id}:${tile.x},${tile.y}`;
}

let terrainErasePreviewCanvas = null;

function eraseTerrainSurfaceTile(image, tileLeft, tileTop, preview) {
  terrainErasePreviewCanvas ??= document.createElement("canvas");
  terrainErasePreviewCanvas.width = 512;
  terrainErasePreviewCanvas.height = 512;
  const context = terrainErasePreviewCanvas.getContext("2d");
  if (!context) throw new Error("O navegador não conseguiu criar a prévia temporária da borracha.");
  context.clearRect(0, 0, 512, 512);
  context.drawImage(image, 0, 0, 512, 512);
  context.save();
  context.translate(-tileLeft, -tileTop);
  context.globalCompositeOperation = "destination-out";
  context.globalAlpha = preview.opacity;
  if (preview.softness > 0) context.filter = `blur(${preview.softness}px)`;
  context.lineWidth = preview.size;
  context.lineCap = "round";
  context.lineJoin = "round";
  if (preview.shape === "square") {
    const half = preview.size / 2;
    context.beginPath();
    for (const point of preview.points) {
      context.rect(point.x - half, point.y - half, preview.size, preview.size);
    }
    context.fill();
  } else {
    context.beginPath();
    context.moveTo(preview.points[0].x, preview.points[0].y);
    if (preview.points.length === 1) {
      context.arc(preview.points[0].x, preview.points[0].y, preview.size / 2, 0, Math.PI * 2);
      context.fill();
    } else {
      for (const point of preview.points.slice(1)) context.lineTo(point.x, point.y);
      context.stroke();
    }
  }
  context.restore();
  return terrainErasePreviewCanvas;
}

function drawTerrainSurfaceTiles(ctx, project, surfaces, layer, viewport, erasePreview = null) {
  for (const surface of surfaces) {
    const visibleTiles = surface.tiles.filter(tile => {
      const left = tile.x * 512;
      const top = tile.y * 512;
      return left < viewport.right && left + 512 > viewport.left &&
        top < viewport.bottom && top + 512 > viewport.top;
    });
    if (!visibleTiles.length) continue;

    const minColumn = Math.min(...visibleTiles.map(tile => tile.x));
    const maxColumn = Math.max(...visibleTiles.map(tile => tile.x));
    const minRow = Math.min(...visibleTiles.map(tile => tile.y));
    const maxRow = Math.max(...visibleTiles.map(tile => tile.y));
    const composite = document.createElement("canvas");
    composite.width = (maxColumn - minColumn + 1) * 512;
    composite.height = (maxRow - minRow + 1) * 512;
    const compositeContext = composite.getContext("2d");
    if (!compositeContext) {
      throw new Error("O navegador não conseguiu compor os tiles persistentes de terreno.");
    }

    try {
      for (const tile of visibleTiles) {
        const left = tile.x * 512;
        const top = tile.y * 512;
        const asset = {
          id: terrainTileAssetId(project, surface, tile),
          dataUrl: tile.dataUrl,
          name: "Tile persistido de terreno"
        };
        lastRenderedAssetIds.add(asset.id);
        const image = imageForAsset(asset);
        if (!image.complete || !image.naturalWidth) continue;
        const affectsTile = erasePreview?.layerId === layer.id &&
          erasePreview.points.some(point => point.x + erasePreview.size / 2 >= left &&
            point.x - erasePreview.size / 2 <= left + 512 &&
            point.y + erasePreview.size / 2 >= top &&
            point.y - erasePreview.size / 2 <= top + 512);
        const output = affectsTile
          ? eraseTerrainSurfaceTile(image, left, top, erasePreview)
          : image;
        compositeContext.drawImage(output, (tile.x - minColumn) * 512,
          (tile.y - minRow) * 512, 512, 512);
        diagnosticCount("terrainSurfaceTilesDrawn");
      }

      ctx.save();
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(composite, minColumn * 512, minRow * 512);
      ctx.restore();
    } finally {
      composite.width = 1;
      composite.height = 1;
    }
  }
}

function objectIntersectsViewport(object, viewport, bounds = objectBounds(object)) {
  if (object.type === "text") return true;
  const margin = object.type === "path" ? pathVisualBleed(object) :
    object.type === "wall" ? (object.thickness ?? 8) / 2 + 4 : 0;
  return bounds.x - margin <= viewport.right && bounds.x + bounds.w + margin >= viewport.left &&
    bounds.y - margin <= viewport.bottom && bounds.y + bounds.h + margin >= viewport.top;
}

export function pathVisualBleed(object) {
  const width = object.pathWidth ?? 0;
  const intensity = Math.max(0, Math.min(1, object.edgeIntensity ?? 1));
  const edgeWidth = Math.max(0, Math.min(2, object.edgeWidth ?? 1));
  const edge = intensity * edgeWidth * width * 0.8;
  const blur = object.edgeSoftness ?? (object.edgeStyle === "soft" ? width * 0.035 : 0);
  return width / 2 + edge + Math.max(0, blur) * 3 + 4;
}

function wallJunctionsAfterWall(scene) {
  const walls = scene.objectsByType.get("wall") ?? [];
  if (!walls.length) {
    diagnosticCount("wallJunctionIndexNoWallBypasses");
    return emptyWallJunctions;
  }
  if (!walls.some(wall => !wall.wallClosed && Array.isArray(wall.wallTopology?.nodeIds))) {
    diagnosticCount("wallJunctionIndexNoTopologyBypasses");
    return emptyWallJunctions;
  }
  const layerById = scene.layersById;
  const objectOrder = new Map(walls.map((wall, index) => [wall.id, index]));
  const nodes = new Map();
  for (const wall of walls) {
    if (wall.wallClosed || !Array.isArray(wall.wallTopology?.nodeIds) ||
        (wall.opacity ?? 1) <= 0 || !layerById.get(wall.layerId)?.visible) continue;
    for (const pointIndex of [0, wall.points.length - 1]) {
      const nodeId = wall.wallTopology.nodeIds[pointIndex];
      if (!nodeId) continue;
      if (!nodes.has(nodeId)) nodes.set(nodeId, []);
      nodes.get(nodeId).push({ wall, pointIndex });
    }
  }

  const result = new Map();
  for (const references of nodes.values()) {
    if (references.length < 2) continue;
    const drawAfter = references.reduce((latest, reference) => {
      const layerOrder = layerById.get(reference.wall.layerId)?.order ?? 0;
      const latestLayerOrder = layerById.get(latest.wall.layerId)?.order ?? 0;
      return layerOrder > latestLayerOrder ||
        (layerOrder === latestLayerOrder &&
          objectOrder.get(reference.wall.id) > objectOrder.get(latest.wall.id))
        ? reference
        : latest;
    });
    if (!result.has(drawAfter.wall.id)) result.set(drawAfter.wall.id, []);
    result.get(drawAfter.wall.id).push({ references, drawAfterWallId: drawAfter.wall.id });
  }
  return result;
}

function drawWallJunctionPatch(ctx, project, assets, junction) {
  const representative = junction.references.find(reference =>
    reference.wall.id === junction.drawAfterWallId)?.wall;
  if (!representative || junction.references.some(({ wall }) =>
    (wall.opacity ?? 1) !== 1 || (renderLayer(project, wall.layerId)?.opacity ?? 1) !== 1)) return;
  const materialSignature = wall => [
    wall.fillAssetId ?? null,
    wall.texture ?? null,
    wall.color ?? "#bfc3bb",
    wall.textureScale ?? 1,
    wall.textureRotation ?? 0,
    wall.textureOffsetX ?? 0,
    wall.textureOffsetY ?? 0
  ];
  const representativeMaterial = materialSignature(representative);
  if (junction.references.some(({ wall }) =>
    materialSignature(wall).some((value, index) => value !== representativeMaterial[index]))) return;

  const points = objectWorldPoints(representative);
  const pointIndex = junction.references.find(reference =>
    reference.wall.id === representative.id).pointIndex;
  const point = points[pointIndex];
  if (!point) return;
  const branches = junction.references.flatMap(({ wall, pointIndex: index }) => {
    const centerline = flattenWallPath(objectWorldPoints(wall), wall.wallMode ?? "line", false, 0.5);
    if (centerline.length < 2) return [];
    const endpoint = index === 0 ? centerline[0] : centerline.at(-1);
    const adjacent = index === 0 ? centerline[1] : centerline.at(-2);
    return [{
      direction: { x: adjacent.x - endpoint.x, y: adjacent.y - endpoint.y },
      width: wall.thickness ?? 8
    }];
  });
  const polygon = wallJunctionGeometry(point, branches);
  if (polygon.length < 3) return;
  const area = polygon.reduce((sum, vertex, index) => {
    const next = polygon[(index + 1) % polygon.length];
    return sum + vertex.x * next.y - next.x * vertex.y;
  }, 0);
  if (Math.abs(area) < 1e-6) return;

  const asset = assetById(project, assets, representative.fillAssetId);
  const width = representative.thickness ?? 8;
  const centerline = flattenWallPath(
    objectWorldPoints(representative), representative.wallMode ?? "line", false, 0.5
  );
  const mesh = wallTextureQuads(centerline, width, false, width / 2).quads;
  const quad = pointIndex === 0 ? mesh[0] : mesh.at(-1);
  const material = wallMaterialPattern(ctx, representative, asset);
  ctx.save();
  try {
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(polygon[0].x, polygon[0].y);
    for (const vertex of polygon.slice(1)) ctx.lineTo(vertex.x, vertex.y);
    ctx.closePath();
    if (material && quad) {
      const offsetX = representative.textureOffsetX ?? 0;
      const offsetY = representative.textureOffsetY ?? 0;
      const angle = (representative.textureRotation ?? 0) * Math.PI / 180;
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      const textureCoordinates = quad.textureCoordinates.map(coordinate => {
        const u = (coordinate.distance + offsetX) / material.scale;
        const v = (width / 2 + coordinate.lateral + offsetY) / material.scale;
        return { x: u * cosine - v * sine, y: u * sine + v * cosine };
      });
      const transform = textureTriangleTransform(
        textureCoordinates.slice(0, 3), quad.points.slice(0, 3)
      );
      const inverse = transform && inverseTransform(transform);
      if (inverse) {
        const center = polygon.reduce((sum, vertex) => ({
          x: sum.x + vertex.x / polygon.length,
          y: sum.y + vertex.y / polygon.length
        }), { x: 0, y: 0 });
        const centerTexture = transformPoint(inverse, center);
        const patchTexture = polygon.map(vertex => transformPoint(inverse, vertex));
        ctx.clip();
        const baseTransform = ctx.getTransform();
        for (let index = 0; index < polygon.length; index++) {
          const next = (index + 1) % polygon.length;
          fillWallMaterialTriangle(ctx, material.pattern,
            [centerTexture, patchTexture[index], patchTexture[next]],
            [center, polygon[index], polygon[next]], baseTransform);
        }
      } else {
        ctx.fillStyle = representative.color ?? "#bfc3bb";
        ctx.fill();
      }
    } else {
      ctx.fillStyle = representative.color ?? "#bfc3bb";
      ctx.fill();
    }
    diagnosticCount("wallJunctionPatchesDrawn");
  } finally {
    ctx.restore();
  }
}

function drawLayerObjectsWithTerrainSurfaces(ctx, project, assets, layer, objects, surfaces, viewport,
  erasePreview = null, wallJunctionsByObjectId = null) {
  const objectIds = new Set(objects.map(object => object.id));
  const surfacesBefore = new Map();
  const surfacesAtEnd = [];
  for (const surface of surfaces) {
    if (surface.beforeObjectId && objectIds.has(surface.beforeObjectId)) {
      if (!surfacesBefore.has(surface.beforeObjectId)) surfacesBefore.set(surface.beforeObjectId, []);
      surfacesBefore.get(surface.beforeObjectId).push(surface);
    } else surfacesAtEnd.push(surface);
  }
  for (const object of objects) {
    drawTerrainSurfaceTiles(ctx, project, surfacesBefore.get(object.id) ?? [], layer, viewport, erasePreview);
    const bounds = objectBounds(object);
    if (!objectIntersectsViewport(object, viewport, bounds)) continue;
    drawObject(ctx, object, project, assets, layer);
    for (const junction of wallJunctionsByObjectId?.get(object.id) ?? []) {
      measurePhase("wallJunctionGeometry", () =>
      drawWallJunctionPatch(ctx, project, assets, junction));
    }
  }
  drawTerrainSurfaceTiles(ctx, project, surfacesAtEnd, layer, viewport, erasePreview);
}

function drawTerrainPreviewsForLayer(ctx, project, assets, layer, terrainPreviews, deferNoise) {
  for (const object of terrainPreviews) {
    if (object.layerId !== layer.id) continue;
    drawPreviewObject(ctx, object, project, assets, layer, deferNoise);
  }
}

function resolveRenderFloorId(project, requestedFloorId) {
  if (!Array.isArray(project.floors) || project.floors.length === 0) return null;
  const floor = requestedFloorId === undefined
    ? [...project.floors].filter(item => item.visible).sort((a, b) => b.order - a.order)[0]
    : project.floors.find(item => item.id === requestedFloorId);
  if (!floor) {
    throw new Error(requestedFloorId === undefined
      ? "O projeto não tem um andar visível para renderizar."
      : `O andar "${String(requestedFloorId)}" não existe no projeto.`);
  }
  if (!floor.visible) throw new Error(`O andar "${floor.name}" está oculto e não pode ser renderizado.`);
  return floor.id;
}

function prepareRenderScene(project, assets, floorId = resolveRenderFloorId(project)) {
  const cached = renderSceneCache.get(project);
  if (cached?.objectsRef === project.objects && cached.objectCount === project.objects.length &&
      cached.layersRef === project.layers && cached.assetsRef === assets &&
      cached.projectAssetsRef === project.assets &&
      cached.terrainSurfacesRef === project.terrainSurfaces &&
      cached.floorsRef === project.floors && cached.floorId === floorId) {
    diagnosticCount("renderSceneCacheHits");
    return cached.scene;
  }
  if (cached && (cached.objectsRef !== project.objects ||
      cached.objectCount !== project.objects.length ||
      cached.layersRef !== project.layers ||
      cached.projectAssetsRef !== project.assets ||
      cached.terrainSurfacesRef !== project.terrainSurfaces ||
      cached.floorsRef !== project.floors ||
      cached.floorId !== floorId)) {
    renderSceneRevisions.set(project, (renderSceneRevisions.get(project) ?? 0) + 1);
    clearNoiseCompositeCache(project);
  }
  const layers = sortLayers(project).filter(layer =>
    floorId === null || layer.floorId === null || layer.floorId === floorId);
  const layerIds = new Set(layers.map(layer => layer.id));
  const scopedObjects = project.objects.filter(object => layerIds.has(object.layerId));
  const objectsByLayer = new Map(layers.map(layer => [layer.id, []]));
  const objectsByType = new Map();
  const referencedAssetIds = new Set();
  const activeMapImageIds = new Set();
  let enabledLights = 0;
  for (const object of scopedObjects) {
    objectsByLayer.get(object.layerId)?.push(object);
    if (!objectsByType.has(object.type)) objectsByType.set(object.type, []);
    objectsByType.get(object.type).push(object);
    if (object.type === "light" && object.enabled !== false) enabledLights++;
    if (object.type === "image" && object.assetId) {
      referencedAssetIds.add(object.assetId);
      activeMapImageIds.add(object.assetId);
    }
    if (object.fillAssetId) {
      referencedAssetIds.add(object.fillAssetId);
      activeMapImageIds.add(object.fillAssetId);
    }
    for (const tile of object.pathRaster?.tiles ?? []) {
      activeMapImageIds.add(`path-raster:${object.id}:${tile.x},${tile.y}`);
    }
  }
  const terrainByLayer = new Map();
  const terrainSurfacesByLayer = new Map(layers.map(layer => [layer.id, []]));
  for (const surface of project.terrainSurfaces ?? []) {
    if (!layerIds.has(surface.layerId)) continue;
    terrainSurfacesByLayer.get(surface.layerId)?.push(surface);
    for (const tile of surface.tiles) {
      activeMapImageIds.add(terrainTileAssetId(project, surface, tile));
    }
  }
  for (const layer of layers) {
    if (layer.type !== "background") continue;
    const objects = objectsByLayer.get(layer.id) ?? [];
    const firstTerrainIndex = objects.findIndex(object => object.type === "terrain");
    if (firstTerrainIndex < 0) continue;
    const terrainObjects = objects.slice(firstTerrainIndex);
    terrainByLayer.set(layer.id, {
      beforeTerrain: objects.slice(0, firstTerrainIndex),
      terrainObjects,
      orderEligible: terrainObjects.every(object => object.type === "terrain")
    });
  }
  diagnosticCount("renderSceneContextsBuilt");
  diagnosticCount("renderSceneObjectsIndexed", project.objects.length);
  const assetsById = new Map(assets.map(asset => [asset.id, asset]));
  const layersById = new Map(layers.map(layer => [layer.id, layer]));
  const scene = {
    project,
    floorId,
    layers,
    objectsByLayer,
    objectsById: new Map(scopedObjects.map(object => [object.id, object])),
    objectsByType,
    terrainByLayer,
    terrainSurfacesByLayer,
    objectCount: scopedObjects.length,
    enabledLights,
    referencedAssetIds,
    activeMapImageIds,
    blockingObjects: scopedObjects.filter(object =>
      supportsLightOcclusion(object) && layersById.get(object.layerId)?.visible),
    wallOpenings: scopedObjects.filter(object =>
      (object.type === "door" || object.type === "window") && layersById.get(object.layerId)?.visible),
    layersById,
    assetsById,
    projectAssetsById: assets === project.assets
      ? assetsById
      : new Map(project.assets.map(asset => [asset.id, asset]))
  };
  renderSceneCache.set(project, {
    objectsRef: project.objects,
    objectCount: project.objects.length,
    layersRef: project.layers,
    assetsRef: assets,
    projectAssetsRef: project.assets,
    terrainSurfacesRef: project.terrainSurfaces,
    floorsRef: project.floors,
    floorId,
    scene
  });
  return scene;
}

function objectsOfType(project, type) {
  if (activeRenderScene?.project === project) return activeRenderScene.objectsByType.get(type) ?? [];
  return project.objects.filter(object => object.type === type);
}

function renderLayer(project, layerId) {
  if (activeRenderScene?.project === project) return activeRenderScene.layersById.get(layerId);
  return project.layers.find(layer => layer.id === layerId);
}

function objectsBlockingGeometry(project) {
  if (activeRenderScene?.project === project) return activeRenderScene.blockingObjects;
  return project.objects.filter(object =>
    supportsLightOcclusion(object) && renderLayer(project, object.layerId)?.visible);
}

function wallOpenings(project) {
  if (activeRenderScene?.project === project) return activeRenderScene.wallOpenings;
  return project.objects.filter(object =>
    (object.type === "door" || object.type === "window") && renderLayer(project, object.layerId)?.visible);
}

function measurePhase(name, operation) {
  if (!rendererDiagnostics.enabled) return operation();
  const startedAt = performance.now();
  try {
    return operation();
  } finally {
    const elapsed = performance.now() - startedAt;
    let phase = rendererDiagnostics.phases.get(name);
    if (!phase) {
      phase = { calls: 0, totalMs: 0, maximumMs: 0, samples: [] };
      rendererDiagnostics.phases.set(name, phase);
    }
    phase.calls++;
    phase.totalMs += elapsed;
    phase.maximumMs = Math.max(phase.maximumMs, elapsed);
    phase.samples.push(elapsed);
    if (phase.samples.length > 200) phase.samples.shift();
  }
}

function measureAsyncPhase(name, operation) {
  if (!rendererDiagnostics.enabled) return operation();
  const startedAt = performance.now();
  return Promise.resolve().then(operation).finally(() => {
    const elapsed = performance.now() - startedAt;
    let phase = rendererDiagnostics.phases.get(name);
    if (!phase) {
      phase = { calls: 0, totalMs: 0, maximumMs: 0, samples: [] };
      rendererDiagnostics.phases.set(name, phase);
    }
    phase.calls++;
    phase.totalMs += elapsed;
    phase.maximumMs = Math.max(phase.maximumMs, elapsed);
    phase.samples.push(elapsed);
    if (phase.samples.length > 200) phase.samples.shift();
  });
}

export function setRendererDiagnosticsEnabled(enabled) {
  rendererDiagnostics.enabled = Boolean(enabled);
}

export function resetRendererDiagnostics() {
  rendererDiagnostics.counters.clear();
  rendererDiagnostics.phases.clear();
  rendererDiagnostics.noiseReadbackRegions.pattern.length = 0;
  rendererDiagnostics.noiseReadbackRegions.destination.length = 0;
  rendererDiagnostics.noiseActiveRegions.length = 0;
}

export function recordRendererMetric(name, amount = 1) {
  diagnosticCount(name, amount);
}

export function getRendererDiagnostics() {
  const phases = Object.fromEntries([...rendererDiagnostics.phases].map(([name, phase]) => {
    const samples = [...phase.samples].sort((a, b) => a - b);
    return [name, {
      calls: phase.calls,
      totalMs: Number(phase.totalMs.toFixed(2)),
      averageMs: Number((phase.totalMs / phase.calls).toFixed(3)),
      maximumMs: Number(phase.maximumMs.toFixed(2)),
      p95Ms: Number((samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.95))] ?? 0).toFixed(2))
    }];
  }));
  const decodedImages = [];
  let decodedImagePixels = 0;
  const pendingDecodedImages = [...loadedImages.values()].filter(image => !image.complete).length;
  for (const image of loadedImages.values()) {
    const width = image.naturalWidth || 0;
    const height = image.naturalHeight || 0;
    if (width && height) {
      decodedImagePixels += width * height;
      decodedImages.push({ width, height, estimatedRgbaBytes: width * height * 4 });
    }
  }
  const estimatedDecodedImageBytes = decodedImagePixels * 4;
  const overTargetBytes = Math.max(0, estimatedDecodedImageBytes - decodedImageCacheTargetBytes);
  const repeatableTextureCache = getRepeatableTextureDiagnostics();
  const cachedPatternSourceBytes = [...canvasPatternCache.values()].reduce((total, entry) =>
    total + (entry.source.width || 0) * (entry.source.height || 0) * 4, 0);
  const estimatedCanvasBytes = tileCache.size * 96 * 96 * 4 + viewportTileCacheBytes +
    repeatableTextureCache.estimatedBytes + dayNightShadowMaskCacheBytes +
    noiseCompositeCacheBytes + noiseDestinationReadbackBytes;
  const terrainTiles = {
    size: terrainTileCache.size,
    estimatedBytes: terrainTileCacheBytes,
    estimatedVisibleWorkingSetBytes: terrainTileCacheWorkingSetBytes,
    maxBytes: terrainTileCacheMaxBytes,
    tileWorldSize: terrainTileSize,
    pendingBuilds: terrainTileBuildQueue.size
  };
  let estimatedGeometryBytes = 0;
  for (const cached of alphaOcclusionCache.values()) estimatedGeometryBytes += (cached.segments?.length ?? 0) * 4 * 8;
  for (const polygon of visibilityCache.values()) estimatedGeometryBytes += polygon.length * 2 * 8;
  estimatedGeometryBytes += localVisibilityCacheBytes;
  return {
    enabled: rendererDiagnostics.enabled,
    counters: Object.fromEntries(rendererDiagnostics.counters),
    phases,
    noiseReadbackRegions: {
      pattern: [...rendererDiagnostics.noiseReadbackRegions.pattern],
      destination: [...rendererDiagnostics.noiseReadbackRegions.destination]
    },
    noiseActiveRegions: [...rendererDiagnostics.noiseActiveRegions],
    cacheEntries: {
      proceduralTiles: tileCache.size,
      repeatableTextures: repeatableTextureCache.entries,
      viewportTiles: viewportTileCache.size,
      decodedImages: decodedImages.length,
      pendingDecodedImages,
      decodedImagePixels,
      estimatedDecodedImageBytes,
      decodedImageDimensions: decodedImages.slice(0, 256),
      alphaContours: alphaOcclusionCache.size,
      visibilityPolygons: visibilityCache.size,
      localVisibilityEntries: localVisibilityCache.size,
      localVisibilityBytes: localVisibilityCacheBytes,
      dayNightShadowMasks: dayNightShadowMaskCache.size,
      noiseComposites: noiseCompositeCache.size
    },
    decodedImageCache: {
      targetBytes: decodedImageCacheTargetBytes,
      targetBytesApproximate: true,
      overTargetBytes,
      pinnedImages: [...loadedImages.keys()].filter(id =>
        lastRenderedAssetIds.has(id) || activeMapImageIds.has(id)).length,
      policy: "Best-effort target; images referenced by the rendered map are pinned."
    },
    viewportTileCache: {
      enabled: viewportTileCacheEnabled,
      tileSize: viewportTileSize,
      bleed: viewportTileBleed,
      maxEntries: viewportTileCacheMaxEntries,
      maxBytes: viewportTileCacheMaxBytes,
      estimatedBytes: viewportTileCacheBytes
    },
    terrainTileCache: terrainTiles,
    repeatableTextureCache,
    canvasPatternCache: {
      entries: canvasPatternCache.size,
      maxEntries: canvasPatternCacheMaxEntries,
      estimatedReferencedSourceBytes: cachedPatternSourceBytes
    },
    noiseCompositeCache: {
      entries: noiseCompositeCache.size,
      estimatedBytes: noiseCompositeCacheBytes,
      maxEntries: noiseCompositeCacheMaxEntries,
      maxBytes: noiseCompositeCacheMaxBytes,
      enabledForEditor: true,
      active: activeNoiseCompositeCacheEnabled
    },
    noiseDestinationReadback: {
      estimatedBytes: noiseDestinationReadbackBytes,
      maxBytes: noiseDestinationReadbackMaxBytes
    },
    dayNightShadowMaskCache: {
      entries: dayNightShadowMaskCache.size,
      estimatedBytes: dayNightShadowMaskCacheBytes,
      maxBytes: dayNightShadowMaskCacheMaxBytes,
      maxEntries: dayNightShadowMaskCacheMaxEntries
    },
    estimatedCacheBytes: estimatedDecodedImageBytes + estimatedCanvasBytes + terrainTileCacheBytes + estimatedGeometryBytes,
    estimatedCanvasBytes,
    estimatedGeometryBytes
  };
}

function releaseDecodedImage(id) {
  const image = loadedImages.get(id);
  if (!image) return false;
  releaseRepeatableTexture(image);
  image.onload = null;
  image.onerror = null;
  image.removeAttribute("src");
  loadedImages.delete(id);
  alphaOcclusionCache.delete(id);
  diagnosticCount("decodedImagesReleased");
  return true;
}

function touchDecodedImage(id, image) {
  loadedImages.delete(id);
  loadedImages.set(id, image);
}

function enforceDecodedImageCacheBudget(preserveId) {
  let estimatedBytes = 0;
  for (const image of loadedImages.values()) {
    estimatedBytes += (image.naturalWidth || 0) * (image.naturalHeight || 0) * 4;
  }
  for (const [id, image] of loadedImages) {
    if (estimatedBytes <= decodedImageCacheTargetBytes) break;
    if (id === preserveId || lastRenderedAssetIds.has(id) || activeMapImageIds.has(id)) continue;
    estimatedBytes -= (image.naturalWidth || 0) * (image.naturalHeight || 0) * 4;
    releaseDecodedImage(id);
    diagnosticCount("decodedImageCacheEvictions");
  }
}

function releaseViewportTile(entry) {
  if (entry.cached) viewportTileCacheBytes -= entry.bytes;
  entry.cached = false;
  entry.canvas.width = 1;
  entry.canvas.height = 1;
}

function clearViewportTileCache() {
  for (const entry of viewportTileCache.values()) releaseViewportTile(entry);
  viewportTileCache.clear();
  viewportTileCacheBytes = 0;
}

function releaseTerrainTile(entry) {
  if (!entry) return;
  entry.canvas.width = 1;
  entry.canvas.height = 1;
}

function clearTerrainTileCache() {
  for (const entry of terrainTileCache.values()) releaseTerrainTile(entry);
  terrainTileCache.clear();
  terrainTileCacheBytes = 0;
  terrainTileCacheWorkingSetBytes = 0;
}

export function invalidateRenderScene(project) {
  if (!project || typeof project !== "object") return;
  renderSceneCache.delete(project);
  renderSceneRevisions.set(project, (renderSceneRevisions.get(project) ?? 0) + 1);
  clearNoiseCompositeCache(project);
  for (const [id, task] of terrainTileBuildQueue) {
    if (task.project !== project) continue;
    terrainTileBuildQueue.delete(id);
    diagnosticCount("terrainTileBuildsDiscarded");
  }
}

export function invalidateTerrainTiles(projectId, changedObjects = null) {
  const changed = changedObjects?.filter(object => object?.type === "terrain") ?? null;
  if (changed && changed.length === 0) return;
  const bounds = changed?.map(object => {
    const box = objectBounds(object);
    const size = Math.max(1, object.brushSize ?? object.strokeWidth ?? 8);
    const expansion = Math.ceil(size * 0.75 + Math.max(0, object.softness ?? 0) * 3 + 4);
    return {
      layerId: object.layerId,
      left: box.x - expansion,
      top: box.y - expansion,
      right: box.x + box.w + expansion,
      bottom: box.y + box.h + expansion
    };
  }) ?? null;
  for (const [id, task] of terrainTileBuildQueue) {
    if (task.projectId !== projectId || bounds && !bounds.some(area =>
      area.layerId === task.layer.id &&
      area.left < (task.column + 1) * terrainTileSize &&
      area.right > task.column * terrainTileSize &&
      area.top < (task.row + 1) * terrainTileSize &&
      area.bottom > task.row * terrainTileSize)) continue;
    terrainTileBuildQueue.delete(id);
    diagnosticCount("terrainTileBuildsDiscarded");
  }
  for (const [key, entry] of terrainTileCache) {
    if (entry.projectId !== projectId) continue;
    if (bounds && !bounds.some(area =>
      area.layerId === entry.layerId &&
      area.left < entry.right && area.right > entry.left &&
      area.top < entry.bottom && area.bottom > entry.top)) continue;
    terrainTileCache.delete(key);
    terrainTileCacheBytes -= entry.bytes;
    releaseTerrainTile(entry);
    diagnosticCount("terrainTilesInvalidated");
  }
}

function invalidateTerrainTilesByAsset(assetId) {
  for (const [key, entry] of terrainTileCache) {
    if (!entry.assetIds.has(assetId)) continue;
    terrainTileCache.delete(key);
    terrainTileCacheBytes -= entry.bytes;
    releaseTerrainTile(entry);
    diagnosticCount("terrainTilesInvalidated");
  }
}

function invalidateTerrainTilesByNoisePattern(patternId) {
  for (const [key, entry] of terrainTileCache) {
    if (!entry.noisePatternIds.has(patternId)) continue;
    terrainTileCache.delete(key);
    terrainTileCacheBytes -= entry.bytes;
    releaseTerrainTile(entry);
    diagnosticCount("terrainTilesInvalidated");
  }
}

export function clearRendererCache() {
  diagnosticCount("cacheClears");
  tileCache.clear();
  canvasPatternCache.clear();
  clearRepeatableTextureCache();
  clearViewportTileCache();
  clearTerrainTileCache();
  terrainTileBuildQueue.clear();
  terrainTileBuildScheduled = false;
  terrainTileBuildScheduleId++;
  renderSceneCache = new WeakMap();
  renderSceneRevisions = new WeakMap();
  noiseCompositeViewSignatures = new WeakMap();
  lastNoiseCompositeProject = null;
  clearNoiseCompositeCache();
  if (noiseDestinationReadbackCanvas) {
    noiseDestinationReadbackCanvas.width = 1;
    noiseDestinationReadbackCanvas.height = 1;
    noiseDestinationReadbackBytes = 0;
  }
  for (const image of loadedImages.values()) {
    image.onload = null;
    image.onerror = null;
    image.removeAttribute("src");
  }
  loadedImages.clear();
  lastRenderedAssetIds.clear();
  activeMapImageIds.clear();
  alphaOcclusionCache.clear();
  visibilityCache.clear();
  localVisibilityCache.clear();
  localVisibilityCacheBytes = 0;
  dayNightShadowCache = new WeakMap();
  for (const entry of dayNightShadowMaskCache.values()) {
    entry.canvas.width = 1;
    entry.canvas.height = 1;
  }
  dayNightShadowMaskCache.clear();
  dayNightShadowMaskCacheBytes = 0;
  blockingSegmentCache = new WeakMap();
  blockingSegmentCacheByProjectId = new Map();
  segmentIndexes = new WeakMap();
  lastImageCleanup = 0;
}

function getBlockingSegmentCache(project) {
  if (typeof project.id !== "string" || !project.id) return blockingSegmentCache.get(project);
  const cached = blockingSegmentCacheByProjectId.get(project.id);
  if (!cached) return null;
  blockingSegmentCacheByProjectId.delete(project.id);
  blockingSegmentCacheByProjectId.set(project.id, cached);
  return cached;
}

function setBlockingSegmentCache(project, cached) {
  if (typeof project.id !== "string" || !project.id) {
    blockingSegmentCache.set(project, cached);
    return;
  }
  blockingSegmentCacheByProjectId.delete(project.id);
  blockingSegmentCacheByProjectId.set(project.id, cached);
  while (blockingSegmentCacheByProjectId.size > blockingSegmentCacheMaxProjectIds) {
    blockingSegmentCacheByProjectId.delete(blockingSegmentCacheByProjectId.keys().next().value);
  }
}

function deleteBlockingSegmentCache(project) {
  if (typeof project.id !== "string" || !project.id) {
    blockingSegmentCache.delete(project);
    return;
  }
  blockingSegmentCacheByProjectId.delete(project.id);
}

export function invalidateAssetCache(assetId, project) {
  releaseDecodedImage(assetId);
  if (project) {
    deleteBlockingSegmentCache(project);
    invalidateRenderScene(project);
  } else clearNoiseCompositeCache();
  invalidateTerrainTilesByAsset(assetId);
  invalidateCanvas();
}

function releaseUnusedImagesImpl(project) {
  const used = new Set([
    ...lastRenderedAssetIds,
    ...activeMapImageIds,
    ...project.objects.flatMap(object =>
      [object.type === "image" ? object.assetId : null, object.fillAssetId].filter(Boolean))
  ]);
  for (const [id, image] of loadedImages) {
    if (used.has(id)) continue;
    releaseDecodedImage(id);
  }
}

function releaseUnusedImages(project) {
  return measurePhase("releaseUnusedImages", () => releaseUnusedImagesImpl(project));
}

export function setRenderInvalidator(invalidator) {
  invalidateCanvas = invalidator;
}

export function setViewportTileCacheEnabled(enabled) {
  viewportTileCacheEnabled = Boolean(enabled);
}

export function setViewportTileCacheTileSize(size) {
  if (![128, 256, 512].includes(size)) {
    throw new RangeError("O tamanho do tile do viewport deve ser 128, 256 ou 512 pixels.");
  }
  if (viewportTileSize === size) return;
  viewportTileSize = size;
  clearViewportTileCache();
}

function colorRgb(color) {
  const match = /^#([0-9a-f]{6})$/i.exec(color ?? "");
  if (!match) return null;
  return [0, 2, 4].map(index => Number.parseInt(match[1].slice(index, index + 2), 16));
}

function luminance(rgb) {
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}

function scaleColor(rgb, factor) {
  return `#${rgb.map(value => Math.round(Math.max(0, Math.min(255, value * factor)))
    .toString(16).padStart(2, "0")).join("")}`;
}

function makeTileImpl(name, baseColor = null) {
  const cacheKey = `${name}:${baseColor ?? ""}`;
  if (tileCache.has(cacheKey)) {
    diagnosticCount("proceduralTileHits");
    const cached = tileCache.get(cacheKey);
    tileCache.delete(cacheKey);
    tileCache.set(cacheKey, cached);
    return cached;
  }
  diagnosticCount("proceduralTileMisses");
  const tile = measurePhase("makeTileGeneration", () => {
    const generated = document.createElement("canvas");
    generated.width = 96;
    generated.height = 96;
    const ctx = generated.getContext("2d");
    const sourceColors = {
      grass: ["#62764e", "#566a44"], dirt: ["#8a6342", "#795337"],
      sand: ["#c4ab70", "#ae965f"], stone: ["#747c7a", "#606866"],
      snow: ["#dde4df", "#cbd5d2"]
    }[name] ?? ["#62764e", "#566a44"];
    const tint = colorRgb(baseColor);
    const sourceBase = colorRgb(sourceColors[0]);
    const sourceDetail = colorRgb(sourceColors[1]);
    const shadeRatio = sourceBase && sourceDetail
      ? luminance(sourceDetail) / Math.max(1, luminance(sourceBase))
      : 0.86;
    const colors = tint
      ? [baseColor, scaleColor(tint, Math.max(0.5, Math.min(1.15, shadeRatio)))]
      : sourceColors;
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, 96, 96);
    let seed = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) * 37;
    for (let i = 0; i < 170; i++) {
      seed = (seed * 16807) % 2147483647;
      const x = seed % 96;
      seed = (seed * 16807) % 2147483647;
      const y = seed % 96;
      seed = (seed * 16807) % 2147483647;
      const radius = 0.5 + seed % 3;
      ctx.fillStyle = `${colors[seed % 2]}${(40 + seed % 65).toString(16).padStart(2, "0")}`;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    return generated;
  });
  while (tileCache.size >= proceduralTileCacheMaxEntries) {
    const [oldestKey, oldestTile] = tileCache.entries().next().value;
    tileCache.delete(oldestKey);
    releaseProceduralPatternsForSource(oldestTile);
    releaseRepeatableTexture(oldestTile);
  }
  tileCache.set(cacheKey, tile);
  return tile;
}

function makeTile(name, baseColor = null) {
  return measurePhase("makeTile", () => makeTileImpl(name, baseColor));
}

function getPatternImpl(ctx, name, object = {}, baseColor = null) {
  diagnosticCount("proceduralPatternRequests");
  const pattern = cachedProceduralPattern(ctx, makeTile(name, baseColor), object);
  return pattern ?? "#65764f";
}

function getPattern(ctx, name, object = {}, baseColor = null) {
  return measurePhase("getPattern", () => getPatternImpl(ctx, name, object, baseColor));
}

function getAssetPatternImpl(ctx, asset, object) {
  diagnosticCount("assetPatternsRequested");
  const image = asset && imageForAsset(asset);
  if (!image?.complete || !image.naturalWidth) return object.color ?? "#65764f";
  const source = prepareRepeatableTexture(image);
  const pattern = measurePhase("canvasPatternCreate", () => ctx.createPattern(source, "repeat"));
  if (pattern) diagnosticCount("assetCanvasPatternsCreated");
  if (pattern && typeof DOMMatrix !== "undefined") {
    const scale = object.textureScale ?? 1;
    const rotation = object.textureRotation ?? 0;
    const offsetX = object.textureOffsetX ?? 0;
    const offsetY = object.textureOffsetY ?? 0;
    pattern.setTransform(new DOMMatrix().translate(offsetX, offsetY).rotate(rotation).scale(scale));
  }
  return pattern ?? object.color ?? "#65764f";
}

function getAssetPattern(ctx, asset, object) {
  return measurePhase("getAssetPattern", () => getAssetPatternImpl(ctx, asset, object));
}

const noiseLoadRequested = new Set();
const noiseLoadFailed = new Set();

function noisePatternFor(ctx, object) {
  const id = object.noisePatternId;
  if (!id) return null;
  let image = getCachedNoisePattern(id);
  if (!image) {
    if (!noiseLoadRequested.has(id) && !noiseLoadFailed.has(id)) {
      noiseLoadRequested.add(id);
      void loadNoisePattern(id).then(() => {
        noiseLoadRequested.delete(id);
        clearNoiseCompositeCache();
        invalidateTerrainTilesByNoisePattern(id);
        invalidateCanvas();
      }).catch(() => {
        noiseLoadRequested.delete(id);
        noiseLoadFailed.add(id);
        diagnosticCount("noisePatternLoadFailures");
        window.dispatchEvent(new CustomEvent("atlas-noise-pattern-error", { detail: { patternId: id } }));
        invalidateCanvas();
      });
    }
    return null;
  }
  const source = prepareRepeatableTexture(image);
  const pattern = measurePhase("canvasPatternCreate", () => ctx.createPattern(source, "repeat"));
  if (pattern) diagnosticCount("noiseCanvasPatternsCreated");
  if (pattern && typeof DOMMatrix !== "undefined") {
    pattern.setTransform(new DOMMatrix()
      .translate(object.noisePatternOffsetX ?? object.textureOffsetX ?? 0,
        object.noisePatternOffsetY ?? object.textureOffsetY ?? 0)
      .rotate(object.noisePatternRotation ?? 0)
      .scale(object.noisePatternScale ?? 1));
  }
  return pattern;
}

export function applyNoiseVariation(ctx, left, top, coverage, noiseCanvas, intensity, noiseColor = null) {
  const noiseContext = noiseCanvas.getContext("2d", { willReadFrequently: true });
  if (!noiseContext) {
    throw new Error("O navegador não conseguiu ler a máscara de variação de ruído.");
  }
  measurePhase("noiseCoverageMaskComposite", () => {
    noiseContext.save();
    noiseContext.setTransform(1, 0, 0, 1, 0, 0);
    noiseContext.globalAlpha = 1;
    noiseContext.globalCompositeOperation = "destination-in";
    noiseContext.drawImage(coverage, 0, 0);
    noiseContext.restore();
  });
  const noisePixels = measurePhase("noisePatternReadback", () => {
    recordNoiseReadbackRegion("pattern", noiseCanvas.width, noiseCanvas.height);
    return noiseContext.getImageData(0, 0, noiseCanvas.width, noiseCanvas.height).data;
  });
  const destination = measurePhase("noiseDestinationReadback", () => {
    const { width, height } = coverage;
    const requiredBytes = width * height * 4;
    const reusableCanvas = noiseDestinationReadbackCanvas ??
      (noiseDestinationReadbackCanvas = document.createElement("canvas"));
    const nextWidth = Math.max(reusableCanvas.width, width);
    const nextHeight = Math.max(reusableCanvas.height, height);
    const cacheBuffer = requiredBytes <= noiseDestinationReadbackMaxBytes &&
      nextWidth * nextHeight * 4 <= noiseDestinationReadbackMaxBytes;
    const canvas = cacheBuffer ? reusableCanvas : document.createElement("canvas");
    const bufferWidth = cacheBuffer ? nextWidth : width;
    const bufferHeight = cacheBuffer ? nextHeight : height;
    if (canvas.width !== bufferWidth || canvas.height !== bufferHeight) {
      canvas.width = bufferWidth;
      canvas.height = bufferHeight;
    }
    const destinationContext = canvas.getContext("2d", { willReadFrequently: true });
    if (!destinationContext) {
      throw new Error("O navegador não conseguiu criar o buffer de leitura do destino do ruído.");
    }
    destinationContext.setTransform(1, 0, 0, 1, 0, 0);
    destinationContext.globalAlpha = 1;
    destinationContext.globalCompositeOperation = "source-over";
    destinationContext.filter = "none";
    measurePhase("noiseDestinationBufferClear", () =>
      destinationContext.clearRect(0, 0, width, height));
    measurePhase("noiseDestinationCopy", () => {
      destinationContext.drawImage(ctx.canvas, left, top, width, height, 0, 0, width, height);
      diagnosticCount("noiseDestinationCopiedPixels", width * height);
    });
    const image = measurePhase("noiseDestinationGetImageData", () => {
      recordNoiseReadbackRegion("destination", width, height);
      return destinationContext.getImageData(0, 0, width, height);
    });
    diagnosticCount("noiseDestinationCopies");
    if (cacheBuffer) noiseDestinationReadbackBytes = canvas.width * canvas.height * 4;
    else {
      canvas.width = 1;
      canvas.height = 1;
    }
    return image;
  });
  const pixels = destination.data;
  const colorMatch = /^#([\da-f]{6})$/i.exec(noiseColor ?? "");
  const tint = colorMatch
    ? [0, 2, 4].map(offset => Number.parseInt(colorMatch[1].slice(offset, offset + 2), 16))
    : null;
  const amount = Math.max(0, Math.min(1, intensity * ctx.globalAlpha));
  measurePhase("noisePixelComposite", () => {
    diagnosticCount("noisePixelsProcessed", pixels.length / 4);
    for (let index = 0; index < pixels.length; index += 4) {
      const coverageNoiseAlpha = noisePixels[index + 3] / 255;
      if (pixels[index + 3] === 0 || coverageNoiseAlpha === 0) continue;
      const luma = (noisePixels[index] * 0.2126 + noisePixels[index + 1] * 0.7152 +
        noisePixels[index + 2] * 0.0722) / 255;
      const signal = (luma - 0.5) * 2;
      const factor = 1 + signal * 0.4 * amount * coverageNoiseAlpha;
      const tintAmount = tint ? amount * coverageNoiseAlpha * (0.2 + luma * 0.35) : 0;
      for (let channel = 0; channel < 3; channel++) {
        const original = pixels[index + channel];
        const minimum = original === 0 ? 0 : 1;
        const maximum = original === 255 ? 255 : 254;
        const varied = original * factor;
        const result = tint ? varied * (1 - tintAmount) + tint[channel] * factor * tintAmount : varied;
        pixels[index + channel] = Math.max(minimum, Math.min(maximum, Math.round(result)));
      }
    }
  });
  if (rendererDiagnostics.enabled) {
    measurePhase("noiseActiveRegionDiagnostics", () =>
      recordNoiseActiveRegion(destination.width, destination.height, noisePixels, pixels));
  }
  measurePhase("noiseCompositeWrite", () => {
    ctx.putImageData(destination, left, top);
    diagnosticCount("noiseCompositeWrittenPixels", pixels.length / 4);
  });
  return destination;
}

function noiseCanvasFor(object, width, height, transform, left, top, region) {
  diagnosticCount("noisePatternCanvasesCreated");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("O navegador não conseguiu criar a amostra de ruído.");
  context.setTransform(transform.a, transform.b, transform.c, transform.d,
    transform.e - left, transform.f - top);
  const noise = noisePatternFor(context, object);
  if (noise) {
    context.fillStyle = noise;
    context.fillRect(region.x, region.y, region.w, region.h);
  }
  return { canvas, ready: Boolean(noise) };
}

function overlayTerrainNoise(ctx, object, points, brushPoints, preset, textureAsset, noiseBaseStartedAt) {
  const intensity = Math.max(0, Math.min(1, object.noiseIntensity ?? 0.25));
  if (!object.noisePatternId || intensity === 0 || !points.length || preset === "scattered") return;
  if (noiseBaseStartedAt !== null) recordPhaseElapsed("noiseBaseDrawing", noiseBaseStartedAt);

  const transform = ctx.getTransform();
  const radius = (object.brushSize ?? 8) * (1 + Math.max(0, object.roughness ?? 0) * 0.7) / 2 +
    Math.max(0, object.softness ?? 0) * 3 + 2;
  const minX = Math.min(...brushPoints.map(point => point.x)) - radius;
  const minY = Math.min(...brushPoints.map(point => point.y)) - radius;
  const maxX = Math.max(...brushPoints.map(point => point.x)) + radius;
  const maxY = Math.max(...brushPoints.map(point => point.y)) + radius;
  const corners = [
    [minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]
  ].map(([x, y]) => ({
    x: transform.a * x + transform.c * y + transform.e,
    y: transform.b * x + transform.d * y + transform.f
  }));
  const left = Math.max(0, Math.floor(Math.min(...corners.map(point => point.x))));
  const top = Math.max(0, Math.floor(Math.min(...corners.map(point => point.y))));
  const right = Math.min(ctx.canvas.width, Math.ceil(Math.max(...corners.map(point => point.x))));
  const bottom = Math.min(ctx.canvas.height, Math.ceil(Math.max(...corners.map(point => point.y))));
  if (right <= left || bottom <= top) return;
  const cacheKey = noiseCompositeKey(ctx, object, activeRenderScene?.project,
    left, top, right - left, bottom - top);
  if (applyCachedNoiseComposite(ctx, cacheKey, left, top)) return;

  diagnosticCount("noiseCoverageCanvasesCreated");
  const mask = document.createElement("canvas");
  mask.width = right - left;
  mask.height = bottom - top;
  const maskContext = mask.getContext("2d", { willReadFrequently: true });
  if (!maskContext) throw new Error("O navegador não conseguiu criar a máscara alfa do noise pattern.");
  measurePhase("rasterizeNoiseCoverage", () => {
    maskContext.setTransform(transform.a, transform.b, transform.c, transform.d,
      transform.e - left, transform.f - top);
    maskContext.lineWidth = object.brushSize ?? 8;
    maskContext.lineCap = "round";
    maskContext.lineJoin = "round";
    if (object.softness > 0) maskContext.filter = `blur(${object.softness}px)`;
    maskContext.strokeStyle = textureAsset
      ? getAssetPattern(maskContext, textureAsset, object)
      : getPattern(maskContext, object.texture, object, object.terrainColor);
    const contour = preset === "organic" && brushPoints.length > 1
      ? drawOrganicBrushContour(maskContext, object, points, maskContext.strokeStyle) : false;
    if (!contour) {
      strokePath(maskContext, brushPoints);
      if (brushPoints.length === 1) {
        maskContext.beginPath();
        maskContext.arc(brushPoints[0].x, brushPoints[0].y, maskContext.lineWidth / 2, 0, Math.PI * 2);
        maskContext.fillStyle = maskContext.strokeStyle;
        maskContext.fill();
      } else maskContext.stroke();
      maskContext.filter = "none";
    }
  });
  const noiseSample = measurePhase("prepareNoisePatternSample", () =>
    noiseCanvasFor(object, mask.width, mask.height, transform, left, top,
      { x: minX, y: minY, w: maxX - minX, h: maxY - minY }));
  if (noiseSample.ready) {
    const imageData = measurePhase("applyNoiseVariation", () =>
      applyNoiseVariation(ctx, left, top, mask, noiseSample.canvas, intensity, object.noiseColor));
    rememberNoiseComposite(cacheKey, imageData);
  }
  mask.width = 1;
  mask.height = 1;
  noiseSample.canvas.width = 1;
  noiseSample.canvas.height = 1;
}

function overlayPathNoise(ctx, object, points, drawPath, width, closed, project, assets, noiseBaseStartedAt) {
  const intensity = Math.max(0, Math.min(1, object.noiseIntensity ?? 0.25));
  if (!object.noisePatternId || intensity === 0 || !points.length) return;
  if (noiseBaseStartedAt !== null) recordPhaseElapsed("noiseBaseDrawing", noiseBaseStartedAt);
  const transform = ctx.getTransform();
  const radius = width / 2 + 2;
  const minX = Math.min(...points.map(point => point.x)) - radius;
  const minY = Math.min(...points.map(point => point.y)) - radius;
  const maxX = Math.max(...points.map(point => point.x)) + radius;
  const maxY = Math.max(...points.map(point => point.y)) + radius;
  const corners = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]].map(([x, y]) => ({
    x: transform.a * x + transform.c * y + transform.e,
    y: transform.b * x + transform.d * y + transform.f
  }));
  const left = Math.max(0, Math.floor(Math.min(...corners.map(point => point.x))));
  const top = Math.max(0, Math.floor(Math.min(...corners.map(point => point.y))));
  const right = Math.min(ctx.canvas.width, Math.ceil(Math.max(...corners.map(point => point.x))));
  const bottom = Math.min(ctx.canvas.height, Math.ceil(Math.max(...corners.map(point => point.y))));
  if (right <= left || bottom <= top) return;
  const cacheKey = noiseCompositeKey(ctx, object, project, left, top, right - left, bottom - top);
  if (applyCachedNoiseComposite(ctx, cacheKey, left, top)) return;

  diagnosticCount("noiseCoverageCanvasesCreated");
  const mask = document.createElement("canvas");
  mask.width = right - left;
  mask.height = bottom - top;
  const maskContext = mask.getContext("2d", { willReadFrequently: true });
  if (!maskContext) throw new Error("O navegador não conseguiu criar a máscara alfa do caminho.");
  measurePhase("rasterizeNoiseCoverage", () => {
    maskContext.setTransform(transform.a, transform.b, transform.c, transform.d,
      transform.e - left, transform.f - top);
    maskContext.lineCap = "round";
    maskContext.lineJoin = "round";
    const textureAsset = assetById(project, assets, object.fillAssetId);
    maskContext.fillStyle = textureAsset
      ? getAssetPattern(maskContext, textureAsset, object)
      : object.texture ? getPattern(maskContext, object.texture, object) : object.color;
    maskContext.strokeStyle = maskContext.fillStyle;
    maskContext.lineWidth = width;
    drawPath(maskContext);
    if (closed) maskContext.fill();
    else maskContext.stroke();
  });

  const noiseSample = measurePhase("prepareNoisePatternSample", () =>
    noiseCanvasFor(object, mask.width, mask.height, transform, left, top,
      { x: minX, y: minY, w: maxX - minX, h: maxY - minY }));
  if (noiseSample.ready) {
    const imageData = measurePhase("applyNoiseVariation", () =>
      applyNoiseVariation(ctx, left, top, mask, noiseSample.canvas, intensity, object.noiseColor));
    rememberNoiseComposite(cacheKey, imageData);
  }
  mask.width = 1;
  mask.height = 1;
  noiseSample.canvas.width = 1;
  noiseSample.canvas.height = 1;
}

function imageForAsset(asset) {
  let image = loadedImages.get(asset.id);
  if (image?.src !== asset.dataUrl) {
    diagnosticCount("decodedImageCacheMisses");
    if (image) releaseDecodedImage(asset.id);
    image = new Image();
    image.onload = () => {
      if (loadedImages.get(asset.id) !== image) return;
      enforceDecodedImageCacheBudget(asset.id);
      invalidateTerrainTilesByAsset(asset.id);
      clearNoiseCompositeCache();
      invalidateCanvas();
    };
    image.onerror = () => diagnosticCount("assetImageDecodeFailures");
    image.src = asset.dataUrl;
    loadedImages.set(asset.id, image);
  } else {
    diagnosticCount("decodedImageCacheHits");
    touchDecodedImage(asset.id, image);
  }
  return image;
}

function waitForImageLoad(image) {
  if (image.complete) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      image.removeEventListener("load", handleLoad);
      image.removeEventListener("error", handleError);
    };
    const handleLoad = () => { cleanup(); resolve(); };
    const handleError = () => { cleanup(); reject(new Error("O navegador não conseguiu carregar a imagem.")); };
    image.addEventListener("load", handleLoad, { once: true });
    image.addEventListener("error", handleError, { once: true });
    if (image.complete) handleLoad();
  });
}

function assetById(project, assets, assetId) {
  diagnosticCount("assetLookups");
  const indexed = activeRenderScene?.project === project ? activeRenderScene.assetsById : null;
  if (indexed) return indexed.get(assetId);
  for (const asset of assets) {
    diagnosticCount("assetLookupEntriesScanned");
    if (asset.id === assetId) return asset;
  }
  return undefined;
}

export function alphaOcclusionSegments(source, maximumSize = 256, maximumSegments = 8192) {
    const sourceWidth = Math.round(source.naturalWidth || source.width);
    const sourceHeight = Math.round(source.naturalHeight || source.height);
    if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth < 1 || sourceHeight < 1) return null;
    const width = Math.max(1, Math.min(maximumSize, sourceWidth));
    const height = Math.max(1, Math.min(maximumSize, sourceHeight));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("O navegador não conseguiu analisar a transparência do asset.");
    context.drawImage(source, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    const occupied = new Uint8Array(width * height);
    let hasTransparency = false;
    let hasVisiblePixels = false;
    for (let index = 0; index < occupied.length; index++) {
      const alpha = pixels[index * 4 + 3];
      if (alpha < 250) hasTransparency = true;
      if (alpha > 24) {
        occupied[index] = 1;
        hasVisiblePixels = true;
      }
    }
    if (!hasTransparency) return null;
    if (!hasVisiblePixels) return [];
    const segments = [];
    const addSegment = segment => {
      if (segments.length >= maximumSegments) return false;
      segments.push(segment);
      return true;
    };
    for (let y = 0; y < height; y++) {
      for (const adjacentY of [y - 1, y + 1]) {
        let x = 0;
        while (x < width) {
          const isEdge = column => Boolean(occupied[y * width + column]) &&
            (adjacentY < 0 || adjacentY >= height || !occupied[adjacentY * width + column]);
          if (!isEdge(x)) { x++; continue; }
          const start = x++;
          while (x < width && isEdge(x)) x++;
          const edgeY = adjacentY < y ? y / height : (y + 1) / height;
          if (!addSegment([
            { x: start / width, y: edgeY },
            { x: x / width, y: edgeY }
          ])) return null;
        }
      }
    }
    for (let x = 0; x < width; x++) {
      for (const adjacentX of [x - 1, x + 1]) {
        let y = 0;
        while (y < height) {
          const isEdge = row => Boolean(occupied[row * width + x]) &&
            (adjacentX < 0 || adjacentX >= width || !occupied[row * width + adjacentX]);
          if (!isEdge(y)) { y++; continue; }
          const start = y++;
          while (y < height && isEdge(y)) y++;
          const edgeX = adjacentX < x ? x / width : (x + 1) / width;
          if (!addSegment([
            { x: edgeX, y: start / height },
            { x: edgeX, y: y / height }
          ])) return null;
        }
      }
    }
    return segments;
  }

function cachedAlphaOcclusion(asset) {
  const cached = alphaOcclusionCache.get(asset.id);
  if (cached?.dataUrl === asset.dataUrl) return cached.segments;
  diagnosticCount("alphaOcclusionCacheMisses");
  const image = imageForAsset(asset);
  if (!image?.complete || !image.naturalWidth) return null;
  let segments;
  try {
    segments = alphaOcclusionSegments(image);
  } catch (error) {
    console.warn(`Não foi possível analisar o contorno alfa de "${asset.name}"; usando o retângulo delimitador.`, error);
    segments = null;
  }
  if (segments === null) diagnosticCount("alphaOcclusionBoundsFallbacks");
  else diagnosticCount("alphaOcclusionSegmentsBuilt", segments.length);
  alphaOcclusionCache.set(asset.id, { dataUrl: asset.dataUrl, segments });
  if (alphaOcclusionCache.size > 128) alphaOcclusionCache.delete(alphaOcclusionCache.keys().next().value);
  return segments;
}

function strokePath(ctx, points) {
  if (points.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
}

function worldPoint(object, normalized) {
  return { x: normalized.x * object.w, y: normalized.y * object.h };
}

function organicBrushPoints(object, points) {
  const roughness = Math.max(0, Math.min(1, object.roughness ?? 0));
  if (object.brushMode !== "organic" || roughness === 0 || points.length < 3) return points;
  const seed = object.seed ?? 1;
  const amplitude = Math.max(0, (object.brushSize ?? object.strokeWidth ?? 8) * roughness * 0.22);
  const noise = value => {
    const base = Math.floor(value);
    const fraction = value - base;
    const sample = index => {
      let result = (seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0;
      result ^= result << 13;
      result ^= result >>> 17;
      result ^= result << 5;
      return (result >>> 0) / 0xffffffff * 2 - 1;
    };
    const blend = fraction * fraction * (3 - 2 * fraction);
    return sample(base) * (1 - blend) + sample(base + 1) * blend;
  };
  return points.map((point, index) => {
    const previous = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 1)];
    const dx = next.x - previous.x;
    const dy = next.y - previous.y;
    const length = Math.hypot(dx, dy) || 1;
    const offset = noise(index / 5) * amplitude;
    return { x: point.x - dy / length * offset, y: point.y + dx / length * offset };
  });
}

function drawOrganicBrushContour(ctx, object, points, style) {
  const width = object.brushSize ?? 8;
  const roughness = Math.max(0, Math.min(1, object.roughness ?? 0));
  const spacing = Math.max(2, width * 0.18);
  const samples = [];
  let distance = 0;
  for (let segment = 1; segment < points.length; segment++) {
    const start = points[segment - 1];
    const end = points[segment];
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (!length) continue;
    const steps = Math.max(1, Math.ceil(length / spacing));
    for (let step = segment === 1 ? 0 : 1; step <= steps; step++) {
      const ratio = step / steps;
      samples.push({
        x: start.x + (end.x - start.x) * ratio,
        y: start.y + (end.y - start.y) * ratio,
        distance: distance + length * ratio
      });
    }
    distance += length;
  }
  if (samples.length < 2) return false;
  const seed = object.seed ?? 1;
  const noiseAt = position => {
    const index = Math.floor(position);
    const fraction = position - index;
    const noise = step => {
      const value = Math.sin((seed + 1) * 12.9898 + step * 78.233) * 43758.5453;
      return (value - Math.floor(value)) * 2 - 1;
    };
    const blend = fraction * fraction * (3 - 2 * fraction);
    return noise(index) * (1 - blend) + noise(index + 1) * blend;
  };
  const left = [];
  const right = [];
  samples.forEach((point, index) => {
    const previous = samples[Math.max(0, index - 1)];
    const next = samples[Math.min(samples.length - 1, index + 1)];
    const length = Math.hypot(next.x - previous.x, next.y - previous.y) || 1;
    const amplitude = width * roughness * 0.32;
    const jitter = noiseAt(point.distance / Math.max(2, width * 0.42)) * amplitude;
    const radius = Math.max(width * 0.22, width / 2 + jitter);
    const normalX = -(next.y - previous.y) / length;
    const normalY = (next.x - previous.x) / length;
    left.push({ x: point.x + normalX * radius, y: point.y + normalY * radius });
    right.push({ x: point.x - normalX * radius, y: point.y - normalY * radius });
  });
  ctx.fillStyle = style;
  ctx.beginPath();
  ctx.moveTo(left[0].x, left[0].y);
  for (const point of left.slice(1)) ctx.lineTo(point.x, point.y);
  for (const point of right.reverse()) ctx.lineTo(point.x, point.y);
  ctx.closePath();
  ctx.fill();
  for (const point of [samples[0], samples.at(-1)]) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, width / 2, 0, Math.PI * 2);
    ctx.fill();
  }
  return true;
}

function drawBrushMarks(ctx, object, points, preset) {
  if (!["rough-chalk", "granular", "scattered"].includes(preset) || !points.length) return;
  if (points.length === 1) {
    if (preset !== "scattered") return;
    ctx.save();
    ctx.fillStyle = object.color ?? "#e6d9b6";
    const seed = object.seed ?? 1;
    let state = seed >>> 0;
    const random = () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 0x100000000;
    };
    const width = object.brushSize ?? object.strokeWidth ?? 8;
    for (let index = 0; index < 8; index++) {
      const angle = random() * Math.PI * 2;
      const distance = random() * width * 0.4;
      ctx.globalAlpha = 0.25 + random() * 0.55;
      ctx.beginPath();
      ctx.arc(points[0].x + Math.cos(angle) * distance, points[0].y + Math.sin(angle) * distance,
        0.9 + random() * width * 0.06, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }
  const segments = [];
  let length = 0;
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1];
    const end = points[index];
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    if (!distance) continue;
    segments.push({ start, end, distance, startDistance: length });
    length += distance;
  }
  if (!length) return;
  const width = object.brushSize ?? object.strokeWidth ?? 8;
  const spacing = preset === "granular" ? Math.max(2, width * 0.16) :
    preset === "scattered" ? Math.max(5, width * 0.55) : Math.max(3, width * 0.11);
  const count = Math.min(preset === "scattered" ? 900 : 2500, Math.ceil(length / spacing));
  let state = (object.seed ?? 1) ^ [...preset].reduce((sum, character) => sum + character.charCodeAt(0), 0);
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
  const marks = Array.from({ length: count }, () => ({
    distance: random() * length,
    lateralSeed: random(),
    radiusSeed: random(),
    opacitySeed: random()
  })).sort((a, b) => a.distance - b.distance);
  ctx.save();
  const terrainTint = colorRgb(object.terrainColor);
  ctx.fillStyle = terrainTint
    ? scaleColor(terrainTint, preset === "rough-chalk" ? 0.62 : 0.9)
    : preset === "rough-chalk" ? "#171714"
      : preset === "scattered" ? (object.color ?? "#e6d9b6") : "#e6d9b6";
  let segmentIndex = 0;
  for (const mark of marks) {
    while (segmentIndex < segments.length - 1 &&
        mark.distance > segments[segmentIndex].startDistance + segments[segmentIndex].distance) segmentIndex++;
    const distanceAlong = mark.distance;
    const segment = segments[segmentIndex];
    const ratio = Math.max(0, Math.min(1, (distanceAlong - segment.startDistance) / segment.distance));
    const dx = (segment.end.x - segment.start.x) / segment.distance;
    const dy = (segment.end.y - segment.start.y) / segment.distance;
    const lateral = (mark.lateralSeed * 2 - 1) * width * (preset === "scattered" ? 0.8 : 0.42);
    const x = segment.start.x + (segment.end.x - segment.start.x) * ratio - dy * lateral;
    const y = segment.start.y + (segment.end.y - segment.start.y) * ratio + dx * lateral;
    const radius = preset === "scattered" ? 0.9 + mark.radiusSeed * width * 0.06 :
      0.35 + mark.radiusSeed * width * 0.025;
    const opacity = preset === "rough-chalk" ? 0.16 : preset === "granular" ? 0.24 :
      preset === "scattered" ? 0.68 : 0.5;
    ctx.globalAlpha = opacity * (0.45 + mark.opacitySeed * 0.55);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function wallLocalPoint(wall, point) {
  const angle = -wall.rotation * Math.PI / 180;
  const center = { x: wall.x + wall.w / 2, y: wall.y + wall.h / 2 };
  return {
    x: center.x + (point.x - center.x) * Math.cos(angle) -
      (point.y - center.y) * Math.sin(angle) - wall.x,
    y: center.y + (point.x - center.x) * Math.sin(angle) +
      (point.y - center.y) * Math.cos(angle) - wall.y
  };
}

function wallMaterialPattern(ctx, object, asset) {
  const image = asset ? imageForAsset(asset) : null;
  if (asset && (!image?.complete || !image.naturalWidth)) return null;
  const tile = !image && object.texture ? makeTile(object.texture) : null;
  if (!image && !tile) return null;
  const source = image ? prepareRepeatableTexture(image) : null;
  const pattern = image
    ? measurePhase("canvasPatternCreate", () => ctx.createPattern(source, "repeat"))
    : cachedProceduralPattern(ctx, tile, {}, 1);
  if (image && pattern) diagnosticCount("assetCanvasPatternsCreated");
  return pattern ? { pattern, scale: (image ? 1 : 0.45) * (object.textureScale ?? 1) } : null;
}

function textureTriangleTransform(source, target) {
  const first = source[0];
  const second = source[1];
  const third = source[2];
  const deltaU1 = second.x - first.x;
  const deltaV1 = second.y - first.y;
  const deltaU2 = third.x - first.x;
  const deltaV2 = third.y - first.y;
  const determinant = deltaU1 * deltaV2 - deltaU2 * deltaV1;
  if (Math.abs(determinant) < 1e-8) return null;
  const deltaX1 = target[1].x - target[0].x;
  const deltaY1 = target[1].y - target[0].y;
  const deltaX2 = target[2].x - target[0].x;
  const deltaY2 = target[2].y - target[0].y;
  const a = (deltaX1 * deltaV2 - deltaX2 * deltaV1) / determinant;
  const c = (deltaX2 * deltaU1 - deltaX1 * deltaU2) / determinant;
  const b = (deltaY1 * deltaV2 - deltaY2 * deltaV1) / determinant;
  const d = (deltaY2 * deltaU1 - deltaY1 * deltaU2) / determinant;
  return {
    a, b, c, d,
    e: target[0].x - a * first.x - c * first.y,
    f: target[0].y - b * first.x - d * first.y
  };
}

function multiplyTransforms(parent, child) {
  return {
    a: parent.a * child.a + parent.c * child.b,
    b: parent.b * child.a + parent.d * child.b,
    c: parent.a * child.c + parent.c * child.d,
    d: parent.b * child.c + parent.d * child.d,
    e: parent.a * child.e + parent.c * child.f + parent.e,
    f: parent.b * child.e + parent.d * child.f + parent.f
  };
}

function transformPoint(transform, point) {
  return {
    x: transform.a * point.x + transform.c * point.y + transform.e,
    y: transform.b * point.x + transform.d * point.y + transform.f
  };
}

function inverseTransform(transform) {
  const determinant = transform.a * transform.d - transform.b * transform.c;
  if (Math.abs(determinant) < 1e-8) return null;
  const a = transform.d / determinant;
  const b = -transform.b / determinant;
  const c = -transform.c / determinant;
  const d = transform.a / determinant;
  return {
    a, b, c, d,
    e: -(a * transform.e + c * transform.f),
    f: -(b * transform.e + d * transform.f)
  };
}

function expandTriangle(points, amount) {
  const area = (points[1].x - points[0].x) * (points[2].y - points[0].y) -
    (points[1].y - points[0].y) * (points[2].x - points[0].x);
  if (Math.abs(area) < 1e-8) return points;
  const orientation = area > 0 ? 1 : -1;
  const edges = points.map((start, index) => {
    const end = points[(index + 1) % points.length];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    return {
      start: {
        x: start.x + orientation * dy / length * amount,
        y: start.y - orientation * dx / length * amount
      },
      direction: { x: dx, y: dy },
      normal: { x: orientation * dy / length, y: -orientation * dx / length }
    };
  });
  return points.map((point, index) => {
    const previous = edges[(index + edges.length - 1) % edges.length];
    const next = edges[index];
    const cross = previous.direction.x * next.direction.y -
      previous.direction.y * next.direction.x;
    if (Math.abs(cross) < 1e-8) return {
      x: point.x + (previous.normal.x + next.normal.x) * amount / 2,
      y: point.y + (previous.normal.y + next.normal.y) * amount / 2
    };
    const delta = {
      x: next.start.x - previous.start.x,
      y: next.start.y - previous.start.y
    };
    const distance = (delta.x * next.direction.y - delta.y * next.direction.x) / cross;
    const intersection = {
      x: previous.start.x + previous.direction.x * distance,
      y: previous.start.y + previous.direction.y * distance
    };
    const offset = Math.hypot(intersection.x - point.x, intersection.y - point.y);
    if (offset > amount * 4) {
      const normal = {
        x: previous.normal.x + next.normal.x,
        y: previous.normal.y + next.normal.y
      };
      const normalLength = Math.hypot(normal.x, normal.y) || 1;
      return {
        x: point.x + normal.x / normalLength * amount * 4,
        y: point.y + normal.y / normalLength * amount * 4
      };
    }
    return intersection;
  });
}

function fillWallMaterialTriangle(ctx, pattern, source, target, baseTransform) {
  const textureTransform = textureTriangleTransform(source, target);
  if (!textureTransform) return;
  const transform = multiplyTransforms(baseTransform, textureTransform);
  const inverse = inverseTransform(transform);
  if (!inverse) return;
  const expanded = expandTriangle(target.map(point => transformPoint(baseTransform, point)), 0.75)
    .map(point => transformPoint(inverse, point));
  const left = Math.min(...expanded.map(point => point.x));
  const top = Math.min(...expanded.map(point => point.y));
  const right = Math.max(...expanded.map(point => point.x));
  const bottom = Math.max(...expanded.map(point => point.y));
  ctx.save();
  try {
    ctx.setTransform(transform.a, transform.b, transform.c, transform.d,
      transform.e, transform.f);
    ctx.beginPath();
    ctx.moveTo(expanded[0].x, expanded[0].y);
    ctx.lineTo(expanded[1].x, expanded[1].y);
    ctx.lineTo(expanded[2].x, expanded[2].y);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = pattern;
    ctx.fillRect(left, top, right - left, bottom - top);
  } finally {
    ctx.restore();
  }
}

function fillWallMaterialMesh(ctx, mesh, object, asset, width) {
  if (!mesh.length) return;
  let material;
  ctx.save();
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    material = wallMaterialPattern(ctx, object, asset);
  } finally {
    ctx.restore();
  }
  if (!material) return;
  const baseTransform = ctx.getTransform();
  const offsetX = object.textureOffsetX ?? 0;
  const offsetY = object.textureOffsetY ?? 0;
  const angle = (object.textureRotation ?? 0) * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  for (const quad of mesh) {
    const textureCoordinates = quad.textureCoordinates.map(coordinate => {
      const u = (coordinate.distance + offsetX) / material.scale;
      const v = (width / 2 + coordinate.lateral + offsetY) / material.scale;
      return { x: u * cosine - v * sine, y: u * sine + v * cosine };
    });
    for (const triangle of [[0, 1, 2], [0, 2, 3]]) {
      fillWallMaterialTriangle(ctx, material.pattern,
        triangle.map(index => textureCoordinates[index]),
        triangle.map(index => quad.points[index]), baseTransform);
    }
  }
}

function drawWallMaterialSurface(ctx, object, centerline, segments, asset, width, closed, hasOpening) {
  const transform = ctx.getTransform();
  const scale = Math.max(Math.hypot(transform.a, transform.b), Math.hypot(transform.c, transform.d));
  const bleed = width * scale / 2 + 3;
  const points = centerline.map(point => ({
    x: transform.a * point.x + transform.c * point.y + transform.e,
    y: transform.b * point.x + transform.d * point.y + transform.f
  }));
  const left = Math.max(0, Math.floor(Math.min(...points.map(point => point.x)) - bleed));
  const top = Math.max(0, Math.floor(Math.min(...points.map(point => point.y)) - bleed));
  const right = Math.min(ctx.canvas.width, Math.ceil(Math.max(...points.map(point => point.x)) + bleed));
  const bottom = Math.min(ctx.canvas.height, Math.ceil(Math.max(...points.map(point => point.y)) + bleed));
  if (right <= left || bottom <= top) return;

  const surface = document.createElement("canvas");
  surface.width = right - left;
  surface.height = bottom - top;
  const surfaceContext = surface.getContext("2d");
  if (!surfaceContext) {
    surface.width = 1;
    surface.height = 1;
    throw new Error("O navegador não conseguiu criar a superfície temporária do material da parede.");
  }
  const textureSurface = document.createElement("canvas");
  textureSurface.width = right - left;
  textureSurface.height = bottom - top;
  const textureContext = textureSurface.getContext("2d");
  if (!textureContext) {
    surface.width = 1;
    surface.height = 1;
    textureSurface.width = 1;
    textureSurface.height = 1;
    throw new Error("O navegador não conseguiu criar a malha temporária do material da parede.");
  }
  try {
    surfaceContext.setTransform(transform.a, transform.b, transform.c, transform.d,
      transform.e - left, transform.f - top);
    surfaceContext.globalAlpha = 1;
    surfaceContext.strokeStyle = object.color ?? "#bfc3bb";
    surfaceContext.lineWidth = width;
    surfaceContext.lineCap = "round";
    surfaceContext.lineJoin = "round";
    surfaceContext.beginPath();
    if (hasOpening) {
      for (const segment of segments) {
        surfaceContext.moveTo(segment.a.x, segment.a.y);
        surfaceContext.lineTo(segment.b.x, segment.b.y);
      }
    } else {
      surfaceContext.moveTo(centerline[0].x, centerline[0].y);
      for (const point of centerline.slice(1)) surfaceContext.lineTo(point.x, point.y);
      if (closed) surfaceContext.closePath();
    }
    surfaceContext.stroke();

    surfaceContext.globalCompositeOperation = "source-atop";
    const mesh = hasOpening
      ? segments.flatMap(segment => wallTextureQuads(
        [segment.a, segment.b], width, false, width / 2
      ).quads.map(quad => ({
        ...quad,
        startDistance: quad.startDistance + (segment.startDistance ?? 0),
        textureCoordinates: quad.textureCoordinates.map(coordinate => ({
          ...coordinate,
          distance: coordinate.distance + (segment.startDistance ?? 0)
        }))
      })))
      : wallTextureQuads(centerline, width, closed, width / 2).quads;
    textureContext.setTransform(transform.a, transform.b, transform.c, transform.d,
      transform.e - left, transform.f - top);
    fillWallMaterialMesh(textureContext, mesh, object, asset, width);
    surfaceContext.globalCompositeOperation = "source-atop";
    surfaceContext.setTransform(1, 0, 0, 1, 0, 0);
    surfaceContext.drawImage(textureSurface, 0, 0);
    surfaceContext.globalCompositeOperation = "source-over";
    ctx.save();
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(surface, left, top);
    } finally {
      ctx.restore();
    }
  } finally {
    surface.width = 1;
    surface.height = 1;
    textureSurface.width = 1;
    textureSurface.height = 1;
  }
}

function drawWall(ctx, project, assets, object) {
  const width = object.thickness ?? 8;
  const closed = Boolean(object.wallClosed);
  const tolerance = Math.max(0.2, 0.5 / Math.max(1, Math.hypot(ctx.getTransform().a, ctx.getTransform().b)));
  const worldCenterline = measurePhase("wallCurveFlatten", () =>
    flattenWallPath(objectWorldPoints(object), object.wallMode ?? "line", closed, tolerance));
  diagnosticCount("wallGeometryBuilds");
  diagnosticCount("wallCurveSamples", worldCenterline.length);
  const centerline = worldCenterline.map(point => wallLocalPoint(object, point));
  if (centerline.length < 2) return;
  const openings = wallOpenings(project);
  const worldSegments = measurePhase("wallOpeningGeometry", () =>
    wallSegments(project, object, worldCenterline, openings));
  const totalLength = worldCenterline.slice(1).reduce((sum, point, index) =>
    sum + Math.hypot(point.x - worldCenterline[index].x, point.y - worldCenterline[index].y), 0);
  const visibleLength = worldSegments.reduce((sum, segment) =>
    sum + Math.hypot(segment.b.x - segment.a.x, segment.b.y - segment.a.y), 0);
  const hasOpening = Math.abs(totalLength - visibleLength) > 0.5;
  const segments = worldSegments.map(segment => ({
    a: wallLocalPoint(object, segment.a), b: wallLocalPoint(object, segment.b),
    startDistance: segment.startDistance
  }));
  const asset = assetById(project, assets, object.fillAssetId);
  if (asset || object.texture) {
    drawWallMaterialSurface(ctx, object, centerline, segments, asset, width, closed, hasOpening);
    diagnosticCount("wallMaterialSegments", segments.length);
    return;
  }

  ctx.fillStyle = object.color ?? "#bfc3bb";
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (hasOpening) {
    for (const segment of segments) {
      ctx.beginPath();
      ctx.moveTo(segment.a.x, segment.a.y);
      ctx.lineTo(segment.b.x, segment.b.y);
      ctx.stroke();
    }
  } else {
    ctx.beginPath();
    ctx.moveTo(centerline[0].x, centerline[0].y);
    for (const point of centerline.slice(1)) ctx.lineTo(point.x, point.y);
    if (closed) ctx.closePath();
    ctx.stroke();
  }
}

function tileIntersectsCanvas(ctx, tile) {
  if (typeof ctx.getTransform !== "function") return true;
  const transform = ctx.getTransform();
  const points = [
    [tile.x, tile.y], [tile.x + 512, tile.y],
    [tile.x + 512, tile.y + 512], [tile.x, tile.y + 512]
  ].map(([x, y]) => ({
    x: transform.a * x + transform.c * y + transform.e,
    y: transform.b * x + transform.d * y + transform.f
  }));
  const left = Math.min(...points.map(point => point.x));
  const top = Math.min(...points.map(point => point.y));
  const right = Math.max(...points.map(point => point.x));
  const bottom = Math.max(...points.map(point => point.y));
  return left < ctx.canvas.width && right > 0 && top < ctx.canvas.height && bottom > 0;
}

function drawObject(ctx, object, project, assets, layer, deferNoise = false) {
  diagnosticCount("objectsDrawn");
  if (!layer.visible || object.opacity <= 0) return;
  if (object.type === "light" || object.type === "lightRegion") return;
  const noiseBaseStartedAt = rendererDiagnostics.enabled && !deferNoise &&
    object.noisePatternId && object.noiseIntensity > 0
    ? performance.now() : null;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, object.opacity * layer.opacity));
  ctx.translate(object.x + object.w / 2, object.y + object.h / 2);
  ctx.rotate(object.rotation * Math.PI / 180);
  ctx.translate(-object.w / 2, -object.h / 2);
  if (object.mirrorX && (object.type === "image" || object.type === "text")) {
    ctx.translate(object.w, 0);
    ctx.scale(-1, 1);
  }
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = object.color ?? "#dcaa70";
  ctx.fillStyle = object.color ?? "#dcaa70";
  ctx.lineWidth = object.strokeWidth ?? 4;
  const points = object.points.map(point => ({
    ...worldPoint(object, point),
    ...(point.controlIn ? { controlIn: worldPoint(object, point.controlIn) } : {}),
    ...(point.controlOut ? { controlOut: worldPoint(object, point.controlOut) } : {})
  }));

  if (object.type === "text") {
    const size = object.fontSize ?? 32;
    ctx.font = `${object.italic ? "italic " : ""}${object.bold ? "700 " : ""}${size}px "${object.fontFamily ?? "sans-serif"}"`;
    ctx.fillStyle = object.color ?? "#ffffff";
    ctx.textAlign = object.textAlign ?? "left";
    ctx.textBaseline = object.textBaseline ?? "top";
    const lines = [];
    for (const rawLine of String(object.text ?? "").split("\n")) {
      if (!object.wrap) { lines.push(rawLine); continue; }
      let line = "";
      for (const word of rawLine.split(/\s+/)) {
        const candidate = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(candidate).width > object.w) {
          lines.push(line);
          line = word;
        } else line = candidate;
      }
      lines.push(line);
    }
    const lineHeight = size * (object.lineHeight ?? 1.2);
    const textX = object.textAlign === "center" ? object.w / 2 :
      object.textAlign === "right" ? object.w : 0;
    for (let index = 0; index < lines.length; index++) {
      const y = object.textBaseline === "middle"
        ? (object.h - lines.length * lineHeight) / 2 + index * lineHeight
        : object.textBaseline === "bottom"
          ? object.h - lines.length * lineHeight + index * lineHeight
          : index * lineHeight;
      if (object.wrap) ctx.fillText(lines[index], textX, y, object.w);
      else ctx.fillText(lines[index], textX, y);
    }
  } else if (object.type === "image") {
    const asset = assetById(project, assets, object.assetId);
    const image = asset && imageForAsset(asset);
    if (image?.complete && image.naturalWidth) {
      diagnosticCount("assetImageDrawCalls");
      diagnosticCount("assetImageSourcePixels", image.naturalWidth * image.naturalHeight);
      measurePhase("drawAssetImage", () => ctx.drawImage(image, 0, 0, object.w, object.h));
    }
  } else if (object.type === "draw" || object.type === "terrain") {
    ctx.lineWidth = object.type === "terrain" ? object.brushSize : object.strokeWidth;
    let terrainTextureAsset = null;
    if (object.type === "terrain") {
      terrainTextureAsset = assetById(project, assets, object.fillAssetId);
      ctx.strokeStyle = terrainTextureAsset ? getAssetPattern(ctx, terrainTextureAsset, object) :
        getPattern(ctx, object.texture, object, object.terrainColor);
      const softness = Math.max(0, Math.min(100, object.softness ?? 0));
      if (softness > 0) ctx.filter = `blur(${softness}px)`;
    }
    const preset = object.brushPreset ?? (object.brushMode === "organic" ? "organic" : "soft");
    const brushObject = preset === "broken-edge" && object.brushMode !== "organic"
      ? { ...object, brushMode: "organic", roughness: Math.max(0.22, object.roughness ?? 0) }
      : object;
    const brushPoints = object.type === "terrain"
      ? measurePhase("terrainBrushGeometry", () => organicBrushPoints(brushObject, points))
      : points;
    if (object.type === "terrain") diagnosticCount("terrainBrushPoints", brushPoints.length);
    const organicContour = object.type === "terrain" && preset === "organic" && brushPoints.length > 1
      ? drawOrganicBrushContour(ctx, object, points, ctx.strokeStyle) : false;
    if (preset !== "scattered" && !organicContour) strokePath(ctx, brushPoints);
    if (preset !== "scattered" && !organicContour && brushPoints.length === 1) {
      ctx.beginPath();
      ctx.arc(brushPoints[0].x, brushPoints[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fill();
    } else if (preset !== "scattered" && !organicContour && brushPoints.length > 1) ctx.stroke();
    ctx.filter = "none";
    if (object.type === "terrain") {
      measurePhase("terrainBrushRasterization", () => drawBrushMarks(ctx, object, brushPoints, preset));
    }
    if (!deferNoise && object.type === "terrain" && object.noisePatternId && preset !== "scattered") {
      overlayTerrainNoise(ctx, object, points, brushPoints, preset, terrainTextureAsset, noiseBaseStartedAt);
    }
  } else if (object.type === "path") {
    const rasterImages = [];
    const hasRaster = object.pathRaster?.version === 1 && object.pathRaster.tileSize === 512 &&
      Array.isArray(object.pathRaster.tiles) && object.pathRaster.tiles.length > 0;
    let rasterReady = hasRaster;
    if (hasRaster) {
      for (const tile of object.pathRaster.tiles) {
        if (!tileIntersectsCanvas(ctx, tile)) continue;
        const asset = {
          id: `path-raster:${object.id}:${tile.x},${tile.y}`,
          name: `Raster do caminho ${object.id}`,
          dataUrl: tile.dataUrl
        };
        lastRenderedAssetIds.add(asset.id);
        const image = imageForAsset(asset);
        if (image.complete && image.naturalWidth === 512 && image.naturalHeight === 512) rasterImages.push({ image, tile });
        else rasterReady = false;
      }
    }
    if (rasterReady) {
      for (const { image, tile } of rasterImages) {
        ctx.drawImage(image, tile.x, tile.y, 512, 512);
        diagnosticCount("pathRasterTilesDrawn");
      }
    } else {
      if (hasRaster) diagnosticCount("pathRasterFallbacks");
      const curves = measurePhase("pathCurveFlattening", () => smoothCurveSegments(points));
      diagnosticCount("pathCurveSegments", curves.length);
      if (curves.length) {
      const width = object.pathWidth;
      const styleWidth = object.edgeStyle === "outlined" ? 1.35 :
        object.edgeStyle === "soft" ? 1.1 : 1.16;
      const edgeIntensity = Math.max(0, Math.min(1, object.edgeIntensity ?? 1));
      const edgeWidth = Math.max(0, Math.min(2, object.edgeWidth ?? 1));
      const edgeOpacity = Math.max(0, Math.min(1, object.edgeOpacity ?? 0.8));
      const edgeNoise = Math.max(0, Math.min(1,
        object.edgeNoise ?? (object.edgeStyle === "worn" ? 0.25 : 0)));
      const edgeSoftness = Math.max(0, Math.min(100, object.edgeSoftness ??
        (object.edgeStyle === "soft" ? width * 0.035 : 0)));
      const edgeAlpha = edgeIntensity * edgeOpacity;
      const closedWater = object.pathKind === "river" && points.length >= 3 &&
        Math.hypot(points[0].x - points.at(-1).x, points[0].y - points.at(-1).y) <= width * 0.8;
      const pathStyle = (target = ctx) => {
        target.beginPath();
        target.moveTo(curves[0].start.x, curves[0].start.y);
        for (const curve of curves) {
          target.bezierCurveTo(curve.control1.x, curve.control1.y, curve.control2.x, curve.control2.y, curve.end.x, curve.end.y);
        }
        if (closedWater) target.closePath();
      };
      const textureAsset = assetById(project, assets, object.fillAssetId);
      const fillStyle = textureAsset ? getAssetPattern(ctx, textureAsset, object) :
        object.texture ? getPattern(ctx, object.texture, object) : object.color;
      const drawPathStroke = (style, lineWidth, alpha = 1) => {
        pathStyle();
        ctx.strokeStyle = style;
        ctx.lineWidth = lineWidth;
        const originalAlpha = ctx.globalAlpha;
        ctx.globalAlpha = originalAlpha * alpha;
        ctx.filter = edgeSoftness > 0 ? `blur(${edgeSoftness}px)` : "none";
        ctx.stroke();
        ctx.filter = "none";
        ctx.globalAlpha = originalAlpha;
      };
      const drawWornEdge = (color, scale) => {
        const seed = Number.isFinite(object.seed) ? object.seed : object.id.length;
        const lineWidth = width * scale * edgeWidth;
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        curves.forEach((curve, curveIndex) => {
          const estimate = Math.hypot(curve.control1.x - curve.start.x, curve.control1.y - curve.start.y) +
            Math.hypot(curve.control2.x - curve.control1.x, curve.control2.y - curve.control1.y) +
            Math.hypot(curve.end.x - curve.control2.x, curve.end.y - curve.control2.y);
          const steps = Math.max(2, Math.ceil(estimate / Math.max(2, lineWidth * 0.16)));
          let previous = null;
          for (let index = 0; index <= steps; index++) {
            const t = index / steps;
            const inverse = 1 - t;
            const x = inverse ** 3 * curve.start.x + 3 * inverse ** 2 * t * curve.control1.x +
              3 * inverse * t ** 2 * curve.control2.x + t ** 3 * curve.end.x;
            const y = inverse ** 3 * curve.start.y + 3 * inverse ** 2 * t * curve.control1.y +
              3 * inverse * t ** 2 * curve.control2.y + t ** 3 * curve.end.y;
            const hash = Math.sin((seed + 1) * 12.9898 + (curveIndex * steps + index) * 78.233) * 43758.5453;
            const variation = 1 + ((hash - Math.floor(hash)) * 2 - 1) * edgeNoise * 0.4;
            const current = { x, y, radius: lineWidth * 0.5 * variation };
            if (previous) {
              ctx.lineWidth = previous.radius + current.radius;
              ctx.beginPath();
              ctx.moveTo(previous.x, previous.y);
              ctx.lineTo(current.x, current.y);
              ctx.stroke();
            }
            ctx.beginPath();
            ctx.arc(x, y, current.radius, 0, Math.PI * 2);
            ctx.fill();
            previous = current;
          }
        });
      };
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (object.pathKind === "river") {
        if (edgeAlpha > 0 && (object.edgeStyle === "worn" || edgeNoise > 0)) {
          ctx.save();
          ctx.globalAlpha *= edgeAlpha;
          drawWornEdge("#304c58", styleWidth);
          ctx.restore();
        } else if (edgeAlpha > 0 && object.edgeStyle === "blended") {
          drawPathStroke("#52747a", width * 1.55 * edgeWidth, 0.12 * edgeAlpha);
          drawPathStroke("#52747a", width * 1.28 * edgeWidth, 0.22 * edgeAlpha);
          drawPathStroke("#304c58", width * 1.12 * edgeWidth, 0.72 * edgeAlpha);
        } else if (edgeAlpha > 0) {
          drawPathStroke("#304c58", width * styleWidth * edgeWidth, edgeAlpha);
        }
        pathStyle();
        if (closedWater) {
          ctx.fillStyle = fillStyle;
          ctx.fill();
        } else {
          ctx.strokeStyle = fillStyle;
          ctx.lineWidth = width;
          ctx.stroke();
        }
        if (!deferNoise) {
          overlayPathNoise(ctx, object,
            curves.flatMap(curve => [curve.start, curve.control1, curve.control2, curve.end]),
            pathStyle, width, closedWater, project, assets, noiseBaseStartedAt);
        }
      } else {
        if (edgeAlpha > 0 && (object.edgeStyle === "worn" || edgeNoise > 0)) {
          ctx.save();
          ctx.globalAlpha *= edgeAlpha;
          drawWornEdge("#4d3d2e", styleWidth);
          ctx.restore();
        } else if (edgeAlpha > 0 && object.edgeStyle === "blended") {
          drawPathStroke("#80705b", width * 1.5 * edgeWidth, 0.1 * edgeAlpha);
          drawPathStroke("#685744", width * 1.24 * edgeWidth, 0.2 * edgeAlpha);
          drawPathStroke("#4d3d2e", width * 1.08 * edgeWidth, 0.65 * edgeAlpha);
        } else if (edgeAlpha > 0) {
          drawPathStroke("#4d3d2e", width * styleWidth * edgeWidth, edgeAlpha);
        }
        pathStyle();
        ctx.strokeStyle = fillStyle;
        ctx.lineWidth = width;
        ctx.stroke();
        if (!deferNoise) {
          overlayPathNoise(ctx, object,
            curves.flatMap(curve => [curve.start, curve.control1, curve.control2, curve.end]),
            pathStyle, width, false, project, assets, noiseBaseStartedAt);
        }
      }
      if (object.pathKind !== "river") {
        ctx.save();
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha *= 0.16;
        pathStyle();
        ctx.strokeStyle = object.color ?? "#9b7650";
        ctx.lineWidth = width;
        ctx.stroke();
        ctx.restore();
      }
      }
    }
  } else if (object.type === "line" || object.type === "wall" || object.type === "door" || object.type === "window") {
    if (points.length > 1) {
      if (object.type === "wall") {
        drawWall(ctx, project, assets, object);
      } else if (object.type === "door") {
        ctx.strokeStyle = object.open ? "#8fc49a" : "#dcaa70";
        ctx.lineWidth = object.thickness ?? 5;
        strokePath(ctx, points);
        ctx.stroke();
      } else if (object.type === "window") {
        ctx.strokeStyle = object.open ? "#9bd5da" : "#9aaec2";
        ctx.lineWidth = object.thickness ?? 5;
        ctx.setLineDash(object.open ? [8, 5] : []);
        strokePath(ctx, points);
        ctx.stroke();
      } else {
        strokePath(ctx, points);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
  } else if (object.type === "polygon") {
    if (points.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
      ctx.closePath();
      const textureAsset = assetById(project, assets, object.fillAssetId);
      ctx.fillStyle = textureAsset ? getAssetPattern(ctx, textureAsset, object) :
        object.texture ? getPattern(ctx, object.texture) : object.color;
      ctx.fill();
      if (object.outline) { ctx.strokeStyle = object.outlineColor ?? object.color; ctx.lineWidth = object.strokeWidth ?? 3; ctx.stroke(); }
    }
  } else if (object.type === "background") {
    ctx.fillStyle = object.texture ? getPattern(ctx, object.texture) : object.color;
    ctx.fillRect(0, 0, object.w, object.h);
  }
  ctx.restore();
}

export function drawPathRasterSource(ctx, path, project, assets, layer) {
  drawObject(ctx, path, project, assets, layer);
}

export function renderMap(ctx, project, assets, options = {}) {
  const floorId = resolveRenderFloorId(project, options.floorId);
  diagnosticCount("renderMapCalls");
  if (lastNoiseCompositeProject !== project) {
    clearNoiseCompositeCache();
    lastNoiseCompositeProject = project;
  }
  const previousRenderBlockers = activeRenderBlockers;
  const previousRenderScene = activeRenderScene;
  const previousPatternCacheContext = activePatternCacheContext;
  const previousNoiseCompositeCacheEnabled = activeNoiseCompositeCacheEnabled;
  const previousNoiseCompositeLayerLimit = activeNoiseCompositeLayerLimit;
  const viewSignature = noiseCompositeViewSignature(ctx, project, options, floorId);
  const previousViewSignature = noiseCompositeViewSignatures.get(project);
  noiseCompositeViewSignatures.set(project, viewSignature);
  const previewObjects = Array.isArray(options.preview)
    ? options.preview : options.preview ? [options.preview] : [];
  const scopedPreviewObjects = previewObjects.filter(object =>
    floorId === null || project.layers.some(layer => layer.id === object.layerId &&
      (layer.floorId === null || layer.floorId === floorId)));
  const scopedLayerIds = new Set(project.layers.filter(layer =>
    floorId === null || layer.floorId === null || layer.floorId === floorId).map(layer => layer.id));
  const terrainPreviewUnderLighting = (options.includeLighting ?? project.lighting.enabled) ||
    project.lighting.dayNight?.enabled ||
    project.objects.some(object => object.type === "lightRegion" &&
      scopedLayerIds.has(object.layerId) && object.enabled !== false);
  const terrainPreviewLayers = scopedPreviewObjects.some(object => object.type === "terrain") &&
    terrainPreviewUnderLighting
    ? project.layers.filter(layer => (floorId === null || layer.floorId === null || layer.floorId === floorId) &&
      layer.visible &&
      scopedPreviewObjects.some(object => object.type === "terrain" && object.layerId === layer.id))
    : [];
  activeNoiseCompositeLayerLimit = terrainPreviewLayers.length
    ? Math.min(...terrainPreviewLayers.map(layer => layer.order))
    : null;
  activeNoiseCompositeCacheEnabled = options.editor !== false && !options.terrainErasePreview &&
    options.bypassNoiseCompositeCache !== true &&
    sameNoiseCompositeView(previousViewSignature, viewSignature);
  if (options.editor !== false && !options.terrainErasePreview && !activeNoiseCompositeCacheEnabled) {
    diagnosticCount("noiseCompositeCacheViewBypasses");
  }
  activeRenderBlockers = { project, segments: null };
  activePatternCacheContext = options.bypassProceduralPatternCache === true ? null : ctx;
  try {
    return measurePhase("renderMap", () => {
      activeRenderScene = measurePhase("prepareRenderScene", () => prepareRenderScene(project, assets, floorId));
      lastRenderedAssetIds = new Set(activeRenderScene.referencedAssetIds);
      activeMapImageIds = activeRenderScene.activeMapImageIds;
      diagnosticCount("objectsSubmittedToRenderer", activeRenderScene.objectCount);
      diagnosticCount("enabledLightsSubmitted", activeRenderScene.enabledLights);
      diagnosticCount("layersSubmitted", activeRenderScene.layers.length);
      return renderMapImpl(ctx, project, assets, { ...options, floorId, preview: scopedPreviewObjects });
    });
  } finally {
    activeRenderBlockers = previousRenderBlockers;
    activeRenderScene = previousRenderScene;
    activePatternCacheContext = previousPatternCacheContext;
    activeNoiseCompositeCacheEnabled = previousNoiseCompositeCacheEnabled;
    activeNoiseCompositeLayerLimit = previousNoiseCompositeLayerLimit;
  }
}

export function drawPanPreviewFrame(ctx, source, offsetX, offsetY, background = "#202720") {
  if (!ctx || !source || source === ctx.canvas || source.width <= 0 || source.height <= 0) {
    throw new Error("A prévia do pan requer uma tela-fonte válida e diferente do destino.");
  }
  ctx.save();
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.filter = "none";
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.drawImage(source, offsetX, offsetY);
  } finally {
    ctx.restore();
  }
  diagnosticCount("panPreviewFrames");
}

function lineSegments(object) {
  const points = objectWorldPoints(object);
  return points.slice(1).map((point, index) => ({ a: points[index], b: point }));
}

function wallSegments(project, wall,
  points = flattenWallPath(objectWorldPoints(wall), wall.wallMode ?? "line", wall.wallClosed),
  wallOpeningsForProject = wallOpenings(project)) {
  if (wallOpeningsForProject.length === 0) {
    let pathDistance = 0;
    return points.slice(1).flatMap((point, index) => {
      const a = points[index];
      const length = Math.hypot(point.x - a.x, point.y - a.y);
      if (length < 1e-6) return [];
      const segment = { a, b: point, startDistance: pathDistance };
      pathDistance += length;
      return [segment];
    });
  }
  let pathDistance = 0;
  const segments = [];
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1];
    const b = points[index];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) continue;
    const ux = dx / length;
    const uy = dy / length;
    const openings = [];
    for (const object of wallOpeningsForProject) {
      const [first, second] = objectWorldPoints(object);
      const openDx = second.x - first.x;
      const openDy = second.y - first.y;
      const openLength = Math.hypot(openDx, openDy);
      if (openLength < 1e-6 || Math.abs((openDx * ux + openDy * uy) / openLength) < 0.98) continue;
      const tolerance = Math.max(8, ((wall.thickness ?? 8) + (object.thickness ?? 5)) / 2);
      if (Math.abs((first.x - a.x) * uy - (first.y - a.y) * ux) > tolerance ||
          Math.abs((second.x - a.x) * uy - (second.y - a.y) * ux) > tolerance) continue;
      const start = Math.max(0, Math.min((first.x - a.x) * ux + (first.y - a.y) * uy,
        (second.x - a.x) * ux + (second.y - a.y) * uy));
      const end = Math.min(length, Math.max((first.x - a.x) * ux + (first.y - a.y) * uy,
        (second.x - a.x) * ux + (second.y - a.y) * uy));
      if (end > start) openings.push([start, end]);
    }
    openings.sort((left, right) => left[0] - right[0]);
    const merged = [];
    for (const interval of openings) {
      const previous = merged.at(-1);
      if (previous && interval[0] <= previous[1] + 0.5) previous[1] = Math.max(previous[1], interval[1]);
      else merged.push([...interval]);
    }
    let cursor = 0;
    for (const [start, end] of merged) {
      if (start > cursor + 0.5) {
        segments.push({
          a: { x: a.x + ux * cursor, y: a.y + uy * cursor },
          b: { x: a.x + ux * start, y: a.y + uy * start },
          startDistance: pathDistance + cursor
        });
      }
      cursor = Math.max(cursor, end);
    }
    if (length > cursor + 0.5) {
      segments.push({
        a: { x: a.x + ux * cursor, y: a.y + uy * cursor }, b,
        startDistance: pathDistance + cursor
      });
    }
    pathDistance += length;
  }
  return segments;
}

function thickSegments(segment, thickness) {
  const dx = segment.b.x - segment.a.x;
  const dy = segment.b.y - segment.a.y;
  const length = Math.hypot(dx, dy);
  const radius = Math.max(0, thickness / 2);
  if (length < 1e-6 || radius < 0.5) return [segment];
  const ux = dx / length;
  const uy = dy / length;
  const nx = -dy / length * radius;
  const ny = dx / length * radius;
  const start = { x: segment.a.x - ux * radius, y: segment.a.y - uy * radius };
  const end = { x: segment.b.x + ux * radius, y: segment.b.y + uy * radius };
  const points = [
    { x: start.x + nx, y: start.y + ny },
    { x: end.x + nx, y: end.y + ny },
    { x: end.x - nx, y: end.y - ny },
    { x: start.x - nx, y: start.y - ny }
  ];
  return points.map((point, index) => ({ a: point, b: points[(index + 1) % points.length] }));
}

function objectBlocksLight(object) {
  const defaultBlock = ["wall", "door", "window"].includes(object.type);
  return (object.blocksLight ?? defaultBlock) &&
    !(object.type === "window" && object.lightPasses) &&
    !(["door", "window"].includes(object.type) && object.open);
}

function blockingSegmentsForObject(project, object, assetsById, openings) {
  if (!objectBlocksLight(object)) return [];
  let segments;
  if (object.type === "wall") segments = wallSegments(project, object, undefined, openings);
  else if (object.type === "door" || object.type === "window") segments = lineSegments(object);
  else if (object.type === "image" && object.occlusionMode === "alpha") {
    const asset = assetsById.get(object.assetId);
    const alphaSegments = asset ? cachedAlphaOcclusion(asset) : null;
    if (alphaSegments === null) {
      const polygon = objectCorners(object);
      segments = polygon.map((point, index) => ({ a: point, b: polygon[(index + 1) % polygon.length] }));
    } else {
      segments = alphaSegments.map(([start, end]) => {
        const [a, b] = objectWorldPoints({ ...object, points: [start, end] });
        return { a, b };
      });
    }
  } else if (object.type === "image" || object.type === "polygon") {
    const polygon = object.occlusionMode === "polygon" && object.occlusionPoints?.length >= 3
      ? objectWorldPoints({ ...object, points: object.occlusionPoints })
      : object.type === "polygon" && object.occlusionMode === "polygon"
        ? objectWorldPoints(object) : objectCorners(object);
    segments = polygon.map((point, index) => ({ a: point, b: polygon[(index + 1) % polygon.length] }));
  } else {
    const points = objectWorldPoints(object);
    if (points.length === 1 && ["draw", "terrain"].includes(object.type)) {
      const radius = (object.type === "terrain" ? object.brushSize : object.strokeWidth) / 2;
      const ring = Array.from({ length: 12 }, (_, index) => ({
        x: points[0].x + Math.cos(index * Math.PI / 6) * radius,
        y: points[0].y + Math.sin(index * Math.PI / 6) * radius
      }));
      segments = ring.map((point, index) => ({ a: point, b: ring[(index + 1) % ring.length] }));
    } else segments = lineSegments(object);
  }
  const width = object.blockThickness ?? object.thickness ??
    (object.type === "terrain" ? object.brushSize : object.strokeWidth) ??
    (object.type === "wall" ? 8 : 5);
  const expansion = ["draw", "terrain"].includes(object.type) && objectWorldPoints(object).length === 1 ? 0 : width;
  return segments.flatMap(segment => thickSegments(segment, expansion));
}

function computeBlockingSegments(project, objects, openings) {
  return measurePhase("computeBlockingSegments", () => {
    const assetsById = activeRenderScene?.project === project
      ? activeRenderScene.projectAssetsById
      : new Map(project.assets.map(asset => [asset.id, asset]));
    const entries = new Map(objects.map(object => [object.id,
      blockingSegmentsForObject(project, object, assetsById, openings)]));
    diagnosticCount("blockingObjectsRebuilt", objects.length);
    diagnosticCount("blockingSegmentsBuilt",
      [...entries.values()].reduce((sum, segments) => sum + segments.length, 0));
    return entries;
  });
}

function blockingObjectSignature(object, asset) {
  const imageState = object.type === "image" && asset
    ? `${asset.id}:${asset.dataUrl.length}:${loadedImages.get(asset.id)?.complete &&
      loadedImages.get(asset.id)?.naturalWidth ? "decoded" : "pending"}`
    : null;
  return JSON.stringify([
    object.id, object.type, object.layerId, objectBlocksLight(object), object.open, object.lightPasses,
    object.x, object.y, object.w, object.h, object.rotation, object.thickness, object.blockThickness,
    object.brushSize, object.strokeWidth, object.wallMode, object.wallClosed,
    object.occlusionMode, object.assetId, object.points,
    object.occlusionPoints, object.wallConnection, imageState
  ]);
}

function pointsBounds(points) {
  if (!points.length) return null;
  return {
    left: Math.min(...points.map(point => point.x)),
    top: Math.min(...points.map(point => point.y)),
    right: Math.max(...points.map(point => point.x)),
    bottom: Math.max(...points.map(point => point.y))
  };
}

function wallGeometryBounds(wall) {
  return pointsBounds(flattenWallPath(
    objectWorldPoints(wall), wall.wallMode ?? "line", Boolean(wall.wallClosed), 1
  ));
}

function openingGeometryBounds(opening) {
  return pointsBounds(objectWorldPoints(opening));
}

function expandBounds(bounds, amount) {
  if (!bounds) return null;
  return {
    left: bounds.left - amount, top: bounds.top - amount,
    right: bounds.right + amount, bottom: bounds.bottom + amount
  };
}

function blockingGeometrySignature(project, objects, openings, cached) {
  return measurePhase("blockingGeometrySignature", () => {
    const assetsById = activeRenderScene?.project === project
      ? activeRenderScene.projectAssetsById
      : new Map(project.assets.map(asset => [asset.id, asset]));
    const objectSignatures = new Map(objects.map(object => {
      const signature = blockingObjectSignature(object, assetsById.get(object.assetId));
      const previous = cached?.objects.get(object.id);
      return [object.id, {
        signature,
        bounds: object.type === "wall"
          ? previous?.signature === signature ? previous.bounds : wallGeometryBounds(object)
          : null
      }];
    }));
    const openingSignatures = new Map(openings.map(opening => [opening.id, {
      signature: blockingObjectSignature(opening, null),
      bounds: openingGeometryBounds(opening),
      wallId: opening.wallConnection?.wallId,
      thickness: opening.thickness ?? 5
    }]));
    return { objectSignatures, openingSignatures };
  });
}

function segmentGeometryKey({ a, b }) {
  const forward = a.x < b.x || (a.x === b.x && a.y <= b.y);
  const first = forward ? a : b;
  const second = forward ? b : a;
  return `${first.x},${first.y}:${second.x},${second.y}`;
}

function segmentBounds({ a, b }) {
  return {
    left: Math.min(a.x, b.x), right: Math.max(a.x, b.x),
    top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y)
  };
}

function changedSegmentBounds(previous, current) {
  const remaining = new Map();
  for (const segment of previous) {
    const key = segmentGeometryKey(segment);
    const entry = remaining.get(key);
    if (entry) entry.count++;
    else remaining.set(key, { count: 1, segment });
  }
  const changed = [];
  for (const segment of current) {
    const entry = remaining.get(segmentGeometryKey(segment));
    if (entry?.count) entry.count--;
    else changed.push(segmentBounds(segment));
  }
  for (const entry of remaining.values()) {
    if (entry.count) changed.push(segmentBounds(entry.segment));
  }
  return changed;
}

function markLocalVisibilityDirty(project, changedBounds) {
  if (!changedBounds?.length) return;
  for (const cached of localVisibilityCache.values()) {
    if (cached.project !== project || cached.dirty) continue;
    const left = cached.origin.x - cached.radius;
    const right = cached.origin.x + cached.radius;
    const top = cached.origin.y - cached.radius;
    const bottom = cached.origin.y + cached.radius;
    if (changedBounds.some(bounds =>
      bounds.right >= left && bounds.left <= right &&
      bounds.bottom >= top && bounds.top <= bottom)) {
      cached.dirty = true;
    }
  }
}

function blockingSegmentsImpl(project) {
  const objects = objectsBlockingGeometry(project);
  const openings = wallOpenings(project);
  let cached = getBlockingSegmentCache(project);
  const { objectSignatures, openingSignatures } =
    blockingGeometrySignature(project, objects, openings, cached);
  const changedOpeningIds = new Set();
  for (const [id, opening] of openingSignatures) {
    if (cached?.openingSignatures.get(id)?.signature !== opening.signature) changedOpeningIds.add(id);
  }
  for (const id of cached?.openingSignatures.keys() ?? []) {
    if (!openingSignatures.has(id)) changedOpeningIds.add(id);
  }
  const affectedWallIds = new Set();
  if (changedOpeningIds.size && cached) {
    const currentWalls = new Map();
    for (const object of objects) {
      if (object.type !== "wall") continue;
      const previous = cached.objects.get(object.id);
      const signature = objectSignatures.get(object.id);
      currentWalls.set(object.id, {
        object,
        bounds: previous?.signature === signature.signature ? previous.bounds : signature.bounds
      });
    }
    const wallCandidates = new Map();
    for (const [id, entry] of cached.objects) {
      if (entry.type === "wall") wallCandidates.set(id, { object: entry.object, bounds: entry.bounds });
    }
    for (const [id, entry] of currentWalls) wallCandidates.set(id, entry);
    for (const id of changedOpeningIds) {
      const previous = cached.openingSignatures.get(id);
      const current = openingSignatures.get(id);
      if (previous?.wallId) affectedWallIds.add(previous.wallId);
      if (current?.wallId) affectedWallIds.add(current.wallId);
      for (const [wallId, wall] of wallCandidates) {
        const opening = current ?? previous;
        if (!wall.bounds || !opening?.bounds) continue;
        const tolerance = Math.max(8, ((wall.object.thickness ?? 8) + opening.thickness) / 2);
        if (boundsOverlap(expandBounds(wall.bounds, tolerance),
          expandBounds(opening.bounds, tolerance))) affectedWallIds.add(wallId);
      }
    }
  }

  const changedObjectIds = new Set();
  for (const [id, snapshot] of objectSignatures) {
    if (cached?.objects.get(id)?.signature !== snapshot.signature || affectedWallIds.has(id)) {
      changedObjectIds.add(id);
    }
  }
  for (const id of cached?.objects.keys() ?? []) {
    if (!objectSignatures.has(id)) changedObjectIds.add(id);
  }
  if (!cached || changedObjectIds.size || changedOpeningIds.size) {
    diagnosticCount("blockingSegmentCacheMisses");
    const previousSegments = cached?.segments;
    const entries = new Map();
    const changedObjects = objects.filter(object => changedObjectIds.has(object.id));
    const rebuilt = computeBlockingSegments(project, changedObjects, openings);
    for (const object of objects) {
      const snapshot = objectSignatures.get(object.id);
      const previous = cached?.objects.get(object.id);
      entries.set(object.id, {
        type: object.type,
        object,
        signature: snapshot.signature,
        bounds: snapshot.bounds ?? previous?.bounds,
        segments: rebuilt.has(object.id) ? rebuilt.get(object.id) : previous.segments
      });
    }
    const segments = [...entries.values()].flatMap(entry => entry.segments);
    if (previousSegments) {
      markLocalVisibilityDirty(project, changedSegmentBounds(previousSegments, segments));
    } else {
      for (const entry of localVisibilityCache.values()) {
        if (entry.project === project) entry.dirty = true;
      }
    }
    cached = { objects: entries, openingSignatures, segments };
    setBlockingSegmentCache(project, cached);
  } else {
    diagnosticCount("blockingSegmentCacheHits");
  }
  return cached.segments;
}

export function blockingSegments(project) {
  if (activeRenderBlockers?.project === project && activeRenderBlockers.segments) {
    diagnosticCount("renderLocalBlockingCacheHits");
    return activeRenderBlockers.segments;
  }
  const segments = measurePhase("blockingSegments", () => blockingSegmentsImpl(project));
  if (activeRenderBlockers?.project === project) activeRenderBlockers.segments = segments;
  return segments;
}

function relevantSegmentsImpl(origin, radius, segments) {
  const left = origin.x - radius;
  const right = origin.x + radius;
  const top = origin.y - radius;
  const bottom = origin.y + radius;
  const overlaps = ({ a, b }) => Math.max(a.x, b.x) >= left && Math.min(a.x, b.x) <= right &&
    Math.max(a.y, b.y) >= top && Math.min(a.y, b.y) <= bottom;
  if (segments.length < 256) {
    diagnosticCount("spatialCandidates", segments.length);
    return segments.filter(overlaps);
  }
  let index = segmentIndexes.get(segments);
  if (!index) {
    diagnosticCount("spatialIndexBuilds");
    index = createSegmentSpatialIndex(segments);
    segmentIndexes.set(segments, index);
    diagnosticCount("spatialIndexCells", index.cells.size);
    diagnosticCount("spatialIndexEntries", index.entryCount);
    diagnosticCount("spatialGlobalSegments", index.global.length);
  }
  const minX = Math.floor(left / index.cellSize);
  const maxX = Math.floor(right / index.cellSize);
  const minY = Math.floor(top / index.cellSize);
  const maxY = Math.floor(bottom / index.cellSize);
  if ((maxX - minX + 1) * (maxY - minY + 1) > 4096) {
    diagnosticCount("spatialFallbackScans");
    diagnosticCount("spatialCandidates", segments.length);
    return segments.filter(overlaps);
  }
  const candidates = new Set(index.global);
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      for (const segment of index.cells.get(`${x},${y}`) ?? []) candidates.add(segment);
    }
  }
  diagnosticCount("spatialCandidates", candidates.size);
  return [...candidates].map(segment => segments[segment]).filter(overlaps);
}

function relevantSegments(origin, radius, segments) {
  return measurePhase("relevantSegments", () => relevantSegmentsImpl(origin, radius, segments));
}

function snapshotSegmentGeometry(segments) {
  const signature = new Float64Array(segments.length * 4);
  let index = 0;
  for (const { a, b } of segments) {
    signature[index++] = a.x;
    signature[index++] = a.y;
    signature[index++] = b.x;
    signature[index++] = b.y;
  }
  return signature;
}

function sameSegmentGeometry(first, second) {
  if (first.length !== second.length) return false;
  for (let index = 0; index < first.length; index++) {
    if (first[index] !== second[index]) return false;
  }
  return true;
}

function projectCacheIdentity(project) {
  let id = projectCacheIds.get(project);
  if (!id) {
    id = nextProjectCacheId++;
    projectCacheIds.set(project, id);
  }
  const floorScope = activeRenderScene?.project === project
    ? activeRenderScene.floorId ?? "all"
    : "all";
  return `${id}:${floorScope}`;
}

function cachedVisibilityPolygonImpl(origin, radius, segments, project) {
  const segmentSetId = segmentSetIdentity(segments);
  const key = `${segmentSetId}:${origin.x}:${origin.y}:${radius}`;
  let polygon = visibilityCache.get(key);
  if (polygon) {
    diagnosticCount("visibilityCacheHits");
    visibilityCache.delete(key);
    visibilityCache.set(key, polygon);
    return polygon;
  }
  diagnosticCount("visibilityCacheMisses");
  const lightKey = `${projectCacheIdentity(project)}:${origin.x}:${origin.y}:${radius}`;
  const localCached = localVisibilityCache.get(lightKey);
  if (localCached && !localCached.dirty) {
    diagnosticCount("visibilityLocalCacheHits");
    localVisibilityCache.delete(lightKey);
    localVisibilityCache.set(lightKey, localCached);
    polygon = localCached.polygon;
    visibilityCache.set(key, polygon);
    if (visibilityCache.size > 128) visibilityCache.delete(visibilityCache.keys().next().value);
    return polygon;
  }
  const relevant = relevantSegments(origin, radius, segments);
  const signature = snapshotSegmentGeometry(relevant);
  if (localCached && sameSegmentGeometry(localCached.signature, signature)) {
    diagnosticCount("visibilityLocalCacheHits");
    localCached.dirty = false;
    localVisibilityCache.delete(lightKey);
    localVisibilityCache.set(lightKey, localCached);
    polygon = localCached.polygon;
    visibilityCache.set(key, polygon);
    if (visibilityCache.size > 128) visibilityCache.delete(visibilityCache.keys().next().value);
    return polygon;
  }
  diagnosticCount("visibilityLocalCacheMisses");
  const angularQuery = relevant.length >= 256
    ? createAngularSegmentQuery(relevant, origin)
    : null;
  if (relevant.length >= 256) diagnosticCount("angularIndexBuilds");
  if (angularQuery) {
    diagnosticCount("angularIndexEntries", angularQuery.entryCount);
    diagnosticCount("angularIndexGlobalSegments", angularQuery.globalCount);
  } else if (relevant.length >= 256) {
    diagnosticCount("angularIndexFallbacks");
  }
  const visitSegmentsForRay = angularQuery ? (_direction, visitSegment, angle) => {
    const candidateCount = angularQuery.visit(angle, visitSegment);
    diagnosticCount("rayQueries");
    diagnosticCount("rayCandidates", candidateCount);
  } : null;
  polygon = visibilityPolygon(origin, radius, relevant, 96, visitSegmentsForRay);
  diagnosticCount("visibilityPolygonsBuilt");
  visibilityCache.set(key, polygon);
  if (visibilityCache.size > 128) visibilityCache.delete(visibilityCache.keys().next().value);
  const bytes = signature.byteLength + polygon.length * 2 * 8;
  const previous = localVisibilityCache.get(lightKey);
  if (previous) {
    localVisibilityCache.delete(lightKey);
    localVisibilityCacheBytes -= previous.bytes;
  }
  if (bytes <= localVisibilityCacheMaxBytes) {
    localVisibilityCache.set(lightKey, {
      project, origin: { ...origin }, radius, signature, polygon, bytes, dirty: false
    });
    localVisibilityCacheBytes += bytes;
    while (localVisibilityCache.size > localVisibilityCacheMaxEntries ||
        localVisibilityCacheBytes > localVisibilityCacheMaxBytes) {
      const oldest = localVisibilityCache.entries().next().value;
      localVisibilityCache.delete(oldest[0]);
      localVisibilityCacheBytes -= oldest[1].bytes;
    }
  } else {
    diagnosticCount("visibilityLocalCacheBypasses");
  }
  return polygon;
}

function cachedVisibilityPolygon(origin, radius, segments, project) {
  return measurePhase("cachedVisibilityPolygon", () =>
    cachedVisibilityPolygonImpl(origin, radius, segments, project));
}

function segmentSetIdentity(segments) {
  let segmentSetId = segmentSetIds.get(segments);
  if (!segmentSetId) {
    segmentSetId = nextSegmentSetId++;
    segmentSetIds.set(segments, segmentSetId);
  }
  return segmentSetId;
}

function rgbaFromHex(color, alpha) {
  const value = /^#[0-9a-f]{6}$/i.test(color ?? "") ? color : "#fff4d6";
  return `rgba(${parseInt(value.slice(1, 3), 16)}, ${parseInt(value.slice(3, 5), 16)}, ${parseInt(value.slice(5, 7), 16)}, ${alpha})`;
}

function blendHexColors(first, second, amount) {
  const ratio = Math.max(0, Math.min(1, amount));
  const channel = index => Math.round(
    parseInt(first.slice(index, index + 2), 16) * (1 - ratio) +
    parseInt(second.slice(index, index + 2), 16) * ratio
  ).toString(16).padStart(2, "0");
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

function drawLightRegion(ctx, project, region, viewport, obstacles) {
  const layer = renderLayer(project, region.layerId);
  if (!layer?.visible || region.enabled === false || region.points.length < 3) return;
  const points = objectWorldPoints(region);
  const center = points.reduce((sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length }), { x: 0, y: 0 });
  const bounds = {
    left: Math.min(...points.map(point => point.x)), right: Math.max(...points.map(point => point.x)),
    top: Math.min(...points.map(point => point.y)), bottom: Math.max(...points.map(point => point.y))
  };
  if (bounds.left > viewport.right || bounds.right < viewport.left || bounds.top > viewport.bottom || bounds.bottom < viewport.top) return;
  const radius = Math.max(1, Math.hypot(bounds.right - bounds.left, bounds.bottom - bounds.top) / 2);
  const visibility = cachedVisibilityPolygon(center, radius, obstacles, project);
  if (visibility.length < 3) return;
  ctx.save();
  ctx.globalAlpha = layer.opacity * (region.opacity ?? 1);
  ctx.beginPath();
  ctx.moveTo(visibility[0].x, visibility[0].y);
  for (let index = 1; index < visibility.length; index++) ctx.lineTo(visibility[index].x, visibility[index].y);
  ctx.closePath();
  ctx.clip();
  if ((region.darkness ?? 0) > 0) {
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = `rgba(8, 11, 19, ${region.darkness})`;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index++) ctx.lineTo(points[index].x, points[index].y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.save();
  ctx.filter = `blur(${Math.max(0, Math.min(100, region.feather ?? 24))}px)`;
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = rgbaFromHex(region.color, Math.min(0.24, (region.intensity ?? 0.65) * 0.22));
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index++) ctx.lineTo(points[index].x, points[index].y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index++) ctx.lineTo(points[index].x, points[index].y);
  ctx.closePath();
  ctx.clip();
  const gradient = ctx.createRadialGradient(center.x, center.y, radius * 0.03, center.x, center.y, radius);
  gradient.addColorStop(0, rgbaFromHex(region.color, Math.min(0.82, region.intensity ?? 0.65)));
  gradient.addColorStop(0.65, rgbaFromHex(region.color, Math.min(0.28, (region.intensity ?? 0.65) * 0.35)));
  gradient.addColorStop(1, rgbaFromHex(region.color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(bounds.left - 1, bounds.top - 1, bounds.right - bounds.left + 2, bounds.bottom - bounds.top + 2);
  ctx.restore();
  ctx.restore();
}

function dayNightShadowGeometry(obstacles, angle, shadowLength) {
  const key = `${angle}:${shadowLength}`;
  let variants = dayNightShadowCache.get(obstacles);
  if (!variants) {
    variants = new Map();
    dayNightShadowCache.set(obstacles, variants);
  } else if (variants.has(key)) {
    diagnosticCount("dayNightShadowGeometryCacheHits");
    const cached = variants.get(key);
    variants.delete(key);
    variants.set(key, cached);
    return cached;
  }
  const offset = { x: -Math.cos(angle) * shadowLength, y: -Math.sin(angle) * shadowLength };
  const geometry = obstacles.map(({ a, b }) => {
    const projectedB = { x: b.x + offset.x, y: b.y + offset.y };
    const projectedA = { x: a.x + offset.x, y: a.y + offset.y };
    return {
      a, b, projectedA, projectedB,
      left: Math.min(a.x, b.x, projectedA.x, projectedB.x),
      right: Math.max(a.x, b.x, projectedA.x, projectedB.x),
      top: Math.min(a.y, b.y, projectedA.y, projectedB.y),
      bottom: Math.max(a.y, b.y, projectedA.y, projectedB.y)
    };
  });
  diagnosticCount("dayNightShadowGeometryBuilds");
  variants.set(key, geometry);
  if (variants.size > 4) variants.delete(variants.keys().next().value);
  return geometry;
}

function changedShadowQuads(previous, current) {
  const remaining = new Map();
  for (const quad of previous) {
    const key = segmentGeometryKey(quad);
    const entry = remaining.get(key);
    if (entry) entry.count++;
    else remaining.set(key, { count: 1, quad });
  }
  const changed = [];
  for (const quad of current) {
    const entry = remaining.get(segmentGeometryKey(quad));
    if (entry?.count) entry.count--;
    else changed.push(quad);
  }
  for (const entry of remaining.values()) {
    if (entry.count) changed.push(entry.quad);
  }
  return changed;
}

function shadowQuadCanvasBounds(quad, transform, bleed) {
  const corners = [
    [quad.left, quad.top], [quad.right, quad.top],
    [quad.right, quad.bottom], [quad.left, quad.bottom]
  ].map(([x, y]) => ({
    x: transform.a * x + transform.c * y + transform.e,
    y: transform.b * x + transform.d * y + transform.f
  }));
  return {
    left: Math.min(...corners.map(point => point.x)) - bleed,
    top: Math.min(...corners.map(point => point.y)) - bleed,
    right: Math.max(...corners.map(point => point.x)) + bleed,
    bottom: Math.max(...corners.map(point => point.y)) + bleed
  };
}

function mergeShadowDirtyBounds(rectangles) {
  const merged = [];
  for (const rectangle of rectangles) {
    let bounds = rectangle;
    for (let index = 0; index < merged.length;) {
      const current = merged[index];
      if (bounds.right < current.left || bounds.left > current.right ||
          bounds.bottom < current.top || bounds.top > current.bottom) {
        index++;
        continue;
      }
      bounds = {
        left: Math.min(bounds.left, current.left), top: Math.min(bounds.top, current.top),
        right: Math.max(bounds.right, current.right), bottom: Math.max(bounds.bottom, current.bottom)
      };
      merged.splice(index, 1);
      index = 0;
    }
    merged.push(bounds);
  }
  return merged;
}

function drawShadowGeometry(maskContext, geometry, transform, project, viewport, settings, bleed, sourceBounds) {
  maskContext.save();
  maskContext.setTransform(transform);
  maskContext.globalCompositeOperation = "source-over";
  maskContext.globalAlpha = 1;
  maskContext.fillStyle = "#0a0d12";
  maskContext.filter = `blur(${Math.max(0, Math.min(100, settings.softness))}px)`;
  maskContext.beginPath();
  maskContext.rect(0, 0, project.width, project.height);
  maskContext.clip();
  maskContext.beginPath();
  for (const quad of geometry) {
    if (quad.right < viewport.left || quad.left > viewport.right ||
        quad.bottom < viewport.top || quad.top > viewport.bottom) continue;
    if (sourceBounds && !boundsOverlap(shadowQuadCanvasBounds(quad, transform, bleed), sourceBounds)) continue;
    maskContext.moveTo(quad.a.x, quad.a.y);
    maskContext.lineTo(quad.b.x, quad.b.y);
    maskContext.lineTo(quad.projectedB.x, quad.projectedB.y);
    maskContext.lineTo(quad.projectedA.x, quad.projectedA.y);
    maskContext.closePath();
  }
  maskContext.fill();
  maskContext.restore();
}

function boundsOverlap(first, second) {
  return first.right >= second.left && first.left <= second.right &&
    first.bottom >= second.top && first.top <= second.bottom;
}

function patchShadowMask(canvas, geometry, transform, project, viewport, settings, bounds, bleed) {
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  const patch = document.createElement("canvas");
  patch.width = width + bleed * 2;
  patch.height = height + bleed * 2;
  const patchContext = patch.getContext("2d");
  if (!patchContext) throw new Error("O navegador não conseguiu criar uma região da máscara de sombras.");
  drawShadowGeometry(patchContext, geometry, {
    a: transform.a, b: transform.b, c: transform.c, d: transform.d,
    e: transform.e - bounds.left + bleed, f: transform.f - bounds.top + bleed
  }, project, viewport, settings, bleed, {
    left: 0, top: 0, right: patch.width, bottom: patch.height
  });

  const maskContext = canvas.getContext("2d");
  if (!maskContext) throw new Error("O navegador não conseguiu atualizar a máscara de sombras dia/noite.");
  maskContext.save();
  maskContext.setTransform(1, 0, 0, 1, 0, 0);
  maskContext.clearRect(bounds.left, bounds.top, width, height);
  maskContext.drawImage(patch, bleed, bleed, width, height, bounds.left, bounds.top, width, height);
  maskContext.restore();
  patch.width = 1;
  patch.height = 1;
}

function dayNightShadowMask(ctx, project, viewport, obstacles, settings, angle) {
  const transform = ctx.getTransform();
  const matrix = [transform.a, transform.b, transform.c, transform.d, transform.e, transform.f];
  const cacheKey = [
    projectCacheIdentity(project), ctx.canvas.width, ctx.canvas.height, ...matrix,
    viewport.left, viewport.top, viewport.right, viewport.bottom,
    project.width, project.height, angle, settings.shadowLength, settings.softness
  ].join(":");
  const geometry = dayNightShadowGeometry(obstacles, angle, settings.shadowLength);
  const cached = dayNightShadowMaskCache.get(cacheKey);
  if (cached) {
    diagnosticCount("dayNightShadowMaskCacheHits");
    dayNightShadowMaskCache.delete(cacheKey);
    dayNightShadowMaskCache.set(cacheKey, cached);
    const changed = changedShadowQuads(cached.geometry, geometry);
    if (changed.length) {
      const scale = Math.max(Math.hypot(transform.a, transform.b), Math.hypot(transform.c, transform.d));
      const bleed = Math.ceil(Math.max(0, Math.min(100, settings.softness)) * 3 * scale) + 2;
      const dirtyBounds = mergeShadowDirtyBounds(changed.map(quad =>
        shadowQuadCanvasBounds(quad, transform, bleed)));
      const rectangles = dirtyBounds.map(bounds => ({
        left: Math.max(0, Math.floor(bounds.left)), top: Math.max(0, Math.floor(bounds.top)),
        right: Math.min(ctx.canvas.width, Math.ceil(bounds.right)),
        bottom: Math.min(ctx.canvas.height, Math.ceil(bounds.bottom))
      })).filter(bounds => bounds.right > bounds.left && bounds.bottom > bounds.top);
      const dirtyPixels = rectangles.reduce((total, bounds) =>
        total + (bounds.right - bounds.left) * (bounds.bottom - bounds.top), 0);
      if (rectangles.length > 64 || dirtyPixels > ctx.canvas.width * ctx.canvas.height * 0.6) {
        const maskContext = cached.canvas.getContext("2d");
        if (!maskContext) throw new Error("O navegador não conseguiu atualizar a máscara de sombras dia/noite.");
        maskContext.setTransform(1, 0, 0, 1, 0, 0);
        maskContext.clearRect(0, 0, cached.canvas.width, cached.canvas.height);
        drawShadowGeometry(maskContext, geometry, transform, project, viewport, settings, bleed);
        diagnosticCount("dayNightShadowMaskBuilds");
      } else if (rectangles.length) {
        for (const bounds of rectangles) {
          patchShadowMask(cached.canvas, geometry, transform, project, viewport, settings, bounds, bleed);
        }
        diagnosticCount("dayNightShadowMaskPatches");
        diagnosticCount("dayNightShadowMaskPatchPixels", dirtyPixels);
      }
      cached.geometry = geometry;
    }
    return cached.canvas;
  }

  const canvas = document.createElement("canvas");
  canvas.width = ctx.canvas.width;
  canvas.height = ctx.canvas.height;
  const maskContext = canvas.getContext("2d");
  if (!maskContext) throw new Error("O navegador não conseguiu criar a máscara de sombras dia/noite.");
  const scale = Math.max(Math.hypot(transform.a, transform.b), Math.hypot(transform.c, transform.d));
  const bleed = Math.ceil(Math.max(0, Math.min(100, settings.softness)) * 3 * scale) + 2;
  drawShadowGeometry(maskContext, geometry, transform, project, viewport, settings, bleed);
  diagnosticCount("dayNightShadowMaskBuilds");

  const bytes = canvas.width * canvas.height * 4;
  if (bytes > dayNightShadowMaskCacheMaxBytes) {
    diagnosticCount("dayNightShadowMaskCacheBypasses");
    return canvas;
  }
  while (dayNightShadowMaskCache.size &&
      (dayNightShadowMaskCache.size >= dayNightShadowMaskCacheMaxEntries ||
       dayNightShadowMaskCacheBytes + bytes > dayNightShadowMaskCacheMaxBytes)) {
    const oldest = dayNightShadowMaskCache.entries().next().value;
    dayNightShadowMaskCache.delete(oldest[0]);
    dayNightShadowMaskCacheBytes -= oldest[1].canvas.width * oldest[1].canvas.height * 4;
    oldest[1].canvas.width = 1;
    oldest[1].canvas.height = 1;
    diagnosticCount("dayNightShadowMaskCacheEvictions");
  }
  dayNightShadowMaskCache.set(cacheKey, { canvas, geometry });
  dayNightShadowMaskCacheBytes += bytes;
  return canvas;
}

function drawDayNight(ctx, project, viewport, obstacles) {
  const settings = project.lighting.dayNight;
  if (!settings?.enabled) return;
  const periodColors = { day: "#fff4d6", dawn: "#f2a06e", dusk: "#cf735f", night: "#8ba5e8" };
  const periods = ["day", "dawn", "dusk", "night"];
  const nextPeriod = periods[(periods.indexOf(settings.period) + 1) % periods.length];
  const color = blendHexColors(settings.colorOverride ? settings.color : (periodColors[settings.period] ?? periodColors.day),
    periodColors[nextPeriod], settings.transition ?? 0);
  const strength = settings.period === "night" ? settings.nightIntensity : settings.intensity;
  const tintStrength = strength * (settings.period === "night" ? 0.42 : 0.14);
  if (tintStrength > 0) {
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = rgbaFromHex(color, tintStrength);
    ctx.fillRect(Math.max(0, viewport.left), Math.max(0, viewport.top),
      Math.max(0, Math.min(project.width, viewport.right) - Math.max(0, viewport.left)),
      Math.max(0, Math.min(project.height, viewport.bottom) - Math.max(0, viewport.top)));
    ctx.restore();
  }
  if (settings.period !== "night" && strength > 0 && settings.shadowLength > 0) {
    const angle = settings.angle * Math.PI / 180;
    const mask = dayNightShadowMask(ctx, project, viewport, obstacles, settings, angle);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = strength * 0.28;
    ctx.filter = "none";
    ctx.drawImage(mask, 0, 0);
    ctx.restore();
  }
}

function drawLightingImpl(ctx, project, viewport, includeDynamicLighting) {
  const ambient = Math.max(0, Math.min(1, project.lighting.ambient));
  if (includeDynamicLighting) {
    ctx.save();
    ctx.fillStyle = `rgba(8, 11, 19, ${1 - ambient})`;
    ctx.fillRect(0, 0, project.width, project.height);
    ctx.restore();
  }
  const obstacles = blockingSegments(project);
  measurePhase("drawDayNight", () => drawDayNight(ctx, project, viewport, obstacles));
  for (const region of objectsOfType(project, "lightRegion")) {
    drawLightRegion(ctx, project, region, viewport, obstacles);
  }
  if (!includeDynamicLighting) return;
  measurePhase("drawPointLights", () => drawPointLights(ctx, project, viewport, obstacles));
}

function drawPointLights(ctx, project, viewport, obstacles) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const light of objectsOfType(project, "light")) {
    if (light.enabled === false) continue;
    const layer = renderLayer(project, light.layerId);
    if (!layer?.visible) continue;
    const origin = { x: light.x + light.w / 2, y: light.y + light.h / 2 };
    const radius = Math.max(1, light.radius ?? 220);
    if (origin.x + radius < viewport.left || origin.x - radius > viewport.right ||
        origin.y + radius < viewport.top || origin.y - radius > viewport.bottom) continue;
    const polygon = cachedVisibilityPolygon(origin, radius, obstacles, project);
    if (polygon.length < 3) continue;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(polygon[0].x, polygon[0].y);
    for (let index = 1; index < polygon.length; index++) ctx.lineTo(polygon[index].x, polygon[index].y);
    ctx.closePath();
    ctx.clip();
    const gradient = ctx.createRadialGradient(origin.x, origin.y, radius * 0.04, origin.x, origin.y, radius);
    const color = light.color ?? "#f6b952";
    gradient.addColorStop(0, `${color}${Math.round(75 * (light.intensity ?? 0.85)).toString(16).padStart(2, "0")}`);
    gradient.addColorStop(0.65, `${color}2c`);
    gradient.addColorStop(1, `${color}00`);
    ctx.fillStyle = gradient;
    ctx.globalAlpha = Math.max(0, Math.min(1, (light.intensity ?? 0.85) * layer.opacity));
    ctx.beginPath();
    ctx.arc(origin.x, origin.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawLighting(ctx, project, viewport, includeDynamicLighting) {
  return measurePhase("drawLighting", () => drawLightingImpl(ctx, project, viewport, includeDynamicLighting));
}

function drawGrid(ctx, project, gridEnabled, viewport) {
  if (!gridEnabled || !project.grid.visible) return;
  const size = project.grid.size;
  const alpha = Math.max(0, Math.min(1, project.grid.opacity));
  ctx.save();
  ctx.lineWidth = Math.max(0.5, 1 / ctx.getTransform().a);
  ctx.strokeStyle = project.grid.color;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  const left = Math.max(0, viewport.left);
  const right = Math.min(project.width, viewport.right);
  const top = Math.max(0, viewport.top);
  const bottom = Math.min(project.height, viewport.bottom);
  if (right < left || bottom < top) return;
  if (project.grid.shape === "hex") {
    for (const { a, b } of hexGridSegments(size, { left, top, right, bottom })) {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
  } else {
    for (let x = Math.floor(left / size) * size; x <= right; x += size) { ctx.moveTo(x, top); ctx.lineTo(x, bottom); }
    for (let y = Math.floor(top / size) * size; y <= bottom; y += size) { ctx.moveTo(left, y); ctx.lineTo(right, y); }
  }
  ctx.stroke();
  ctx.restore();
}

function drawSelection(ctx, object, zoom, project) {
  ctx.save();
  ctx.translate(object.x + object.w / 2, object.y + object.h / 2);
  ctx.rotate(object.rotation * Math.PI / 180);
  ctx.strokeStyle = "#f5d6ad";
  ctx.fillStyle = "#1a1d21";
  const handleSize = 4 / zoom;
  ctx.lineWidth = 1 / zoom;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(-object.w / 2, -object.h / 2, object.w, object.h);
  ctx.setLineDash([]);
  if (!["line", "wall", "door", "window"].includes(object.type)) {
    for (const [x, y] of [[-object.w / 2, -object.h / 2], [object.w / 2, -object.h / 2], [object.w / 2, object.h / 2], [-object.w / 2, object.h / 2]]) {
      ctx.fillRect(x - handleSize, y - handleSize, handleSize * 2, handleSize * 2);
      ctx.strokeRect(x - handleSize, y - handleSize, handleSize * 2, handleSize * 2);
    }
  }
  if (object.type === "path" && object.creationMode !== "freehand") {
    const selectionPoint = point => ({
      x: point.x * object.w - object.w / 2,
      y: point.y * object.h - object.h / 2
    });
    const anchors = object.points.map(point => ({
      ...selectionPoint(point),
      ...(point.controlIn ? { controlIn: selectionPoint(point.controlIn) } : {}),
      ...(point.controlOut ? { controlOut: selectionPoint(point.controlOut) } : {})
    }));
    const curves = smoothCurveSegments(anchors);
    const controls = new Map();
    for (const curve of curves) {
      controls.set(`${curve.startIndex}:controlOut`, curve.control1);
      controls.set(`${curve.endIndex}:controlIn`, curve.control2);
    }
    ctx.lineWidth = 1 / zoom;
    ctx.strokeStyle = "#77cde7";
    ctx.fillStyle = "#101820";
    for (const [key, control] of controls) {
      const [index] = key.split(":");
      const anchor = anchors[Number(index)];
      ctx.beginPath();
      ctx.moveTo(anchor.x, anchor.y);
      ctx.lineTo(control.x, control.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(control.x, control.y, 4 / zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    for (const anchor of anchors) {
      ctx.fillStyle = "#f5d6ad";
      ctx.fillRect(anchor.x - 4 / zoom, anchor.y - 4 / zoom, 8 / zoom, 8 / zoom);
      ctx.strokeRect(anchor.x - 4 / zoom, anchor.y - 4 / zoom, 8 / zoom, 8 / zoom);
    }
  }
  if (object.type === "wall") {
    ctx.lineWidth = 1.5 / zoom;
    for (const [index, point] of object.points.entries()) {
      const endpoint = index === 0 || index === object.points.length - 1;
      const nodeId = object.wallTopology?.nodeIds?.[index];
      const connected = nodeId && project.objects.some(other =>
        other.type === "wall" && other.id !== object.id &&
        other.wallTopology?.nodeIds?.includes(nodeId));
      const x = point.x * object.w - object.w / 2;
      const y = point.y * object.h - object.h / 2;
      ctx.fillStyle = connected ? "#57c4d2" : endpoint ? "#e4b46f" : "#f5d6ad";
      ctx.strokeStyle = "#101820";
      if (endpoint) {
        ctx.beginPath();
        ctx.arc(x, y, 5 / zoom, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillRect(x - 3 / zoom, y - 3 / zoom, 6 / zoom, 6 / zoom);
        ctx.strokeRect(x - 3 / zoom, y - 3 / zoom, 6 / zoom, 6 / zoom);
      }
    }
  }
  if (object.type === "image") {
    const x = 0;
    const y = -object.h / 2 - 24 / zoom;
    ctx.beginPath();
    ctx.moveTo(0, -object.h / 2);
    ctx.lineTo(x, y + 5 / zoom);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 5 / zoom, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawWallEndpointOverlay(ctx, project, overlay, zoom) {
  if (!overlay) return;
  for (const wall of project.objects) {
    if (wall.type !== "wall" || wall.wallClosed) continue;
    if (!renderLayer(project, wall.layerId)) continue;
    if (overlay.mode !== "connect" || !overlay.source) {
      if (wall.id !== overlay.selectedWallId) continue;
    }
    if (!project.layers.find(layer => layer.id === wall.layerId)?.visible) continue;
    const points = objectWorldPoints(wall);
    for (const index of [0, wall.points.length - 1]) {
      const point = points[index];
      const nodeId = wall.wallTopology?.nodeIds?.[index];
      const connected = nodeId && objectsOfType(project, "wall").some(other =>
        other.type === "wall" && other.id !== wall.id &&
        other.wallTopology?.nodeIds?.includes(nodeId));
      const isSource = overlay.source?.wallId === wall.id && overlay.source?.index === index;
      const isHover = overlay.hover?.wallId === wall.id && overlay.hover?.index === index;
      ctx.save();
      ctx.lineWidth = 2 / zoom;
      ctx.fillStyle = isSource ? "#54c2d0" : isHover
        ? overlay.hover.accepted ? "#63d28d" : "#ed6e68"
        : connected ? "#57c4d2" : "#e4b46f";
      ctx.strokeStyle = "#101820";
      ctx.beginPath();
      ctx.arc(point.x, point.y, (isHover ? 7 : 6) / zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }
}

function drawLightMarkers(ctx, project, viewport, zoom, selectedIds = []) {
  for (const light of objectsOfType(project, "light").filter(item => item.enabled !== false)) {
    const layer = project.layers.find(item => item.id === light.layerId);
    if (!layer?.visible) continue;
    const x = light.x + light.w / 2;
    const y = light.y + light.h / 2;
    const radius = light.radius ?? 220;
    if (x + radius < viewport.left || x - radius > viewport.right ||
        y + radius < viewport.top || y - radius > viewport.bottom) continue;
    ctx.save();
    ctx.globalAlpha = 0.8;
    ctx.strokeStyle = light.color;
    ctx.fillStyle = "#171b20";
    ctx.lineWidth = 1.5 / zoom;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(x, y, light.radius ?? 220, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(x, y, 8 / zoom, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = light.color;
    ctx.font = `bold ${12 / zoom}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("✦", x, y + 0.5 / zoom);
    if (selectedIds.includes(light.id)) {
      ctx.fillStyle = "#f4d8ad";
      ctx.beginPath();
      ctx.arc(x + Math.max(radius, 18 / zoom), y, 4 / zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
}

function terrainStrokeExpansion(object) {
  const width = Math.max(1, object.brushSize ?? object.strokeWidth ?? 8);
  const softness = Math.max(0, Math.min(100, object.softness ?? 0));
  const organic = object.brushMode === "organic"
    ? width * Math.max(0, Math.min(1, object.roughness ?? 0)) * 0.22
    : 0;
  return Math.ceil(width * 0.75 + softness * 3 + organic + 4);
}

function terrainTileKey(project, layer, column, row, resolution, backgroundColor = "") {
  return `${project.id}:${layer.id}:${column},${row}@${resolution}:${backgroundColor}`;
}

function touchTerrainTile(key, entry) {
  terrainTileCache.delete(key);
  terrainTileCache.set(key, entry);
}

function evictTerrainTileCache(requiredBytes) {
  while (terrainTileCache.size && terrainTileCacheBytes + requiredBytes > terrainTileCacheMaxBytes) {
    const oldest = terrainTileCache.entries().next().value;
    if (!oldest) break;
    terrainTileCache.delete(oldest[0]);
    terrainTileCacheBytes -= oldest[1].bytes;
    releaseTerrainTile(oldest[1]);
    diagnosticCount("terrainTilesEvicted");
  }
}

function buildTerrainTile(project, assets, layer, objects, column, row, resolution, compositeBackground) {
  const tileX = column * terrainTileSize;
  const tileY = row * terrainTileSize;
  const candidates = [];
  let bleed = 0;
  const tileBounds = {
    left: tileX,
    top: tileY,
    right: tileX + terrainTileSize,
    bottom: tileY + terrainTileSize
  };
  for (const object of objects) {
    const box = objectBounds(object);
    const expansion = terrainStrokeExpansion(object);
    const bounds = {
      left: box.x - expansion,
      top: box.y - expansion,
      right: box.x + box.w + expansion,
      bottom: box.y + box.h + expansion
    };
    if (bounds.left >= tileBounds.right || bounds.right <= tileBounds.left ||
        bounds.top >= tileBounds.bottom || bounds.bottom <= tileBounds.top) continue;
    candidates.push(object);
    bleed = Math.max(bleed, expansion);
  }
  bleed = Math.ceil(Math.max(2, bleed) * resolution) / resolution;
  const canvas = document.createElement("canvas");
  const extent = Math.ceil((terrainTileSize + bleed * 2) * resolution);
  canvas.width = extent;
  canvas.height = extent;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("O navegador não conseguiu criar um tile de terreno.");
  const assetIds = new Set();
  const noisePatternIds = new Set();
  try {
    context.scale(resolution, resolution);
    if (compositeBackground) {
      const left = Math.max(0, tileX - bleed);
      const top = Math.max(0, tileY - bleed);
      const right = Math.min(project.width, tileX + terrainTileSize + bleed);
      const bottom = Math.min(project.height, tileY + terrainTileSize + bleed);
      context.fillStyle = project.background.color;
      context.fillRect(left - tileX + bleed, top - tileY + bleed, right - left, bottom - top);
    }
    for (const object of candidates) {
      if (object.fillAssetId) assetIds.add(object.fillAssetId);
      if (object.noisePatternId) noisePatternIds.add(object.noisePatternId);
      drawObject(context, {
        ...object,
        x: object.x - tileX + bleed,
        y: object.y - tileY + bleed
      }, project, assets, layer);
    }
    const entry = {
      canvas,
      bytes: canvas.width * canvas.height * 4,
      assetIds,
      noisePatternIds,
      projectId: project.id,
      layerId: layer.id,
      resolution,
      left: tileBounds.left,
      top: tileBounds.top,
      right: tileBounds.right,
      bottom: tileBounds.bottom,
      bleed,
      compositeBackground,
      cached: false
    };
    diagnosticCount("terrainTileRebuilds");
    diagnosticCount("terrainStrokesRasterized", candidates.length);
    return entry;
  } catch (error) {
    canvas.width = 1;
    canvas.height = 1;
    throw error;
  }
}

function getTerrainTile(project, assets, layer, objects, column, row, resolution, compositeBackground) {
  const backgroundColor = compositeBackground ? project.background.color : "";
  const key = terrainTileKey(project, layer, column, row, resolution, backgroundColor);
  let entry = terrainTileCache.get(key);
  if (entry) {
    touchTerrainTile(key, entry);
    diagnosticCount("terrainTileHits");
    return { key, entry };
  }
  diagnosticCount("terrainTileMisses");
  entry = buildTerrainTile(project, assets, layer, objects, column, row, resolution, compositeBackground);
  if (entry.bytes <= terrainTileCacheMaxBytes) {
    evictTerrainTileCache(entry.bytes);
    entry.cached = true;
    terrainTileCache.set(key, entry);
    terrainTileCacheBytes += entry.bytes;
  } else {
    diagnosticCount("terrainTileOversized");
  }
  return { key, entry };
}

function scheduleTerrainTileBuild(project, assets, layer, objects, column, row, resolution,
  compositeBackground) {
  const backgroundColor = compositeBackground ? project.background.color : "";
  const key = terrainTileKey(project, layer, column, row, resolution, backgroundColor);
  if (terrainTileCache.has(key)) return;
  const revision = renderSceneRevisions.get(project) ?? 0;
  for (const [queuedId, queuedTask] of terrainTileBuildQueue) {
    if (queuedTask.key !== key || queuedTask.revision !== revision) continue;
    return;
  }
  const taskId = `${key}:revision=${revision}`;
  terrainTileBuildQueue.set(taskId, {
    key,
    project,
    projectId: project.id,
    assets,
    layer,
    objects,
    column,
    row,
    resolution,
    compositeBackground,
    revision
  });
  diagnosticCount("terrainTileMisses");
  diagnosticCount("terrainTileBuildsScheduled");
  scheduleTerrainTileBuildQueue();
}

function scheduleTerrainTileBuildQueue() {
  if (terrainTileBuildScheduled || !terrainTileBuildQueue.size) return;
  terrainTileBuildScheduled = true;
  const scheduleId = ++terrainTileBuildScheduleId;
  const buildNext = deadline => {
    if (scheduleId !== terrainTileBuildScheduleId) return;
    terrainTileBuildScheduled = false;
    if (!terrainTileBuildQueue.size) return;
    if (!deadline.didTimeout && deadline.timeRemaining() < 2) {
      scheduleTerrainTileBuildQueue();
      return;
    }
    const [taskId, task] = terrainTileBuildQueue.entries().next().value;
    terrainTileBuildQueue.delete(taskId);
    try {
      if (task.revision !== (renderSceneRevisions.get(task.project) ?? 0)) {
        diagnosticCount("terrainTileBuildsDiscarded");
      } else {
        const { entry } = measurePhase("terrainTileCacheBuild", () => getTerrainTile(
          task.project, task.assets, task.layer, task.objects, task.column, task.row,
          task.resolution, task.compositeBackground
        ));
        if (entry.cached) diagnosticCount("terrainTileBuildsCompleted");
        else releaseTerrainTile(entry);
        invalidateCanvas();
      }
    } finally {
      scheduleTerrainTileBuildQueue();
    }
  };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(buildNext, { timeout: 150 });
  } else {
    window.setTimeout(() => buildNext({ didTimeout: true, timeRemaining: () => 0 }), 0);
  }
}

function drawTerrainLayerTiles(ctx, project, assets, layer, terrainData, viewport, zoom, pixelRatio,
  canCompositeBackground) {
  if (!terrainData.orderEligible) {
    diagnosticCount("terrainTileCacheOrderBypasses");
    return false;
  }
  const resolution = zoom * pixelRatio;
  if (!Number.isFinite(resolution) || resolution < 0.5 || resolution > 2 ||
      zoom < 0.5 || zoom > 2) {
    diagnosticCount("terrainTileCacheScaleBypasses");
    return false;
  }
  const { terrainObjects } = terrainData;
  const hasTranslucentTerrain = layer.opacity < 1 ||
    terrainObjects.some(object => object.opacity < 1);
  const hasActiveNoise = terrainObjects.some(object =>
    object.noisePatternId && (object.noiseIntensity ?? 0.25) > 0 &&
    (object.brushPreset ?? (object.brushMode === "organic" ? "organic" : "soft")) !== "scattered");
  const compositeBackground = hasTranslucentTerrain && canCompositeBackground;
  terrainTileCacheWorkingSetBytes = 0;
  if (hasTranslucentTerrain && !compositeBackground) {
    diagnosticCount("terrainTileOpacityBypasses");
    return false;
  }
  const minColumn = Math.floor(viewport.left / terrainTileSize);
  const maxColumn = Math.floor(viewport.right / terrainTileSize);
  const minRow = Math.floor(viewport.top / terrainTileSize);
  const maxRow = Math.floor(viewport.bottom / terrainTileSize);
  const transform = ctx.getTransform();
  if (hasActiveNoise) {
    let maximumBleed = 2;
    for (const object of terrainObjects) {
      maximumBleed = Math.max(maximumBleed, terrainStrokeExpansion(object));
    }
    const tileBleed = Math.ceil(maximumBleed * resolution) / resolution;
    const tileExtent = Math.ceil((terrainTileSize + tileBleed * 2) * resolution);
    const visibleTileCount = (maxColumn - minColumn + 1) * (maxRow - minRow + 1);
    const estimatedWorkingBytes = visibleTileCount * tileExtent * tileExtent * 4;
    terrainTileCacheWorkingSetBytes = estimatedWorkingBytes;
    if (estimatedWorkingBytes > terrainTileCacheMaxBytes) {
      diagnosticCount("terrainTileCacheWorkingSetBypasses");
      diagnosticCount("terrainTileNoiseLayerFallbacks");
      return false;
    }
    for (let row = minRow; row <= maxRow; row++) {
      for (let column = minColumn; column <= maxColumn; column++) {
        scheduleTerrainTileBuild(project, assets, layer, terrainObjects, column, row,
          resolution, compositeBackground);
      }
    }
    let allVisibleTilesReady = true;
    for (let row = minRow; row <= maxRow && allVisibleTilesReady; row++) {
      for (let column = minColumn; column <= maxColumn; column++) {
        const backgroundColor = compositeBackground ? project.background.color : "";
        const key = terrainTileKey(project, layer, column, row, resolution, backgroundColor);
        if (!terrainTileCache.has(key)) {
          allVisibleTilesReady = false;
          break;
        }
      }
    }
    if (!allVisibleTilesReady) {
      diagnosticCount("terrainTileNoiseColdFallbacks");
      diagnosticCount("terrainTileNoiseLayerFallbacks");
      return false;
    }
  }
  for (let row = minRow; row <= maxRow; row++) {
    for (let column = minColumn; column <= maxColumn; column++) {
      const backgroundColor = compositeBackground ? project.background.color : "";
      const key = terrainTileKey(project, layer, column, row, resolution, backgroundColor);
      let entry;
      if (hasActiveNoise) {
        entry = terrainTileCache.get(key);
        touchTerrainTile(key, entry);
        diagnosticCount("terrainTileHits");
      } else {
        ({ entry } = getTerrainTile(project, assets, layer, terrainObjects, column, row,
          resolution, compositeBackground));
      }
      const sourceLeft = entry.bleed * entry.resolution;
      const sourceTop = entry.bleed * entry.resolution;
      const sourceWidth = terrainTileSize * entry.resolution;
      const sourceHeight = terrainTileSize * entry.resolution;
      const destinationX = transform.a * column * terrainTileSize + transform.e;
      const destinationY = transform.d * row * terrainTileSize + transform.f;
      const destinationWidth = terrainTileSize * transform.a;
      const destinationHeight = terrainTileSize * transform.d;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if ([sourceLeft, sourceTop, sourceWidth, sourceHeight, destinationX, destinationY,
        destinationWidth, destinationHeight].every(Number.isInteger) &&
          sourceWidth === destinationWidth && sourceHeight === destinationHeight) {
        ctx.imageSmoothingEnabled = false;
      }
      ctx.drawImage(
        entry.canvas,
        sourceLeft,
        sourceTop,
        sourceWidth,
        sourceHeight,
        destinationX,
        destinationY,
        destinationWidth,
        destinationHeight
      );
      ctx.restore();
      if (!entry.cached) releaseTerrainTile(entry);
    }
  }
  return true;
}

function drawMapContentImpl(ctx, project, assets, viewport, includeLighting, editor, zoom,
  bypassTerrainTiles = false, pixelRatio = 1, selectedIds = [], terrainErasePreview = null,
  terrainPreviews = [], deferPreviewNoise = false) {
  ctx.fillStyle = "#202720";
  ctx.fillRect(0, 0, project.width, project.height);
  const scene = activeRenderScene?.project === project
    ? activeRenderScene
    : prepareRenderScene(project, assets, resolveRenderFloorId(project));
  const { layers, objectsByLayer, terrainSurfacesByLayer } = scene;
  const wallJunctionsByObjectId = measurePhase("wallJunctionIndex", () =>
    wallJunctionsAfterWall(scene));
  diagnosticCount("layersVisited", layers.length);
  for (const layer of layers) {
    if (!layer.visible) continue;
    if (layer.type === "background") {
      if (layer.backgroundFill) {
        ctx.save();
        ctx.globalAlpha = layer.opacity;
        ctx.fillStyle = project.background.texture ? getPattern(ctx, project.background.texture) : project.background.color;
        ctx.fillRect(0, 0, project.width, project.height);
        ctx.restore();
      }
      const layerObjects = objectsByLayer.get(layer.id) ?? [];
      const terrainData = scene.terrainByLayer.get(layer.id);
      const hasTerrain = Boolean(terrainData);
      const useTerrainTiles = hasTerrain && !bypassTerrainTiles &&
        drawTerrainLayerTiles(ctx, project, assets, layer, terrainData,
          viewport, zoom, pixelRatio,
          layer.opacity === 1 && !project.background.texture &&
          typeof project.background.color === "string" &&
          /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(project.background.color) &&
          scene.layers[0] === layer && terrainData.beforeTerrain.length === 0);
      if (hasTerrain && bypassTerrainTiles) diagnosticCount("terrainTileCacheBypasses");
      const visibleLayerObjects = useTerrainTiles ? terrainData.beforeTerrain : layerObjects;
      const surfaces = terrainSurfacesByLayer.get(layer.id) ?? [];
      if (hasTerrain) {
        for (const object of visibleLayerObjects) {
          if (object.type === "terrain") diagnosticCount("terrainStrokesDrawnDirect");
          const bounds = objectBounds(object);
          if (!objectIntersectsViewport(object, viewport, bounds)) continue;
          drawObject(ctx, object, project, assets, layer);
        }
        drawTerrainSurfaceTiles(ctx, project, surfaces, layer, viewport, terrainErasePreview);
      } else {
        drawLayerObjectsWithTerrainSurfaces(ctx, project, assets, layer,
          layerObjects, surfaces, viewport, terrainErasePreview, wallJunctionsByObjectId);
      }
      drawTerrainPreviewsForLayer(ctx, project, assets, layer, terrainPreviews, deferPreviewNoise);
      continue;
    }
    if (layer.type === "lighting") {
      const hasLightRegions = (scene.objectsByType.get("lightRegion") ?? [])
        .some(object => object.enabled !== false);
      if (includeLighting || project.lighting.dayNight?.enabled || hasLightRegions) {
        drawLighting(ctx, project, viewport, includeLighting);
      }
      if (editor) drawLightMarkers(ctx, project, viewport, zoom, selectedIds);
      continue;
    }
    drawLayerObjectsWithTerrainSurfaces(ctx, project, assets, layer,
      objectsByLayer.get(layer.id) ?? [], terrainSurfacesByLayer.get(layer.id) ?? [],
      viewport, terrainErasePreview, wallJunctionsByObjectId);
    drawTerrainPreviewsForLayer(ctx, project, assets, layer, terrainPreviews, deferPreviewNoise);
  }
  ctx.strokeStyle = "#d6a772";
  ctx.lineWidth = 2 / zoom;
  ctx.strokeRect(0, 0, project.width, project.height);
}

function drawMapContent(...args) {
  return measurePhase("drawMapContent", () => drawMapContentImpl(...args));
}

function canUseViewportTileCache(project, camera, pixelRatio, includeLighting, editor) {
  if (!viewportTileCacheEnabled || !editor || includeLighting || camera.zoom !== 1 ||
      !Number.isInteger(pixelRatio) || pixelRatio < 1 || pixelRatio > 2 ||
      !Number.isInteger(camera.x * pixelRatio) || !Number.isInteger(camera.y * pixelRatio) ||
      project.background.texture || project.lighting.dayNight?.enabled ||
      project.objects.some(object => {
        if (!["draw", "line", "polygon"].includes(object.type) ||
            project.layers.find(layer => layer.id === object.layerId)?.type !== "drawing") return true;
        const strokeWidth = object.type === "polygon"
          ? object.outline ? object.strokeWidth ?? 3 : 0
          : object.strokeWidth ?? 1;
        return strokeWidth > viewportTileBleed * 2 - 4 ||
          (object.type === "polygon" && (object.texture || object.fillAssetId));
      })) {
    return false;
  }
  return !project.objects.some(object => object.type === "lightRegion");
}

function viewportTileGlobalSignature(project, floorId) {
  return JSON.stringify([
    floorId,
    project.width,
    project.height,
    project.background.color,
    sortLayers(project)
      .filter(layer => floorId === null || layer.floorId === null || layer.floorId === floorId)
      .map(layer => [layer.id, layer.type, layer.order, layer.visible, layer.opacity, layer.backgroundFill])
  ]);
}

function collectViewportTileSignatures(project, viewport, floorId) {
  const firstColumn = Math.floor(viewport.left / viewportTileSize);
  const lastColumn = Math.ceil(viewport.right / viewportTileSize) - 1;
  const firstRow = Math.floor(viewport.top / viewportTileSize);
  const lastRow = Math.ceil(viewport.bottom / viewportTileSize) - 1;
  const signatures = new Map();
  const scopedLayerIds = new Set(sortLayers(project)
    .filter(layer => floorId === null || layer.floorId === null || layer.floorId === floorId)
    .map(layer => layer.id));
  for (let row = firstRow; row <= lastRow; row++) {
    for (let column = firstColumn; column <= lastColumn; column++) {
      signatures.set(`${column},${row}`, { column, row, objects: [] });
    }
  }

  for (const layer of sortLayers(project)) {
    if (!layer.visible || layer.type !== "drawing") continue;
    for (const object of project.objects) {
      if (!scopedLayerIds.has(object.layerId) || object.layerId !== layer.id || object.opacity <= 0) continue;
      const bounds = objectBounds(object);
      const width = object.type === "polygon"
        ? object.outline ? object.strokeWidth ?? 3 : 0
        : object.strokeWidth ?? 1;
      const padding = width / 2 + 1;
      const firstObjectColumn = Math.floor((bounds.x - padding) / viewportTileSize);
      const lastObjectColumn = Math.floor((bounds.x + bounds.w + padding) / viewportTileSize);
      const firstObjectRow = Math.floor((bounds.y - padding) / viewportTileSize);
      const lastObjectRow = Math.floor((bounds.y + bounds.h + padding) / viewportTileSize);
      const serialized = `${object.id}:${JSON.stringify(object)}`;
      for (let row = firstObjectRow; row <= lastObjectRow; row++) {
        for (let column = firstObjectColumn; column <= lastObjectColumn; column++) {
          signatures.get(`${column},${row}`)?.objects.push(serialized);
        }
      }
    }
  }
  return signatures;
}

function touchViewportTile(key, entry) {
  viewportTileCache.delete(key);
  viewportTileCache.set(key, entry);
}

function evictViewportTileCache(requiredBytes) {
  while (viewportTileCache.size >= viewportTileCacheMaxEntries ||
      viewportTileCacheBytes + requiredBytes > viewportTileCacheMaxBytes) {
    const oldest = viewportTileCache.entries().next().value;
    if (!oldest) break;
    viewportTileCache.delete(oldest[0]);
    releaseViewportTile(oldest[1]);
    diagnosticCount("viewportTileCacheEvictions");
  }
}

function drawCachedMapContent(ctx, project, assets, viewport, pixelRatio, globalSignature, floorId) {
  const tiles = collectViewportTileSignatures(project, viewport, floorId);
  for (const { column, row, objects } of tiles.values()) {
    const tileX = column * viewportTileSize;
    const tileY = row * viewportTileSize;
    const key = `${project.id}:${floorId ?? "all"}:${pixelRatio}:${column},${row}`;
    const signature = `${globalSignature}\n${objects.join("\n")}`;
    let entry = viewportTileCache.get(key);
    if (entry?.signature === signature) {
      touchViewportTile(key, entry);
      diagnosticCount("viewportTileCacheHits");
    } else {
      if (entry) {
        viewportTileCache.delete(key);
        releaseViewportTile(entry);
        diagnosticCount("viewportTileCacheInvalidations");
      }
      diagnosticCount("viewportTileCacheMisses");
      const canvas = document.createElement("canvas");
      const tileExtent = viewportTileSize + viewportTileBleed * 2;
      canvas.width = tileExtent * pixelRatio;
      canvas.height = tileExtent * pixelRatio;
      const tileContext = canvas.getContext("2d");
      if (!tileContext) throw new Error("O navegador não conseguiu criar um tile do cache do viewport.");
      tileContext.setTransform(
        pixelRatio, 0, 0, pixelRatio,
        (viewportTileBleed - tileX) * pixelRatio,
        (viewportTileBleed - tileY) * pixelRatio
      );
      drawMapContent(tileContext, project, assets, {
        left: tileX - viewportTileBleed,
        top: tileY - viewportTileBleed,
        right: tileX + viewportTileSize + viewportTileBleed,
        bottom: tileY + viewportTileSize + viewportTileBleed
      }, false, false, 1);
      diagnosticCount("viewportTilesRecomposed");
      const bytes = canvas.width * canvas.height * 4;
      entry = { canvas, bytes, signature, cached: false };
      if (bytes <= viewportTileCacheMaxBytes) {
        evictViewportTileCache(bytes);
        entry.cached = true;
        viewportTileCache.set(key, entry);
        viewportTileCacheBytes += bytes;
      } else {
        diagnosticCount("viewportTileCacheOversized");
      }
    }
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      entry.canvas,
      viewportTileBleed * pixelRatio,
      viewportTileBleed * pixelRatio,
      viewportTileSize * pixelRatio,
      viewportTileSize * pixelRatio,
      tileX,
      tileY,
      viewportTileSize,
      viewportTileSize
    );
    ctx.restore();
    if (entry.bytes > viewportTileCacheMaxBytes) releaseViewportTile(entry);
  }
}

function renderMapImpl(ctx, project, assets, options = {}) {
  const { camera = { x: 0, y: 0, zoom: 1 }, width = ctx.canvas.clientWidth, height = ctx.canvas.clientHeight,
    grid = true, selectedIds = [], preview = null, marquee = null,
    includeLighting = project.lighting.enabled, editor = true, brushCursor = null,
    bypassTerrainTiles = false, terrainErasePreview = null, wallEndpointOverlay = null,
    deferPreviewNoise = false } = options;
  const previewObjects = Array.isArray(preview) ? preview : preview ? [preview] : [];
  const terrainPreviews = previewObjects.filter(object => object.type === "terrain");
  const scene = activeRenderScene?.project === project
    ? activeRenderScene
    : prepareRenderScene(project, assets, resolveRenderFloorId(project, options.floorId));
  const terrainPreviewUnderLighting = includeLighting || project.lighting.dayNight?.enabled ||
    (scene.objectsByType.get("lightRegion") ?? []).some(object => object.enabled !== false);
  const terrainPreviewsInContent = terrainPreviewUnderLighting ? terrainPreviews : [];
  const overlayPreviews = previewObjects.filter(object =>
    object.type !== "terrain" || !terrainPreviewUnderLighting);
  if (performance.now() - lastImageCleanup > 2000) {
    releaseUnusedImages(project);
    lastImageCleanup = performance.now();
  }
  const pixelRatio = ctx.canvas.width / Math.max(1, width);
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);
  const viewport = {
    left: -camera.x / camera.zoom,
    top: -camera.y / camera.zoom,
    right: (width - camera.x) / camera.zoom,
    bottom: (height - camera.y) / camera.zoom
  };
  if (!terrainErasePreview && terrainPreviewsInContent.length === 0 &&
      canUseViewportTileCache(project, camera, pixelRatio, includeLighting, editor)) {
    measurePhase("prepareViewportTileCache", () => drawCachedMapContent(
      ctx, project, assets, viewport, pixelRatio,
      viewportTileGlobalSignature(project, activeRenderScene?.floorId ?? null),
      activeRenderScene?.floorId ?? null
    ));
  } else {
    diagnosticCount("viewportTileCacheBypasses");
    drawMapContent(ctx, project, assets, viewport, includeLighting, editor, camera.zoom,
      bypassTerrainTiles, pixelRatio, selectedIds, terrainErasePreview, terrainPreviewsInContent,
      deferPreviewNoise);
  }
  ctx.globalAlpha = 1;
  drawGrid(ctx, project, grid, viewport);
  if (editor && brushCursor) {
    const radius = Math.max(1, brushCursor.size / 2);
    ctx.save();
    ctx.lineWidth = 1 / camera.zoom;
    ctx.strokeStyle = brushCursor.erasing ? "#e1847b" : "#f0d3ae";
    ctx.fillStyle = brushCursor.erasing ? "rgba(225,132,123,.12)" : "rgba(240,211,174,.10)";
    ctx.beginPath();
    if (brushCursor.shape === "square") {
      ctx.rect(brushCursor.x - radius, brushCursor.y - radius, radius * 2, radius * 2);
    } else if (brushCursor.mode === "organic") {
      const phase = (brushCursor.seed ?? 1) / 0xffffffff * Math.PI * 2;
      for (let index = 0; index < 32; index++) {
        const angle = index * Math.PI * 2 / 32;
        const variation = 1 + brushCursor.roughness *
          (0.14 * Math.sin(angle * 3 + phase) + 0.06 * Math.sin(angle * 7 - phase * 1.7));
        const x = brushCursor.x + Math.cos(angle) * radius * variation;
        const y = brushCursor.y + Math.sin(angle) * radius * variation;
        if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
    } else ctx.arc(brushCursor.x, brushCursor.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (brushCursor.blendMode && !brushCursor.erasing) {
      const innerRadius = Math.max(1, radius - Math.min(radius - 1, brushCursor.blendWidth ?? 32));
      ctx.beginPath();
      if (brushCursor.shape === "square") {
        ctx.rect(brushCursor.x - innerRadius, brushCursor.y - innerRadius,
          innerRadius * 2, innerRadius * 2);
      } else {
        ctx.arc(brushCursor.x, brushCursor.y, innerRadius, 0, Math.PI * 2);
      }
      ctx.setLineDash([3 / camera.zoom, 3 / camera.zoom]);
      ctx.strokeStyle = "rgba(240, 211, 174, .72)";
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }
  for (const id of selectedIds) {
    const object = scene.objectsById.get(id);
    if (object) drawSelection(ctx, object, camera.zoom, project);
  }
  if (editor) drawWallEndpointOverlay(ctx, project, wallEndpointOverlay, camera.zoom);
  for (const object of overlayPreviews) {
    drawPreviewObject(ctx, object, project, assets,
      project.layers.find(layer => layer.id === object.layerId), deferPreviewNoise);
  }
  if (marquee) {
    ctx.save();
    ctx.strokeStyle = "#f5d6ad";
    ctx.fillStyle = "rgba(214, 167, 114, .12)";
    ctx.lineWidth = 1 / camera.zoom;
    ctx.setLineDash([5 / camera.zoom, 3 / camera.zoom]);
    ctx.fillRect(marquee.x, marquee.y, marquee.w, marquee.h);
    ctx.strokeRect(marquee.x, marquee.y, marquee.w, marquee.h);
    ctx.restore();
  }
  ctx.restore();
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});

function writeUint32(target, offset, value) {
  target[offset] = value >>> 24;
  target[offset + 1] = value >>> 16;
  target[offset + 2] = value >>> 8;
  target[offset + 3] = value;
}

function pngChunk(type, data = new Uint8Array()) {
  const name = new TextEncoder().encode(type);
  const chunk = new Uint8Array(data.length + 12);
  writeUint32(chunk, 0, data.length);
  chunk.set(name, 4);
  chunk.set(data, 8);
  let crc = 0xffffffff;
  for (let index = 4; index < chunk.length - 4; index++) {
    crc = crcTable[(crc ^ chunk[index]) & 0xff] ^ (crc >>> 8);
  }
  writeUint32(chunk, chunk.length - 4, (crc ^ 0xffffffff) >>> 0);
  return chunk;
}

async function waitForExportImages(project, assets) {
  const usedIds = new Set(project.objects.flatMap(object =>
    [object.type === "image" ? object.assetId : null, object.fillAssetId].filter(Boolean)));
  await Promise.all(assets.filter(asset => usedIds.has(asset.id)).map(asset => {
    const image = imageForAsset(asset);
    if (image.complete) {
      return image.naturalWidth
        ? Promise.resolve()
        : Promise.reject(new Error(`O asset "${asset.name}" não pôde ser decodificado para exportação.`));
    }

    return new Promise((resolve, reject) => {
      image.addEventListener("load", () => resolve(), { once: true });
      image.addEventListener("error", () => reject(new Error(`O asset "${asset.name}" não pôde ser decodificado para exportação.`)), { once: true });
    });
  }));
}

async function waitForProjectNoisePatterns(project, signal) {
  const ids = [...new Set((project.objects ?? []).map(object => object.noisePatternId).filter(Boolean))];
  await Promise.all(ids.map(async id => {
    signal?.throwIfAborted();
    try {
      await loadNoisePattern(id);
    } catch (error) {
      if (signal?.aborted) throw error;
      diagnosticCount("noisePatternLoadFailures");
      window.dispatchEvent(new CustomEvent("atlas-noise-pattern-error", {
        detail: { patternId: id, message: error instanceof Error ? error.message : String(error) }
      }));
    }
  }));
  signal?.throwIfAborted();
}

export async function waitForTerrainAssets(strokes, assets) {
  const ids = new Set(strokes.map(stroke => stroke.fillAssetId).filter(Boolean));
  const lookup = new Map(assets.map(asset => [asset.id, asset]));
  await Promise.all([...ids].map(async id => {
    const asset = lookup.get(id);
    if (!asset) throw new Error(`Uma pincelada de terreno referencia o asset ausente "${id}".`);
    const image = imageForAsset(asset);
    try {
      await waitForImageLoad(image);
    } catch (error) {
      throw new Error(`Não foi possível decodificar a textura "${asset.name}" durante a conversão do terreno: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error(`A textura "${asset.name}" foi decodificada sem dimensões válidas.`);
    }
  }));
}

export async function waitForTerrainSurfaceTiles(project) {
  const tiles = (project.terrainSurfaces ?? []).flatMap(surface =>
    surface.tiles.map(tile => ({
      id: terrainTileAssetId(project, surface, tile),
      dataUrl: tile.dataUrl,
      name: `Terreno ${tile.x},${tile.y}`
    })));
  await Promise.all(tiles.map(async tile => {
    const image = imageForAsset(tile);
    try {
      await waitForImageLoad(image);
    } catch (error) {
      throw new Error(`Não foi possível decodificar ${tile.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!image.naturalWidth || image.naturalWidth !== 512 || image.naturalHeight !== 512) {
      throw new Error(`${tile.name} não possui as dimensões esperadas de 512 × 512 px.`);
    }
  }));
}

export async function waitForPathRasterTiles(paths) {
  const tiles = paths.flatMap(path => (path.pathRaster?.tiles ?? []).map(tile => ({
    id: `path-raster:${path.id}:${tile.x},${tile.y}`,
    dataUrl: tile.dataUrl,
    name: `Caminho ${path.id}, tile ${tile.x},${tile.y}`
  })));
  await Promise.all(tiles.map(async tile => {
    const image = imageForAsset(tile);
    try {
      await waitForImageLoad(image);
    } catch (error) {
      throw new Error(`Não foi possível decodificar ${tile.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (image.naturalWidth !== 512 || image.naturalHeight !== 512) {
      throw new Error(`${tile.name} não possui as dimensões esperadas de 512 × 512 px.`);
    }
  }));
}

function rotatedPathTileBounds(path, tile) {
  const center = { x: path.w / 2, y: path.h / 2 };
  const angle = path.rotation * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const points = [
    { x: tile.x, y: tile.y },
    { x: tile.x + 512, y: tile.y },
    { x: tile.x + 512, y: tile.y + 512 },
    { x: tile.x, y: tile.y + 512 }
  ].map(point => ({
    x: path.x + center.x + (point.x - center.x) * cosine - (point.y - center.y) * sine,
    y: path.y + center.y + (point.x - center.x) * sine + (point.y - center.y) * cosine
  }));
  return {
    left: Math.min(...points.map(point => point.x)),
    top: Math.min(...points.map(point => point.y)),
    right: Math.max(...points.map(point => point.x)),
    bottom: Math.max(...points.map(point => point.y))
  };
}

async function waitForPathRasterTilesInViewport(project, viewport) {
  const tiles = (project.objects ?? []).flatMap(path => (path.pathRaster?.tiles ?? [])
    .filter(tile => {
      const bounds = rotatedPathTileBounds(path, tile);
      return bounds.left < viewport.right && bounds.right > viewport.left &&
        bounds.top < viewport.bottom && bounds.bottom > viewport.top;
    })
    .map(tile => ({
      id: `path-raster:${path.id}:${tile.x},${tile.y}`,
      dataUrl: tile.dataUrl,
      name: `Caminho ${path.id}, tile ${tile.x},${tile.y}`
    })));
  await Promise.all(tiles.map(async tile => {
    const image = imageForAsset(tile);
    try {
      await waitForImageLoad(image);
    } catch (error) {
      throw new Error(`Não foi possível decodificar ${tile.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (image.naturalWidth !== 512 || image.naturalHeight !== 512) {
      throw new Error(`${tile.name} não possui as dimensões esperadas de 512 × 512 px.`);
    }
  }));
}

function releasePathRasterImages(project) {
  const pathRasterPrefixes = new Set((project.objects ?? [])
    .filter(object => object.type === "path" && object.pathRaster)
    .map(object => `path-raster:${object.id}:`));
  for (const id of [...loadedImages.keys()]) {
    const separator = id.lastIndexOf(":");
    if (!lastRenderedAssetIds.has(id) && separator >= 0 &&
        pathRasterPrefixes.has(id.slice(0, separator + 1))) {
      releaseDecodedImage(id);
    }
  }
}

async function waitForTerrainSurfaceTilesInViewport(project, viewport) {
  const tiles = (project.terrainSurfaces ?? []).flatMap(surface => surface.tiles
    .filter(tile => {
      const left = tile.x * terrainTileSize;
      const top = tile.y * terrainTileSize;
      return left < viewport.right && left + terrainTileSize > viewport.left &&
        top < viewport.bottom && top + terrainTileSize > viewport.top;
    })
    .map(tile => ({
      id: terrainTileAssetId(project, surface, tile),
      dataUrl: tile.dataUrl,
      name: `Terreno ${tile.x},${tile.y}`
    })));
  await Promise.all(tiles.map(async tile => {
    const image = imageForAsset(tile);
    try {
      await waitForImageLoad(image);
    } catch (error) {
      throw new Error(`Não foi possível decodificar ${tile.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }));
}

export function estimatePngExportWorkingSet(project, assets, {
  resolutionScale = 1,
  bandHeight = 128,
  tileSize = 512,
  floorId
} = {}) {
  if (!Number.isInteger(resolutionScale) || resolutionScale < 1 || resolutionScale > 4) {
    throw new Error("A resolução PNG deve ser um fator inteiro entre 1× e 4×.");
  }
  if (!Number.isInteger(bandHeight) || bandHeight < 1 || bandHeight > 2048) {
    throw new Error("A altura estimada da banda PNG está fora do limite seguro.");
  }
  if (!Number.isInteger(tileSize) || tileSize < 128 || tileSize > 2048) {
    throw new Error("O tamanho estimado do mosaico PNG está fora do limite seguro.");
  }
  const outputWidth = project.width * resolutionScale;
  const outputHeight = project.height * resolutionScale;
  const outputPixels = outputWidth * outputHeight;
  if (!Number.isSafeInteger(outputPixels) || outputWidth > 0x7fffffff || outputHeight > 0x7fffffff ||
      outputWidth * 4 + 1 > 0xffffffff) {
    throw new Error("As dimensões solicitadas excedem os limites numéricos do formato PNG ou do navegador.");
  }
  const usedAssetIds = new Set(project.objects.flatMap(object =>
    [object.type === "image" ? object.assetId : null, object.fillAssetId].filter(Boolean)));
  const decodedAssetsBytes = assets.reduce((sum, asset) => usedAssetIds.has(asset.id)
    ? sum + Math.max(0, asset.width ?? 0) * Math.max(0, asset.height ?? 0) * 4 : sum, 0);
  const surfaceTileCount = (project.terrainSurfaces ?? []).reduce((count, surface) =>
    count + surface.tiles.length, 0);
  const pathRasterTileCount = (project.objects ?? []).reduce((count, object) =>
    count + (object.pathRaster?.tiles?.length ?? 0), 0);
  const outputRgbaBytes = outputPixels * 4;
  const largestBandRgbaBytes = outputWidth * Math.min(bandHeight, outputHeight) * 4;
  const scopedBleedLayerIds = floorId === undefined || floorId === null
    ? null
    : new Set(project.layers.filter(layer => layer.visible &&
      (layer.floorId === null || layer.floorId === floorId)).map(layer => layer.id));
  const bleedObjects = scopedBleedLayerIds
    ? project.objects.filter(object => scopedBleedLayerIds.has(object.layerId))
    : project.objects ?? [];
  const pathBleed = Math.max(2, ...bleedObjects
    .filter(object => object.type === "path")
    .map(object => pathVisualBleed(object) * resolutionScale));
  const wallBleed = Math.max(0, ...bleedObjects
    .filter(object => object.type === "wall")
    .map(object => Math.max(0, object.thickness ?? 8) * resolutionScale / 2 + 3));
  const bleedPixels = Math.ceil(Math.max(pathBleed, wallBleed));
  const largestTileRgbaBytes = (Math.min(tileSize, outputWidth) + bleedPixels * 2) *
    (Math.min(bandHeight, outputHeight) + bleedPixels * 2) * 4;
  const decodedTerrainBytes = Math.min(surfaceTileCount * 512 * 512 * 4, terrainTileCacheMaxBytes);
  const decodedPathRasterBytes = pathRasterTileCount
    ? Math.min(pathRasterTileCount * 512 * 512 * 4, 40 * 1024 * 1024)
    : 0;
  const cacheBudget = decodedImageCacheTargetBytes + Math.max(0, terrainTileCacheMaxBytes - decodedTerrainBytes);
  const estimatedPeakBytes = Math.ceil(outputRgbaBytes * 2.2 + largestBandRgbaBytes +
    largestTileRgbaBytes + decodedAssetsBytes + decodedTerrainBytes + decodedPathRasterBytes +
    cacheBudget + EXPORT_SAFETY_MARGIN_BYTES);
  return {
    outputWidth,
    outputHeight,
    outputPixels,
    outputRgbaBytes,
    decodedAssetsBytes,
    decodedTerrainBytes,
    decodedPathRasterBytes,
    largestBandRgbaBytes,
    largestTileRgbaBytes,
    bleedPixels,
    estimatedPeakBytes,
    limitBytes: MAX_EXPORT_ESTIMATED_BYTES
  };
}

async function renderFullMapImpl(project, assets, options = {}) {
  if (typeof CompressionStream === "undefined") {
    throw new Error("Este navegador não oferece compressão PNG em fluxo. Use Edge ou Chrome atuais para exportar mapas grandes.");
  }
  const floorId = resolveRenderFloorId(project, options.floorId);
  const resolutionScale = options.resolutionScale ?? 1;
  const tileSize = options.tileSize ?? 512;
  if (!Number.isInteger(tileSize) || tileSize < 128 || tileSize > 2048) {
    throw new Error("O tamanho do mosaico PNG deve estar entre 128 e 2048 pixels.");
  }
  const initialEstimate = estimatePngExportWorkingSet(project, assets, { resolutionScale, tileSize, floorId });
  if (initialEstimate.estimatedPeakBytes > initialEstimate.limitBytes) {
    const estimateMiB = (initialEstimate.estimatedPeakBytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 0 });
    const limitMiB = (initialEstimate.limitBytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 0 });
    throw new Error(`A exportação foi bloqueada antes de alocar recursos: a estimativa conservadora de pico é ${estimateMiB} MiB, acima do limite operacional de ${limitMiB} MiB. Reduza a resolução ou as dimensões do mapa e tente novamente. A estimativa não representa a memória total disponível no navegador.`);
  }
  const { outputWidth, outputHeight, outputPixels } = initialEstimate;
  options.onStage?.("Carregando noise patterns locais");
  options.signal?.throwIfAborted();
  await waitForProjectNoisePatterns(project, options.signal);
  options.onStage?.("Decodificando imagens de origem");
  options.signal?.throwIfAborted();
  await waitForExportImages(project, assets);
  options.signal?.throwIfAborted();

  const bandHeight = Math.max(1, Math.min(128, Math.floor(16 * 1024 * 1024 / (outputWidth * 4))));
  const estimate = estimatePngExportWorkingSet(project, assets, { resolutionScale, bandHeight, tileSize, floorId });
  if (estimate.estimatedPeakBytes > estimate.limitBytes) {
    throw new Error("A estimativa de memória da exportação excede o limite operacional de 768 MiB. Reduza a resolução ou exporte uma área menor do mapa.");
  }
  const margin = estimate.bleedPixels;
  const bands = Math.ceil(outputHeight / bandHeight);
  const pngParts = [];
  const header = new Uint8Array(13);
  writeUint32(header, 0, outputWidth);
  writeUint32(header, 4, outputHeight);
  header[8] = 8;
  header[9] = 6;
  pngParts.push(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", header));

  let compressor;
  try {
    compressor = new CompressionStream("deflate");
  } catch (error) {
    throw new Error(`Não foi possível iniciar a compressão PNG: ${error instanceof Error ? error.message : String(error)}`);
  }
  const writer = compressor.writable.getWriter();
  const drain = (async () => {
    const reader = compressor.readable.getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value?.length) pngParts.push(pngChunk("IDAT", value));
    }
  })();

  try {
    options.onStage?.("Rasterizando e comprimindo bandas PNG");
    for (let band = 0; band < bands; band++) {
      options.signal?.throwIfAborted();
      const y = band * bandHeight;
      const height = Math.min(bandHeight, outputHeight - y);
      const tiles = [];
      // The export composition is canonicalized at 512 px. User-facing tileSize
      // remains validated and used by the working-set estimate, but it must not
      // change pixels or raster boundaries.
      const exportTileSize = 512;
      for (let x = 0; x < outputWidth; x += exportTileSize) {
        options.signal?.throwIfAborted();
        const width = Math.min(exportTileSize, outputWidth - x);
        diagnosticCount("exportTilesRendered");
        let canvas;
        try {
          canvas = document.createElement("canvas");
          canvas.width = width + margin * 2;
          canvas.height = height + margin * 2;
          if (canvas.width !== width + margin * 2 || canvas.height !== height + margin * 2) {
            throw new Error("O navegador recusou as dimensões do canvas temporário.");
          }
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) throw new Error("O navegador não conseguiu criar um canvas de mosaico.");
          await waitForTerrainSurfaceTilesInViewport(project, {
            left: (x - margin) / resolutionScale,
            top: (y - margin) / resolutionScale,
            right: (x + width + margin) / resolutionScale,
            bottom: (y + height + margin) / resolutionScale
          });
          await waitForPathRasterTilesInViewport(project, {
            left: (x - margin) / resolutionScale,
            top: (y - margin) / resolutionScale,
            right: (x + width + margin) / resolutionScale,
            bottom: (y + height + margin) / resolutionScale
          });
          renderMap(ctx, project, assets, {
            camera: { x: margin - x, y: margin - y, zoom: resolutionScale },
            width: canvas.width,
            height: canvas.height,
            grid: options.includeGrid ?? project.grid.visible,
            selectedIds: [],
            includeLighting: options.includeLighting ?? project.lighting.enabled,
            floorId,
            editor: false,
            bypassTerrainTiles: true,
            bypassProceduralPatternCache: true
          });
          tiles.push({ x, width, pixels: ctx.getImageData(margin, margin, width, height).data });
        } catch (error) {
          throw new Error(`Falha ao rasterizar mosaico PNG em ${x},${y}: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
          if (canvas) {
            canvas.width = 1;
            canvas.height = 1;
          }
        }
      }

      let scanline;
      try {
        scanline = new Uint8Array(outputWidth * 4 + 1);
      } catch (error) {
        throw new Error(`Sem memória para montar uma linha PNG de ${outputWidth.toLocaleString("pt-BR")} pixels: ${error instanceof Error ? error.message : String(error)}`);
      }
      for (let row = 0; row < height; row++) {
        options.signal?.throwIfAborted();
        for (const tile of tiles) {
          const sourceStart = row * tile.width * 4;
          scanline.set(tile.pixels.subarray(sourceStart, sourceStart + tile.width * 4), 1 + tile.x * 4);
        }
        await writer.write(scanline);
      }
      tiles.length = 0;
      releasePathRasterImages(project);
      options.onProgress?.(band + 1, bands, "rasterize");
      diagnosticCount("exportBandsCompleted");
      if (band % 4 === 3) {
        await new Promise(resolve => {
          if (document.visibilityState === "hidden" || typeof requestAnimationFrame !== "function") {
            setTimeout(resolve, 0);
          } else requestAnimationFrame(resolve);
        });
      }
    }
    await writer.close();
    options.onStage?.("Finalizando o arquivo PNG");
    await drain;
  } catch (error) {
    await writer.abort(error).catch(() => {});
    await drain.catch(() => {});
    pngParts.length = 0;
    releasePathRasterImages(project);
    throw error;
  }
  pngParts.push(pngChunk("IEND"));
  try {
    const blob = new Blob(pngParts, { type: "image/png" });
    if (!blob.size) throw new Error("O navegador retornou um Blob PNG vazio.");
    pngParts.length = 0;
    options.onStage?.("Concluído");
    return blob;
  } catch (error) {
    pngParts.length = 0;
    throw new Error(`O navegador não conseguiu montar o PNG final (${error instanceof Error ? error.message : "memória/armazenamento insuficiente"}). O projeto não foi alterado. Reduza a resolução ou as dimensões do mapa e tente novamente.`);
  }
}

export async function renderFullMap(project, assets, options = {}) {
  diagnosticCount("pngExports");
  return measureAsyncPhase("renderFullMap", () => renderFullMapImpl(project, assets, options)).then(blob => {
    diagnosticCount("pngExportBytes", blob.size);
    return blob;
  }, error => {
    diagnosticCount("pngExportFailures");
    throw error;
  });
}
