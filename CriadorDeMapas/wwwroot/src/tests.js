import {
  addObject, createProject, FORMAT_VERSION, layerAllows, moveObjectsToLayer, newObject, sortLayers, validateProject,
  exceedsTerrainSurfaceLimits, projectAssetCharacterCountExceedsLimit, projectFileSizeExceedsLimit,
  MAX_MAP_DIMENSION, MAX_PROJECT_ASSET_CHARS, MAX_PROJECT_FILE_BYTES, MAX_PROJECT_OBJECTS,
  MAX_PROJECT_TERRAIN_CHARS, MAX_PROJECT_TERRAIN_SURFACES, MAX_PROJECT_TERRAIN_TILES
} from "./model.js";
import { parseProjectFile, serializeProjectFile } from "./project-file.js";
import { createAtlasMapPackage } from "./atlas-map-package.js";
import { prepareLocalExport } from "./local-export-destinations.js";
import {
  createAngularSegmentQuery, distanceToSegment, hexCellCenter, hexCellVertices, hexGridSegments,
  isSimplePolygon, nearestHexCell, normalizePointsToBounds, objectBounds,
  objectIntersectsRectangle, objectWorldPoints, polylineSegments, screenToWorld, segmentIntersection, smoothCurveSegments,
  flattenSmoothCurve, snapGridPoint,
  snapHexPoint, visibilityPolygon, worldToScreen, zoomAt
} from "./geometry.js";
import { DocumentHistory } from "./history.js";
import { fileToAsset, getAssetImportDiagnostics, probeImageDimensions, resetAssetImportDiagnostics, setAssetImportDiagnosticsEnabled } from "./asset-import.js";
import { inspectEmbeddedPng, inspectPngBlob } from "./png-validation.js";
import {
  alphaOcclusionSegments, applyNoiseVariation, blockingSegments, clearRendererCache, drawPanPreviewFrame, drawTerrainStrokeToContext,
  drawPathRasterSource, estimatePngExportWorkingSet, getRendererDiagnostics, invalidateAssetCache,
  invalidateRenderScene, invalidateTerrainTiles, renderFullMap,
  pathVisualBleed, renderMap, resetRendererDiagnostics, setRendererDiagnosticsEnabled, setViewportTileCacheEnabled,
  setViewportTileCacheTileSize, waitForPathRasterTiles, waitForTerrainAssets, waitForTerrainSurfaceTiles
} from "./renderer.js";
import { createCanvas2DRenderer } from "./canvas-renderer.js";
import { PATH_RASTER_TILE_SIZE, rasterizeFreehandPath } from "./path-raster.js";
import { assertRendererBackend, normalizeRenderOptions } from "./renderer-interface.js";
import {
  assetPathDetails, filterAndPageAssets, getAssetLibraryFacets, getAssetThumbnail, getAssetThumbnailDiagnostics,
  prepareProjectAssetReplacement,
  summarizeAssetLibrary,
  normalizeAssetMetadata, reconcileFolderAssets, setAssetThumbnail, walkAssetDirectory
} from "./asset-library.js";
import { layerTypeForObjectType, objectTypeForTool, resolveToolLayer } from "./layer-policy.js";
import {
  layerDuplicationImpact, layerRemovalImpact, prepareLayerDuplication, prepareLayerRemoval
} from "./layer-operations.js";
import {
  floorDuplicationImpact, floorRemovalImpact, prepareFloorDuplication, prepareFloorRemoval,
  resolveVisibleFloor
} from "./floor-operations.js";
import { getToolHelp, toolHelp } from "./tool-help.js";
import { migrateLegacyTerrain, rasterizeTerrainOperation } from "./terrain-surface.js";
import {
  deletePrefab, deleteProject, listAssetMetadata, listAssets, listPrefabs, loadAssetMetadata, loadProject, openDatabase,
  scanAssetLibrarySnapshot,
  removeAsset, saveAsset, saveAssetMetadata, savePrefab, saveProject
} from "./storage.js";
import { createPrefab, preparePrefabInsertion, validatePrefab } from "./prefabs.js";
import {
  clearNoisePatternCache, getNoisePatternDiagnostics, listNoisePatterns, loadNoisePattern
} from "./noise-patterns.js";
import {
  flattenWallPath, wallJunctionGeometry, wallSurfaceGeometry, wallTextureQuads
} from "./wall-geometry.js";
import {
  checkWallEndpointConnection, connectWallEndpoints, connectWallOpening, connectedWallMovementIds,
  createWallTopology, disconnectWallEndpoint, moveWallAnchor, removeWallRelationships,
  unlinkWallOpening, validateWallTopology,
  WALL_ENDPOINT_SNAP_TOLERANCE
} from "./wall-topology.js";
import { getRepeatableTextureDiagnostics, prepareRepeatableTexture, releaseRepeatableTexture } from "./texture-patterns.js";
import { eraseVectorStrokesAt } from "./stroke-eraser.js";
import {
  appendDistributedObjects, appendDistributionRoutePoint, createObjectDistributionPlanner,
  createSeededRandom, finishObjectDistribution, planObjectDistribution
} from "./object-distribution.js";
import {
  effectiveBlocksLight, planLightBlockingSelection, summarizeLightBlockingSelection,
  supportsLightOcclusion, withLightBlockingState
} from "./light-occlusion.js";
import { createFrameScheduler } from "./frame-scheduler.js";
import {
  filterSelectableObjects, isSelectableObject, normalizeSelectionFilter,
  selectionFilterForTypes, SELECTABLE_OBJECT_TYPES
} from "./selection-filter.js";

const results = [];
const resultsElement = document.getElementById("results");
function test(name, run) {
  try { run(); results.push(`PASS ${name}`); }
  catch (error) { results.push(`FAIL ${name}: ${error.message}`); }
}
test("scheduler de render agrupa entradas, usa o valor mais recente e permite cancelamento", () => {
  const callbacks = new Map();
  const cancelled = [];
  let nextFrameId = 0;
  let latestValue = 0;
  let renderedValue = 0;
  const scheduler = createFrameScheduler(
    () => { renderedValue = latestValue; },
    callback => {
      const id = ++nextFrameId;
      callbacks.set(id, callback);
      return id;
    },
    id => {
      cancelled.push(id);
      callbacks.delete(id);
    }
  );
  latestValue = 1;
  assert(scheduler.schedule(), "O primeiro evento não agendou um frame.");
  latestValue = 2;
  assert(!scheduler.schedule(), "Um evento do mesmo frame criou outro agendamento.");
  latestValue = 3;
  assert(!scheduler.schedule() && callbacks.size === 1,
    "Eventos intermediários não foram agrupados em um único frame.");
  const [frameId, callback] = callbacks.entries().next().value;
  callbacks.delete(frameId);
  callback();
  assert(renderedValue === 3, "O frame não renderizou o estado mais recente.");
  assert(scheduler.schedule(), "O scheduler não aceitou um novo frame após a execução.");
  assert(scheduler.cancel() && cancelled.length === 1 && callbacks.size === 0,
    "O frame pendente não foi cancelado.");
  assert(!scheduler.cancel(), "Cancelar sem frame pendente deveria ser uma operação nula.");
});
function assert(value, message) { if (!value) throw new Error(message); }
function near(a, b, epsilon = 1e-7) { return Math.abs(a - b) < epsilon; }
function pngBlobFromDataUrl(dataUrl) {
  const match = /^data:image\/png;base64,([A-Za-z\d+/]+=*)$/.exec(dataUrl);
  if (!match) throw new Error("A fixture de teste não contém um PNG Base64 válido.");
  return new Blob([Uint8Array.from(atob(match[1]), character => character.charCodeAt(0))],
    { type: "image/png" });
}
test("normalização de caminhos mantém os pontos e suporta traçados longos", () => {
  const points = Array.from({ length: 20_000 }, (_, index) => ({
    x: index - 10_000, y: Math.sin(index / 100) * 40
  }));
  const normalized = normalizePointsToBounds(points);
  assert(normalized.x === -10_000 && normalized.w === 19_999 &&
    normalized.y < -39.9 && normalized.h > 79.8 &&
    normalized.points.length === points.length &&
    near(normalized.points[0].x, 0) && near(normalized.points.at(-1).x, 1) &&
    normalized.points.every(point => point.x >= 0 && point.x <= 1 &&
      point.y >= 0 && point.y <= 1),
  "O traçado longo não foi normalizado corretamente sem perder seus pontos.");
});
test("prévia raster de pan desloca o frame e preenche as áreas expostas", () => {
  const source = document.createElement("canvas");
  source.width = 2;
  source.height = 1;
  const sourceContext = source.getContext("2d");
  sourceContext.fillStyle = "#ff0000";
  sourceContext.fillRect(0, 0, 1, 1);
  sourceContext.fillStyle = "#00ff00";
  sourceContext.fillRect(1, 0, 1, 1);
  const target = document.createElement("canvas");
  target.width = 4;
  target.height = 1;
  const targetContext = target.getContext("2d");
  drawPanPreviewFrame(targetContext, source, 1, 0, "#202720");
  const pixels = targetContext.getImageData(0, 0, 4, 1).data;
  assert(pixels[0] === 0x20 && pixels[1] === 0x27 && pixels[2] === 0x20 &&
    pixels[4] === 0xff && pixels[5] === 0 &&
    pixels[8] === 0 && pixels[9] === 0xff &&
    pixels[12] === 0x20 && pixels[13] === 0x27 && pixels[14] === 0x20,
  "O pan rasterizado não preservou o deslocamento inteiro nem o preenchimento do canvas.");
});
function testPngDataUrl(width = 1, height = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.toDataURL("image/png");
}
function appendPngChunk(dataUrl, type, text) {
  const prefix = "data:image/png;base64,";
  const source = Uint8Array.from(atob(dataUrl.slice(prefix.length)), character => character.charCodeAt(0));
  const payload = new TextEncoder().encode(text);
  const chunk = new Uint8Array(payload.length + 12);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, payload.length);
  for (let index = 0; index < 4; index++) chunk[4 + index] = type.charCodeAt(index);
  chunk.set(payload, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, payload.length + 8)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  view.setUint32(payload.length + 8, (crc ^ 0xffffffff) >>> 0);
  const insertion = 33;
  const bytes = new Uint8Array(source.length + chunk.length);
  bytes.set(source.subarray(0, insertion));
  bytes.set(chunk, insertion);
  bytes.set(source.subarray(insertion), insertion + chunk.length);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return `${prefix}${btoa(binary)}`;
}

test("texturas repetíveis preservam a máscara alfa e suavizam padrões opacos sem alterar a fonte", () => {
  const source = document.createElement("canvas");
  source.width = 18;
  source.height = 12;
  const sourceContext = source.getContext("2d", { willReadFrequently: true });
  const sourcePixels = sourceContext.createImageData(source.width, source.height);
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      const index = (y * source.width + x) * 4;
      sourcePixels.data[index] = x * 13;
      sourcePixels.data[index + 1] = y * 18;
      sourcePixels.data[index + 2] = (x * 7 + y * 11) % 256;
      sourcePixels.data[index + 3] = x < 3 ? 0 : 255;
    }
  }
  sourceContext.putImageData(sourcePixels, 0, 0);
  const original = sourceContext.getImageData(0, 0, source.width, source.height).data;
  const prepared = prepareRepeatableTexture(source);
  assert(prepared.width === source.width && prepared.height === source.height,
    "A preparação alterou as dimensões de uma textura com transparência.");
  assert(prepareRepeatableTexture(source) === prepared,
    "O tile preparado não foi reutilizado pelo cache.");
  const output = prepared.getContext("2d", { willReadFrequently: true })
    .getImageData(0, 0, prepared.width, prepared.height).data;
  for (let index = 3; index < output.length; index += 4) {
    assert(output[index] === original[index], "A preparação alterou a máscara alfa da textura.");
  }
  const sourceAfter = sourceContext.getImageData(0, 0, source.width, source.height).data;
  assert(original.every((value, index) => value === sourceAfter[index]),
    "O asset original foi alterado.");

  const opaqueSource = document.createElement("canvas");
  opaqueSource.width = 18;
  opaqueSource.height = 12;
  const opaqueContext = opaqueSource.getContext("2d", { willReadFrequently: true });
  const opaquePixels = opaqueContext.createImageData(opaqueSource.width, opaqueSource.height);
  for (let y = 0; y < opaqueSource.height; y++) {
    for (let x = 0; x < opaqueSource.width; x++) {
      const index = (y * opaqueSource.width + x) * 4;
      opaquePixels.data[index] = x * 13;
      opaquePixels.data[index + 1] = y * 18;
      opaquePixels.data[index + 2] = (x * 7 + y * 11) % 256;
      opaquePixels.data[index + 3] = 255;
    }
  }
  opaqueContext.putImageData(opaquePixels, 0, 0);
  const opaqueOriginal = opaqueContext.getImageData(0, 0, opaqueSource.width, opaqueSource.height).data;
  const opaquePrepared = prepareRepeatableTexture(opaqueSource);
  assert(opaquePrepared.width === opaqueSource.width * 2 &&
    opaquePrepared.height === opaqueSource.height * 2,
  "O padrão opaco não recebeu extensão proporcional.");
  const opaqueOutput = opaquePrepared.getContext("2d", { willReadFrequently: true })
    .getImageData(0, 0, opaquePrepared.width, opaquePrepared.height).data;
  const equalPixel = (first, second) =>
    [0, 1, 2, 3].every(channel => Math.abs(opaqueOutput[first + channel] - opaqueOutput[second + channel]) <= 1);
  for (let y = 0; y < opaquePrepared.height; y++) {
    assert(equalPixel(y * opaquePrepared.width * 4,
      (y * opaquePrepared.width + opaquePrepared.width - 1) * 4),
      "A borda esquerda não se conecta à direita.");
  }
  for (let x = 0; x < opaquePrepared.width; x++) {
    assert(equalPixel(x * 4, ((opaquePrepared.height - 1) * opaquePrepared.width + x) * 4),
      "A borda superior não se conecta à inferior.");
  }
  const opaqueSourceAfter = opaqueContext.getImageData(0, 0, opaqueSource.width, opaqueSource.height).data;
  assert(opaqueOriginal.every((value, index) => value === opaqueSourceAfter[index]),
    "O asset original foi alterado.");
  const fastSource = document.createElement("canvas");
  fastSource.width = fastSource.height = 96;
  const fastContext = fastSource.getContext("2d", { willReadFrequently: true });
  const fastPixels = fastContext.createImageData(fastSource.width, fastSource.height);
  for (let index = 0; index < fastPixels.data.length; index += 4) {
    fastPixels.data[index] = (index * 3) % 256;
    fastPixels.data[index + 1] = (index * 7) % 256;
    fastPixels.data[index + 2] = (index * 11) % 256;
    fastPixels.data[index + 3] = 255;
  }
  fastContext.putImageData(fastPixels, 0, 0);
  const referenceSource = document.createElement("canvas");
  referenceSource.width = referenceSource.height = 96;
  referenceSource.getContext("2d").drawImage(fastSource, 0, 0);
  const reference = prepareRepeatableTexture(referenceSource);
  const optimized = prepareRepeatableTexture(fastSource, { assumeOpaque: true });
  const referencePixels = reference.getContext("2d", { willReadFrequently: true })
    .getImageData(0, 0, reference.width, reference.height).data;
  const optimizedPixels = optimized.getContext("2d", { willReadFrequently: true })
    .getImageData(0, 0, optimized.width, optimized.height).data;
  assert(reference.width === optimized.width && reference.height === optimized.height &&
    referencePixels.every((value, index) => value === optimizedPixels[index]),
  "A preparação otimizada de tiles opacos alterou pixels em relação ao caminho de referência.");
  releaseRepeatableTexture(referenceSource);
  releaseRepeatableTexture(fastSource);
  for (const [width, height] of [[8, 8], [17, 9], [7, 13]]) {
    const irregularSource = document.createElement("canvas");
    irregularSource.width = width;
    irregularSource.height = height;
    const irregularContext = irregularSource.getContext("2d");
    irregularContext.fillStyle = "#6b8754";
    irregularContext.fillRect(0, 0, width, height);
    const irregularPrepared = prepareRepeatableTexture(irregularSource);
    assert(irregularPrepared.width === width * 2 && irregularPrepared.height === height * 2 &&
      irregularPrepared.width / irregularPrepared.height === width / height,
    `A textura ${width}×${height} não preservou sua proporção.`);
    releaseRepeatableTexture(irregularSource);
  }
  assert([...output].some((value, index) => index % 4 === 3 && value === 0) &&
    getRepeatableTextureDiagnostics().estimatedBytes > 0,
  "A transparência ou o cache do tile preparado não foram preservados.");
  const oversized = { naturalWidth: 3000, naturalHeight: 1500 };
  assert(prepareRepeatableTexture(oversized) === oversized &&
    getRepeatableTextureDiagnostics().estimatedBytes <= getRepeatableTextureDiagnostics().maximumBytes,
  "Uma textura acima do orçamento gerou um canvas adicional sem limite.");
  assert(releaseRepeatableTexture(source) && releaseRepeatableTexture(opaqueSource) &&
    !releaseRepeatableTexture(source),
    "A invalidação seletiva do tile não foi idempotente.");
});

test("prefab preserva geometria relativa, transformação e referências compartilhadas", () => {
  const source = createProject("Prefab source");
  const imageLayer = source.layers.find(layer => layer.type === "assets");
  const textLayer = source.layers.find(layer => layer.type === "text");
  const sourceAsset = { id: "shared-source-asset", name: "source-image.png" };
  const sourceTexture = { id: "shared-source-texture", name: "source-texture.png" };
  const image = newObject("image", imageLayer, {
    x: 100, y: 120, w: 40, h: 20, rotation: 30, assetId: sourceAsset.id, name: sourceAsset.name
  });
  const text = newObject("text", textLayer, {
    x: 180, y: 130, w: 60, h: 35, text: "Entrada", fontSize: 18
  });
  const polygon = newObject("polygon", source.layers.find(layer => layer.type === "drawing"), {
    x: 185, y: 180, w: 30, h: 30, fillAssetId: sourceTexture.id,
    blocksLight: true,
    occlusionMode: "polygon",
    occlusionPoints: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.5, y: 0.9 }],
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: 1 }]
  });
  const wall = newObject("wall", source.layers.find(layer => layer.type === "occlusion"), {
    x: 200, y: 210, w: 40, h: 20, wallMode: "bezier", blocksLight: true,
    points: [
      { x: 0.1, y: 0.5, controlOut: { x: 0.2, y: 0.4 } },
      { x: 0.9, y: 0.5, controlIn: { x: 0.8, y: 0.6 } }
    ]
  });
  const path = newObject("path", source.layers.find(layer => layer.type === "drawing"), {
    x: 240, y: 220, w: 50, h: 20, pathKind: "road", pathWidth: 6,
    creationMode: "freehand", points: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }],
    pathRaster: { version: 1, tileSize: 512, tiles: [{ x: 512, y: 0, dataUrl: "stale-source-tile" }] }
  });
  const originalImage = JSON.stringify(image);
  const prefab = createPrefab({
    name: "Entrada da caverna",
    category: "Cavernas",
    objects: [image, text, polygon, wall, path],
    layers: source.layers,
    assets: [
      { ...sourceAsset, dataUrl: "must-not-be-copied" },
      { ...sourceTexture, dataUrl: "must-not-be-copied-either" }
    ]
  });
  const serialized = JSON.stringify(prefab);
  assert(prefab.formatVersion === 1 && prefab.objects.length === 5 &&
    prefab.assetReferences.length === 2 && !serialized.includes("dataUrl") &&
    !serialized.includes("must-not-be-copied") && !serialized.includes("stale-source-tile") &&
    JSON.stringify(image) === originalImage,
  "O prefab não foi versionado ou copiou o payload do asset.");
  assert(prefab.objects.every(object => object.sourceLayerId && !object.id && !object.layerId),
    "O prefab manteve IDs de objetos ou camadas do projeto de origem.");

  const target = createProject("Prefab target");
  target.assets = [
    { id: "target-asset", name: "target-image.png" },
    { id: "target-texture", name: "target-texture.png" }
  ];
  let missingRejected = false;
  try {
    preparePrefabInsertion(prefab, { project: target, position: { x: 300, y: 250 } });
  } catch (error) {
    missingRejected = error.message.includes("Escolha explicitamente");
  }
  assert(missingRejected, "A referência ausente não exigiu recuperação explícita.");
  const inserted = preparePrefabInsertion(prefab, {
    project: target, position: { x: 300, y: 250 }, scale: 2, rotation: 90,
    mirrorX: true, assetMap: {
      [sourceAsset.id]: "target-asset",
      [sourceTexture.id]: "target-texture"
    }
  });
  const insertedAgain = preparePrefabInsertion(prefab, {
    project: target, position: { x: 300, y: 250 }, scale: 2, rotation: 90,
    mirrorX: true, assetMap: {
      [sourceAsset.id]: "target-asset",
      [sourceTexture.id]: "target-texture"
    }
  });
  const insertedPolygon = inserted.find(object => object.type === "polygon");
  const insertedWall = inserted.find(object => object.type === "wall");
  const insertedPath = inserted.find(object => object.type === "path");
  assert(inserted.length === 5 && inserted[0].id !== image.id &&
    inserted[0].assetId === "target-asset" && near(inserted[0].w, 80) &&
    near(inserted[0].h, 40) && near(inserted[0].rotation, 60) &&
    inserted[0].mirrorX === true && inserted[1].mirrorX === true &&
    insertedPolygon.fillAssetId === "target-texture" && insertedPolygon.blocksLight &&
    insertedPolygon.points[0].x === 1 && insertedPolygon.points[1].x === 0 &&
    near(insertedPolygon.occlusionPoints[0].x, 0.9) &&
    insertedWall.blocksLight && insertedWall.points[0].x === 0.9 &&
    near(insertedWall.points[0].controlOut.x, 0.8) &&
    insertedPath.points[0].x === 0.9 && insertedPath.pathRaster === undefined &&
    inserted.every((object, index) => object.id !== insertedAgain[index].id),
  "Escala, rotação, espelhamento ou substituição de asset não foram aplicados.");
  assert(inserted.every(object => target.layers.some(layer => layer.id === object.layerId)),
    "A inserção não remapeou as camadas para o projeto de destino.");
  assert(validatePrefab(prefab) === prefab, "Um prefab válido foi rejeitado.");
  let incompatibleVersionRejected = false;
  try { validatePrefab({ ...prefab, formatVersion: 999 }); }
  catch { incompatibleVersionRejected = true; }
  assert(incompatibleVersionRejected, "Uma versão futura de prefab foi aceita silenciosamente.");
});
test("prefab remapeia nós, segmentos e aberturas para IDs novos", () => {
  const source = createProject("Connected prefab source");
  const layer = source.layers.find(item => item.type === "occlusion");
  const first = newObject("wall", layer, {
    id: "prefab-connected-first", x: 20, y: 30, w: 40, h: 10,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const second = newObject("wall", layer, {
    id: "prefab-connected-second", x: 65, y: 30, w: 40, h: 10,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const door = newObject("door", layer, {
    id: "prefab-connected-door", x: 32, y: 30, w: 10, h: 10,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  first.wallTopology = createWallTopology(first);
  second.wallTopology = createWallTopology(second);
  source.objects = [first, second, door];
  const connected = connectWallEndpoints(source, first.id, 1, second.id, 0, 10);
  const firstSourceWall = connected.objects[0];
  const withOpening = connectWallOpening(connected, door.id, first.id,
    firstSourceWall.wallTopology.segmentIds[0], 0.2, 0.7);
  const prefab = createPrefab({
    name: "Connected walls", objects: withOpening.objects, layers: source.layers, assets: []
  });
  const inserted = preparePrefabInsertion(prefab, {
    project: createProject("Connected prefab target"), position: { x: 200, y: 150 },
    scale: 1.5, rotation: 90, mirrorX: true
  });
  validateWallTopology({ objects: inserted });
  const [insertedFirst, insertedSecond] = inserted.filter(object => object.type === "wall");
  const insertedDoor = inserted.find(object => object.type === "door");
  assert(insertedFirst.wallTopology.nodeIds[1] === insertedSecond.wallTopology.nodeIds[0] &&
    insertedDoor.wallConnection.wallId === insertedFirst.id &&
    insertedDoor.wallConnection.segmentId === insertedFirst.wallTopology.segmentIds[0] &&
    insertedFirst.id !== first.id && insertedSecond.id !== second.id,
  "A inserção do prefab não isolou os IDs ou perdeu a topologia interna.");
});
test("prefab restringe camadas ao andar ativo e exige mapeamento quando há ambiguidade", () => {
  const project = createProject("Prefab floor scope");
  const firstFloor = project.floors[0];
  const secondFloor = { id: "prefab-floor-two", name: "Andar 2", order: 1, visible: true };
  project.floors.push(secondFloor);
  let order = Math.max(...project.layers.map(layer => layer.order)) + 1;
  const secondLayers = [];
  for (const layer of [...project.layers]) {
    if (layer.floorId !== firstFloor.id) continue;
    const copy = {
      ...layer, id: `prefab-floor-two-${layer.id}`, floorId: secondFloor.id,
      order: order++, backgroundFill: false
    };
    project.layers.push(copy);
    secondLayers.push(copy);
  }
  const sourceDrawing = firstFloor.id &&
    project.layers.find(layer => layer.floorId === firstFloor.id && layer.type === "drawing");
  const sourceObject = newObject("polygon", sourceDrawing, {
    id: "prefab-floor-source", x: 10, y: 10, w: 30, h: 30,
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]
  });
  const prefab = createPrefab({
    name: "Floor scoped", objects: [sourceObject],
    layers: project.layers, assets: project.assets
  });
  const targetDrawing = secondLayers.find(layer => layer.type === "drawing");
  const insertion = preparePrefabInsertion(prefab, {
    project, position: { x: 100, y: 100 }, activeFloorId: secondFloor.id,
    activeLayerId: sourceDrawing.id
  });
  assert(insertion[0].layerId === targetDrawing.id,
    "O prefab escolheu silenciosamente uma camada de outro andar.");
  const extraDrawing = {
    ...targetDrawing, id: "prefab-floor-two-extra", name: "Desenho extra", order: order++
  };
  project.layers.push(extraDrawing);
  let ambiguousRejected = false;
  try {
    preparePrefabInsertion(prefab, {
      project, position: { x: 100, y: 100 }, activeFloorId: secondFloor.id
    });
  } catch (error) {
    ambiguousRejected = error.message.includes("Escolha explicitamente");
  }
  const mapped = preparePrefabInsertion(prefab, {
    project, position: { x: 100, y: 100 }, activeFloorId: secondFloor.id,
    layerMap: { [prefab.layers[0].id]: extraDrawing.id }
  });
  assert(ambiguousRejected && mapped[0].layerId === extraDrawing.id,
    "Uma escolha ambígua não exigiu ou não respeitou o mapeamento explícito.");
  const sharedDrawing = {
    ...targetDrawing, id: "prefab-shared-drawing", name: "Desenho compartilhado",
    floorId: null, order: order++
  };
  project.layers.push(sharedDrawing);
  const sharedInsertion = preparePrefabInsertion(prefab, {
    project, position: { x: 100, y: 100 }, activeFloorId: secondFloor.id,
    activeLayerId: sharedDrawing.id
  });
  assert(sharedInsertion[0].layerId === sharedDrawing.id,
    "Uma camada compartilhada explicitamente selecionada não foi usada.");
});

test("pincel de distribuição reproduz posições e variações com a mesma semente", () => {
  const options = {
    points: [{ x: 200, y: 180 }, { x: 340, y: 180 }],
    brushSize: 120, density: 4, minSpacing: 12, scaleMin: 0.5, scaleMax: 1.5,
    rotationMin: -120, rotationMax: 120, opacityMin: 0.4, opacityMax: 1,
    seed: 87231, mapWidth: 600, mapHeight: 400,
    assets: [
      { id: "tree", width: 30, height: 45, probability: 100 },
      { id: "rock", width: 20, height: 18, probability: 45 }
    ]
  };
  const first = planObjectDistribution(options);
  const repeated = planObjectDistribution(options);
  assert(JSON.stringify(first) === JSON.stringify(repeated),
    "A mesma semente e os mesmos parâmetros não reproduziram o plano.");
  assert(first.length > 0 && first.every(item =>
    item.w >= 10 && item.w <= 45 && item.h >= 9 && item.h <= 67.5 &&
    item.rotation >= -120 && item.rotation <= 120 && item.opacity >= 0.4 && item.opacity <= 1),
  "Uma instância ficou fora das variações configuradas.");
});
test("pincel de distribuição amostra por distância, independente da frequência dos eventos", () => {
  const options = {
    points: [{ x: 30, y: 120 }, { x: 330, y: 120 }],
    brushSize: 120, density: 3, minSpacing: 10, scaleMin: 1, scaleMax: 1,
    rotationMin: 0, rotationMax: 0, seed: 912, mapWidth: 400, mapHeight: 240,
    assets: [{ id: "tree", width: 4, height: 4, probability: 100 }]
  };
  const sparse = planObjectDistribution(options);
  const dense = planObjectDistribution({
    ...options,
    points: Array.from({ length: 21 }, (_, index) => ({ x: 30 + index * 15, y: 120 }))
  });
  assert(sparse.length === dense.length && sparse.every((item, index) =>
    near(item.centerX, dense[index].centerX, 1e-8) && near(item.centerY, dense[index].centerY, 1e-8)),
  "Eventos de ponteiro mais frequentes alteraram a amostragem da mesma linha.");
});
test("planejamento incremental de carimbos preserva prévia determinística e só acrescenta posições novas", () => {
  const options = {
    brushSize: 120, density: 3, minSpacing: 10, scaleMin: 0.7, scaleMax: 1.4,
    rotationMin: -45, rotationMax: 45, opacityMin: 0.5, opacityMax: 0.9,
    seed: 98122, mapWidth: 700, mapHeight: 500,
    assets: [
      { id: "tree", width: 14, height: 22, probability: 100 },
      { id: "rock", width: 10, height: 8, probability: 70 }
    ],
    existingObjects: [{ x: 620, y: 120, w: 30, h: 40 }]
  };
  const route = [
    { x: 40, y: 110 }, { x: 140, y: 110 }, { x: 140, y: 200 }, { x: 290, y: 200 }
  ];
  const incremental = createObjectDistributionPlanner(options);
  const seen = new Set();
  for (const point of route) {
    const additions = appendDistributionRoutePoint(incremental, point);
    for (const placement of additions) {
      const signature = JSON.stringify(placement);
      assert(!seen.has(signature), "A prévia incremental retornou um carimbo já emitido.");
      seen.add(signature);
    }
    assert(incremental.placements.length === seen.size,
      "O estado incremental não corresponde aos carimbos novos adicionados.");
  }
  const preview = incremental.placements.slice();
  const final = finishObjectDistribution(incremental);
  const reference = planObjectDistribution({ ...options, points: route });
  assert(JSON.stringify(final) === JSON.stringify(reference) &&
    final.length >= preview.length &&
    JSON.stringify(final.slice(0, preview.length)) === JSON.stringify(preview),
  "Prévia e resultado final não reproduziram o mesmo plano determinístico.");
  let closedPlannerRejected = false;
  try { appendDistributionRoutePoint(incremental, { x: 310, y: 200 }); }
  catch { closedPlannerRejected = true; }
  assert(closedPlannerRejected, "O planejador aceitou novas posições após a conclusão do gesto.");
});
test("pincel de distribuição mantém o espaçamento e evita imagens existentes", () => {
  const placements = planObjectDistribution({
    points: [{ x: 250, y: 220 }],
    brushSize: 180, density: 24, minSpacing: 38, scaleMin: 1, scaleMax: 1,
    rotationMin: 0, rotationMax: 0, seed: 18, mapWidth: 500, mapHeight: 500,
    assets: [{ id: "tree", width: 12, height: 18, probability: 100 }],
    existingObjects: [{ x: 244, y: 214, w: 12, h: 12 }]
  });
  assert(placements.every(item =>
    Math.hypot(item.centerX - 250, item.centerY - 220) >= 38),
  "O espaçamento configurado em relação ao objeto existente foi violado.");
  for (let index = 0; index < placements.length; index++) {
    for (const other of placements.slice(index + 1)) {
      assert(Math.hypot(placements[index].centerX - other.centerX,
        placements[index].centerY - other.centerY) >= 38,
      "Duas instâncias novas ficaram mais próximas que o espaçamento mínimo.");
    }
  }
});
test("pincel de distribuição respeita probabilidades, limites e seed inválida", () => {
  const options = {
    points: [{ x: 100, y: 100 }], brushSize: 100, density: 8, minSpacing: 1,
    scaleMin: 1, scaleMax: 1, rotationMin: 0, rotationMax: 0, seed: 3,
    mapWidth: 200, mapHeight: 200,
    assets: [{ id: "excluded", width: 10, height: 10, probability: 0 }]
  };
  assert(planObjectDistribution(options).length === 0, "Asset com probabilidade zero foi selecionado.");
  let invalidSeedRejected = false;
  try { createSeededRandom(-1); } catch { invalidSeedRejected = true; }
  assert(invalidSeedRejected, "Semente fora do intervalo foi aceita.");
  let excessiveGestureRejected = false;
  try {
    planObjectDistribution({
      ...options, points: [{ x: 0, y: 0 }, { x: 10000, y: 0 }],
      assets: [{ id: "tree", width: 10, height: 10, probability: 100 }]
    });
  } catch { excessiveGestureRejected = true; }
  assert(excessiveGestureRejected, "Gesto acima do limite não foi interrompido.");
});
test("inserção distribuída é atômica e respeita a camada e o limite do modelo", () => {
  const project = createProject("Atomic distribution");
  const layer = project.layers.find(item => item.type === "assets");
  const first = newObject("image", layer, { assetId: "asset-a" });
  const second = { id: "invalid-distributed-object", type: "terrain", layerId: layer.id };
  let incompatibleRejected = false;
  try { appendDistributedObjects(project, [first, second], layer.id); }
  catch { incompatibleRejected = true; }
  assert(incompatibleRejected && project.objects.length === 0,
    "Uma falha de compatibilidade deixou parte da distribuição aplicada.");
  const fullProject = { objects: Array.from({ length: MAX_PROJECT_OBJECTS }, () => ({})), layers: project.layers };
  let capacityRejected = false;
  try { appendDistributedObjects(fullProject, [first], layer.id); }
  catch { capacityRejected = true; }
  assert(capacityRejected && fullProject.objects.length === MAX_PROJECT_OBJECTS,
    "O limite local foi ultrapassado ou alterou parcialmente o projeto.");
});
test("pincel de distribuição respeita ou libera os limites do documento conforme a opção", () => {
  const options = {
    points: [{ x: 2, y: 2 }], brushSize: 100, density: 30, minSpacing: 1,
    scaleMin: 1, scaleMax: 1, rotationMin: 0, rotationMax: 0,
    seed: 7824, mapWidth: 120, mapHeight: 120,
    assets: [{ id: "tree", width: 4, height: 4, probability: 100 }]
  };
  const clipped = planObjectDistribution(options);
  const unclipped = planObjectDistribution({ ...options, restrictToMap: false });
  assert(clipped.every(item => item.centerX >= 0 && item.centerY >= 0 &&
    item.centerX <= options.mapWidth && item.centerY <= options.mapHeight) &&
    unclipped.some(item => item.centerX < 0 || item.centerY < 0),
  "A opção de restringir ao mapa não controlou as posições na borda documental.");
});
test("seleção inteligente filtra tipos, camadas ocultas/bloqueadas e andares", () => {
  const project = createProject("Filtros de seleção");
  const floor = project.floors[0];
  const drawing = project.layers.find(layer => layer.floorId === floor.id && layer.type === "drawing");
  const assetsLayer = project.layers.find(layer => layer.floorId === floor.id && layer.type === "assets");
  const hidden = project.layers.find(layer => layer.floorId === floor.id && layer.type === "text");
  hidden.visible = false;
  assetsLayer.locked = true;
  const draw = newObject("draw", drawing, { x: 10, y: 10, w: 20, h: 20, points: [{ x: 10, y: 10 }, { x: 30, y: 30 }] });
  const image = newObject("image", assetsLayer, { x: 10, y: 10, w: 20, h: 20, assetId: "missing" });
  const text = newObject("text", hidden, { x: 10, y: 10, w: 20, h: 20, text: "x", fontSize: 12, fontFamily: "Arial", bold: false, italic: false, textAlign: "left" });
  project.objects.push(draw, image, text);
  const onlyDraw = selectionFilterForTypes(["draw"]);
  assert(normalizeSelectionFilter({ draw: true, image: false }).draw &&
    normalizeSelectionFilter({ draw: true, image: false }).image === false,
  "O filtro não normalizou corretamente tipos booleanos.");
  assert(filterSelectableObjects(project.objects, onlyDraw, project, floor.id).length === 1 &&
    filterSelectableObjects(project.objects, onlyDraw, project, floor.id)[0].id === draw.id,
  "A seleção permitiu objeto bloqueado, oculto ou fora do tipo permitido.");
  assert(isSelectableObject(draw, selectionFilterForTypes(["draw"]), project, floor.id),
  "Um objeto real editável deixou de ser considerado selecionável.");
  assert(!isSelectableObject(image, selectionFilterForTypes(SELECTABLE_OBJECT_TYPES), project, floor.id),
  "Uma imagem em camada bloqueada continuou selecionável.");
  assert(!isSelectableObject(text, selectionFilterForTypes(SELECTABLE_OBJECT_TYPES), project, floor.id),
  "Um texto em camada oculta continuou selecionável.");
  assert(filterSelectableObjects(project.objects, selectionFilterForTypes([]), project, floor.id).length === 0,
  "Nenhum tipo permitido ainda permitiu objetos na seleção.");
});

test("seleção múltipla de bloqueio de luz respeita tipos, estados mistos e bloqueios de edição", () => {
  const project = createProject("Batch light occlusion");
  const imageLayer = project.layers.find(layer => layer.type === "assets");
  const drawingLayer = project.layers.find(layer => layer.type === "drawing");
  const wallLayer = project.layers.find(layer => layer.type === "occlusion");
  const textLayer = project.layers.find(layer => layer.type === "text");
  const hiddenLayer = { ...imageLayer, id: "hidden-image-layer", visible: false };
  const lockedLayer = { ...imageLayer, id: "locked-image-layer", locked: true };
  project.layers.push(hiddenLayer, lockedLayer);
  const editableImage = newObject("image", imageLayer, {
    id: "batch-image-editable", x: 10, y: 20, w: 30, h: 40,
    blocksLight: false, assetId: "shared-asset", name: "shared asset"
  });
  const untouchedImage = newObject("image", imageLayer, {
    id: "batch-image-unselected", x: 60, y: 20, w: 30, h: 40, blocksLight: false
  });
  const wall = newObject("wall", wallLayer, {
    id: "batch-wall-default", x: 10, y: 80, w: 30, h: 0
  });
  const lockedImage = newObject("image", imageLayer, {
    id: "batch-image-locked", x: 10, y: 120, w: 30, h: 40, locked: true, blocksLight: false
  });
  const hiddenImage = newObject("image", hiddenLayer, {
    id: "batch-image-hidden", x: 10, y: 170, w: 30, h: 40, blocksLight: false
  });
  const layerLockedImage = newObject("image", lockedLayer, {
    id: "batch-image-layer-locked", x: 10, y: 220, w: 30, h: 40, blocksLight: false
  });
  const text = newObject("text", textLayer, {
    id: "batch-text-incompatible", x: 10, y: 270, w: 40, h: 20, blocksLight: false
  });
  project.objects = [editableImage, untouchedImage, wall, lockedImage, hiddenImage, layerLockedImage, text];
  const selectedIds = [
    editableImage.id, wall.id, lockedImage.id, hiddenImage.id,
    layerLockedImage.id, text.id, "missing-selection-id"
  ];
  assert(supportsLightOcclusion(editableImage) && supportsLightOcclusion(wall) &&
    !supportsLightOcclusion(text) && effectiveBlocksLight(wall),
  "O suporte ou o valor padrão da oclusão não corresponde aos tipos aceitos pelo renderer.");
  const summary = summarizeLightBlockingSelection(project.objects, selectedIds, project.layers);
  assert(summary.state === "mixed" && summary.supportedCount === 5 &&
    summary.editableCount === 2 && summary.ignoredCount === 5,
  "A seleção mista não contabilizou corretamente objetos incompatíveis ou não editáveis.");
  const result = planLightBlockingSelection(project.objects, selectedIds, project.layers, true);
  assert(result.changedCount === 1 && result.ignoredCount === 5,
    "A edição em lote não alterou apenas a imagem editável ainda não bloqueadora.");
  const updatedImage = result.objects.find(object => object.id === editableImage.id);
  assert(updatedImage.blocksLight === true && updatedImage.name === "shared asset" &&
    updatedImage.assetId === "shared-asset" && updatedImage.x === editableImage.x &&
    result.objects.find(object => object.id === untouchedImage.id) === untouchedImage &&
    result.objects.find(object => object.id === wall.id) === wall &&
    result.objects.find(object => object.id === text.id) === text,
  "A edição em lote alterou objetos não selecionados, incompatíveis ou propriedades independentes.");
  const noOp = planLightBlockingSelection(result.objects, [editableImage.id, wall.id], project.layers, true);
  assert(noOp.changedCount === 0 && noOp.objects === result.objects,
    "Uma edição já satisfeita deixou de ser no-op.");
  const clearResult = planLightBlockingSelection(result.objects, [editableImage.id], project.layers, false);
  assert(clearResult.changedCount === 1 &&
    clearResult.objects.find(object => object.id === editableImage.id).blocksLight === false,
  "Desativar bloqueio de luz não atualizou o estado selecionado.");
  assert(summarizeLightBlockingSelection(project.objects, [text.id], project.layers).state === "unsupported",
    "Uma seleção sem tipos compatíveis não foi identificada.");
});
test("instâncias de carimbo preservam bloqueio de luz independente", () => {
  const template = {
    id: "stamp-template", type: "image", layerId: "assets",
    blocksLight: false, assetId: "shared-asset", name: "shared asset"
  };
  const enabled = withLightBlockingState(template, true);
  const disabled = withLightBlockingState(template, false);
  const incompatible = { id: "stamp-light", type: "light", blocksLight: false };
  assert(enabled !== template && enabled.blocksLight === true &&
    disabled !== template && disabled.blocksLight === false &&
    template.blocksLight === false && enabled.name === "shared asset" &&
    enabled.assetId === template.assetId && enabled.id === template.id,
  "Configurar um novo carimbo alterou a instância existente ou outras propriedades.");
  assert(withLightBlockingState(incompatible, true) === incompatible,
    "Um tipo incompatível recebeu uma propriedade de bloqueio de luz.");
});
test("mudança de blocksLight e visibilidade da camada atualiza a geometria de luz", () => {
  clearRendererCache();
  const project = createProject("Light blocker signature");
  const imageLayer = project.layers.find(layer => layer.type === "assets");
  const image = newObject("image", imageLayer, {
    id: "light-blocker-signature-image", x: 40, y: 30, w: 24, h: 32,
    blocksLight: false, occlusionMode: "bounds"
  });
  project.objects = [image];
  const unblocked = blockingSegments(project);
  image.blocksLight = true;
  const blocked = blockingSegments(project);
  assert(unblocked.length === 0 && blocked.length > 0 && blocked !== unblocked,
    "A assinatura do bloqueador não respondeu à mudança de luz.");
  image.blocksLight = false;
  assert(blockingSegments(project).length === 0,
    "A geometria antiga continuou ativa após desativar blocksLight.");
  image.blocksLight = true;
  assert(blockingSegments(project).length > 0, "O bloqueador não voltou ao reativar blocksLight.");
  imageLayer.visible = false;
  assert(blockingSegments(project).length === 0 && image.blocksLight === true,
    "Um objeto em camada oculta continuou bloqueando luz ou perdeu sua configuração.");
  imageLayer.visible = true;
  assert(blockingSegments(project).length > 0,
    "A oclusão não foi restaurada ao tornar a camada visível.");
});
test("conversão tela/mundo em ambos os sentidos", () => {
  const camera = { x: 120, y: -30, zoom: 1.7 };
  const point = { x: 400, y: 220 };
  const returned = screenToWorld(worldToScreen(point, camera), camera);
  assert(near(returned.x, point.x) && near(returned.y, point.y), "As coordenadas não foram preservadas.");
});
test("zoom mantém fixo o ponto sob o cursor", () => {
  const cursor = { x: 430, y: 245 };
  const camera = { x: 90, y: 50, zoom: 1 };
  const updated = zoomAt(camera, cursor, 1.5);
  const fixed = worldToScreen(screenToWorld(cursor, camera), updated);
  assert(near(fixed.x, cursor.x) && near(fixed.y, cursor.y), "O zoom desviou do cursor.");
});
test("grade hexagonal usa células regulares e centros equidistantes", () => {
  const size = 48;
  const center = hexCellCenter(0, 0, size);
  const sameRow = hexCellCenter(1, 0, size);
  const nextRow = hexCellCenter(0, 1, size);
  const spacing = Math.sqrt(3) * size;
  assert(near(center.x, 0) && near(center.y, 0) &&
    near(Math.hypot(sameRow.x - center.x, sameRow.y - center.y), spacing) &&
    near(Math.hypot(nextRow.x - center.x, nextRow.y - center.y), spacing),
  "Centros vizinhos não têm o mesmo espaçamento nos dois eixos da malha.");
  const vertices = hexCellVertices(0, 0, size);
  assert(vertices.length === 6 && vertices.every((point, index) =>
    near(Math.hypot(point.x - vertices[(index + 1) % vertices.length].x,
      point.y - vertices[(index + 1) % vertices.length].y), size)),
  "Os seis lados do hexágono não têm o tamanho configurado.");
});
test("células hexagonais vizinhas compartilham lados contínuos", () => {
  const size = 37;
  const cells = [
    [hexCellVertices(0, 0, size), hexCellVertices(1, 0, size)],
    [hexCellVertices(0, 0, size), hexCellVertices(0, 1, size)]
  ];
  for (const [first, second] of cells) {
    const shared = first.filter(point => second.some(other =>
      near(point.x, other.x) && near(point.y, other.y)));
    assert(shared.length === 2, "Uma aresta vizinha não compartilha exatamente os mesmos vértices.");
  }
});
test("encaixe hexagonal identifica o centro mais próximo sem alterar o encaixe quadrado", () => {
  const size = 42;
  for (const [column, row] of [[0, 0], [1, 0], [0, 1], [-2, -1], [3, 4]]) {
    const center = hexCellCenter(column, row, size);
    const cell = nearestHexCell({ x: center.x + 4, y: center.y - 3 }, size);
    const snapped = snapHexPoint({ x: center.x + 4, y: center.y - 3 }, size);
    assert(cell.column === column && cell.row === row &&
      near(snapped.x, center.x) && near(snapped.y, center.y),
    `O cursor não foi associado à célula (${column}, ${row}).`);
  }
  const square = snapGridPoint({ x: 53, y: 47 }, { snap: true, shape: "square", size });
  const unsnapped = { x: 53, y: 47 };
  assert(square.x === 42 && square.y === 42 &&
    snapGridPoint(unsnapped, { snap: false, shape: "hex", size }) === unsnapped,
  "O encaixe quadrado mudou ou o modo desativado alterou o ponto.");
});
test("segmentos hexagonais são únicos, alinhados à origem e limitados ao mapa", () => {
  const bounds = { left: 0, top: 0, right: 640, bottom: 420 };
  const segments = hexGridSegments(40, bounds);
  const pointKey = point => `${point.x.toFixed(8)},${point.y.toFixed(8)}`;
  const keys = segments.map(({ a, b }) => [pointKey(a), pointKey(b)].sort().join("|"));
  assert(segments.length > 100 && new Set(keys).size === segments.length,
    "A grade ampla está incompleta ou redesenha uma aresta compartilhada.");
  assert(segments.every(({ a, b }) =>
    [a, b].every(point => point.x >= bounds.left - 1e-8 && point.x <= bounds.right + 1e-8 &&
      point.y >= bounds.top - 1e-8 && point.y <= bounds.bottom + 1e-8)),
  "A grade ultrapassou os limites do mapa.");
  const shifted = hexGridSegments(40, { left: 17, top: 29, right: 517, bottom: 329 });
  assert(shifted.length > 80 && shifted.every(({ a, b }) =>
    [a, b].every(point => point.x >= 17 - 1e-8 && point.x <= 517 + 1e-8 &&
      point.y >= 29 - 1e-8 && point.y <= 329 + 1e-8)),
  "A grade perdeu alinhamento global ou não foi recortada ao viewport deslocado.");
});
test("grade quadrada mantém espaçamento e desenho de referência", () => {
  const project = createProject("Square grid regression");
  project.width = 120;
  project.height = 100;
  project.background = { color: "#000000", texture: null };
  project.grid = { ...project.grid, visible: true, shape: "square", size: 40, color: "#ffffff", opacity: 1 };
  const canvas = document.createElement("canvas");
  canvas.width = project.width;
  canvas.height = project.height;
  renderMap(canvas.getContext("2d"), project, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
    grid: true, includeLighting: false, editor: false
  });
  const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  const redAt = (x, y) => pixels[(y * canvas.width + x) * 4];
  assert(redAt(40, 10) > 100 && redAt(20, 10) < 20 && redAt(10, 40) > 100 && redAt(10, 20) < 20,
    "O grid quadrado foi alterado pela correção hexagonal.");
});
test("contrato normaliza opções do viewport e rejeita câmera inválida", () => {
  const project = createProject();
  const options = normalizeRenderOptions(project, {
    width: 320, height: 200, camera: { x: 5, y: -8, zoom: 1.5 }
  });
  assert(options.width === 320 && options.height === 200 && options.grid &&
    options.editor && options.includeLighting === project.lighting.enabled &&
    options.selectedIds.length === 0,
  "As opções normalizadas não preservaram os valores padrão do editor.");
  let rejected = false;
  try { normalizeRenderOptions(project, { width: 320, height: 200, camera: { x: 0, y: 0, zoom: 0 } }); }
  catch { rejected = true; }
  assert(rejected, "O contrato aceitou um zoom inválido.");
  const backend = createCanvas2DRenderer(document.createElement("canvas"), document.createElement("canvas").getContext("2d"));
  assert(assertRendererBackend(backend) === backend && backend.capabilities.fullScene,
    "O adaptador Canvas 2D não cumpre o contrato completo.");
});
test("adaptador Canvas preserva a saída pixel a pixel do renderizador de referência", () => {
  const project = createProject("Canvas contract");
  project.width = 160;
  project.height = 100;
  project.background = { color: "#263544", texture: null };
  const reference = document.createElement("canvas");
  const adapted = document.createElement("canvas");
  const referenceContext = reference.getContext("2d", { willReadFrequently: true });
  const adaptedContext = adapted.getContext("2d", { willReadFrequently: true });
  const backend = createCanvas2DRenderer(adapted, adaptedContext);
  const options = {
    camera: { x: 13, y: -4, zoom: 1.25 },
    width: 160, height: 100, grid: false, includeLighting: false, editor: false
  };
  reference.width = 160;
  reference.height = 100;
  backend.resize({ width: 160, height: 100, pixelRatio: 1 });
  renderMap(referenceContext, project, [], options);
  backend.renderViewport({ project, assets: [], options });
  const expected = referenceContext.getImageData(0, 0, 160, 100).data;
  const actual = adaptedContext.getImageData(0, 0, 160, 100).data;
  assert(expected.every((value, index) => value === actual[index]),
    "O adaptador alterou pixels do Canvas 2D de referência.");
  backend.destroy();
});
test("diagnósticos do renderizador são opcionais e agregam fases", () => {
  const project = createProject();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 100;
  const context = canvas.getContext("2d");
  const options = {
    camera: { x: 0, y: 0, zoom: 1 }, width: 100, height: 100,
    grid: false, includeLighting: false, editor: false
  };
  setRendererDiagnosticsEnabled(false);
  resetRendererDiagnostics();
  try {
    renderMap(context, project, [], options);
    assert(!Object.keys(getRendererDiagnostics().phases).length,
      "O modo desativado registrou medições.");
    setRendererDiagnosticsEnabled(true);
    renderMap(context, project, [], options);
    const diagnostics = getRendererDiagnostics();
    assert(diagnostics.phases.renderMap?.calls === 1 &&
      diagnostics.phases.drawMapContent?.calls === 1 &&
      diagnostics.counters.renderMapCalls === 1 &&
      Number.isFinite(diagnostics.estimatedCacheBytes),
    "Os diagnósticos ativados não registraram chamadas, fases e estimativa de cache.");
  } finally {
    setRendererDiagnosticsEnabled(false);
    resetRendererDiagnostics();
  }
});
test("estradas e rios renderizam curvas contínuas, estilos distintos e fallback de textura", () => {
  const project = createProject("Cartographic paths");
  project.width = 500;
  project.height = 350;
  const layer = project.layers.find(item => item.type === "drawing");
  const anchors = [{ x: 35, y: 80 }, { x: 120, y: 170 }, { x: 240, y: 95 }, { x: 390, y: 245 }];
  const paths = [
    newObject("path", layer, {
      id: "road-path-test", pathKind: "road", pathWidth: 26, x: 35, y: 80, w: 355, h: 165,
      texture: "dirt", textureScale: 0.8, textureRotation: 28, edgeStyle: "outlined", color: "#9b7650",
      points: anchors.map(point => ({ x: (point.x - 35) / 355, y: (point.y - 80) / 165 }))
    }),
    newObject("path", layer, {
      id: "river-path-test", pathKind: "river", pathWidth: 34, x: 35, y: 80, w: 355, h: 165,
      texture: "stone", textureRotation: -15, edgeStyle: "soft",
      fillAssetId: "missing-texture-fallback", color: "#579bb0",
      points: anchors.map(point => ({ x: (point.x - 35) / 355, y: (point.y - 80) / 165 }))
    })
  ];
  const render = objects => {
    const canvas = document.createElement("canvas");
    canvas.width = 500;
    canvas.height = 350;
    renderMap(canvas.getContext("2d"), { ...project, objects }, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: 500, height: 350,
      grid: false, includeLighting: false, editor: false
    });
    return canvas.getContext("2d").getImageData(0, 0, 500, 350).data;
  };
  addObject(project, paths[0], layer.id);
  addObject(project, paths[1], layer.id);
  const rendered = render(project.objects);
  const roadOnly = render([paths[0]]);
  const riverOnly = render([paths[1]]);
  assert(rendered.some((value, index) => value !== roadOnly[index]) &&
    roadOnly.some((value, index) => value !== riverOnly[index]),
  "Estrada, rio e fallback de textura não produziram saídas visuais diferentes.");
  const persistedProject = structuredClone(project);
  persistedProject.objects[1].fillAssetId = null;
  const reopened = validateProject(JSON.parse(JSON.stringify(persistedProject)));
  assert(reopened.objects.some(object => object.type === "path" && object.pathKind === "river" &&
      object.points.length === anchors.length && object.edgeStyle === "soft" && object.textureRotation === -15) &&
    reopened.objects.some(object => object.type === "path" && object.pathKind === "road" &&
      object.edgeStyle === "outlined" && object.textureRotation === 28),
  "O caminho não persistiu como geometria de âncoras editável.");
});
test("rios sem borda mantêm preenchimento sólido e rios fechados formam lagos", () => {
  const project = createProject("Continuous water");
  project.width = 320;
  project.height = 180;
  project.background = { color: "#17212a", texture: null };
  const layer = project.layers.find(item => item.type === "drawing");
  const render = object => {
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    renderMap(canvas.getContext("2d"), { ...project, objects: [object] }, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
      grid: false, includeLighting: false, editor: false
    });
    return canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const river = newObject("path", layer, {
    id: "solid-river", pathKind: "river", x: 20, y: 75, w: 280, h: 1, pathWidth: 40,
    color: "#579bb0", texture: null, edgeIntensity: 0,
    points: [{ x: 0, y: 0.5 }, { x: 0.45, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const riverPixels = render(river);
  const centerIndex = (75 * project.width + 160) * 4;
  const outlinedRiverPixels = render({ ...river, edgeIntensity: 1 });
  assert(riverPixels[centerIndex] === 0x57 && riverPixels[centerIndex + 1] === 0x9b &&
    riverPixels[centerIndex + 2] === 0xb0,
  "A geometria de construção deixou uma linha visível no centro do rio.");
  assert(outlinedRiverPixels.some((value, index) => value !== riverPixels[index]),
    "A intensidade da borda não alterou a aparência externa do rio.");

  const lake = newObject("path", layer, {
    id: "closed-lake", pathKind: "river", x: 60, y: 35, w: 100, h: 90, pathWidth: 14,
    color: "#579bb0", texture: null, edgeIntensity: 0,
    points: [
      { x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 }, { x: 0.1, y: 0.1 }
    ]
  });
  const lakePixels = render(lake);
  const lakeCenter = (80 * project.width + 110) * 4;
  assert(lakePixels[lakeCenter] === 0x57 && lakePixels[lakeCenter + 1] === 0x9b &&
    lakePixels[lakeCenter + 2] === 0xb0,
  "O contorno fechado não produziu uma superfície preenchida de água.");
});
test("cor do terreno é usada nas novas pinceladas sem alterar o padrão legado", () => {
  const project = createProject("Terrain color");
  project.width = 100;
  project.height = 80;
  project.background = { color: "#17212a", texture: null };
  const layer = project.layers.find(item => item.type === "background");
  const colors = ["#d04030", "#2050d0", "#30b050", "#d0c020", "#808080"];
  const samples = colors.map((terrainColor, index) => {
    const stroke = newObject("terrain", layer, {
      id: `colored-terrain-stroke-${index}`, x: 10, y: 20, w: 80, h: 1, brushSize: 28,
      strokeWidth: 28, texture: "grass", terrainColor, brushPreset: "hard-round",
      points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
    });
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.fillStyle = project.background.color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    drawTerrainStrokeToContext(context, stroke, project, [], layer);
    const pixels = context.getImageData(20, 22, 60, 24).data;
    const means = [0, 1, 2].map(channel => {
      let sum = 0;
      for (let offset = channel; offset < pixels.length; offset += 4) sum += pixels[offset];
      return sum / (pixels.length / 4);
    });
    const uniqueValues = new Set();
    for (let offset = 0; offset < pixels.length; offset += 4) uniqueValues.add(pixels[offset]);
    return { means, uniqueValues: uniqueValues.size };
  });
  assert(samples.every((sample, index) => sample.uniqueValues > 1 &&
    sample.means.some((value, channel) => value > samples[(index + 1) % samples.length].means[channel])),
  "A cor-base não alterou o padrão ou eliminou suas variações tonais.");
  assert(samples[0].means[0] > samples[0].means[2] &&
    samples[1].means[2] > samples[1].means[0] &&
    samples[2].means[1] > samples[2].means[0] &&
    samples[3].means[0] > samples[3].means[2] &&
    Math.abs(samples[4].means[0] - samples[4].means[2]) < 25,
  `O padrão procedural não seguiu as cores contrastantes selecionadas: ${JSON.stringify(samples.map(sample => sample.means))}.`);
  const legacyCanvas = document.createElement("canvas");
  legacyCanvas.width = project.width;
  legacyCanvas.height = project.height;
  const context = legacyCanvas.getContext("2d");
  context.fillStyle = project.background.color;
  context.fillRect(0, 0, legacyCanvas.width, legacyCanvas.height);
  const legacyStroke = newObject("terrain", layer, {
    id: "legacy-terrain-stroke", x: 10, y: 20, w: 80, h: 1, brushSize: 28,
    strokeWidth: 28, texture: "grass", brushPreset: "hard-round",
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  delete legacyStroke.terrainColor;
  drawTerrainStrokeToContext(context, legacyStroke, project, [], layer);
  const legacyPixel = context.getImageData(50, 27, 1, 1).data;
  assert(legacyPixel[0] !== 0xd0 || legacyPixel[1] !== 0x40 || legacyPixel[2] !== 0x30,
    "Uma pincelada legada sem cor explícita foi alterada retroativamente.");
});
test("geometria de paredes mantém linha, Bézier, fechamento e junções sem picos", () => {
  const line = flattenWallPath([{ x: 10, y: 30 }, { x: 90, y: 30 }], "line");
  const bezier = flattenWallPath([
    { x: 10, y: 30, controlOut: { x: 30, y: 0 } },
    { x: 90, y: 30, controlIn: { x: 70, y: 60 } }
  ], "bezier");
  const closed = flattenWallPath([
    { x: 10, y: 10 }, { x: 90, y: 10 }, { x: 50, y: 80 }
  ], "polyline", true);
  assert(line.length === 2 && bezier.length > 2 &&
    near(closed[0].x, closed.at(-1).x) && near(closed[0].y, closed.at(-1).y),
  "Os modos de caminho não produziram trajetos lineares, curvos e fechados esperados.");
  const straight = wallSurfaceGeometry(line, 8);
  assert(straight.left.length === 2 && near(straight.left[0].y, 34) &&
    near(straight.right[0].y, 26),
  "A superfície de parede não respeitou metade da largura em cada lado.");
  const texturedCurve = wallTextureQuads(bezier, 14, false, 7);
  const texturedLoop = wallTextureQuads(closed, 12, true);
  const continuousUvs = texturedCurve.quads.slice(1).every((quad, index) => {
    const previous = texturedCurve.quads[index];
    return near(previous.textureCoordinates[1].distance, quad.textureCoordinates[0].distance) &&
      near(previous.textureCoordinates[1].lateral, quad.textureCoordinates[0].lateral) &&
      near(previous.textureCoordinates[2].distance, quad.textureCoordinates[3].distance) &&
      near(previous.textureCoordinates[2].lateral, quad.textureCoordinates[3].lateral);
  });
  assert(texturedCurve.quads.length === bezier.length - 1 &&
    near(texturedCurve.quads[0].startDistance, -7) &&
    near(texturedCurve.quads.at(-1).startDistance + texturedCurve.quads.at(-1).length,
      texturedCurve.totalLength - 7) &&
    continuousUvs &&
    texturedLoop.quads.length === closed.length - 1 &&
    near(texturedLoop.quads.at(-1).startDistance + texturedLoop.quads.at(-1).length,
      texturedLoop.totalLength),
  "O mapeamento longitudinal da textura não percorreu curvas e perímetros sem reiniciar.");
  const acute = wallSurfaceGeometry([
    { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 2, y: 4 }
  ], 12);
  assert([...acute.left, ...acute.right, ...acute.polygon].every(point =>
    Number.isFinite(point.x) && Number.isFinite(point.y)) &&
    acute.polygon.every(point => Math.hypot(point.x, point.y) < 100),
  "Uma junção aguda criou coordenadas inválidas ou um pico descontrolado.");
});
test("geometria de junção cobre L, T e cruzamentos com orientações e espessuras distintas", () => {
  const cases = [
    [{ x: 1, y: 0 }, { x: 0, y: 1 }],
    [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
    [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }],
    [
      { x: Math.SQRT1_2, y: Math.SQRT1_2 },
      { x: -Math.SQRT1_2, y: -Math.SQRT1_2 },
      { x: 0, y: -1 }
    ]
  ];
  for (const [index, directions] of cases.entries()) {
    const widths = directions.map((_, branch) => 4 + ((index + branch) % 4) * 4);
    const polygon = wallJunctionGeometry({ x: 120, y: -45 }, directions.map((direction, branch) => ({
      direction, width: widths[branch]
    })));
    const area = Math.abs(polygon.reduce((sum, point, vertexIndex) => {
      const next = polygon[(vertexIndex + 1) % polygon.length];
      return sum + point.x * next.y - next.x * point.y;
    }, 0) / 2);
    assert(polygon.length >= 3 && area > 0 &&
      polygon.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)) &&
      polygon.every(point => Math.hypot(point.x - 120, point.y + 45) <= Math.max(...widths) / 2 + 1e-6),
    `A junção ${index} não produziu uma região limitada e válida.`);
  }
  assert(wallJunctionGeometry({ x: 0, y: 0 }, [
    { direction: { x: 1, y: 0 }, width: 8 },
    { direction: { x: -1, y: 0 }, width: 8 }
  ]).length === 0,
  "Uma conexão colinear criou uma saliência que não existe na superfície da parede.");
});
test("renderer omite o índice de junções em projetos sem paredes", () => {
  const project = createProject("No wall junctions");
  project.width = 320;
  project.height = 200;
  project.background = { color: "#35485a", texture: null };
  project.grid.visible = false;
  const drawing = project.layers.find(layer => layer.type === "drawing");
  drawing.visible = false;
  project.objects = Array.from({ length: 1_000 }, (_, index) =>
    newObject("path", drawing, {
      id: `hidden-path-${index}`, x: index, y: 0, w: 1, h: 1,
      pathKind: "road", pathWidth: 1, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }]
    }));
  const canvas = document.createElement("canvas");
  canvas.width = project.width;
  canvas.height = project.height;
  const context = canvas.getContext("2d");
  const diagnosticsWereEnabled = getRendererDiagnostics().enabled;
  let diagnostics;
  clearRendererCache();
  resetRendererDiagnostics();
  setRendererDiagnosticsEnabled(true);
  try {
    renderMap(context, project, project.assets, {
      camera: { x: 0, y: 0, zoom: 1 }, width: project.width, height: project.height,
      grid: false, includeLighting: false, editor: true
    });
    diagnostics = getRendererDiagnostics();
  } finally {
    setRendererDiagnosticsEnabled(diagnosticsWereEnabled);
    resetRendererDiagnostics();
    clearRendererCache();
  }
  const reference = createProject("No wall junction reference");
  reference.width = project.width;
  reference.height = project.height;
  reference.background = { ...project.background };
  reference.grid.visible = false;
  const referenceCanvas = document.createElement("canvas");
  referenceCanvas.width = reference.width;
  referenceCanvas.height = reference.height;
  renderMap(referenceCanvas.getContext("2d"), reference, reference.assets, {
    camera: { x: 0, y: 0, zoom: 1 }, width: reference.width, height: reference.height,
    grid: false, includeLighting: false, editor: true
  });
  const renderedPixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const referencePixels = referenceCanvas.getContext("2d")
    .getImageData(0, 0, referenceCanvas.width, referenceCanvas.height).data;
  assert(diagnostics.counters.wallJunctionIndexNoWallBypasses === 1 &&
    diagnostics.phases.wallJunctionIndex.calls === 1 &&
    renderedPixels.every((value, index) => value === referencePixels[index]),
  "O render sem paredes não omitiu o índice ou alterou a composição visível.");
  canvas.width = canvas.height = referenceCanvas.width = referenceCanvas.height = 1;
});
await testAsync("renderer e PNG isolam o andar ativo, preservam camadas compartilhadas e escopam cache", async () => {
  const project = createProject("Floor render scope");
  project.width = 100;
  project.height = 100;
  project.background = { color: "#202020", texture: "grass" };
  project.layers.find(layer => layer.type === "background").backgroundFill = false;
  const firstFloor = project.floors[0];
  const secondFloor = { id: "render-floor-two", name: "Andar 2", order: 1, visible: true };
  project.floors.push(secondFloor);
  let layerOrder = Math.max(...project.layers.map(layer => layer.order)) + 1;
  const secondLayers = [];
  for (const layer of [...project.layers]) {
    if (layer.floorId !== firstFloor.id) continue;
    const copy = {
      ...layer, id: `floor-two-${layer.id}`, floorId: secondFloor.id,
      order: layerOrder++, backgroundFill: false
    };
    project.layers.push(copy);
    secondLayers.push(copy);
  }
  secondLayers.find(layer => layer.type === "background").backgroundFill = true;
  const sharedLayer = {
    ...project.layers.find(layer => layer.type === "drawing"),
    id: "render-shared-drawing", name: "Compartilhada", floorId: null,
    order: layerOrder, backgroundFill: false
  };
  project.layers.push(sharedLayer);
  const firstDrawing = project.layers.find(layer =>
    layer.type === "drawing" && layer.floorId === firstFloor.id);
  const secondDrawing = secondLayers.find(layer => layer.type === "drawing");
  addObject(project, newObject("polygon", firstDrawing, {
    id: "floor-one-red", x: 10, y: 10, w: 35, h: 35, color: "#ff0000",
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]
  }), firstDrawing.id);
  addObject(project, newObject("path", firstDrawing, {
    id: "floor-one-wide-path", pathKind: "road", x: 10, y: 65, w: 80, h: 20, pathWidth: 80,
    edgeIntensity: 0, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  }), firstDrawing.id);
  addObject(project, newObject("polygon", secondDrawing, {
    id: "floor-two-blue", x: 10, y: 10, w: 35, h: 35, color: "#0000ff",
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]
  }), secondDrawing.id);
  addObject(project, newObject("polygon", sharedLayer, {
    id: "shared-green", x: 60, y: 60, w: 25, h: 25, color: "#00ff00",
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]
  }), sharedLayer.id);
  validateProject(project);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 100;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const render = floorId => renderMap(context, project, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: 100, height: 100,
    grid: false, includeLighting: false, editor: true, floorId
  });
  const rgb = (x, y) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3).join(",");
  clearRendererCache();
  setViewportTileCacheEnabled(true);
  try {
    render();
    assert(rgb(25, 25) === "0,0,255" && rgb(70, 70) === "0,255,0",
      "A renderização sem andar explícito não escolheu o andar visível de maior ordem.");
    render(firstFloor.id);
    assert(rgb(25, 25) === "255,0,0" && rgb(70, 70) === "0,255,0",
      "O renderer não isolou o primeiro andar ou omitiu a camada compartilhada.");
    render(secondFloor.id);
    assert(rgb(25, 25) === "0,0,255" && rgb(70, 70) === "0,255,0",
      "O renderer ou seu cache de viewport reutilizou pixels do andar anterior.");
    const exported = await renderFullMap(project, [], {
      floorId: secondFloor.id, includeGrid: false, includeLighting: false,
      resolutionScale: 1, tileSize: 128
    });
    const bitmap = await createImageBitmap(exported);
    try {
      const exportCanvas = document.createElement("canvas");
      exportCanvas.width = bitmap.width;
      exportCanvas.height = bitmap.height;
      const exportContext = exportCanvas.getContext("2d", { willReadFrequently: true });
      exportContext.drawImage(bitmap, 0, 0);
      assert([...exportContext.getImageData(25, 25, 1, 1).data].slice(0, 3).join(",") === "0,0,255" &&
        [...exportContext.getImageData(70, 70, 1, 1).data].slice(0, 3).join(",") === "0,255,0",
      "A exportação PNG incluiu outro andar ou omitiu conteúdo compartilhado.");
      const globalBleed = estimatePngExportWorkingSet(project, [], { tileSize: 128 }).bleedPixels;
      const floorBleed = estimatePngExportWorkingSet(project, [], {
        floorId: secondFloor.id, tileSize: 128
      }).bleedPixels;
      const scopedLayerIds = new Set(project.layers
        .filter(layer => layer.floorId === null || layer.floorId === secondFloor.id)
        .map(layer => layer.id));
      const isolatedProject = {
        ...project,
        objects: project.objects.filter(object => scopedLayerIds.has(object.layerId)),
        terrainSurfaces: project.terrainSurfaces.filter(surface => scopedLayerIds.has(surface.layerId))
      };
      const isolatedBlob = await renderFullMap(isolatedProject, [], {
        floorId: secondFloor.id, includeGrid: false, includeLighting: false,
        resolutionScale: 1, tileSize: 128
      });
      const isolatedBitmap = await createImageBitmap(isolatedBlob);
      try {
        const isolatedCanvas = document.createElement("canvas");
        isolatedCanvas.width = isolatedBitmap.width;
        isolatedCanvas.height = isolatedBitmap.height;
        const isolatedContext = isolatedCanvas.getContext("2d", { willReadFrequently: true });
        isolatedContext.drawImage(isolatedBitmap, 0, 0);
        const completeExport = exportContext.getImageData(0, 0, bitmap.width, bitmap.height).data;
        const isolatedExport = isolatedContext.getImageData(0, 0, isolatedBitmap.width, isolatedBitmap.height).data;
        assert(globalBleed > floorBleed && floorBleed === 2 &&
          [...completeExport].every((pixel, index) => pixel === isolatedExport[index]),
        "A composição do PNG deste andar mudou conforme o bleed de objetos de outro andar.");
      } finally {
        isolatedBitmap.close();
      }
    } finally {
      bitmap.close();
    }
  } finally {
    setViewportTileCacheEnabled(false);
    clearRendererCache();
    canvas.width = canvas.height = 1;
  }
});
test("renderer compõe patches de junção apenas em nós topológicos visíveis", () => {
  const project = createProject("Wall junction render");
  project.width = 740;
  project.height = 180;
  project.background = { color: "#101010", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "occlusion");
  const color = "#c0d0e0";
  const makeWall = (id, first, second, thickness) => {
    const x = Math.min(first.x, second.x);
    const y = Math.min(first.y, second.y);
    const w = Math.max(1, Math.abs(second.x - first.x));
    const h = Math.max(1, Math.abs(second.y - first.y));
    const wall = newObject("wall", layer, {
      id, x, y, w, h, thickness, color, blocksLight: true,
      points: [
        { x: (first.x - x) / w, y: (first.y - y) / h },
        { x: (second.x - x) / w, y: (second.y - y) / h }
      ]
    });
    wall.wallTopology = createWallTopology(wall);
    return wall;
  };
  const junctions = [
    {
      name: "L",
      center: { x: 120, y: 70 },
      branches: [
        [{ x: 70, y: 70 }, { x: 120, y: 70 }, 1],
        [{ x: 120, y: 70 }, { x: 120, y: 120 }, 0]
      ]
    },
    {
      name: "T",
      center: { x: 340, y: 70 },
      branches: [
        [{ x: 290, y: 70 }, { x: 340, y: 70 }, 1],
        [{ x: 340, y: 70 }, { x: 390, y: 70 }, 0],
        [{ x: 340, y: 70 }, { x: 340, y: 120 }, 0]
      ]
    },
    {
      name: "cross",
      center: { x: 580, y: 70 },
      branches: [
        [{ x: 530, y: 70 }, { x: 580, y: 70 }, 1],
        [{ x: 580, y: 70 }, { x: 630, y: 70 }, 0],
        [{ x: 580, y: 20 }, { x: 580, y: 70 }, 1],
        [{ x: 580, y: 70 }, { x: 580, y: 120 }, 0]
      ]
    }
  ];
  const walls = [];
  const junctionRefs = [];
  junctions.forEach((junction, junctionIndex) => {
    const sharedNodeId = `junction-${junction.name}`;
    junction.branches.forEach(([first, second, sharedPointIndex], branchIndex) => {
      const wall = makeWall(
        `junction-${junction.name}-${branchIndex}`,
        first,
        second,
        6 + (junctionIndex + branchIndex) * 2
      );
      wall.wallTopology.nodeIds[sharedPointIndex] = sharedNodeId;
      walls.push(wall);
      junctionRefs.push({ wall, pointIndex: sharedPointIndex });
    });
  });
  project.objects = walls;
  validateWallTopology(project);
  const canvas = document.createElement("canvas");
  canvas.width = project.width;
  canvas.height = project.height;
  const context = canvas.getContext("2d");
  setRendererDiagnosticsEnabled(true);
  resetRendererDiagnostics();
  try {
    renderMap(context, project, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: project.width, height: project.height,
      grid: false, includeLighting: false, editor: false
    });
    const centers = junctions.map(({ center }) =>
      context.getImageData(center.x, center.y, 1, 1).data);
    const diagnostics = getRendererDiagnostics();
    assert(centers.every(center =>
      center[0] === 0xc0 && center[1] === 0xd0 && center[2] === 0xe0) &&
      diagnostics.counters.wallJunctionPatchesDrawn === junctions.length,
    "As junções L, T e cruzamento não receberam composição visual única.");
    junctionRefs.forEach(({ wall, pointIndex }) =>
      wall.wallTopology.nodeIds[pointIndex] = crypto.randomUUID());
    renderMap(context, project, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: project.width, height: project.height,
      grid: false, includeLighting: false, editor: false
    });
    assert((getRendererDiagnostics().counters.wallJunctionPatchesDrawn ?? 0) === junctions.length,
      "Nós desconectados continuaram sendo tratados como junções.");
  } finally {
    setRendererDiagnosticsEnabled(false);
  }
});
test("patch de junção usa a fase e o material da parede representativa", () => {
  const makeProjectWithWalls = connected => {
    const project = createProject("Wall junction material continuity");
    project.width = 200;
    project.height = 160;
    project.background = { color: "#101010", texture: null };
    project.grid.visible = false;
    const layer = project.layers.find(item => item.type === "occlusion");
    const makeWall = (id, first, second) => {
      const x = Math.min(first.x, second.x);
      const y = Math.min(first.y, second.y);
      const w = Math.max(1, Math.abs(second.x - first.x));
      const h = Math.max(1, Math.abs(second.y - first.y));
      const wall = newObject("wall", layer, {
        id, x, y, w, h, thickness: 20, color: "#c0d0e0",
        texture: "stone", textureScale: 1.2, textureRotation: 25,
        textureOffsetX: 13, textureOffsetY: -7,
        points: [
          { x: (first.x - x) / w, y: (first.y - y) / h },
          { x: (second.x - x) / w, y: (second.y - y) / h }
        ]
      });
      wall.wallTopology = createWallTopology(wall);
      project.objects.push(wall);
      return wall;
    };
    const node = { x: 100, y: 70 };
    const vertical = connected
      ? (() => {
        const horizontal = makeWall("junction-horizontal", { x: 30, y: 70 }, node);
        const branch = makeWall("junction-vertical", node, { x: 100, y: 140 });
        horizontal.wallTopology.nodeIds[1] = branch.wallTopology.nodeIds[0] = "shared-material-node";
        return branch;
      })()
      : makeWall("junction-vertical", node, { x: 100, y: 140 });
    validateWallTopology(project);
    return { project, vertical };
  };
  const render = fixture => {
    const canvas = document.createElement("canvas");
    canvas.width = 200;
    canvas.height = 160;
    renderMap(canvas.getContext("2d"), fixture.project, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: 200, height: 160,
      grid: false, includeLighting: false, editor: false
    });
    return canvas.getContext("2d").getImageData(0, 0, 200, 160).data;
  };
  const connected = render(makeProjectWithWalls(true));
  const isolated = render(makeProjectWithWalls(false));
  let compared = 0;
  const mismatches = [];
  for (let y = 73; y <= 78; y++) {
    for (let x = 97; x <= 103; x++) {
      const index = (y * 200 + x) * 4;
      compared++;
      if (connected[index] !== isolated[index] ||
          connected[index + 1] !== isolated[index + 1] ||
          connected[index + 2] !== isolated[index + 2] ||
          connected[index + 3] !== isolated[index + 3]) {
        mismatches.push({
          x, y,
          connected: [...connected.slice(index, index + 4)],
          isolated: [...isolated.slice(index, index + 4)]
        });
      }
    }
  }
  const edgeDifferences = [];
  for (let x = 97; x <= 103; x++) {
    const index = (79 * 200 + x) * 4;
    edgeDifferences.push(Math.max(...Array.from({ length: 4 }, (_, channel) =>
      Math.abs(connected[index + channel] - isolated[index + channel]))));
  }
  assert(compared > 0 && mismatches.length === 0,
    `O patch alterou a textura interna do ramo representativo (${JSON.stringify(mismatches)}).`);
  assert(Math.max(...edgeDifferences) <= 1,
    "O patch alterou a borda antialiasada da parede representativa.");
});
await testAsync("junções com materiais distintos ou transparência preservam a composição das paredes e do PNG", async () => {
  const cases = [
    { name: "color", otherWall: wall => { wall.color = "#df5533"; } },
    { name: "texture", otherWall: wall => { wall.texture = "sand"; } },
    { name: "wall opacity", wall: wall => { wall.opacity = 0.6; } },
    { name: "layer opacity", layer: layer => { layer.opacity = 0.6; } }
  ];
  const render = (scenario, connected) => {
    const project = createProject(`Wall junction ${scenario.name} ${connected}`);
    project.width = 180;
    project.height = 140;
    project.background = { color: "#101010", texture: null };
    project.grid.visible = false;
    const layer = project.layers.find(item => item.type === "occlusion");
    scenario.layer?.(layer);
    const makeWall = (id, first, second) => {
      const x = Math.min(first.x, second.x);
      const y = Math.min(first.y, second.y);
      const width = Math.max(1, Math.abs(second.x - first.x));
      const height = Math.max(1, Math.abs(second.y - first.y));
      const wall = newObject("wall", layer, {
        id, x, y, w: width, h: height, thickness: 16, color: "#c0d0e0",
        texture: "stone",
        points: [
          { x: (first.x - x) / width, y: (first.y - y) / height },
          { x: (second.x - x) / width, y: (second.y - y) / height }
        ]
      });
      wall.wallTopology = createWallTopology(wall);
      return wall;
    };
    const horizontal = makeWall("junction-horizontal", { x: 25, y: 65 }, { x: 90, y: 65 });
    const vertical = makeWall("junction-vertical", { x: 90, y: 65 }, { x: 90, y: 120 });
    scenario.wall?.(horizontal);
    scenario.otherWall?.(vertical);
    if (connected) {
      const sharedNodeId = "shared-material-opacity-node";
      horizontal.wallTopology.nodeIds[1] = sharedNodeId;
      vertical.wallTopology.nodeIds[0] = sharedNodeId;
    }
    project.objects = [horizontal, vertical];
    validateWallTopology(project);
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    const diagnosticsWereEnabled = getRendererDiagnostics().enabled;
    let diagnostics;
    clearRendererCache();
    resetRendererDiagnostics();
    setRendererDiagnosticsEnabled(true);
    try {
      renderMap(canvas.getContext("2d"), project, [], {
        camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
        grid: false, includeLighting: false, editor: false
      });
      diagnostics = getRendererDiagnostics();
      return {
        project,
        pixels: canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data,
        diagnostics
      };
    } finally {
      setRendererDiagnosticsEnabled(diagnosticsWereEnabled);
      resetRendererDiagnostics();
      clearRendererCache();
      canvas.width = canvas.height = 1;
    }
  };
  for (const scenario of cases) {
    const connected = render(scenario, true);
    const independent = render(scenario, false);
    assert((connected.diagnostics.counters.wallJunctionPatchesDrawn ?? 0) === 0 &&
      connected.pixels.every((value, index) => value === independent.pixels[index]),
    `A junção ${scenario.name} alterou a composição original das paredes.`);
    const exportPixels = async project => {
      const blob = await renderFullMap(project, [], {
        includeGrid: false, includeLighting: false, resolutionScale: 2, tileSize: 128
      });
      const inspection = await inspectPngBlob(blob);
      assert(inspection.valid && inspection.width === 360 && inspection.height === 280,
        `A validação do PNG da junção ${scenario.name} falhou: ${inspection.reason ?? "dimensões incorretas"}.`);
      const bitmap = await createImageBitmap(blob);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(bitmap, 0, 0);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        canvas.width = canvas.height = 1;
        return { width: bitmap.width, height: bitmap.height, pixels };
      } finally {
        bitmap.close();
      }
    };
    const connectedPng = await exportPixels(connected.project);
    const independentPng = await exportPixels(independent.project);
    assert(connectedPng.width === 360 && connectedPng.height === 280 &&
      connectedPng.pixels.every((value, index) => value === independentPng.pixels[index]),
    `O PNG 2× da junção ${scenario.name} divergiu da composição sem patch.`);
  }
});
test("histórico restaura geometria e material editável da parede", () => {
  const project = createProject("Wall history");
  const layer = project.layers.find(item => item.type === "occlusion");
  const before = structuredClone(project);
  const wall = newObject("wall", layer, {
    id: "wall-history-test", x: 12, y: 24, w: 90, h: 60,
    wallMode: "bezier", wallClosed: false, thickness: 14, fillAssetId: "local-wall-material",
    textureScale: 1.4, textureRotation: 25, textureOffsetX: 8, textureOffsetY: -3,
    points: [
      { x: 0, y: 0.5, controlOut: { x: 0.3, y: 0.1 } },
      { x: 1, y: 0.5, controlIn: { x: 0.7, y: 0.9 } }
    ]
  });
  project.assets.push({ id: "local-wall-material", name: "wall.png", dataUrl: testPngDataUrl(), width: 1, height: 1 });
  project.objects.push(wall);
  const history = new DocumentHistory(5);
  assert(history.record(before, project), "A criação da parede não entrou no histórico.");
  const undone = history.undo();
  assert(undone?.objects.length === 0 && history.canRedo,
    "Desfazer não removeu a parede completa.");
  const redone = history.redo();
  const restored = redone?.objects.find(object => object.id === wall.id);
  assert(restored?.wallMode === "bezier" && restored.thickness === 14 &&
    restored.fillAssetId === "local-wall-material" && restored.points[0].controlOut.x === 0.3 &&
    restored.textureScale === 1.4 && restored.textureOffsetY === -3,
  "Refazer não restaurou os pontos, tangentes ou material da parede.");
});
test("topologia de paredes conecta extremidades e aberturas sem migrar paredes legadas", () => {
  const project = createProject("Wall topology");
  const layer = project.layers.find(item => item.type === "occlusion");
  const first = newObject("wall", layer, {
    id: "topology-wall-first", x: 20, y: 20, w: 40, h: 10,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const second = newObject("wall", layer, {
    id: "topology-wall-second", x: 65, y: 20, w: 40, h: 10,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  project.objects = [first, second];
  const legacy = validateProject(project);
  assert(legacy.objects.every(wall => wall.wallTopology === undefined),
    "A validação criou topologia automaticamente para paredes legadas.");

  first.wallTopology = createWallTopology(first);
  second.wallTopology = createWallTopology(second);
  const initialSegmentIds = [...first.wallTopology.segmentIds, ...second.wallTopology.segmentIds];
  const connected = connectWallEndpoints(project, first.id, 1, second.id, 0, 10);
  const connectedFirst = connected.objects[0];
  const connectedSecond = connected.objects[1];
  const firstEnd = objectWorldPoints(connectedFirst)[1];
  const secondStart = objectWorldPoints(connectedSecond)[0];
  assert(connectedFirst.wallTopology.nodeIds[1] === connectedSecond.wallTopology.nodeIds[0] &&
    near(firstEnd.x, secondStart.x) && near(firstEnd.y, secondStart.y) &&
    JSON.stringify([...connectedFirst.wallTopology.segmentIds, ...connectedSecond.wallTopology.segmentIds]) ===
      JSON.stringify(initialSegmentIds) &&
    near(objectWorldPoints(project.objects[1])[0].x, 65),
  "A conexão não uniu as extremidades com IDs estáveis sem mutar o projeto original.");

  const opening = newObject("door", layer, {
    id: "topology-door", x: 30, y: 20, w: 10, h: 10,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  connected.objects.push(opening);
  const linked = connectWallOpening(connected, opening.id, first.id,
    connectedFirst.wallTopology.segmentIds[0], 0.25, 0.5);
  const reopened = validateProject(JSON.parse(JSON.stringify(linked)));
  assert(reopened.objects.find(object => object.id === opening.id).wallConnection?.wallId === first.id,
    "A relação explícita entre abertura e segmento não sobreviveu à validação/serialização.");

  const disconnected = disconnectWallEndpoint(linked, second.id, 0);
  assert(disconnected.objects[0].wallTopology.nodeIds[1] !==
    disconnected.objects[1].wallTopology.nodeIds[0] &&
    near(objectWorldPoints(disconnected.objects[1])[0].x, firstEnd.x),
  "Desconectar alterou a geometria ou manteve as extremidades ligadas.");
  let invalidConnectionRejected = false;
  try { connectWallEndpoints(project, first.id, 1, second.id, 0, 2); }
  catch { invalidConnectionRejected = true; }
  assert(invalidConnectionRejected, "Uma conexão fora da tolerância foi aceita.");
});
test("topologia de paredes aplica tolerância inclusiva, rejeita ciclos e preserva atomicidade", () => {
  const project = createProject("Wall endpoint rules");
  const layer = project.layers.find(item => item.type === "occlusion");
  const makeWall = (id, x, y, w = 20, h = 20) => newObject("wall", layer, {
    id, x, y, w, h, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const first = makeWall("rules-first", 10, 10);
  const within = makeWall("rules-within", 30 + WALL_ENDPOINT_SNAP_TOLERANCE - 0.001, 10);
  const atLimit = makeWall("rules-limit", 30 + WALL_ENDPOINT_SNAP_TOLERANCE, 10);
  const outside = makeWall("rules-outside", 30 + WALL_ENDPOINT_SNAP_TOLERANCE + 0.001, 10);
  project.objects = [first, within, atLimit, outside];
  for (const wall of project.objects) wall.wallTopology = createWallTopology(wall);
  assert(checkWallEndpointConnection(project, first.id, 1, within.id, 0).accepted &&
    checkWallEndpointConnection(project, first.id, 1, atLimit.id, 0).accepted &&
    !checkWallEndpointConnection(project, first.id, 1, outside.id, 0).accepted,
  "A tolerância não aceitou distâncias abaixo e exatamente no limite ou rejeitou acima dele.");
  assert(!checkWallEndpointConnection(project, first.id, 1, first.id, 0).accepted &&
    !checkWallEndpointConnection(project, first.id, 2, atLimit.id, 0).accepted &&
    !checkWallEndpointConnection(project, "missing-wall", 1, atLimit.id, 0).accepted,
  "Uma conexão com parede igual, índice inválido ou ID inexistente foi aceita.");

  const connected = connectWallEndpoints(project, first.id, 1, atLimit.id, 0);
  const connectedFirst = connected.objects.find(wall => wall.id === first.id);
  const connectedAtLimit = connected.objects.find(wall => wall.id === atLimit.id);
  assert(connectedFirst.wallTopology.nodeIds[1] === connectedAtLimit.wallTopology.nodeIds[0],
    "Extremidades exatamente no limite não compartilharam o mesmo nó.");
  assert(!checkWallEndpointConnection(connected, first.id, 1, atLimit.id, 0).accepted,
    "Uma conexão repetida foi apresentada como válida.");
  let duplicateIdRejected = false;
  const duplicateIds = structuredClone(connected);
  duplicateIds.objects.find(wall => wall.id === atLimit.id).wallTopology.nodeIds[1] =
    connectedFirst.wallTopology.nodeIds[0];
  try { validateWallTopology(duplicateIds); } catch { duplicateIdRejected = true; }
  assert(duplicateIdRejected, "IDs de nós duplicados na mesma parede não foram rejeitados.");

  const cycleProject = createProject("Wall cycle");
  const cycleLayer = cycleProject.layers.find(item => item.type === "occlusion");
  const a = makeWall("cycle-a", 0, 0, 10, 10);
  const b = makeWall("cycle-b", 10, 0, 10, 10);
  const c = makeWall("cycle-c", 0, 0, 15, 10);
  a.points = [{ x: 0, y: 0 }, { x: 1, y: 0 }];
  b.points = [{ x: 0, y: 0 }, { x: 0.5, y: 0.8 }];
  c.points = [{ x: 1, y: 0.8 }, { x: 0, y: 0 }];
  a.layerId = b.layerId = c.layerId = cycleLayer.id;
  a.wallTopology = createWallTopology(a);
  b.wallTopology = createWallTopology(b);
  c.wallTopology = createWallTopology(c);
  cycleProject.objects = [a, b, c];
  let partial = connectWallEndpoints(cycleProject, a.id, 1, b.id, 0);
  partial = connectWallEndpoints(partial, b.id, 1, c.id, 0);
  const beforeCycle = JSON.stringify(partial);
  const cycleCheck = checkWallEndpointConnection(partial, c.id, 1, a.id, 0);
  let cycleRejected = false;
  try { connectWallEndpoints(partial, c.id, 1, a.id, 0); } catch { cycleRejected = true; }
  assert(!cycleCheck.accepted && cycleRejected && JSON.stringify(partial) === beforeCycle,
    "Uma conexão que fecharia um ciclo foi aceita ou deixou mutação parcial.");

  const legacy = createProject("Legacy anchor rollback");
  const legacyWall = makeWall("legacy-anchor", 40, 40);
  legacyWall.layerId = legacy.layers.find(item => item.type === "occlusion").id;
  legacy.objects = [legacyWall];
  const originalPoint = structuredClone(legacyWall.points[0]);
  let outOfRangeRejected = false;
  try { moveWallAnchor(legacy, legacyWall.id, 0, { x: 100000, y: 100000 }); }
  catch { outOfRangeRejected = true; }
  assert(outOfRangeRejected && legacyWall.wallTopology === undefined &&
    JSON.stringify(legacyWall.points[0]) === JSON.stringify(originalPoint),
  "Uma edição recusada migrou ou alterou parcialmente uma parede legada.");
});
test("mover nó compartilhado atualiza paredes, aberturas e seleção do grupo", () => {
  const project = createProject("Connected anchor movement");
  const layer = project.layers.find(item => item.type === "occlusion");
  const first = newObject("wall", layer, {
    id: "move-node-first", x: 20, y: 30, w: 40, h: 20,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const second = newObject("wall", layer, {
    id: "move-node-second", x: 60, y: 30, w: 40, h: 20,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  first.wallTopology = createWallTopology(first);
  second.wallTopology = createWallTopology(second);
  project.objects = [first, second];
  const connected = connectWallEndpoints(project, first.id, 1, second.id, 0);
  const connectedFirst = connected.objects.find(object => object.id === first.id);
  const opening = newObject("window", layer, {
    id: "move-node-window", x: 20, y: 30, w: 12, h: 10,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  connected.objects.push(opening);
  const linked = connectWallOpening(connected, opening.id, first.id,
    connectedFirst.wallTopology.segmentIds[0], 0.2, 0.6);
  const ids = connectedWallMovementIds(linked, [first.id]);
  assert(ids.includes(first.id) && ids.includes(second.id) && ids.includes(opening.id),
    "O grupo de movimento omitiu uma parede ou abertura vinculada.");
  const beforeOpeningX = linked.objects.find(object => object.id === opening.id).x;
  moveWallAnchor(linked, first.id, 1, { x: 78, y: 52 });
  const movedFirst = linked.objects.find(object => object.id === first.id);
  const movedSecond = linked.objects.find(object => object.id === second.id);
  const movedOpening = linked.objects.find(object => object.id === opening.id);
  const firstEnd = objectWorldPoints(movedFirst).at(-1);
  const secondStart = objectWorldPoints(movedSecond)[0];
  assert(near(firstEnd.x, secondStart.x) && near(firstEnd.y, secondStart.y) &&
    movedFirst.wallTopology.nodeIds[1] === movedSecond.wallTopology.nodeIds[0] &&
    movedOpening.x !== beforeOpeningX && movedOpening.wallConnection.segmentId ===
      movedFirst.wallTopology.segmentIds[0],
  "Mover um nó compartilhado deixou geometria divergente ou não reposicionou a abertura vinculada.");
  validateWallTopology(linked);

  const disconnected = disconnectWallEndpoint(linked, second.id, 0);
  assert(disconnected.objects.find(object => object.id === first.id).wallTopology.nodeIds[1] !==
    disconnected.objects.find(object => object.id === second.id).wallTopology.nodeIds[0],
  "Desconectar e editar a relação manteve IDs de nó compartilhados.");
});
test("topologia recusa extremidades fechadas e limpa relações ao excluir ou desvincular", () => {
  const project = createProject("Wall relationship cleanup");
  const layer = project.layers.find(item => item.type === "occlusion");
  const first = newObject("wall", layer, {
    id: "cleanup-wall-first", x: 10, y: 10, w: 40, h: 20,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const second = newObject("wall", layer, {
    id: "cleanup-wall-second", x: 50, y: 10, w: 40, h: 20,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const opening = newObject("door", layer, {
    id: "cleanup-wall-door", x: 20, y: 10, w: 12, h: 8,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  first.wallTopology = createWallTopology(first);
  second.wallTopology = createWallTopology(second);
  project.objects = [first, second, opening];
  const connected = connectWallEndpoints(project, first.id, 1, second.id, 0);
  const connectedFirst = connected.objects.find(object => object.id === first.id);
  const linked = connectWallOpening(connected, opening.id, first.id,
    connectedFirst.wallTopology.segmentIds[0], 0.2, 0.6);
  const unlinked = unlinkWallOpening(linked, opening.id);
  assert(unlinked.objects.find(object => object.id === opening.id).wallConnection === undefined &&
    linked.objects.find(object => object.id === opening.id).wallConnection !== undefined,
  "Desvincular a abertura mutou o projeto original ou manteve a referência.");
  removeWallRelationships(linked, [first.id]);
  assert(linked.objects.find(object => object.id === opening.id).wallConnection === undefined &&
    linked.objects.find(object => object.id === second.id).wallTopology.nodeIds[0] !==
      linked.objects.find(object => object.id === first.id).wallTopology.nodeIds[1],
  "Excluir a parede deixou uma abertura vinculada ou um nó compartilhado órfão.");

  const closed = newObject("wall", layer, {
    id: "cleanup-closed-wall", x: 100, y: 10, w: 20, h: 20,
    wallClosed: true, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]
  });
  closed.wallTopology = createWallTopology(closed);
  const closedProject = { ...project, objects: [second, closed] };
  assert(!checkWallEndpointConnection(closedProject, second.id, 0, closed.id, 0).accepted,
    "Uma extremidade pertencente a uma parede fechada foi aceita.");
});
test("renderer desenha paredes lineares, Bézier e poligonais como superfícies", () => {
  const project = createProject("Wall drawing modes");
  project.width = 220;
  project.height = 160;
  project.background = { color: "#182838", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "occlusion");
  project.objects = [
    newObject("wall", layer, {
      id: "wall-line-render", x: 10, y: 20, w: 80, h: 40, thickness: 12,
      wallMode: "line", texture: "stone", points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
    }),
    newObject("wall", layer, {
      id: "wall-bezier-render", x: 105, y: 18, w: 95, h: 55, thickness: 12,
      wallMode: "bezier", texture: "dirt",
      points: [
        { x: 0, y: 0.5, controlOut: { x: 0.3, y: 0 } },
        { x: 1, y: 0.5, controlIn: { x: 0.7, y: 1 } }
      ]
    }),
    newObject("wall", layer, {
      id: "wall-polyline-render", x: 25, y: 95, w: 150, h: 45, thickness: 12,
      wallMode: "polyline", texture: "sand",
      points: [{ x: 0, y: 0 }, { x: 0.5, y: 1 }, { x: 1, y: 0 }]
    })
  ];
  const canvas = document.createElement("canvas");
  canvas.width = project.width;
  canvas.height = project.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  renderMap(context, project, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
    grid: false, includeLighting: false, editor: false
  });
  const pixelAt = (x, y) => [...context.getImageData(x, y, 1, 1).data];
  assert([[50, 40], [152, 45], [62, 117]].every(([x, y]) => {
    const pixel = pixelAt(x, y);
    return pixel[0] !== 0x18 || pixel[1] !== 0x28 || pixel[2] !== 0x38;
  }), "Um dos três modos não produziu uma superfície de parede no renderer.");
});
test("textura não vaza para fora da cobertura estrutural em junção aguda", () => {
  const project = createProject("Wall material clipping");
  project.width = 180;
  project.height = 140;
  project.background = { color: "#31516a", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "occlusion");
  const wall = newObject("wall", layer, {
    id: "acute-textured-wall", x: 20, y: 20, w: 140, h: 100, thickness: 22,
    wallMode: "polyline", texture: null,
    points: [{ x: 0, y: 0.8 }, { x: 0.5, y: 0.1 }, { x: 0.53, y: 0.8 }, { x: 1, y: 0.2 }]
  });
  project.objects = [wall];
  const renderWall = texture => {
    wall.texture = texture;
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    renderMap(context, project, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
      grid: false, includeLighting: false, editor: false
    });
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const structural = renderWall(null);
  const textured = renderWall("stone");
  const centerline = objectWorldPoints(wall);
  let textureVisibleOnWall = false;
  for (let index = 0; index < structural.length; index += 4) {
    if (![0, 1, 2].some(channel => structural[index + channel] !== textured[index + channel])) continue;
    const pixel = index / 4;
    const point = { x: pixel % project.width + 0.5, y: Math.floor(pixel / project.width) + 0.5 };
    const withinStroke = centerline.slice(1).some((end, segmentIndex) =>
      distanceToSegment(point, centerline[segmentIndex], end) <= wall.thickness / 2 + 1.5);
    assert(withinStroke,
      `A textura ultrapassou a cobertura estrutural em (${point.x - 0.5}, ${point.y - 0.5}).`);
    if (withinStroke) {
      textureVisibleOnWall = true;
    }
  }
  assert(textureVisibleOnWall, "A composição limitada não exibiu a textura dentro da parede.");
});
await testAsync("malha de parede texturizada não deixa costuras internas em curvas e polígonos", async () => {
  const project = createProject("Wall mesh seam regression");
  project.width = 420;
  project.height = 280;
  project.background = { color: "#253545", texture: null };
  project.grid.visible = false;
  const textureCanvas = document.createElement("canvas");
  textureCanvas.width = textureCanvas.height = 4;
  const textureContext = textureCanvas.getContext("2d");
  textureContext.fillStyle = "#00ff00";
  textureContext.fillRect(0, 0, 4, 4);
  const asset = {
    id: "wall-seam-solid-material", name: "solid-wall-material.png",
    dataUrl: textureCanvas.toDataURL("image/png"), width: 4, height: 4
  };
  project.assets = [asset];
  textureCanvas.width = textureCanvas.height = 1;
  const layer = project.layers.find(item => item.type === "occlusion");
  const walls = [
    newObject("wall", layer, {
      id: "wall-seam-bezier", x: 35, y: 35, w: 340, h: 190,
      wallMode: "bezier", thickness: 32, fillAssetId: asset.id, color: "#151515",
      points: [
        { x: 0, y: 0.75, controlOut: { x: 0.16, y: -0.1 } },
        { x: 0.3, y: 0.1, controlIn: { x: 0.22, y: 0.08 }, controlOut: { x: 0.45, y: 0.05 } },
        { x: 0.68, y: 0.9, controlIn: { x: 0.55, y: 0.98 }, controlOut: { x: 0.83, y: 1.04 } },
        { x: 1, y: 0.3, controlIn: { x: 0.92, y: 0.17 } }
      ]
    }),
    newObject("wall", layer, {
      id: "wall-seam-polyline", x: 35, y: 35, w: 340, h: 190,
      wallMode: "polyline", thickness: 32, fillAssetId: asset.id, color: "#151515",
      points: [
        { x: 0, y: 0.75 }, { x: 0.3, y: 0.1 }, { x: 0.31, y: 0.9 },
        { x: 0.68, y: 0.12 }, { x: 1, y: 0.6 }
      ]
    }),
    newObject("wall", layer, {
      id: "wall-seam-closed", x: 110, y: 65, w: 200, h: 150,
      wallMode: "polyline", wallClosed: true, thickness: 24,
      fillAssetId: asset.id, color: "#151515",
      points: [
        { x: 0.5, y: 0 }, { x: 1, y: 0.35 }, { x: 0.82, y: 1 },
        { x: 0.18, y: 1 }, { x: 0, y: 0.35 }
      ]
    })
  ];
  project.objects = walls;
  await renderFullMap(project, project.assets, {
    includeGrid: false, includeLighting: false, tileSize: 128, resolutionScale: 1
  });
  const canvas = document.createElement("canvas");
  canvas.width = project.width;
  canvas.height = project.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  for (const wall of walls) {
    project.objects = [wall];
    renderMap(context, project, project.assets, {
      camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
      grid: false, includeLighting: false, editor: false
    });
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const centerline = flattenWallPath(
      objectWorldPoints(wall), wall.wallMode, wall.wallClosed
    );
    let interiorPixels = 0;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const point = { x: x + 0.5, y: y + 0.5 };
        const inside = centerline.slice(1).some((end, index) =>
          distanceToSegment(point, centerline[index], end) < wall.thickness / 2 - 3);
        if (!inside) continue;
        const offset = (y * canvas.width + x) * 4;
        interiorPixels++;
        assert(pixels[offset] < 5 && pixels[offset + 1] > 245 && pixels[offset + 2] < 5,
          `Uma costura ou falha interna apareceu na parede ${wall.id} em (${x}, ${y}).`);
      }
    }
    assert(interiorPixels > 100, `A parede ${wall.id} não teve área interior suficiente para validar.`);
  }
});
await testAsync("parede Bézier com asset transparente mantém corpo estrutural e exportação em bandas", async () => {
  const project = createProject("Tiled curved wall");
  project.width = 300;
  project.height = 192;
  project.grid.visible = false;
  project.background = { color: "#31516a", texture: null };
  const materialCanvas = document.createElement("canvas");
  materialCanvas.width = materialCanvas.height = 8;
  const materialContext = materialCanvas.getContext("2d");
  materialContext.fillStyle = "#8e8e8e";
  materialContext.fillRect(0, 0, 4, 8);
  const material = {
    id: "transparent-stone-material", name: "stone-transparent.png",
    dataUrl: materialCanvas.toDataURL("image/png"), width: 8, height: 8
  };
  project.assets.push(material);
  const layer = project.layers.find(item => item.type === "occlusion");
  const wall = newObject("wall", layer, {
    id: "band-crossing-bezier-wall", x: 20, y: 35, w: 260, h: 125,
    wallMode: "bezier", wallClosed: false, thickness: 22, color: "#a8a090",
    fillAssetId: material.id, textureScale: 1.3, textureRotation: 0,
    points: [
      { x: 0, y: 0.8, controlOut: { x: 0.2, y: -0.2 } },
      { x: 0.35, y: 0.1, controlIn: { x: 0.25, y: 0.05 }, controlOut: { x: 0.45, y: 0.12 } },
      { x: 0.65, y: 0.9, controlIn: { x: 0.55, y: 0.95 }, controlOut: { x: 0.8, y: 1.1 } },
      { x: 1, y: 0.25, controlIn: { x: 0.9, y: 0.1 } }
    ]
  });
  project.objects.push(wall);
  const fullCanvas = document.createElement("canvas");
  fullCanvas.width = project.width * 2;
  fullCanvas.height = project.height * 2;
  const fullContext = fullCanvas.getContext("2d", { willReadFrequently: true });
  const exported = await renderFullMap(project, project.assets, {
    includeGrid: false, includeLighting: false, tileSize: 128, resolutionScale: 2
  });
  renderMap(fullContext, project, project.assets, {
    camera: { x: 0, y: 0, zoom: 2 }, width: fullCanvas.width, height: fullCanvas.height,
    grid: false, includeLighting: false, editor: false
  });
  const bitmap = await createImageBitmap(exported);
  try {
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = bitmap.width;
    exportCanvas.height = bitmap.height;
    const exportContext = exportCanvas.getContext("2d", { willReadFrequently: true });
    exportContext.drawImage(bitmap, 0, 0);
    const expected = fullContext.getImageData(0, 0, fullCanvas.width, fullCanvas.height).data;
    const actual = exportContext.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let differingChannels = 0;
    let maximumDelta = 0;
    let differentPixels = 0;
    let boundaryDifferentPixels = 0;
    const differenceBounds = { left: bitmap.width, top: bitmap.height, right: 0, bottom: 0 };
    let firstDifference = null;
    for (let index = 0; index < expected.length; index += 4) {
      let pixelDiffers = false;
      for (let channel = 0; channel < 4; channel++) {
        const delta = Math.abs(expected[index + channel] - actual[index + channel]);
        if (!delta) continue;
        pixelDiffers = true;
        differingChannels++;
        maximumDelta = Math.max(maximumDelta, delta);
        firstDifference ??= { pixel: index / 4, channel,
          expected: expected[index + channel], actual: actual[index + channel] };
      }
      if (pixelDiffers) {
        const x = (index / 4) % bitmap.width;
        const y = Math.floor(index / 4 / bitmap.width);
        differentPixels++;
        const xOffset = x % 128;
        const yOffset = y % 128;
        if (Math.min(xOffset, 128 - xOffset, yOffset, 128 - yOffset) <= 2) {
          boundaryDifferentPixels++;
        }
        differenceBounds.left = Math.min(differenceBounds.left, x);
        differenceBounds.top = Math.min(differenceBounds.top, y);
        differenceBounds.right = Math.max(differenceBounds.right, x);
        differenceBounds.bottom = Math.max(differenceBounds.bottom, y);
      }
    }
    assert(differentPixels <= actual.length / 4 * 0.01 &&
      boundaryDifferentPixels <= actual.length / 4 * 0.0025 && maximumDelta <= 32,
    `A exportação divergiu além da tolerância de antialiasing: ${differentPixels} pixels (${boundaryDifferentPixels} perto das emendas)/${differingChannels} canais, delta máximo ${maximumDelta}, limites ${JSON.stringify(differenceBounds)}, primeira diferença ${JSON.stringify(firstDifference)}.`);
    for (const point of flattenSmoothCurve(objectWorldPoints(wall), 0.5)) {
      const x = Math.round(point.x * 2);
      const y = Math.round(point.y * 2);
      const pixels = fullContext.getImageData(x, y, 1, 1).data;
      assert(pixels[3] === 255 &&
        (pixels[0] !== 0x31 || pixels[1] !== 0x51 || pixels[2] !== 0x6a),
      `A parede estrutural deixou o fundo transparecer no caminho em (${point.x.toFixed(1)}, ${point.y.toFixed(1)}).`);
    }
  } finally {
    bitmap.close();
    fullCanvas.width = fullCanvas.height = 1;
  }
});
test("camadas recusam objetos incompatíveis", () => {
  const project = createProject();
  const result = layerAllows(project.layers.find(layer => layer.type === "drawing"), "light");
  assert(!result, "A camada de desenho aceitou uma luz.");
  let rejected = false;
  try { addObject(project, { type: "light" }, project.layers.find(layer => layer.type === "drawing").id); }
  catch { rejected = true; }
  assert(rejected, "addObject permitiu tipo incompatível.");
  const lightLayer = project.layers.find(layer => layer.type === "lighting");
  lightLayer.visible = false;
  rejected = false;
  try { addObject(project, { type: "light" }, lightLayer.id); } catch { rejected = true; }
  assert(rejected, "addObject permitiu escrita em camada oculta.");
});
test("política central cobre ferramentas que criam em camadas específicas", () => {
  const expected = {
    draw: "draw", line: "line", polygon: "polygon", terrain: "terrain", stamp: "image", text: "text",
    wall: "wall", door: "door", window: "window", light: "light", lightRegion: "lightRegion"
  };
  for (const [tool, objectType] of Object.entries(expected)) {
    assert(objectTypeForTool(tool) === objectType,
      `${tool} não está associado ao tipo de objeto/camada esperado.`);
    const project = createProject();
    const preferred = project.layers.find(layer => layer.type === layerTypeForObjectType(objectType));
    const result = resolveToolLayer(project, tool, preferred.id);
    assert(result.status === "ready" && result.layer.id === preferred.id,
      `${tool} não permaneceu na camada compatível ativa.`);
  }
  assert(objectTypeForTool("line", { line: "wall" }) === "wall" &&
    objectTypeForTool("polygon", { polygon: "walls" }) === "wall",
  "Os modos de parede não usam a camada de oclusão.");
  const textProject = createProject();
  const textDrawing = textProject.layers.find(layer => layer.type === "drawing");
  const textDestination = resolveToolLayer(textProject, "text", textDrawing.id);
  assert(textDestination.status === "redirect" && textDestination.layer.type === "text",
    "A ferramenta de texto não redirecionou a partir de uma camada incompatível.");
  textDestination.layer.locked = true;
  const lockedText = resolveToolLayer(textProject, "text", textDrawing.id);
  assert(lockedText.status === "unavailable" && lockedText.unavailableReason === "locked",
    "A ferramenta de texto contornou o bloqueio da camada dedicada.");
  textDestination.layer.locked = false;
  textDestination.layer.visible = false;
  const hiddenText = resolveToolLayer(textProject, "text", textDrawing.id);
  assert(hiddenText.status === "unavailable" && hiddenText.unavailableReason === "hidden",
    "A ferramenta de texto permitiu escrita em uma camada oculta.");
  textDestination.layer.visible = true;
  textProject.layers = textProject.layers.filter(layer => layer.type !== "text");
  const missingText = resolveToolLayer(textProject, "text", textDrawing.id);
  assert(missingText.status === "missing" && missingText.canCreate && missingText.layerType === "text",
    "A ausência da camada de texto não ofereceu uma criação compatível.");
  const terrainProject = createProject();
  const terrainDrawing = terrainProject.layers.find(layer => layer.type === "drawing");
  const terrain = resolveToolLayer(terrainProject, "terrain", terrainDrawing.id);
  assert(terrain.objectType === "terrain" && terrain.status === "redirect" &&
    terrain.layer.type === "background",
  "O terreno não preservou seu destino preferencial no plano de fundo.");
  const terrainPolygon = resolveToolLayer(terrainProject, "terrain", terrainProject.layers.find(layer =>
    layer.type === "background").id, { terrain: "polygon" });
  assert(terrainPolygon.objectType === "polygon" && terrainPolygon.status === "redirect" &&
    terrainPolygon.layer.type === "drawing",
  "O modo poligonal do terreno não foi roteado para uma camada que aceite polígonos.");
  assert(objectTypeForTool("terrain", { terrain: "polygon" }) === "polygon",
    "O inventário da ferramenta não corresponde ao objeto criado no modo poligonal.");
  const wallLayer = terrainProject.layers.find(layer => layer.type === "occlusion");
  const wallMode = resolveToolLayer(terrainProject, "line", terrainDrawing.id, { line: "wall" });
  const polygonWalls = resolveToolLayer(terrainProject, "polygon", terrainDrawing.id, { polygon: "walls" });
  assert(wallMode.status === "redirect" && wallMode.layer.id === wallLayer.id &&
    polygonWalls.status === "redirect" && polygonWalls.layer.id === wallLayer.id,
  "Os modos de linha ou polígono como paredes não foram roteados para oclusão.");
  const visualLine = resolveToolLayer(terrainProject, "line", terrainDrawing.id, { line: "line" });
  assert(visualLine.status === "ready" && visualLine.layer.id === terrainDrawing.id,
    "Uma linha visual foi redirecionada para fora da camada de desenho.");
});
test("matriz de ferramentas preserva compatibilidade, redirecionamento e estados indisponíveis", () => {
  const cases = [
    { tool: "draw", objectType: "draw", layerType: "drawing" },
    { tool: "road", objectType: "path", layerType: "drawing" },
    { tool: "river", objectType: "path", layerType: "drawing" },
    { tool: "line", objectType: "line", layerType: "drawing", modes: { line: "line" } },
    { tool: "line", objectType: "wall", layerType: "occlusion", modes: { line: "wall" } },
    { tool: "polygon", objectType: "polygon", layerType: "drawing", modes: { polygon: "polygon" } },
    { tool: "polygon", objectType: "wall", layerType: "occlusion", modes: { polygon: "walls" } },
    { tool: "terrain", objectType: "terrain", layerType: "background", modes: { terrain: "brush" } },
    { tool: "terrain", objectType: "polygon", layerType: "drawing", modes: { terrain: "polygon" } },
    { tool: "stamp", objectType: "image", layerType: "assets" },
    { tool: "text", objectType: "text", layerType: "text" },
    { tool: "wall", objectType: "wall", layerType: "occlusion" },
    { tool: "door", objectType: "door", layerType: "occlusion" },
    { tool: "window", objectType: "window", layerType: "occlusion" },
    { tool: "light", objectType: "light", layerType: "lighting" },
    { tool: "lightRegion", objectType: "lightRegion", layerType: "lighting" }
  ];
  for (const item of cases) {
    const project = createProject();
    const destination = project.layers.find(layer => layer.type === item.layerType);
    const incompatible = project.layers.find(layer => !layerAllows(layer, item.objectType));
    const before = JSON.stringify(project);
    const ready = resolveToolLayer(project, item.tool, destination.id, item.modes);
    assert(ready.status === "ready" && ready.layer.id === destination.id,
      `${item.tool} não permitiu edição na camada compatível.`);
    const redirected = resolveToolLayer(project, item.tool, incompatible.id, item.modes);
    assert(redirected.status === "redirect" && redirected.layer.id === destination.id,
      `${item.tool} não redirecionou para a camada preferida.`);
    assert(JSON.stringify(project) === before,
      `${item.tool} alterou o projeto durante uma consulta de compatibilidade.`);

    const compatibleLayers = project.layers.filter(layer => layerAllows(layer, item.objectType));
    for (const layer of compatibleLayers) layer.locked = true;
    const locked = resolveToolLayer(project, item.tool, incompatible.id, item.modes);
    assert(locked.status === "unavailable" && locked.unavailableReason === "locked",
      `${item.tool} não informou que todas as camadas compatíveis estão bloqueadas.`);
    for (const layer of compatibleLayers) { layer.locked = false; layer.visible = false; }
    const hidden = resolveToolLayer(project, item.tool, incompatible.id, item.modes);
    assert(hidden.status === "unavailable" && hidden.unavailableReason === "hidden",
      `${item.tool} não informou que todas as camadas compatíveis estão ocultas.`);
    project.layers = project.layers.filter(layer => !layerAllows(layer, item.objectType));
    const missing = resolveToolLayer(project, item.tool, destination.id, item.modes);
    assert(missing.status === "missing" && missing.canCreate &&
      missing.layerType === item.layerType,
    `${item.tool} ofereceu uma ação de camada incompatível ou não permitida.`);
    assert(project.layers.length === 6 - compatibleLayers.length,
      `${item.tool} criou ou removeu camadas durante a resolução.`);
  }
  for (const tool of ["select", "pan", "erase"]) {
    assert(resolveToolLayer(createProject(), tool, null).status === "unrestricted",
      `${tool} recebeu uma restrição de escrita que não corresponde à operação.`);
  }
});
test("redirecionamento central escolhe camada visível e desbloqueada", () => {
  const project = createProject();
  const drawing = project.layers.find(layer => layer.type === "drawing");
  const preferred = project.layers.find(layer => layer.type === "lighting");
  const duplicate = { ...preferred, id: "lighting-copy", name: "Luzes auxiliares", order: 7, locked: false };
  preferred.locked = true;
  project.layers.push(duplicate);
  const redirected = resolveToolLayer(project, "light", drawing.id);
  assert(redirected.status === "redirect" && redirected.layer.id === duplicate.id,
    "A ferramenta não redirecionou para a camada compatível editável.");
  duplicate.visible = false;
  const hiddenFallback = { ...duplicate, id: "lighting-visible", name: "Luzes visíveis", order: 8, visible: true };
  project.layers.push(hiddenFallback);
  const visible = resolveToolLayer(project, "light", drawing.id);
  assert(visible.status === "redirect" && visible.layer.id === hiddenFallback.id,
    "A ferramenta preferiu camada oculta a uma camada editável visível.");
});
test("política de ferramentas restringe destinos ao andar e só usa camada compartilhada por escolha", () => {
  const project = createProject("Tool floor scope");
  const firstFloor = project.floors[0];
  const secondFloor = { id: "tool-floor-two", name: "Andar 2", order: 1, visible: true };
  project.floors.push(secondFloor);
  let order = Math.max(...project.layers.map(layer => layer.order)) + 1;
  for (const layer of [...project.layers]) {
    if (layer.floorId !== firstFloor.id) continue;
    project.layers.push({
      ...layer, id: `tool-floor-two-${layer.id}`, floorId: secondFloor.id,
      order: order++, backgroundFill: false
    });
  }
  const firstDrawing = project.layers.find(layer =>
    layer.floorId === firstFloor.id && layer.type === "drawing");
  const secondDrawing = project.layers.find(layer =>
    layer.floorId === secondFloor.id && layer.type === "drawing");
  const redirected = resolveToolLayer(project, "draw", firstDrawing.id, {}, secondFloor.id);
  assert(redirected.status === "redirect" && redirected.layer.id === secondDrawing.id,
    "A ferramenta foi redirecionada a uma camada de outro andar.");
  secondDrawing.locked = true;
  const shared = { ...secondDrawing, id: "tool-shared-drawing", floorId: null, locked: false, order: order++ };
  project.layers.push(shared);
  const unavailable = resolveToolLayer(project, "draw", firstDrawing.id, {}, secondFloor.id);
  assert(unavailable.status === "unavailable" && unavailable.layer.id === secondDrawing.id,
    "Uma camada compartilhada foi selecionada implicitamente quando o destino local estava bloqueado.");
  const explicitShared = resolveToolLayer(project, "draw", shared.id, {}, secondFloor.id);
  assert(explicitShared.status === "ready" && explicitShared.layer.id === shared.id,
    "Uma camada compartilhada selecionada explicitamente não ficou editável.");
});
test("política bloqueia destino oculto/bloqueado sem contornar restrições", () => {
  const project = createProject();
  const drawing = project.layers.find(layer => layer.type === "drawing");
  drawing.locked = true;
  const unrestricted = resolveToolLayer(project, "select", drawing.id);
  assert(unrestricted.status === "unrestricted" && unrestricted.layer === null,
    "Uma ferramenta sem destino de escrita recebeu redirecionamento.");
});
test("ajuda contextual tem conteúdo específico para todas as ferramentas", () => {
  const tools = [
    "select", "pan", "draw", "road", "river", "line", "polygon", "terrain", "erase", "wall", "door",
    "window", "light", "lightRegion", "stamp", "text"
  ];
  assert(Object.keys(toolHelp).length === tools.length, "O inventário de ajuda está incompleto ou contém ferramentas extras.");
  for (const tool of tools) {
    const help = getToolHelp(tool);
    assert(help && ["purpose", "use", "settings", "layer", "troubleshooting"].every(key =>
      typeof help[key] === "string" && help[key].trim().length > 10),
    `A ajuda de ${tool} não explica finalidade, uso, configuração, camada e problemas comuns.`);
    assert(typeof help.undo === "string" && help.undo.length > 20 &&
      (tool === "pan" ? help.undo.includes("não entram no histórico") : help.undo.includes("Ctrl+Z")),
    `A ajuda de ${tool} não descreve corretamente desfazer/refazer.`);
  }
});
test("ordem de camadas é global e transferências preservam IDs de forma atômica", () => {
  const project = createProject();
  const drawing = project.layers.find(layer => layer.type === "drawing");
  const occlusion = project.layers.find(layer => layer.type === "occlusion");
  const target = { ...occlusion, id: "occlusion-copy", name: "Paredes superiores", order: 6, locked: false };
  project.layers.push(target);
  const wall = newObject("wall", occlusion, {
    id: "movable-wall", points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  addObject(project, wall, occlusion.id);
  const light = newObject("light", project.layers.find(layer => layer.type === "lighting"), { id: "fixed-light" });
  addObject(project, light, light.layerId);
  target.order = -1;
  assert(sortLayers(project)[0].id === target.id, "A ordenação global ignorou a ordem persistida.");
  moveObjectsToLayer(project, [wall.id], target.id);
  assert(wall.layerId === target.id && wall.id === "movable-wall", "A transferência não manteve ID/camada.");
  let rejected = false;
  try { moveObjectsToLayer(project, [wall.id, light.id], target.id); } catch { rejected = true; }
  assert(rejected && wall.layerId === target.id && light.layerId !== target.id,
    "Uma transferência inválida alterou parcialmente os objetos.");
  target.visible = false;
  rejected = false;
  try { moveObjectsToLayer(project, [wall.id], target.id); } catch { rejected = true; }
  assert(rejected && wall.layerId === target.id,
    "Uma transferência para camada oculta alterou o objeto.");
  target.visible = true;
  const source = project.layers.find(layer => layer.id === wall.layerId);
  source.visible = false;
  rejected = false;
  try { moveObjectsToLayer(project, [wall.id], occlusion.id); } catch { rejected = true; }
  assert(rejected && wall.layerId === target.id,
    "Uma transferência ignorou a camada de origem oculta.");
  assert(!layerAllows(drawing, "text") &&
    layerAllows(project.layers.find(layer => layer.type === "text"), "text"),
  "Textos não estão isolados em sua camada dedicada.");
});
test("duplicação de camada remapeia topologia e superfícies antes de aplicar", () => {
  const project = createProject("Atomic layer duplication");
  const sourceLayer = project.layers.find(layer => layer.type === "occlusion");
  const externalLayer = {
    ...sourceLayer, id: "external-occlusion-layer", name: "Paredes externas", order: 6
  };
  project.layers.push(externalLayer);
  const first = newObject("wall", sourceLayer, {
    id: "duplicate-wall-a", x: 10, y: 10, w: 40, h: 20,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const second = newObject("wall", sourceLayer, {
    id: "duplicate-wall-b", x: 50, y: 10, w: 40, h: 20,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const externalWall = newObject("wall", externalLayer, {
    id: "duplicate-wall-external", x: 100, y: 10, w: 40, h: 20,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  for (const wall of [first, second, externalWall]) wall.wallTopology = createWallTopology(wall);
  project.objects.push(first, second, externalWall);
  const connected = connectWallEndpoints(project, first.id, 1, second.id, 0);
  const connectedFirst = connected.objects.find(object => object.id === first.id);
  const door = newObject("door", sourceLayer, {
    id: "duplicate-door-internal", x: 20, y: 10, w: 12, h: 8,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const externalDoor = newObject("door", sourceLayer, {
    id: "duplicate-door-external", x: 40, y: 10, w: 12, h: 8,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  connected.objects.push(door, externalDoor);
  let linked = connectWallOpening(connected, door.id, first.id,
    connectedFirst.wallTopology.segmentIds[0], 0.2, 0.6);
  linked = connectWallOpening(linked, externalDoor.id, externalWall.id,
    externalWall.wallTopology.segmentIds[0], 0.2, 0.6);
  const tile = { x: 0, y: 0, dataUrl: testPngDataUrl(512, 512) };
  linked.terrainSurfaces.push({
    id: "duplicate-terrain", layerId: sourceLayer.id, beforeObjectId: first.id,
    terrainMaterial: "grass", tiles: [tile]
  });
  const original = JSON.stringify(linked);
  const impact = layerDuplicationImpact(linked, sourceLayer.id);
  assert(impact.externalConnections.length === 1,
    "A relação com parede externa não foi apresentada como decisão explícita.");
  let rejected = false;
  try { prepareLayerDuplication(linked, sourceLayer.id); } catch { rejected = true; }
  assert(rejected && JSON.stringify(linked) === original,
    "A duplicação que exigia decisão externa alterou o documento ou prosseguiu silenciosamente.");

  const prepared = prepareLayerDuplication(linked, sourceLayer.id, {
    unlinkExternalConnections: true
  });
  const candidate = validateProject(prepared.project);
  const copiedWallA = candidate.objects.find(object =>
    object.type === "wall" && object.layerId === prepared.layer.id && object.x === first.x);
  const copiedWallB = candidate.objects.find(object =>
    object.type === "wall" && object.layerId === prepared.layer.id && object.x === second.x);
  const copiedDoor = candidate.objects.find(object =>
    object.type === "door" && object.id !== door.id && object.layerId === prepared.layer.id);
  const copiedExternalDoor = candidate.objects.find(object =>
    object.type === "door" && object.id !== externalDoor.id &&
    object.layerId === prepared.layer.id && object.x === externalDoor.x);
  const copiedSurface = candidate.terrainSurfaces.find(surface =>
    surface.layerId === prepared.layer.id);
  const sourceSurface = candidate.terrainSurfaces.find(surface => surface.id === "duplicate-terrain");
  assert(copiedWallA && copiedWallB && copiedDoor?.wallConnection?.wallId === copiedWallA.id &&
    copiedDoor.wallConnection.segmentId === copiedWallA.wallTopology.segmentIds[0],
  "A cópia não remapeou o vínculo interno da abertura.");
  assert(copiedWallA.wallTopology.nodeIds[1] === copiedWallB.wallTopology.nodeIds[0] &&
    copiedWallA.wallTopology.nodeIds.every(id =>
      !linked.objects.some(object => object.wallTopology?.nodeIds.includes(id))) &&
    copiedWallA.wallTopology.segmentIds.every(id =>
      !linked.objects.some(object => object.wallTopology?.segmentIds.includes(id))),
  "A cópia não remapeou os nós e segmentos internos para IDs novos.");
  assert(copiedExternalDoor && !copiedExternalDoor.wallConnection,
    "A cópia manteve vínculo antigo com parede externa.");
  assert(copiedSurface && copiedSurface.id !== sourceSurface.id &&
    copiedSurface.beforeObjectId === copiedWallA.id &&
    copiedSurface.tiles !== sourceSurface.tiles && copiedSurface.tiles[0] === sourceSurface.tiles[0],
  "A superfície raster não preservou âncora/camada ou duplicou os bytes PNG.");
  assert(candidate.objects.find(object => object.id === door.id)
      .wallConnection.wallId === first.id && JSON.stringify(linked) === original,
  "A duplicação alterou relações ou dados do projeto de origem.");
  const ordered = sortLayers(candidate);
  assert(ordered.findIndex(layer => layer.id === prepared.layer.id) ===
    ordered.findIndex(layer => layer.id === sourceLayer.id) + 1,
  "A camada duplicada não foi inserida imediatamente após a origem.");
});
test("exclusão de camada remove superfícies e restaura relações exatas por Undo/Redo", () => {
  const project = createProject("Atomic layer removal");
  const removedLayer = project.layers.find(layer => layer.type === "occlusion");
  const retainedLayer = {
    ...removedLayer, id: "retained-occlusion-layer", name: "Paredes restantes", order: 6
  };
  project.layers.push(retainedLayer);
  const removedWall = newObject("wall", removedLayer, {
    id: "remove-wall-a", x: 10, y: 10, w: 40, h: 20,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const retainedWall = newObject("wall", retainedLayer, {
    id: "remove-wall-b", x: 50, y: 10, w: 40, h: 20,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  removedWall.wallTopology = createWallTopology(removedWall);
  retainedWall.wallTopology = createWallTopology(retainedWall);
  project.objects.push(removedWall, retainedWall);
  const connected = connectWallEndpoints(project, removedWall.id, 1, retainedWall.id, 0);
  const connectedRemovedWall = connected.objects.find(object => object.id === removedWall.id);
  const opening = newObject("door", retainedLayer, {
    id: "remove-wall-door", x: 20, y: 10, w: 12, h: 8,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  connected.objects.push(opening);
  const linked = connectWallOpening(connected, opening.id, removedWall.id,
    connectedRemovedWall.wallTopology.segmentIds[0], 0.2, 0.6);
  linked.terrainSurfaces.push({
    id: "remove-terrain", layerId: removedLayer.id, beforeObjectId: removedWall.id,
    terrainMaterial: "grass", tiles: [{ x: 0, y: 0, dataUrl: testPngDataUrl(512, 512) }]
  });
  const before = validateProject(linked);
  const beforeJson = JSON.stringify(before);
  const impact = layerRemovalImpact(before, removedLayer.id);
  assert(impact.objects.length === 1 && impact.surfaces.length === 1 &&
    impact.externalConnections.length === 1,
  "A prévia não identificou objetos, superfície e vínculos afetados.");
  const prepared = prepareLayerRemoval(before, removedLayer.id);
  const history = new DocumentHistory();
  history.record(before, prepared.project);
  const undo = validateProject(history.undo());
  const redo = validateProject(history.redo());
  assert(JSON.stringify(undo) === beforeJson,
    "Undo não restaurou exatamente camada, superfície, ordem e topologia.");
  assert(!redo.layers.some(layer => layer.id === removedLayer.id) &&
    !redo.objects.some(object => object.id === removedWall.id) &&
    !redo.terrainSurfaces.some(surface => surface.id === "remove-terrain") &&
    !redo.objects.find(object => object.id === opening.id).wallConnection &&
    redo.objects.find(object => object.id === retainedWall.id).wallTopology.nodeIds[0] !==
      retainedWall.wallTopology.nodeIds[0],
  "Redo manteve raster órfão, relação removida ou não separou o nó topológico.");
});
test("fallback de navegação seleciona o andar superior visível e o vizinho acima", () => {
  const floors = [
    { id: "lower", order: 0, visible: true },
    { id: "hidden", order: 1, visible: false },
    { id: "middle", order: 2, visible: true },
    { id: "upper", order: 3, visible: true }
  ];
  assert(resolveVisibleFloor(floors)?.id === "upper" &&
    resolveVisibleFloor(floors, 1)?.id === "middle" &&
    resolveVisibleFloor(floors, 3)?.id === "upper" &&
    resolveVisibleFloor(floors.map(floor => ({ ...floor, visible: false }))) === null,
  "O fallback não escolheu deterministicamente o maior andar visível ou o vizinho acima.");
});
test("duplicação e exclusão de andar remapeiam topologia, superfícies e preservam assets", () => {
  let project = createProject("Floor operations");
  const floor = project.floors[0];
  const wallLayer = project.layers.find(layer => layer.type === "occlusion");
  const backgroundLayer = project.layers.find(layer => layer.type === "background");
  const assetLayer = project.layers.find(layer => layer.type === "assets");
  project.layers.push({
    ...project.layers.find(layer => layer.type === "drawing"),
    id: "floor-op-shared-layer",
    name: "Camada compartilhada",
    floorId: null,
    order: project.layers.find(layer => layer.type === "drawing").order - 0.5
  });
  const first = newObject("wall", wallLayer, {
    id: "floor-op-wall-a", x: 10, y: 30, w: 40, h: 8,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const second = newObject("wall", wallLayer, {
    id: "floor-op-wall-b", x: 50, y: 30, w: 40, h: 8,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  first.wallTopology = createWallTopology(first);
  second.wallTopology = createWallTopology(second);
  project.objects.push(first, second, newObject("door", wallLayer, {
    id: "floor-op-door", x: 25, y: 30, w: 12, h: 8,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  }));
  project = connectWallEndpoints(project, first.id, 1, second.id, 0, 10);
  project = connectWallOpening(project, "floor-op-door", first.id,
    first.wallTopology.segmentIds[0], 0.2, 0.6);
  const terrain = newObject("terrain", backgroundLayer, {
    id: "floor-op-terrain", x: 5, y: 5, w: 30, h: 10, texture: "grass",
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const asset = { id: "floor-op-asset", name: "shared.png", dataUrl: testPngDataUrl(), width: 1, height: 1 };
  project.assets.push(asset);
  project.objects.push(terrain, newObject("image", assetLayer, {
    id: "floor-op-image", assetId: asset.id, x: 5, y: 5, w: 12, h: 12
  }));
  const tile = { x: 0, y: 0, dataUrl: testPngDataUrl(512, 512) };
  project.terrainSurfaces.push({
    id: "floor-op-surface", layerId: backgroundLayer.id, beforeObjectId: terrain.id,
    terrainMaterial: "grass", tiles: [tile]
  });
  validateProject(project);
  const original = JSON.stringify(project);
  const impact = floorDuplicationImpact(project, floor.id);
  assert(impact.objects.length === 5 && impact.surfaces.length === 1,
    "O impacto da duplicação não incluiu objetos e superfície do andar.");
  const prepared = prepareFloorDuplication(project, floor.id);
  const duplicate = prepared.project;
  const expectedComposition = sortLayers(project)
    .filter(layer => layer.floorId === floor.id || layer.floorId === null)
    .map(layer => layer.floorId === null ? `shared:${layer.id}` : `floor:${layer.type}`);
  const copiedComposition = sortLayers(duplicate)
    .filter(layer => layer.floorId === prepared.floor.id || layer.floorId === null)
    .map(layer => layer.floorId === null ? `shared:${layer.id}` : `floor:${layer.type}`);
  assert(JSON.stringify(copiedComposition) === JSON.stringify(expectedComposition),
    "A duplicação alterou a posição relativa das camadas compartilhadas na composição global.");
  const copiedWallA = duplicate.objects.find(object =>
    object.type === "wall" && object.layerId === duplicate.layers.find(layer =>
      layer.floorId === prepared.floor.id && layer.type === "occlusion").id && object.x === first.x);
  const copiedWallB = duplicate.objects.find(object =>
    object.type === "wall" && object.layerId === copiedWallA.layerId && object.x === second.x);
  const copiedDoor = duplicate.objects.find(object =>
    object.type === "door" && object.layerId === copiedWallA.layerId);
  const copiedTerrain = duplicate.objects.find(object =>
    object.type === "terrain" && object.layerId !== terrain.layerId);
  const copiedImage = duplicate.objects.find(object =>
    object.type === "image" && object.id !== "floor-op-image");
  const copiedSurface = duplicate.terrainSurfaces.find(surface => surface.id !== "floor-op-surface");
  assert(copiedWallA.id !== first.id && copiedWallB.id !== second.id &&
    copiedWallA.wallTopology.nodeIds[1] === copiedWallB.wallTopology.nodeIds[0] &&
    copiedWallA.wallTopology.nodeIds.every(id =>
      !project.objects.some(object => object.wallTopology?.nodeIds.includes(id))) &&
    copiedWallA.wallTopology.segmentIds.every(id =>
      !project.objects.some(object => object.wallTopology?.segmentIds.includes(id))) &&
    copiedDoor.wallConnection.wallId === copiedWallA.id &&
    copiedDoor.wallConnection.segmentId === copiedWallA.wallTopology.segmentIds[0],
  "A duplicação do andar não remapeou integralmente paredes, nós, segmentos e abertura.");
  assert(copiedTerrain && copiedImage?.assetId === asset.id && duplicate.assets.length === 1 &&
    duplicate.assets[0].id === asset.id && duplicate.assets[0].dataUrl === asset.dataUrl &&
    copiedSurface.beforeObjectId === copiedTerrain.id &&
    copiedSurface.layerId === copiedTerrain.layerId &&
    copiedSurface.tiles[0] === tile && JSON.stringify(project) === original,
  "A duplicação perdeu a âncora raster, alterou a origem ou copiou o payload do asset.");
  const beforeCrossFloor = JSON.stringify(duplicate);
  let crossFloorNodeRejected = false;
  let crossFloorOpeningRejected = false;
  try { connectWallEndpoints(duplicate, first.id, 0, copiedWallA.id, 0, 10); }
  catch { crossFloorNodeRejected = true; }
  try {
    connectWallOpening(duplicate, "floor-op-door", copiedWallA.id,
      copiedWallA.wallTopology.segmentIds[0], 0.2, 0.6);
  } catch { crossFloorOpeningRejected = true; }
  assert(crossFloorNodeRejected && crossFloorOpeningRejected &&
    JSON.stringify(duplicate) === beforeCrossFloor,
  "Uma conexão de parede ou abertura atravessou andares ou alterou o documento ao falhar.");
  const history = new DocumentHistory();
  history.record(structuredClone(project), duplicate);
  assert(validateProject(history.undo()).floors.length === 1 &&
    validateProject(history.redo()).floors.length === 2,
  "Undo/Redo não restaurou a duplicação inteira do andar.");
  const removalImpact = floorRemovalImpact(duplicate, prepared.floor.id);
  const removed = prepareFloorRemoval(duplicate, prepared.floor.id);
  const removalHistory = new DocumentHistory();
  removalHistory.record(duplicate, removed.project);
  assert(removalImpact.objects.length === 5 && removed.project.floors.length === 1 &&
    removed.project.layers.length === project.layers.length &&
    removed.project.objects.length === project.objects.length &&
    removed.project.terrainSurfaces.length === project.terrainSurfaces.length &&
    removed.project.assets[0].id === asset.id && removed.project.assets[0].dataUrl === asset.dataUrl,
  "A exclusão do andar deixou objetos/superfícies órfãos ou removeu assets compartilhados.");
  assert(JSON.stringify(validateProject(removalHistory.undo())) === JSON.stringify(duplicate) &&
    JSON.stringify(validateProject(removalHistory.redo())) === JSON.stringify(removed.project),
  "Undo/Redo da exclusão do andar não restaurou exatamente os dois estados.");
  const movedRemoval = prepareFloorRemoval(duplicate, prepared.floor.id, {
    moveToFloorId: floor.id
  });
  const movedHistory = new DocumentHistory();
  movedHistory.record(structuredClone(duplicate), movedRemoval.project);
  const movedSourceLayerIds = new Set(floorDuplicationImpact(duplicate, prepared.floor.id).layers);
  assert(movedRemoval.project.floors.length === 1 &&
    movedSourceLayerIds.size === impact.layers.length &&
    [...movedSourceLayerIds].every(id => movedRemoval.project.layers.some(layer =>
      layer.id === id && layer.floorId === floor.id)) &&
    movedRemoval.project.objects.length === duplicate.objects.length &&
    movedRemoval.project.terrainSurfaces.length === duplicate.terrainSurfaces.length &&
    movedRemoval.project.terrainSurfaces.some(surface => surface.id === copiedSurface.id &&
      surface.beforeObjectId === copiedTerrain.id) &&
    movedRemoval.project.objects.find(object => object.id === copiedDoor.id)
      .wallConnection.wallId === copiedWallA.id &&
    movedRemoval.project.assets[0].dataUrl === asset.dataUrl &&
    JSON.stringify(validateProject(movedHistory.undo())) === JSON.stringify(duplicate) &&
    JSON.stringify(validateProject(movedHistory.redo())) === JSON.stringify(movedRemoval.project),
  "Mover conteúdo ao excluir o andar não preservou IDs, relações, raster, assets e histórico.");
  const atLimit = structuredClone(project);
  const template = atLimit.layers.find(layer => layer.floorId === floor.id && layer.type === "drawing");
  while (atLimit.layers.length < 100) {
    const order = Math.max(...atLimit.layers.map(layer => layer.order)) + 1;
    atLimit.layers.push({
      ...template, id: `floor-op-limit-${order}`, name: `Desenho adicional ${order}`, order
    });
  }
  const atLimitJson = JSON.stringify(atLimit);
  let layerLimitRejected = false;
  try { prepareFloorDuplication(atLimit, floor.id); }
  catch { layerLimitRejected = true; }
  assert(layerLimitRejected && JSON.stringify(atLimit) === atLimitJson,
    "A duplicação ignorou o limite de camadas ou alterou o documento antes da rejeição.");
});
test("transferência entre camadas não cruza andares nem órfana âncoras raster", () => {
  const project = createProject("Layer movement scope");
  const firstFloor = project.floors[0];
  const drawing = project.layers.find(layer => layer.floorId === firstFloor.id && layer.type === "drawing");
  const object = newObject("draw", drawing, {
    id: "layer-move-anchor", x: 10, y: 10, w: 30, h: 2,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  project.objects.push(object);
  project.terrainSurfaces.push({
    id: "layer-move-surface", layerId: drawing.id, beforeObjectId: object.id, tiles: []
  });
  const sameFloorTarget = {
    ...drawing, id: "same-floor-drawing", name: "Desenho extra",
    order: project.layers.length, backgroundFill: false
  };
  project.layers.push(sameFloorTarget);
  const secondFloor = { id: "move-floor-two", name: "Andar 2", order: 1, visible: true };
  project.floors.push(secondFloor);
  let order = Math.max(...project.layers.map(layer => layer.order)) + 1;
  let otherFloorTarget;
  for (const layer of [...project.layers].filter(item => item.floorId === firstFloor.id)) {
    const copy = {
      ...layer, id: `move-floor-two-${layer.id}`, floorId: secondFloor.id,
      order: order++, backgroundFill: false
    };
    project.layers.push(copy);
    if (copy.type === "drawing") otherFloorTarget = copy;
  }
  validateProject(project);
  const before = JSON.stringify(project);
  let crossFloorRejected = false;
  let anchoredMoveRejected = false;
  try { moveObjectsToLayer(project, [object.id], otherFloorTarget.id); }
  catch { crossFloorRejected = true; }
  try { moveObjectsToLayer(project, [object.id], sameFloorTarget.id); }
  catch { anchoredMoveRejected = true; }
  assert(crossFloorRejected && anchoredMoveRejected && JSON.stringify(project) === before,
    "Uma transferência inválida alterou o objeto ou deixou a superfície raster sem âncora.");
});
test("projetos antigos migram ordens duplicadas e persistem novas ordens globais", () => {
  const legacy = createProject();
  legacy.layers.forEach(layer => { layer.order = 0; });
  const migrated = validateProject(legacy);
  const order = sortLayers(migrated);
  assert(order.map(layer => layer.type).join(",") === "background,drawing,text,assets,occlusion,lighting" &&
    new Set(order.map(layer => layer.order)).size === order.length,
  "Camadas legadas não migraram para uma ordem única e estável.");
  order.reverse().forEach((layer, index) => { layer.order = index; });
  const reopened = validateProject(JSON.parse(JSON.stringify(migrated)));
  assert(sortLayers(reopened)[0].id === order[0].id, "A reabertura alterou a ordem visual definida pelo usuário.");
});
test("migração v1/v2/v3 para v4 é determinística, idempotente e preserva conteúdo", () => {
  for (const version of [1, 2, 3]) {
    const legacy = createProject(`Legacy v${version}`);
    legacy.formatVersion = version;
    delete legacy.floors;
    legacy.layers.forEach(layer => {
      delete layer.floorId;
      delete layer.backgroundFill;
    });
    const originalBackground = legacy.layers.find(layer => layer.type === "background");
    legacy.layers.push({
      ...originalBackground,
      id: `legacy-background-${version}`,
      name: "Plano extra",
      order: legacy.layers.length
    });
    const drawingLayer = legacy.layers.find(layer => layer.type === "drawing");
    legacy.objects.push(newObject("draw", drawingLayer, {
      id: `legacy-draw-${version}`, x: 17, y: 29, w: 81, h: 3,
      color: "#aa3300", points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
    }));
    const legacyLayers = legacy.layers.map(({ floorId, backgroundFill, ...layer }) => layer);
    const legacyObjects = JSON.stringify(legacy.objects);
    const migrated = validateProject(legacy);
    const reopened = validateProject(JSON.parse(JSON.stringify(migrated)));
    const repeated = validateProject(legacy);
    assert(migrated.formatVersion === FORMAT_VERSION &&
      migrated.floors.length === 1 && migrated.floors[0].visible &&
      migrated.layers.every(layer => layer.floorId === migrated.floors[0].id) &&
      migrated.layers.filter(layer => layer.type === "background").every(layer => layer.backgroundFill) &&
      migrated.layers.filter(layer => layer.type !== "background").every(layer => !layer.backgroundFill) &&
      JSON.stringify(migrated.layers.map(({ floorId, backgroundFill, ...layer }) => layer)) === JSON.stringify(legacyLayers) &&
      JSON.stringify(migrated.objects) === legacyObjects &&
      reopened.floors[0].id === migrated.floors[0].id &&
      JSON.stringify(reopened) === JSON.stringify(migrated) &&
      repeated.floors[0].id === migrated.floors[0].id,
    `A migração v${version} não foi determinística, idempotente ou preservadora.`);
  }
});
test("validação v4 exige escopo e invariantes válidos de andares e backgroundFill", () => {
  const project = createProject("Floor invariants");
  const invalidCases = [
    candidate => { candidate.floors.push({ ...candidate.floors[0] }); },
    candidate => { candidate.floors[0].visible = false; },
    candidate => { candidate.layers[0].floorId = "missing-floor"; },
    candidate => { candidate.layers[1].backgroundFill = true; },
    candidate => { candidate.layers[0].backgroundFill = "yes"; },
    candidate => { candidate.floors[0].name = " "; }
  ];
  assert(project.formatVersion === FORMAT_VERSION && project.floors.length === 1 &&
    project.layers.every(layer => layer.floorId === project.floors[0].id) &&
    project.layers.filter(layer => layer.type === "background").every(layer => layer.backgroundFill),
  "Um projeto novo não iniciou no formato v4 com andar/camada e preenchimento coerentes.");
  for (const mutate of invalidCases) {
    const invalid = structuredClone(project);
    mutate(invalid);
    let rejected = false;
    try { validateProject(invalid); } catch { rejected = true; }
    assert(rejected, "Uma combinação inválida de andar ou preenchimento foi aceita.");
  }
  const sharedLayer = structuredClone(project);
  const drawingLayer = sharedLayer.layers.find(layer => layer.type === "drawing");
  sharedLayer.layers.push({
    ...drawingLayer, id: "floor-owned-drawing", name: "Desenho próprio", order: sharedLayer.layers.length
  });
  drawingLayer.floorId = null;
  assert(validateProject(sharedLayer).layers.find(layer => layer.type === "drawing").floorId === null,
    "Uma camada compartilhada com floorId null foi rejeitada.");
});
test("validação de projeto migra em clone e só confirma após validação integral", () => {
  const invalid = createProject("Atomic validation failure");
  invalid.formatVersion = 2;
  invalid.fog = { legacy: true };
  invalid.objects.push({
    ...newObject("draw", invalid.layers.find(layer => layer.type === "drawing"),
      { id: "legacy-vision-object" }),
    blocksVision: true
  });
  invalid.background.color = "invalid";
  const beforeFailure = JSON.stringify(invalid);
  let rejected = false;
  try { validateProject(invalid, { clone: false }); }
  catch { rejected = true; }
  assert(rejected && JSON.stringify(invalid) === beforeFailure,
    "Uma migração inválida alterou o objeto original antes de concluir a validação.");

  const legacy = createProject("Atomic validation success");
  legacy.formatVersion = 2;
  legacy.terrainSurfaces = undefined;
  legacy.fog = { legacy: true };
  const originalId = legacy.id;
  const validated = validateProject(legacy, { clone: false });
  assert(validated === legacy && legacy.formatVersion === FORMAT_VERSION && legacy.id === originalId &&
    Array.isArray(legacy.terrainSurfaces) && legacy.fog === undefined,
  "Uma migração válida não foi confirmada em uma única substituição após a validação.");
});
test("âncoras de superfície legadas órfãs normalizam para o fim da camada", () => {
  const legacy = createProject("Legacy surface anchor");
  legacy.formatVersion = 3;
  delete legacy.floors;
  legacy.layers.forEach(layer => {
    delete layer.floorId;
    delete layer.backgroundFill;
  });
  legacy.terrainSurfaces.push({
    id: "legacy-orphan-anchor", layerId: legacy.layers[0].id,
    beforeObjectId: "missing-object", tiles: []
  });
  const normalized = validateProject(legacy);
  assert(normalized.terrainSurfaces[0].beforeObjectId === null,
    "A migração não converteu âncora legada inválida para o fim da camada.");
});
test("migração legada transfere textos para camada exclusiva sem perder estilo nem atributos da camada", () => {
  const legacy = createProject("Legacy text layer");
  legacy.formatVersion = 3;
  delete legacy.floors;
  legacy.layers.forEach(layer => {
    delete layer.floorId;
    delete layer.backgroundFill;
  });
  const drawing = legacy.layers.find(layer => layer.type === "drawing");
  const originalTextLayer = legacy.layers.find(layer => layer.type === "text");
  const text = newObject("text", originalTextLayer, {
    id: "legacy-label", text: "Entrada", fontSize: 24, fontFamily: "serif",
    bold: true, italic: false, textAlign: "center", textBaseline: "middle",
    wrap: true, x: 120, y: 80, w: 180, h: 44, rotation: 12, opacity: 0.8
  });
  text.layerId = drawing.id;
  legacy.objects.push(text);
  drawing.visible = false;
  drawing.locked = true;
  drawing.opacity = 0.65;
  legacy.layers = legacy.layers.filter(layer => layer.type !== "text");

  const migrated = validateProject(legacy);
  const migratedText = migrated.objects.find(object => object.id === "legacy-label");
  const textLayer = migrated.layers.find(layer => layer.id === migratedText.layerId);
  const ordered = sortLayers(migrated);
  assert(textLayer.type === "text" && !textLayer.visible && textLayer.locked &&
    textLayer.opacity === 0.65 &&
    ordered.indexOf(textLayer) === ordered.indexOf(migrated.layers.find(layer => layer.type === "drawing")) + 1,
  "A migração não colocou a camada textual junto à origem ou perdeu suas proteções/visibilidade.");
  assert(migratedText.text === "Entrada" && migratedText.x === 120 && migratedText.y === 80 &&
    migratedText.w === 180 && migratedText.h === 44 && migratedText.rotation === 12 &&
    migratedText.opacity === 0.8 && migratedText.fontFamily === "serif" &&
    migratedText.bold && migratedText.textAlign === "center" && migratedText.textBaseline === "middle",
  "A migração alterou posição ou estilo do texto legado.");
  const reopened = validateProject(JSON.parse(JSON.stringify(migrated)));
  assert(reopened.objects[0].layerId === textLayer.id && reopened.layers.length === migrated.layers.length,
    "Salvar e reabrir repetiu ou alterou a migração de texto.");

  const emptyLegacy = createProject("Legacy without text");
  emptyLegacy.formatVersion = 3;
  delete emptyLegacy.floors;
  emptyLegacy.layers.forEach(layer => {
    delete layer.floorId;
    delete layer.backgroundFill;
  });
  emptyLegacy.layers = emptyLegacy.layers.filter(layer => layer.type !== "text");
  assert(validateProject(emptyLegacy).layers.some(layer => layer.type === "text"),
    "Um projeto antigo sem texto não recebeu a camada dedicada obrigatória.");
});
test("operações de texto mantêm a camada dedicada através de histórico e validação", () => {
  const project = createProject("Text layer operations");
  const textLayer = project.layers.find(layer => layer.type === "text");
  const drawing = project.layers.find(layer => layer.type === "drawing");
  const text = newObject("text", textLayer, {
    id: "editable-label", text: "Torre", fontSize: 30, fontFamily: "sans-serif",
    bold: false, italic: true, textAlign: "left", textBaseline: "top",
    wrap: true, x: 20, y: 30, w: 180, h: 45
  });
  addObject(project, text, textLayer.id);
  const history = new DocumentHistory();
  const beforeMove = structuredClone(project);
  text.x = 95;
  text.y = 70;
  history.record(beforeMove, project);
  const undone = validateProject(history.undo());
  const restoredText = undone.objects.find(object => object.id === text.id);
  assert(restoredText.x === 20 && restoredText.y === 30 && restoredText.layerId === textLayer.id,
    "Desfazer não restaurou posição ou camada do texto.");
  const redone = validateProject(history.redo());
  assert(redone.objects[0].x === 95 && redone.objects[0].y === 70 &&
    redone.objects[0].layerId === textLayer.id,
  "Refazer não restaurou a alteração do texto na camada dedicada.");
  let rejected = false;
  try { moveObjectsToLayer(redone, [text.id], drawing.id); }
  catch { rejected = true; }
  assert(rejected && redone.objects[0].layerId === textLayer.id,
    "A transferência permitiu misturar texto na camada de desenho.");
  const reopened = validateProject(JSON.parse(JSON.stringify(redone)));
  assert(reopened.objects[0].text === "Torre" && reopened.objects[0].italic &&
    reopened.objects[0].fontSize === 30 && reopened.objects[0].layerId === textLayer.id,
  "Salvar e reabrir perdeu propriedades editáveis ou a camada do texto.");
});
test("migração legada transfere textos para camada exclusiva sem perder estilo nem atributos da camada", () => {
  const legacy = createProject("Legacy text layer");
  legacy.formatVersion = 3;
  delete legacy.floors;
  legacy.layers.forEach(layer => {
    delete layer.floorId;
    delete layer.backgroundFill;
  });
  const drawing = legacy.layers.find(layer => layer.type === "drawing");
  const originalTextLayer = legacy.layers.find(layer => layer.type === "text");
  const text = newObject("text", originalTextLayer, {
    id: "legacy-label", text: "Entrada", fontSize: 24, fontFamily: "serif",
    bold: true, italic: false, textAlign: "center", textBaseline: "middle",
    wrap: true, x: 120, y: 80, w: 180, h: 44, rotation: 12, opacity: 0.8
  });
  text.layerId = drawing.id;
  legacy.objects.push(text);
  drawing.visible = false;
  drawing.locked = true;
  drawing.opacity = 0.65;
  legacy.layers = legacy.layers.filter(layer => layer.type !== "text");

  const migrated = validateProject(legacy);
  const migratedText = migrated.objects.find(object => object.id === "legacy-label");
  const textLayer = migrated.layers.find(layer => layer.id === migratedText.layerId);
  const ordered = sortLayers(migrated);
  assert(textLayer.type === "text" && !textLayer.visible && textLayer.locked &&
    textLayer.opacity === 0.65 &&
    ordered.indexOf(textLayer) === ordered.indexOf(migrated.layers.find(layer => layer.type === "drawing")) + 1,
  "A migração não colocou a camada textual junto à origem ou perdeu suas proteções/visibilidade.");
  assert(migratedText.text === "Entrada" && migratedText.x === 120 && migratedText.y === 80 &&
    migratedText.w === 180 && migratedText.h === 44 && migratedText.rotation === 12 &&
    migratedText.opacity === 0.8 && migratedText.fontFamily === "serif" &&
    migratedText.bold && migratedText.textAlign === "center" && migratedText.textBaseline === "middle",
  "A migração alterou posição ou estilo do texto legado.");
  const reopened = validateProject(JSON.parse(JSON.stringify(migrated)));
  assert(reopened.objects[0].layerId === textLayer.id && reopened.layers.length === migrated.layers.length,
    "Salvar e reabrir repetiu ou alterou a migração de texto.");

  const emptyLegacy = createProject("Legacy without text");
  emptyLegacy.formatVersion = 3;
  delete emptyLegacy.floors;
  emptyLegacy.layers.forEach(layer => {
    delete layer.floorId;
    delete layer.backgroundFill;
  });
  emptyLegacy.layers = emptyLegacy.layers.filter(layer => layer.type !== "text");
  assert(validateProject(emptyLegacy).layers.some(layer => layer.type === "text"),
    "Um projeto antigo sem texto não recebeu a camada dedicada obrigatória.");
});
test("propriedades independentes de oclusão em imagem, polígono e traço", () => {
  const project = createProject();
  const imageLayer = project.layers.find(layer => layer.type === "assets");
  const drawingLayer = project.layers.find(layer => layer.type === "drawing");
  project.assets.push({ id: "obstacle-image", name: "obstacle.png", dataUrl: testPngDataUrl(), width: 1, height: 1 });
  const image = newObject("image", imageLayer, {
    id: "obstacle-image-object", assetId: "obstacle-image", x: 20, y: 20, w: 80, h: 80,
    blocksLight: true, occlusionMode: "polygon",
    occlusionPoints: [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]
  });
  test("contorno alfa gera segmentos apenas ao redor dos pixels visíveis", () => {
    const source = document.createElement("canvas");
    source.width = source.height = 6;
    const context = source.getContext("2d");
    context.fillStyle = "#ff0000";
    context.fillRect(2, 1, 2, 3);
    const segments = alphaOcclusionSegments(source);
    assert(Array.isArray(segments) && segments.length === 4,
      `A silhueta retangular deveria gerar quatro segmentos; gerou ${segments?.length ?? "fallback"}.`);
    assert(segments.every(([start, end]) => [start.x, start.y, end.x, end.y].every(Number.isFinite)),
      "O contorno alfa contém coordenadas inválidas.");
    const highResolution = document.createElement("canvas");
    highResolution.width = highResolution.height = 512;
    highResolution.getContext("2d").fillRect(400, 300, 1, 1);
    const detailedSegments = alphaOcclusionSegments(highResolution);
    assert(detailedSegments?.length === 4 &&
      detailedSegments.flat().every(point =>
        point.x >= 400 / 512 && point.x <= 402 / 512 &&
        point.y >= 300 / 512 && point.y <= 302 / 512),
    "A amostragem adaptada perdeu um detalhe alfa de alta resolução.");
    const complex = document.createElement("canvas");
    complex.width = complex.height = 128;
    const complexContext = complex.getContext("2d");
    for (let y = 0; y < 128; y += 2) {
      for (let x = 0; x < 128; x += 2) complexContext.fillRect(x, y, 1, 1);
    }
    assert(alphaOcclusionSegments(complex) === null,
      "Um contorno excessivamente complexo não ativou o fallback delimitador.");
    const opaque = document.createElement("canvas");
    opaque.width = opaque.height = 3;
    opaque.getContext("2d").fillRect(0, 0, 3, 3);
    assert(alphaOcclusionSegments(opaque) === null, "Imagem opaca não deve inventar contorno alfa.");
  });
  test("dia/noite e áreas locais são compatíveis com projetos antigos e persistem", () => {
    const project = createProject();
    delete project.lighting.dayNight;
    const migrated = validateProject(project);
    assert(migrated.lighting.dayNight.colorOverride === false, "Projetos antigos não receberam o modo automático de cor por período.");
    const lighting = migrated.layers.find(layer => layer.type === "lighting");
    const region = newObject("lightRegion", lighting, {
      id: "local-light", x: 10, y: 10, w: 80, h: 60, color: "#ffd58a", intensity: .8,
      darkness: .1, feather: 20, enabled: true,
      points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: .8, y: 1 }, { x: .2, y: 1 }]
    });
    addObject(migrated, region, lighting.id);
    migrated.lighting.dayNight.enabled = true;
    migrated.lighting.dayNight.period = "night";
    migrated.lighting.dayNight.color = "#123456";
    migrated.lighting.dayNight.colorOverride = true;
    migrated.lighting.dayNight.angle = 220;
    const reopened = validateProject(JSON.parse(JSON.stringify(migrated)));
    assert(reopened.lighting.dayNight.enabled && reopened.lighting.dayNight.period === "night" &&
      reopened.lighting.dayNight.color === "#123456" && reopened.lighting.dayNight.colorOverride &&
      reopened.lighting.dayNight.angle === 220 && reopened.objects[0].type === "lightRegion" &&
      reopened.objects[0].darkness === .1, "Configurações de atmosfera ou iluminação local não persistiram.");
  });
  addObject(project, image, imageLayer.id);
  const polygon = newObject("polygon", drawingLayer, {
    id: "visual-polygon", x: 130, y: 20, w: 80, h: 80, blocksLight: false,
    occlusionMode: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: 1 }]
  });
  addObject(project, polygon, drawingLayer.id);
  const visualLine = newObject("line", drawingLayer, {
    id: "visual-line", x: 30, y: 120, w: 70, h: 1, strokeWidth: 6,
    blocksLight: false, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }]
  });
  addObject(project, visualLine, drawingLayer.id);
  assert(blockingSegments(project).length > 0 &&
    !blockingSegments({ ...project, objects: [polygon] }).length &&
    !blockingSegments({ ...project, objects: [visualLine] }).length,
  "A oclusão configurada para luz incluiu objetos visuais sem bloqueio.");
  assert(blockingSegments({ ...project, objects: [image] }).length === 12,
    "O contorno personalizado da imagem não foi usado como geometria de oclusão.");
  assert(validateProject(project).objects.length === 3, "Oclusão não persistiu no modelo validado.");
});
test("texto editável e mais de 80 assets são aceitos no projeto", () => {
  const project = createProject();
  const textLayer = project.layers.find(layer => layer.type === "text");
  addObject(project, newObject("text", textLayer, {
    id: "map-label", text: "Vila do Pinheiro", fontSize: 28, fontFamily: "serif",
    bold: true, italic: false, textAlign: "center", wrap: true, x: 30, y: 40, w: 240, h: 60
  }), textLayer.id);
  const png = testPngDataUrl();
  project.assets = Array.from({ length: 81 }, (_, index) => ({
    id: `asset-${index}`, name: `asset-${index}.png`, dataUrl: png, width: 1, height: 1
  }));
  const loaded = validateProject(JSON.parse(JSON.stringify(project)));
  assert(loaded.assets.length === 81 && loaded.objects[0].text === "Vila do Pinheiro",
    "A validação limitou a biblioteca ou perdeu dados de texto.");
  loaded.width = 300;
  loaded.height = 120;
  loaded.background = { color: "#102030", texture: null };
  loaded.objects[0].x = 20;
  loaded.objects[0].y = 20;
  loaded.objects[0].w = 240;
  loaded.objects[0].h = 60;
  const canvas = document.createElement("canvas");
  canvas.width = 300;
  canvas.height = 120;
  const context = canvas.getContext("2d");
  renderMap(context, loaded, [], { camera: { x: 0, y: 0, zoom: 1 }, width: 300, height: 120, grid: false, includeLighting: false, editor: false });
  const pixels = context.getImageData(20, 20, 240, 60).data;
  let textPixels = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index] > 16 || pixels[index + 1] > 32 || pixels[index + 2] > 48) textPixels++;
  }
  assert(textPixels > 10, "O texto não foi renderizado no canvas do mapa.");
});
test("polilinha produz segmentos conectados com fechamento opcional", () => {
  const points = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }];
  const open = polylineSegments(points);
  const closed = polylineSegments(points, true);
  assert(open.length === 2 && closed.length === 3 &&
    closed[1][1] === closed[2][0] && closed[2][1] === points[0],
  "Os segmentos conectados ou o fechamento do perímetro estão incorretos.");
});
test("curvas cartográficas suaves mantêm âncoras, ignoram pontos duplicados e subdividem adaptativamente", () => {
  const anchors = [
    { x: 10, y: 20 }, { x: 11, y: 20.5 }, { x: 120, y: 80 },
    { x: 210, y: 40 }, { x: 210, y: 40 }, { x: 320, y: 100 }
  ];
  const segments = smoothCurveSegments(anchors);
  const flattened = flattenSmoothCurve(anchors, 0.5);
  const bounds = {
    left: Math.min(...anchors.map(point => point.x)),
    right: Math.max(...anchors.map(point => point.x)),
    top: Math.min(...anchors.map(point => point.y)),
    bottom: Math.max(...anchors.map(point => point.y))
  };
  assert(segments.length === 4 && flattened.length > anchors.length &&
    near(flattened[0].x, anchors[0].x) && near(flattened.at(-1).x, anchors.at(-1).x) &&
    segments.every(segment => [segment.control1, segment.control2].every(point =>
      Number.isFinite(point.x) && Number.isFinite(point.y) &&
      point.x >= bounds.left - 1e-9 && point.x <= bounds.right + 1e-9 &&
      point.y >= bounds.top - 1e-9 && point.y <= bounds.bottom + 1e-9)),
  "A curva não preservou as pontas ou ultrapassou o envelope global dos pontos.");
  for (let index = 0; index < segments.length - 1; index++) {
    const incoming = {
      x: segments[index].end.x - segments[index].control2.x,
      y: segments[index].end.y - segments[index].control2.y
    };
    const outgoing = {
      x: segments[index + 1].control1.x - segments[index + 1].start.x,
      y: segments[index + 1].control1.y - segments[index + 1].start.y
    };
    assert(near(incoming.x, outgoing.x) && near(incoming.y, outgoing.y),
      "A curva perdeu continuidade tangencial entre segmentos.");
  }
  const corner = smoothCurveSegments([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }]);
  assert(corner[0].control2.y < corner[0].end.y &&
    corner[1].control1.x > corner[1].start.x &&
    near(corner[0].end.x - corner[0].control2.x, corner[1].control1.x - corner[1].start.x) &&
    near(corner[0].end.y - corner[0].control2.y, corner[1].control1.y - corner[1].start.y),
  "Uma curva em ângulo reto continuou com uma quina ou alças descontínuas.");
  assert(flattenSmoothCurve([{ x: 4, y: 5 }, { x: 4, y: 5 }]).length === 1,
    "Uma linha sem comprimento gerou segmentos artificiais.");
});
test("limites de parede Bézier incluem alças explícitas para culling e seleção", () => {
  const project = createProject("Wall curve bounds");
  const layer = project.layers.find(item => item.type === "occlusion");
  const wall = newObject("wall", layer, {
    x: 20, y: 30, w: 100, h: 60, wallMode: "bezier",
    points: [
      { x: 0, y: 0.5, controlOut: { x: 2, y: -1 } },
      { x: 1, y: 0.5, controlIn: { x: 0.7, y: 1 } }
    ]
  });
  const bounds = objectBounds(wall);
  const control = objectWorldPoints(wall)[0].controlOut;
  assert(near(control.x, bounds.x + bounds.w) && control.x > bounds.x &&
    control.y >= bounds.y && control.y <= bounds.y + bounds.h &&
    bounds.x <= wall.x && bounds.y < wall.y,
  `O limite geométrico ignorou alças Bézier: ${JSON.stringify({ bounds, control })}.`);
});
test("alças Bézier explícitas persistem e controlam segmentos sem alterar curvas legadas", () => {
  const project = createProject("Editable Bézier handles");
  const layer = project.layers.find(item => item.type === "drawing");
  const path = newObject("path", layer, {
    id: "editable-bezier-path", creationMode: "bezier", pathKind: "road",
    x: 10, y: 20, w: 200, h: 100, pathWidth: 12,
    points: [
      { x: 0, y: 0.5, controlOut: { x: 0.3, y: 0 } },
      { x: 1, y: 0.5, controlIn: { x: 0.7, y: 1 } }
    ]
  });
  project.objects.push(path);
  const reopened = validateProject(JSON.parse(JSON.stringify(project)));
  const [curve] = smoothCurveSegments(reopened.objects[0].points.map(point => ({
    x: point.x * reopened.objects[0].w,
    y: point.y * reopened.objects[0].h,
    ...(point.controlIn ? { controlIn: { x: point.controlIn.x * reopened.objects[0].w, y: point.controlIn.y * reopened.objects[0].h } } : {}),
    ...(point.controlOut ? { controlOut: { x: point.controlOut.x * reopened.objects[0].w, y: point.controlOut.y * reopened.objects[0].h } } : {})
  })));
  assert(near(curve.control1.x, 60) && near(curve.control1.y, 0) &&
    near(curve.control2.x, 140) && near(curve.control2.y, 100) &&
    reopened.objects[0].points[0].controlOut.x === 0.3,
  "As alças não persistiram ou não conduziram os pontos de controle da curva.");
  const worldPoints = objectWorldPoints(reopened.objects[0]);
  assert(near(worldPoints[0].controlOut.x, 70) && near(worldPoints[0].controlOut.y, 20),
    "A transformação da curva descartou as coordenadas da alça.");
  const invalid = structuredClone(reopened);
  invalid.objects[0].points[0].controlOut.x = 1_001;
  let rejected = false;
  try { validateProject(invalid); } catch { rejected = true; }
  assert(rejected, "A validação aceitou uma alça Bézier fora do limite do modelo.");
});
test("acabamentos de caminhos são distintos e bordas desgastadas são determinísticas", () => {
  const renderPath = (edgeStyle, pathKind = "road") => {
    const project = createProject(`Path ${edgeStyle}`);
    project.width = 220;
    project.height = 150;
    project.background = { color: "#b7a98f", texture: null };
    project.grid.visible = false;
    const drawingLayer = project.layers.find(layer => layer.type === "drawing");
    project.objects = [{
      id: "test-path", type: "path", layerId: drawingLayer.id,
      x: 20, y: 25, w: 180, h: 90, rotation: 0, opacity: 1,
      points: [{ x: 0, y: 0.55 }, { x: 0.35, y: 0.15 }, { x: 0.68, y: 0.85 }, { x: 1, y: 0.4 }],
      pathKind, pathWidth: 28, edgeStyle, color: pathKind === "river" ? "#668e9b" : "#ac8b5d",
      texture: null, fillAssetId: null, textureScale: 1, textureRotation: 0, seed: 9182
    }];
    validateProject(project);
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    renderMap(canvas.getContext("2d"), project, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
      grid: false, includeLighting: false, editor: false
    });
    return canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const classic = renderPath("classic");
  const blended = renderPath("blended");
  const worn = renderPath("worn");
  const wornAgain = renderPath("worn");
  const differs = (left, right) => left.some((value, index) => value !== right[index]);
  assert(differs(classic, blended) && differs(classic, worn),
    "Os acabamentos integrado e desgastado não produziram bordas visualmente distintas.");
  assert(!differs(worn, wornAgain), "A borda desgastada mudou entre renderizações da mesma operação.");
  assert(differs(renderPath("blended", "river"), renderPath("blended", "road")),
    "Os acabamentos de rio e caminho não preservaram suas diferenças visuais.");
});
test("interseção de raio encontra parede", () => {
  const hit = segmentIntersection({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 5, y: -2 }, { x: 5, y: 2 });
  assert(hit && near(hit.x, 5), "A parede não bloqueou o raio na coordenada esperada.");
});
test("polígono de visibilidade limita a luz atrás da parede", () => {
  const polygon = visibilityPolygon({ x: 0, y: 0 }, 100, [{ a: { x: 40, y: -30 }, b: { x: 40, y: 30 } }]);
  const behindWall = polygon.filter(point => point.x > 39.99 && Math.abs(point.y) < 25);
  assert(behindWall.length > 0 && behindWall.every(point => point.x <= 40.0001), "O polígono não respeitou a parede.");
  assert(polygon.length >= 60, "O polígono de luz está vazio.");
});
test("índice angular por raio preserva o polígono de luz", () => {
  const segments = [];
  for (let index = 0; index < 600; index++) {
    const angle = index * 2.399963229728653;
    const distance = 25 + (index * 47 % 520);
    const center = { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance };
    const tangent = { x: -Math.sin(angle), y: Math.cos(angle) };
    const halfLength = 8 + index % 31;
    segments.push({
      a: { x: center.x - tangent.x * halfLength, y: center.y - tangent.y * halfLength },
      b: { x: center.x + tangent.x * halfLength, y: center.y + tangent.y * halfLength }
    });
  }
  segments.push(
    { a: { x: 256, y: -120 }, b: { x: 256, y: 120 } },
    { a: { x: -256, y: -120 }, b: { x: -256, y: 120 } },
    { a: { x: -120, y: 256 }, b: { x: 120, y: 256 } },
    { a: { x: -120, y: -256 }, b: { x: 120, y: -256 } },
    { a: { x: 1000, y: 900 }, b: { x: 1100, y: 1000 } },
    { a: { x: -20, y: 0 }, b: { x: 20, y: 0 } }
  );
  for (const bin of [0, 1, 1023, 2047]) {
    const angle = bin * Math.PI * 2 / 2048;
    const center = { x: Math.cos(angle) * 200, y: Math.sin(angle) * 200 };
    const tangent = { x: -Math.sin(angle), y: Math.cos(angle) };
    segments.push({
      a: { x: center.x - tangent.x * 20, y: center.y - tangent.y * 20 },
      b: { x: center.x + tangent.x * 20, y: center.y + tangent.y * 20 }
    });
  }
  const origin = { x: 0, y: 0 };
  const radius = 400;
  const angularQuery = createAngularSegmentQuery(segments, origin);
  assert(angularQuery?.globalCount === 1,
    "O segmento que atravessa a fonte de luz não foi mantido como candidato global.");
  const reference = visibilityPolygon(origin, radius, segments, 96);
  let candidatesExamined = 0;
  const optimized = visibilityPolygon(origin, radius, segments, 96, (_direction, visitSegment, angle) => {
    candidatesExamined += angularQuery.visit(angle, visitSegment);
  });
  assert(reference.length === optimized.length, "A quantidade de raios mudou com a consulta angular.");
  for (let pointIndex = 0; pointIndex < reference.length; pointIndex++) {
    assert(
      near(reference[pointIndex].x, optimized[pointIndex].x, 1e-7) &&
      near(reference[pointIndex].y, optimized[pointIndex].y, 1e-7),
      `O raio ${pointIndex} divergiu da geometria de referência.`
    );
  }
  assert(candidatesExamined < reference.length * segments.length * 0.75,
    `A consulta angular examinou ${candidatesExamined} candidatos para ${reference.length * segments.length} testes de referência.`);
});
test("consulta angular inclui segmentos nos limites das células espaciais", () => {
  const origin = { x: 0, y: 0 };
  const segments = [
    { a: { x: 256, y: -10 }, b: { x: 256, y: 10 } },
    { a: { x: -256, y: -10 }, b: { x: -256, y: 10 } },
    { a: { x: -10, y: 256 }, b: { x: 10, y: 256 } },
    { a: { x: -10, y: -256 }, b: { x: 10, y: -256 } }
  ];
  for (let index = 0; index < 300; index++) {
    const x = 700 + index * 3;
    segments.push({ a: { x, y: 900 }, b: { x, y: 950 } });
  }
  const angularQuery = createAngularSegmentQuery(segments, origin);
  assert(angularQuery, "O índice angular recusou uma geometria sem custo excessivo.");
  for (const direction of [
    { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }
  ]) {
    let hit = false;
    const angle = Math.atan2(direction.y, direction.x);
    angularQuery.visit(angle, segment => {
      if (segmentIntersection(origin, direction, segment.a, segment.b)) hit = true;
    });
    assert(hit, `O segmento na fronteira da célula foi omitido para ${JSON.stringify(direction)}.`);
  }
});
test("índice angular limita entradas e sinaliza fallback conservador", () => {
  const segments = Array.from({ length: 300 }, (_, index) => ({
    a: { x: -100, y: 1 + index * 0.001 },
    b: { x: 100, y: 1 + index * 0.001 }
  }));
  assert(createAngularSegmentQuery(segments, { x: 0, y: 0 }) === null,
    "A geometria angular excessiva não acionou o fallback ao caminho direto.");
});
test("paredes e portas abertas atualizam a geometria de oclusão", () => {
  const project = createProject();
  const layer = project.layers.find(item => item.type === "occlusion");
  addObject(project, newObject("wall", layer, {
    id: "wall-1", x: 0, y: 10, w: 100, h: 0,
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], blocksLight: true
  }), layer.id);
  addObject(project, newObject("door", layer, {
    id: "door-1", x: 0, y: 20, w: 20, h: 0,
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], open: false, blocksLight: true
  }), layer.id);
  const closedDoorSegmentCount = blockingSegments(project).length;
  assert(closedDoorSegmentCount >= 8, "Parede e porta fechada devem bloquear a luz com espessura.");
  project.objects.find(object => object.id === "door-1").open = true;
  assert(blockingSegments(project).length < closedDoorSegmentCount, "Uma porta aberta ainda bloqueia a luz.");
});
test("janelas permitem a passagem configurada de luz", () => {
  const project = createProject();
  const layer = project.layers.find(item => item.type === "occlusion");
  addObject(project, newObject("window", layer, {
    id: "window-1", x: 15, y: 20, w: 40, h: 0,
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], open: false, blocksLight: true, lightPasses: false
  }), layer.id);
  assert(blockingSegments(project).length > 1, "A janela fechada deve bloquear a luz por padrão.");
  project.objects[0].lightPasses = true;
  assert(blockingSegments(project).length === 0, "A propriedade de passagem de luz não atualizou os bloqueadores.");
});
test("janelas encaixadas abrem uma passagem real na parede", () => {
  const project = createProject();
  const layer = project.layers.find(item => item.type === "occlusion");
  addObject(project, newObject("wall", layer, {
    id: "wall-gap", x: 0, y: 50, w: 100, h: 1, thickness: 8,
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }]
  }), layer.id);
  addObject(project, newObject("window", layer, {
    id: "window-gap", x: 40, y: 50, w: 20, h: 1, open: false,
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], blocksLight: true
  }), layer.id);
  const rayHits = () => blockingSegments(project).some(segment =>
    segmentIntersection({ x: 50, y: 0 }, { x: 0, y: 1 }, segment.a, segment.b));
  assert(rayHits(), "A janela fechada deixou um vazamento no centro da abertura.");
  project.objects.find(object => object.id === "window-gap").open = true;
  assert(!rayHits(), "A janela aberta não liberou a abertura da parede.");
});
test("raios auxiliares produzem sombra consistente junto a vértices", () => {
  const polygon = visibilityPolygon({ x: 0, y: 0 }, 100, [
    { a: { x: 40, y: -30 }, b: { x: 40, y: 30 } },
    { a: { x: 40, y: 30 }, b: { x: 70, y: 30 } }
  ]);
  assert(polygon.length > 60, "Os raios auxiliares de vértice não foram incluídos.");
  assert(polygon.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)), "A geometria contém coordenadas não finitas.");
});
test("polígonos simples são aceitos e auto-interseções recusadas", () => {
  assert(isSimplePolygon([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]), "Quadrado válido recusado.");
  assert(!isSimplePolygon([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 }]), "Polígono auto-intersectado aceito.");
});
test("alças e limites respeitam a rotação do objeto", () => {
  const bounds = objectBounds({ x: 10, y: 10, w: 20, h: 10, rotation: 90 });
  assert(near(bounds.w, 10) && near(bounds.h, 20), `Limites incorretos: ${JSON.stringify(bounds)}`);
});
test("seleção por interseção inclui e exclui objetos rotacionados", () => {
  const object = { x: 10, y: 10, w: 20, h: 10, rotation: 45 };
  assert(objectIntersectsRectangle(object, { left: 23, top: 24, right: 24, bottom: 25 }), "A seleção não detectou a interseção.");
  assert(!objectIntersectsRectangle(object, { left: 100, top: 100, right: 110, bottom: 110 }), "Um objeto distante foi selecionado.");
});
test("histórico desfaz e refaz snapshots de forma independente", () => {
  const history = new DocumentHistory();
  history.record({ value: 1 }, { value: 2 });
  assert(history.undo()?.value === 1 && history.canRedo, "Desfazer não restaurou o valor original.");
  assert(history.redo()?.value === 2 && history.canUndo, "Refazer não restaurou o valor mais novo.");
});
test("limpar histórico de projeto remove estados de desfazer e refazer", () => {
  const history = new DocumentHistory();
  history.record({ value: 1 }, { value: 2 });
  history.undo();
  history.clear();
  assert(!history.canUndo && !history.canRedo &&
    history.getDiagnostics().undoEntries === 0 && history.getDiagnostics().redoEntries === 0,
  "A troca de projeto manteve estados de histórico anteriores.");
});
test("histórico limita snapshots a 100 sem alterar o estado mais recente", () => {
  const history = new DocumentHistory(100);
  for (let value = 0; value < 130; value++) {
    assert(history.record({ value }, { value: value + 1 }), "Uma alteração distinta não foi registrada.");
  }
  assert(history.getDiagnostics().undoEntries === 100 && history.isAtLimit,
    "O histórico excedeu ou descartou além do limite configurado.");
  let restored;
  for (let count = 0; count < 100; count++) restored = history.undo();
  assert(restored?.value === 30 && !history.canUndo && history.canRedo,
    "A retenção não preservou os 100 estados mais recentes ou permitiu desfazer além do limite.");
  assert(history.redo()?.value === 31,
    "Refazer não retomou a sequência após atingir o limite de retenção.");
});
test("serialização preserva layers e assets do projeto", () => {
  const project = createProject("Persistência");
  const layer = project.layers.find(item => item.type === "assets");
  const asset = { id: "asset-1", name: "fixture.png", dataUrl: testPngDataUrl(), width: 1, height: 1 };
  project.assets.push(asset);
  addObject(project, newObject("image", layer, { id: "image-1", assetId: asset.id, x: 4, y: 5, w: 16, h: 16 }), layer.id);
  const polygonLayer = project.layers.find(item => item.type === "drawing");
  addObject(project, newObject("polygon", polygonLayer, {
    id: "polygon-1", fillAssetId: asset.id, textureScale: 1.5, textureRotation: 25,
    textureOffsetX: 12, textureOffsetY: -4
  }), polygonLayer.id);
  const reopened = validateProject(JSON.parse(JSON.stringify(project)));
  assert(reopened.layers.length === 6 && reopened.objects[0].assetId === asset.id &&
    reopened.objects[1].fillAssetId === asset.id && reopened.objects[1].textureRotation === 25,
  "A reabertura perdeu assets ou transformações.");
});
test("caminhos de pastas preservam categorias hierárquicas e reconciliação estável", () => {
  const details = assetPathDetails("casas\\elficas\\casa.png");
  assert(details.category === "casas/elficas" && details.path === "casas/elficas/casa.png",
    "A hierarquia de diretórios não foi preservada.");
  const current = [
    { id: "updated", source: "folder", folderId: "root", filePath: "casas/a.png" },
    { id: "removed", source: "folder", folderId: "root", filePath: "casas/b.png" },
    { id: "used", source: "folder", folderId: "root", filePath: "casas/c.png" },
    { id: "other", source: "folder", folderId: "another-root", filePath: "casas/d.png" }
  ];
  const result = reconcileFolderAssets(current, [{ id: "updated", source: "folder", width: 10 }], "root", new Set(["used"]));
  assert(result.assets.find(asset => asset.id === "updated").width === 10, "Uma modificação de arquivo não atualizou o asset estável.");
  assert(result.removedIds.includes("removed") && !result.removedIds.includes("used"),
    "A remoção não distinguiu assets usados dos não referenciados.");
  assert(result.assets.find(asset => asset.id === "used").source === "missing" &&
    result.assets.some(asset => asset.id === "other"), "O sync removeu referência usada ou outra pasta.");
});
test("metadados de organização do asset normalizam tags, favoritos, categorias e coleções", () => {
  const metadata = normalizeAssetMetadata({
    assetId: " asset-1 ",
    category: "  Criaturas/Monstros ",
    tags: [" Goblin ", "goblin", "", "Noturno"],
    favorite: true,
    collections: [" Encontro da floresta ", "encontro da floresta"]
  });
  assert(metadata.assetId === "asset-1" && metadata.category === "Criaturas/Monstros" &&
    metadata.tags.join("|") === "Goblin|Noturno" && metadata.favorite &&
    metadata.collections.length === 1 && metadata.collections[0] === "Encontro da floresta",
  "Metadados de organização não foram normalizados e deduplicados.");
  let invalidListRejected = false;
  try { normalizeAssetMetadata({ ...metadata, tags: "goblin" }); } catch { invalidListRejected = true; }
  assert(invalidListRejected, "Tags que não são uma lista foram aceitas.");
  let excessiveLabelRejected = false;
  try { normalizeAssetMetadata({ ...metadata, category: "x".repeat(101) }); } catch { excessiveLabelRejected = true; }
  assert(excessiveLabelRejected, "Uma categoria acima do limite foi aceita.");
});
test("busca, filtros combinados, facetas e paginação usam metadados sem carregar imagens", () => {
  const assets = Array.from({ length: 241 }, (_, index) => ({
    id: `page-${index}`, name: `Asset ${index}`, filePath: `tokens/${index}.png`,
    category: index % 2 ? "Tokens" : "Criaturas/Floresta", type: "image/png"
  }));
  assets[0] = {
    id: "goblin-scout", name: "Goblin Scout", filePath: "creatures/goblin.png",
    category: "Creatures/Forest", type: "image/png"
  };
  const metadata = new Map([
    ["goblin-scout", normalizeAssetMetadata({
      assetId: "goblin-scout", category: "Creatures/Goblins", tags: ["Night"], favorite: true,
      collections: ["Forest Encounter"]
    })],
    ["page-1", normalizeAssetMetadata({
      assetId: "page-1", category: "", tags: ["day"], favorite: false, collections: ["City"]
    })]
  ]);
  const filtered = filterAndPageAssets(assets, metadata, {
    search: "GOBLIN night", category: "Creatures", format: "PNG",
    favoritesOnly: true, collection: "Forest Encounter"
  });
  assert(filtered.matched.length === 1 && filtered.page[0].id === "goblin-scout",
    "A busca por termos e a combinação de categoria/formato/favorito/coleção divergiu.");
  const firstPage = filterAndPageAssets(assets, metadata, {}, 120);
  const nextPage = filterAndPageAssets(assets, metadata, {}, 240);
  assert(firstPage.matched.length === 241 && firstPage.page.length === 120 &&
    nextPage.page.length === 240 && nextPage.page[0].id === firstPage.page[0].id,
  "A paginação não respeitou o total, o limite nem a ordem estável do catálogo.");
  const facets = getAssetLibraryFacets(assets, metadata);
  assert(facets.categories.includes("Creatures") && facets.categories.includes("Creatures/Goblins") &&
    facets.categories.includes("Creatures/Forest") && facets.collections.join("|") === "City|Forest Encounter",
  "As facetas não incluíram categorias físicas/personalizadas e coleções.");
});
test("auditoria distingue uso local, payload ausente, origem indisponível e erro lazy sem chamar lazy de ausente", () => {
  const contentId = "a".repeat(64);
  const snapshot = {
    assets: [
      { id: contentId, name: "Upload compartilhado", payloadState: "present" },
      { id: "folder-copy", name: "Cópia de pasta", source: "missing", folderId: "folder", filePath: "tokens/copy.png", payloadState: "present" },
      { id: "bad-payload", name: "Formato inválido", payloadState: "invalid" },
      { id: "unused-empty", name: "Sem uso e sem payload", payloadState: "missing" }
    ],
    projects: [
      {
        id: "audit-project-1", name: "Projeto um",
        references: [
          { assetId: contentId, kind: "image" },
          { assetId: "folder-copy", kind: "texture" },
          { assetId: "missing-id", kind: "image" }
        ],
        assetPayloads: []
      },
      {
        id: "audit-project-2", name: "Projeto dois",
        references: [{ assetId: contentId, kind: "image" }],
        assetPayloads: []
      }
    ],
    prefabs: [{
      id: "audit-prefab", name: "Prefab",
      references: [{ assetId: contentId, kind: "image" }],
      declaredAssetIds: [contentId, "missing-prefab-id"]
    }],
    incompleteRecords: 0
  };
  const report = summarizeAssetLibrary(snapshot, ["bad-payload"]);
  const shared = report.assets.find(asset => asset.id === contentId);
  assert(shared.projectCount === 2 && shared.objectReferences === 2 &&
    shared.prefabCount === 1 && shared.prefabObjectReferences === 1 &&
    shared.declaredPrefabReferences === 1,
  `O relatório não agregou o uso de objetos, projetos e declarações de prefab: ${JSON.stringify(shared)}.`);
  assert(report.identity.contentAddressedCount === 1 && report.identity.pathAddressedCount === 1 &&
    report.identity.duplicateGroups.length === 0 && report.identity.sharedContentIdentities.length === 1,
  "A auditoria confundiu identidade compartilhada com duplicata ou perdeu a origem por caminho.");
  assert(report.unavailableOrigins.some(asset => asset.id === "folder-copy") &&
    !report.missingReferences.some(item => item.id === "folder-copy") &&
    report.missingReferences.some(item => item.id === "missing-id") &&
    report.missingReferences.some(item => item.id === "missing-prefab-id"),
  "A origem indisponível com payload foi confundida com referências sem conteúdo.");
  assert(report.invalidPayloads.some(asset => asset.id === "bad-payload") &&
    report.observedThumbnailErrors.some(asset => asset.id === "bad-payload") &&
    report.unusedAssets.some(asset => asset.id === "unused-empty"),
  "A auditoria não separou formato inválido, falha lazy observada e ausência de uso local.");
  const largeSnapshot = {
    assets: Array.from({ length: 241 }, (_, index) => ({
      id: `audit-page-${index}`, name: `Asset ${index}`, type: "image/png", payloadState: "present"
    })),
    projects: [], prefabs: [], incompleteRecords: 0
  };
  const largeReport = summarizeAssetLibrary(largeSnapshot);
  const metadata = new Map([["audit-page-0", normalizeAssetMetadata({
    assetId: "audit-page-0", category: "", tags: ["rare"], favorite: true, collections: ["audit"]
  })]]);
  const page = filterAndPageAssets(largeReport.assets, metadata, {
    search: "ASSET rare", favoritesOnly: true, collection: "audit"
  }, 120);
  assert(largeReport.assets.length === 241 && page.matched.length === 1 &&
    page.page[0].id === "audit-page-0" &&
    filterAndPageAssets(largeReport.assets, metadata, {}, 120).page.length === 120,
  "O catálogo grande não preservou busca/filtros existentes e a página de 120 itens.");
});
await testAsync("importação confirma SHA-256 de upload e identidade por caminho de assets de pasta", async () => {
  const makeFile = async (name, color) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 2;
    const context = canvas.getContext("2d");
    context.fillStyle = color;
    context.fillRect(0, 0, 2, 2);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    canvas.width = canvas.height = 1;
    if (!blob) throw new Error("A fixture PNG não pôde ser criada.");
    return new File([blob], name, { type: "image/png" });
  };
  const redA = await makeFile("red-a.png", "#ff0000");
  const redB = await makeFile("red-b.png", "#ff0000");
  const blue = await makeFile("blue.png", "#0000ff");
  const uploadA = await fileToAsset(redA);
  const uploadB = await fileToAsset(redB);
  const uploadBlue = await fileToAsset(blue);
  assert(uploadA.id === uploadB.id && uploadA.id !== uploadBlue.id &&
    /^[a-f\d]{64}$/i.test(uploadA.id),
  "Uploads idênticos com nomes diferentes não convergiram pelo SHA-256 ou conteúdo distinto colidiu.");
  const folderA = await fileToAsset(redA, { source: "folder", folderId: "campaign", path: "north/red-a.png" });
  const folderB = await fileToAsset(redB, { source: "folder", folderId: "campaign", path: "south/red-b.png" });
  assert(folderA.id !== folderB.id && folderA.dataUrl === folderB.dataUrl,
    "A auditoria de identidade por caminho mudou ou confundiu assets de pasta com conteúdo igual.");
});
test("validação recusa versão incompatível, asset órfão e dimensão insegura", () => {
  const project = createProject();
  let versionRejected = false;
  try { validateProject({ ...project, formatVersion: 999 }); } catch { versionRejected = true; }
  assert(versionRejected, "Uma versão incompatível foi aceita.");
  const layer = project.layers.find(item => item.type === "assets");
  project.objects.push(newObject("image", layer, { assetId: "missing" }));
  let orphanRejected = false;
  try { validateProject(project); } catch { orphanRejected = true; }
  assert(orphanRejected, "Uma referência de asset órfã foi aceita.");
  const large = validateProject({ ...createProject(), width: 9000, height: 9000 });
  assert(large.width === 9000, "Um mapa maior que 8192 px ou 32 megapixels foi recusado.");
  let sizeRejected = false;
  try { validateProject({ ...createProject(), width: MAX_MAP_DIMENSION + 1 }); } catch { sizeRejected = true; }
  assert(sizeRejected, "Uma dimensão além do limite prático seguro foi aceita.");
});
test("validação PNG confere estrutura, CRC, chunks auxiliares e PNG legado com MIME incorreto", () => {
  const dataUrl = testPngDataUrl(3, 2);
  const inspection = inspectEmbeddedPng(dataUrl);
  assert(inspection.valid && inspection.width === 3 && inspection.height === 2,
    "Um PNG válido com dimensões pequenas foi recusado.");
  const withText = appendPngChunk(dataUrl, "tEXt", "Description\0fixture");
  assert(inspectEmbeddedPng(withText).valid,
    "Um chunk ancillary tEXt válido foi recusado.");
  const damaged = Uint8Array.from(atob(dataUrl.slice("data:image/png;base64,".length)),
    character => character.charCodeAt(0));
  damaged[damaged.length - 8] ^= 0x01;
  const corrupted = `data:image/png;base64,${btoa(String.fromCharCode(...damaged))}`;
  assert(!inspectEmbeddedPng(corrupted).valid &&
    !inspectEmbeddedPng(dataUrl.slice(0, -8)).valid &&
    !inspectEmbeddedPng("data:image/png;base64,SGVsbG8=").valid,
  "PNG truncado, corrompido ou conteúdo não PNG foi aceito.");
  assert(!inspectEmbeddedPng(`data:image/png;base64,${"AAAA".repeat(1_326_100)}`).valid,
    "Um Base64 longo inválido não foi recusado sem lançar erro de pilha.");
  const project = createProject("Legacy PNG MIME");
  const legacyAsset = {
    id: "legacy-octet-png", name: "legacy.png",
    dataUrl: withText.replace("data:image/png;base64,", "data:application/octet-stream;base64,"),
    width: 3, height: 2
  };
  project.assets.push(legacyAsset);
  const reopened = validateProject(project);
  assert(reopened.assets[0].dataUrl.startsWith("data:image/png;base64,") &&
    inspectEmbeddedPng(reopened.assets[0].dataUrl).valid,
  "A migração não normalizou um PNG legado válido com MIME genérico.");
  const invalidAssetProject = createProject("Invalid PNG asset");
  invalidAssetProject.assets.push({
    id: "corrupt-png", name: "corrupt.png", dataUrl: corrupted, width: 3, height: 2
  });
  let namedFailure = false;
  try { validateProject(invalidAssetProject); }
  catch (error) { namedFailure = error.message.includes("corrupt.png") && error.message.includes("PNG íntegro"); }
  assert(namedFailure, "Um asset PNG corrompido não foi recusado com identificação do arquivo.");
});
await testAsync("validação de Blob PNG confere dimensões e chunks de envelope sem copiar o arquivo", async () => {
  const dataUrl = testPngDataUrl(3, 2);
  const encoded = dataUrl.slice("data:image/png;base64,".length);
  const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  const valid = await inspectPngBlob(new Blob([bytes], { type: "image/png" }));
  const damagedHeader = bytes.slice();
  damagedHeader[29] ^= 0x01;
  const missingImageData = bytes.slice();
  missingImageData.fill(0, 33, 37);
  const damagedFooter = bytes.slice();
  damagedFooter[damagedFooter.length - 1] ^= 0x01;
  assert(valid.valid && valid.width === 3 && valid.height === 2 &&
    !(await inspectPngBlob(new Blob([damagedHeader], { type: "image/png" }))).valid &&
    !(await inspectPngBlob(new Blob([missingImageData], { type: "image/png" }))).valid &&
    !(await inspectPngBlob(new Blob([damagedFooter], { type: "image/png" }))).valid &&
    !(await inspectPngBlob(new Blob([bytes], { type: "application/octet-stream" }))).valid,
  "O envelope PNG aceitou dimensões, CRC, MIME ou chunk final inválidos.");
});
await testAsync("pacote Atlas ZIP preserva PNG, coordenadas, escala e contrato neutro", async () => {
  const project = createProject("Private Draft Name");
  project.width = 160;
  project.height = 128;
  project.grid.shape = "hex";
  project.grid.visible = true;
  const projectId = project.id;
  const before = JSON.stringify(project);
  const png = await renderFullMap(project, [], {
    resolutionScale: 2, tileSize: 128, includeGrid: false, includeLighting: false
  });
  const preparedPng = await prepareLocalExport("png", {
    pngBlob: png, project, resolutionScale: 2, includeGrid: false
  });
  assert(preparedPng.blob === png && preparedPng.filename === "Private-Draft-Name.png",
    "O destino PNG convencional alterou o Blob ou o nome esperado.");
  const packaged = await prepareLocalExport("package", {
    pngBlob: png, project, resolutionScale: 2, includeGrid: false
  });
  const bytes = new Uint8Array(await packaged.blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  assert(packaged.blob.type === "application/zip" &&
    packaged.filename === "atlas-map-320x256.atlas-map.zip" &&
    view.getUint32(bytes.length - 22, true) === 0x06054b50,
  "O destino de pacote não produziu um ZIP local finalizado.");

  const entries = new Map();
  const crc32 = data => {
    let crc = 0xffffffff;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const centralOffset = view.getUint32(bytes.length - 22 + 16, true);
  const entryCount = view.getUint16(bytes.length - 22 + 10, true);
  let centralPosition = centralOffset;
  for (let index = 0; index < entryCount; index++) {
    assert(view.getUint32(centralPosition, true) === 0x02014b50,
      "O diretório central ZIP está incompleto.");
    assert(view.getUint16(centralPosition + 10, true) === 0,
      "O pacote Atlas precisa usar entradas ZIP armazenadas sem compressão paralela.");
    const checksum = view.getUint32(centralPosition + 16, true);
    const size = view.getUint32(centralPosition + 24, true);
    const nameLength = view.getUint16(centralPosition + 28, true);
    const extraLength = view.getUint16(centralPosition + 30, true);
    const commentLength = view.getUint16(centralPosition + 32, true);
    const localOffset = view.getUint32(centralPosition + 42, true);
    const nameStart = centralPosition + 46;
    const name = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLength));
    assert(view.getUint32(localOffset, true) === 0x04034b50,
      `O registro local ZIP está ausente para ${name}.`);
    assert(view.getUint16(localOffset + 8, true) === 0 &&
      view.getUint32(localOffset + 14, true) === checksum,
    `O cabeçalho local não confere para ${name}.`);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = bytes.subarray(dataStart, dataStart + size);
    assert(crc32(data) === checksum, `O CRC ZIP não confere para ${name}.`);
    entries.set(name, data);
    centralPosition += 46 + nameLength + extraLength + commentLength;
  }
  const manifestBytes = entries.get("manifest.json");
  const packagedPng = entries.get("map.png");
  assert(manifestBytes && packagedPng && entries.size === 2,
    "O pacote precisa conter somente manifesto e PNG.");
  const manifestText = new TextDecoder().decode(manifestBytes);
  const manifest = JSON.parse(manifestText);
  assert(manifest.contract === "atlas.map-export" && manifest.contractVersion === 1 &&
    /^[\da-f-]{36}$/i.test(manifest.exportId) && Number.isFinite(Date.parse(manifest.exportedAt)) &&
    manifest.map.width === 160 && manifest.map.height === 128 &&
    manifest.map.coordinates.origin === "top-left" &&
    manifest.map.coordinates.xAxis === "right" && manifest.map.coordinates.yAxis === "down" &&
    manifest.image.path === "map.png" && manifest.image.width === 320 &&
    manifest.image.height === 256 && manifest.image.pixelsPerMapPixel === 2 &&
    manifest.grid.includedInImage === false && manifest.grid.shape === "hex" &&
    manifest.grid.orientation === "pointy-top" &&
    manifest.content.structuralElementsIncluded === false &&
    manifest.content.dependencies.length === 0 &&
    !manifestText.includes(projectId) && !manifestText.includes(project.name),
  "O manifesto não descreve alinhamento/grade ou incluiu identificadores internos/nome do projeto.");
  const pngBlob = new Blob([packagedPng], { type: "image/png" });
  const inspection = await inspectPngBlob(pngBlob);
  const bitmap = await createImageBitmap(pngBlob);
  try {
    assert(inspection.valid && inspection.width === 320 && inspection.height === 256 &&
      bitmap.width === 320 && bitmap.height === 256 &&
      manifest.image.byteLength === packagedPng.byteLength &&
      JSON.stringify(project) === before,
    "O PNG do pacote não decodificou ou o empacotamento alterou o projeto.");
  } finally {
    bitmap.close();
  }
  const cancelled = new AbortController();
  cancelled.abort();
  let abortPropagated = false;
  try {
    await createAtlasMapPackage(png, project, {
      resolutionScale: 2, includeGrid: false, signal: cancelled.signal
    });
  } catch (error) {
    abortPropagated = error instanceof DOMException && error.name === "AbortError";
  }
  let mismatchRejected = false;
  try {
    await createAtlasMapPackage(png, { ...project, width: 161 }, {
      resolutionScale: 2, includeGrid: false
    });
  } catch (error) {
    mismatchRejected = error instanceof Error && error.message.includes("dimensões esperadas");
  }
  let invalidPngRejected = false;
  try {
    await createAtlasMapPackage(new Blob([new Uint8Array(64)], { type: "image/png" }), project, {
      resolutionScale: 2, includeGrid: false
    });
  } catch (error) {
    invalidPngRejected = error instanceof Error && error.message.includes("dimensões esperadas");
  }
  let unsupportedRejected = false;
  try {
    await prepareLocalExport("online", {
      pngBlob: png, project, resolutionScale: 2, includeGrid: false
    });
  } catch (error) {
    unsupportedRejected = error instanceof Error && error.message.includes("não suportado");
  }
  assert(abortPropagated && mismatchRejected && invalidPngRejected && unsupportedRejected,
    "O pacote ignorou cancelamento, PNG/dimensões inconsistentes ou destino ainda não implementado.");
});
test("validação de tiles de terreno independe dos objetos e percorre superfícies uma vez", () => {
  assert(!projectFileSizeExceedsLimit(MAX_PROJECT_FILE_BYTES) &&
    projectFileSizeExceedsLimit(MAX_PROJECT_FILE_BYTES + 1),
  "O limite de arquivo portátil não aceita o teto exato ou permite um byte extra.");
  assert(!exceedsTerrainSurfaceLimits({
    surfaceCount: MAX_PROJECT_TERRAIN_SURFACES,
    tileCount: MAX_PROJECT_TERRAIN_TILES,
    encodedCharacters: MAX_PROJECT_TERRAIN_CHARS
  }), "Os limites exatos configurados foram recusados.");
  assert(exceedsTerrainSurfaceLimits({
    surfaceCount: MAX_PROJECT_TERRAIN_SURFACES + 1, tileCount: 0, encodedCharacters: 0
  }) && exceedsTerrainSurfaceLimits({
    surfaceCount: 0, tileCount: MAX_PROJECT_TERRAIN_TILES + 1, encodedCharacters: 0
  }) && exceedsTerrainSurfaceLimits({
    surfaceCount: 0, tileCount: 0, encodedCharacters: MAX_PROJECT_TERRAIN_CHARS + 1
  }), "Um limite de superfície, tiles ou dados acima do teto foi aceito.");
  const project = createProject("Terrain validation scope");
  const background = project.layers.find(item => item.type === "background");
  project.terrainSurfaces = [{
    id: "invalid-empty-terrain", layerId: background.id, beforeObjectId: null,
    tiles: [{ x: 0, y: 0, dataUrl: "data:image/png;base64,not-valid" }]
  }];
  let invalidEmptyTerrainRejected = false;
  try { validateProject(project); } catch (error) {
    invalidEmptyTerrainRejected = error instanceof Error && error.message.includes("PNG");
  }
  assert(invalidEmptyTerrainRejected,
    "Um projeto sem objetos aceitou metadados de PNG de terreno inválidos.");

  const source = document.createElement("canvas");
  source.width = source.height = 512;
  const dataUrl = source.toDataURL("image/png");
  source.width = source.height = 1;
  project.terrainSurfaces = Array.from({ length: 4 }, (_, index) => ({
    id: `terrain-validation-${index}`, layerId: background.id, beforeObjectId: null,
    tiles: [{ x: 0, y: 0, dataUrl }]
  }));
  const drawing = project.layers.find(item => item.type === "drawing");
  project.objects = Array.from({ length: 3 }, (_, index) =>
    newObject("draw", drawing, { id: `validation-object-${index}`, points: [] }));
  const originalAtob = globalThis.atob;
  let decodedHeaders = 0;
  try {
    globalThis.atob = value => {
      decodedHeaders++;
      return originalAtob(value);
    };
    validateProject(project);
  } finally {
    globalThis.atob = originalAtob;
  }
  assert(decodedHeaders === project.terrainSurfaces.length,
    `Tiles de terreno foram validados ${decodedHeaders} vezes para ${project.objects.length} objetos.`);
});
test("estimativa de exportação rejeita escala não inteira ou fora do intervalo suportado", () => {
  const project = createProject("Invalid export scale");
  for (const resolutionScale of [0, -1, 1.5, 5, Number.NaN, Number.POSITIVE_INFINITY]) {
    let rejected = false;
    try {
      estimatePngExportWorkingSet(project, [], { resolutionScale });
    } catch (error) {
      rejected = error instanceof Error && error.message.includes("fator inteiro entre 1× e 4×");
    }
    assert(rejected, `A escala inválida ${resolutionScale} foi aceita pela estimativa.`);
  }
});
await testAsync("arquivo portátil mantém a semântica JSON para Unicode e valores não serializáveis", async () => {
  const project = createProject("Mapa 🗺️");
  project.portableExtensionData = {
    text: `aspas " e barra \\; controle \u0001; par suplementar ${"x".repeat(65_520)}😀`,
    omitted: undefined,
    values: [undefined, Number.NaN, Number.POSITIVE_INFINITY, -0]
  };
  const expected = JSON.stringify(project);
  const exported = await serializeProjectFile(project);
  assert(await exported.text() === expected,
    "A serialização em partes divergiu de JSON.stringify em Unicode, escapes ou valores especiais.");
  assert(project.name === "Mapa 🗺️" && project.portableExtensionData.omitted === undefined,
    "A exportação alterou o projeto de origem.");
});
test("limite agregado de assets usa a fronteira exata de 100 MiB", () => {
  assert(!projectAssetCharacterCountExceedsLimit(MAX_PROJECT_ASSET_CHARS - 1) &&
    !projectAssetCharacterCountExceedsLimit(MAX_PROJECT_ASSET_CHARS) &&
    projectAssetCharacterCountExceedsLimit(MAX_PROJECT_ASSET_CHARS + 1),
  "O limite agregado de assets não aceitou o teto exato ou não rejeitou um caractere acima.");
});
await testAsync("arquivo portátil sintético acima de 100 MiB exporta e reabre sem perder dados", async () => {
  const project = createProject("Large portable project");
  project.updatedAt = "2026-11-06T00:00:00.000Z";
  const originalObjectCount = project.objects.length;
  const originalAssetCount = project.assets.length;
  const originalLayers = project.layers;
  project.portableExtensionData = "x".repeat(100 * 1024 * 1024 + 1024);
  const exported = await serializeProjectFile(project);
  assert(exported.size > 100 * 1024 * 1024 && exported.size <= MAX_PROJECT_FILE_BYTES,
    "O exportador não produziu um JSON reimportável acima do antigo limite de 100 MiB.");
  const file = new File([exported], "large-project.atlas.json", { type: exported.type });
  const parsed = await parseProjectFile(file);
  const reopened = validateProject(parsed, { clone: false });
  assert(reopened.formatVersion === project.formatVersion &&
    reopened === parsed &&
    reopened.id === project.id && reopened.name === project.name &&
    reopened.objects.length === originalObjectCount &&
    reopened.assets.length === originalAssetCount &&
    reopened.layers.length === originalLayers.length &&
    reopened.portableExtensionData.length === project.portableExtensionData.length &&
    reopened.portableExtensionData[0] === "x" &&
    reopened.portableExtensionData.at(-1) === "x",
  "A reabertura alterou metadados, objetos, assets ou conteúdo do projeto grande.");
  assert(project.objects.length === originalObjectCount &&
    project.assets.length === originalAssetCount &&
    project.layers === originalLayers && project.portableExtensionData.length > 100 * 1024 * 1024,
  "A exportação alterou o projeto original.");
  const overLimitAssetProject = createProject("Over-limit asset export");
  overLimitAssetProject.assets = [{
    id: "over-limit-asset",
    name: "Over-limit asset",
    dataUrl: project.portableExtensionData
  }];
  let assetLimitError = "";
  try {
    await serializeProjectFile(overLimitAssetProject);
  } catch (error) {
    assetLimitError = error.message;
  }
  assert(assetLimitError.includes("100 MiB") &&
    overLimitAssetProject.assets[0].dataUrl === project.portableExtensionData,
  "O exportador aceitou assets acima do limite ou alterou o projeto de origem.");
  let fileRead = false;
  let oversizedRejected = false;
  try {
    await parseProjectFile({
      size: MAX_PROJECT_FILE_BYTES + 1,
      text: async () => { fileRead = true; throw new Error("O conteúdo não deveria ser lido."); }
    });
  } catch (error) {
    oversizedRejected = error.message.includes(`${MAX_PROJECT_FILE_BYTES / (1024 * 1024)} MiB`);
  }
  assert(oversizedRejected && !fileRead,
    "Um arquivo acima do limite não foi recusado antes da leitura.");
  project.portableExtensionData = "";
});
test("preferências novas migram com padrões e preservam escolhas explícitas", () => {
  const legacy = createProject("Tool preferences");
  delete legacy.toolSettings;
  const migrated = validateProject(JSON.parse(JSON.stringify(legacy)));
  assert(migrated.toolSettings.terrainColor === "#62764e" &&
    migrated.toolSettings.terrainColorEnabled === false &&
    migrated.toolSettings.eraser.size === 32 &&
    migrated.toolSettings.eraser.shape === "circle" &&
    migrated.toolSettings.riverEdge.intensity === 1,
  "Um projeto sem preferências de ferramenta não recebeu padrões compatíveis.");
  migrated.toolSettings.terrainColor = "#d04030";
  migrated.toolSettings.terrainColorEnabled = true;
  migrated.toolSettings.eraser = { size: 80, shape: "square" };
  migrated.toolSettings.roadEdge = { intensity: 0, width: 1.5, opacity: 0.4, noise: 0.2, softness: 8 };
  const reopened = validateProject(JSON.parse(JSON.stringify(migrated)));
  assert(reopened.toolSettings.terrainColorEnabled && reopened.toolSettings.terrainColor === "#d04030" &&
    reopened.toolSettings.eraser.size === 80 && reopened.toolSettings.eraser.shape === "square" &&
    reopened.toolSettings.roadEdge.intensity === 0 && reopened.toolSettings.roadEdge.softness === 8,
  "Salvar e reabrir não preservou preferências de cor, borracha e borda.");
});
test("versão 1 anterior migra para a cor de fundo padrão", () => {
  const project = createProject();
  project.formatVersion = 1;
  delete project.background;
  delete project.grid.align;
  delete project.grid.selectionMode;
  const fogLayer = { ...project.layers[5], id: "legacy-fog-layer", type: "fog" };
  project.layers.push(fogLayer);
  project.layers[5] = { ...project.layers[5], order: 5 };
  const occlusionLayer = project.layers.find(layer => layer.type === "occlusion");
  const legacyWall = newObject("wall", occlusionLayer, {
    id: "legacy-wall", x: 4, y: 5, w: 20, h: 0, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }]
  });
  legacyWall.blocksVision = true;
  project.objects.push(legacyWall);
  project.objects.push(
    { id: "legacy-fog", type: "fog", layerId: fogLayer.id, x: 0, y: 0, w: 1, h: 1,
      rotation: 0, opacity: 1, points: [] },
    { id: "legacy-viewpoint", type: "viewpoint", layerId: fogLayer.id, x: 0, y: 0, w: 1, h: 1,
      rotation: 0, opacity: 1, points: [], radius: 100 }
  );
  project.fog = { explored: [], visibleRegions: [], strokes: [], exploredTiles: {}, visibleTiles: {} };
  const migrated = validateProject(project);
  assert(migrated.background.color === "#4d5c41" && migrated.grid.align === false && migrated.grid.selectionMode === "intersect" &&
    migrated.formatVersion === FORMAT_VERSION && migrated.layers.length === 6 &&
    Array.isArray(migrated.terrainSurfaces) &&
    !migrated.layers.some(layer => layer.type === "fog") &&
    !migrated.objects.some(object => ["fog", "viewpoint"].includes(object.type)) &&
    !Object.hasOwn(migrated, "fog") && !Object.hasOwn(migrated.objects[0], "blocksVision") &&
    !Object.hasOwn(migrated.objects[0], "blocksLight") && effectiveBlocksLight(migrated.objects[0]),
  "A migração não removeu os dados antigos de névoa nem preservou as seis camadas.");
});
test("migração de visão legada v2 é idempotente e não se converte em bloqueio de luz", () => {
  const project = createProject("Legacy visibility v2");
  project.formatVersion = 2;
  const wallLayer = project.layers.find(layer => layer.type === "occlusion");
  const wall = newObject("wall", wallLayer, {
    id: "legacy-v2-wall", x: 10, y: 20, w: 60, h: 0, thickness: 14,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  wall.blocksVision = false;
  project.objects.push(wall);
  project.fog = { explored: [{ x: 10, y: 10 }], visibleTiles: { "0,0": "legacy" } };
  const migrated = validateProject(project);
  const reopened = validateProject(migrated);
  assert(migrated.formatVersion === FORMAT_VERSION && migrated.objects.length === 1 &&
    migrated.objects[0].id === wall.id && migrated.objects[0].thickness === 14 &&
    !Object.hasOwn(migrated.objects[0], "blocksVision") &&
    !Object.hasOwn(migrated.objects[0], "blocksLight") && effectiveBlocksLight(migrated.objects[0]) &&
    !Object.hasOwn(migrated, "fog") && !Object.hasOwn(reopened, "fog") &&
    reopened.objects[0].id === wall.id && !Object.hasOwn(reopened.objects[0], "blocksVision"),
  "A migração v2 não descartou apenas os dados de visão legados de forma idempotente.");
});
test("pincel vetorial do fundo persiste configuração e renderiza textura", () => {
  const project = createProject("Pincel");
  project.width = 180;
  project.height = 100;
  project.background = { color: "#404040", texture: null };
  const layer = project.layers.find(item => item.type === "background");
  assert(layerAllows(layer, "terrain"), "A camada de fundo não aceita pintura de terreno.");
  const stroke = newObject("terrain", layer, {
    id: "paint-brush-stroke", x: 20, y: 38, w: 140, h: 1, brushSize: 22, strokeWidth: 22,
    texture: "grass", opacity: 0.7, brushMode: "organic", softness: 3, roughness: 0.6, seed: 9182,
    textureScale: 0.35, textureRotation: 47, textureOffsetX: 13, textureOffsetY: -5,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  addObject(project, stroke, layer.id);
  const reopened = validateProject(JSON.parse(JSON.stringify(project)));
  const saved = reopened.objects[0];
  assert(saved.brushMode === "organic" && saved.seed === 9182 && saved.softness === 3 &&
    saved.textureScale === 0.35 && saved.textureRotation === 47 && saved.layerId === layer.id,
  "Os parâmetros de pincel/textura não foram persistidos.");
  const canvas = document.createElement("canvas");
  canvas.width = project.width;
  canvas.height = project.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  renderMap(context, project, [], { camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
    grid: false, includeLighting: false, editor: false });
  const pixels = context.getImageData(20, 25, 140, 50).data;
  assert(pixels.some((value, index) => index % 4 !== 3 && value !== 64),
    "A pincelada não foi composta sobre o fundo.");
});
test("CanvasPattern procedural é compartilhado por transformação e permanece limitado", () => {
  const project = createProject("Procedural CanvasPattern cache");
  project.width = 180;
  project.height = 100;
  project.background = { color: "#404040", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  const drawingLayer = project.layers.find(item => item.type === "drawing");
  const strokes = [0, 1].map(index => newObject("terrain", layer, {
    id: `pattern-cache-stroke-${index}`, x: 20, y: 38 + index * 12,
    w: 140, h: 1, brushSize: 22, strokeWidth: 22, texture: "grass",
    opacity: 0.7, brushMode: "organic", softness: 0, roughness: 0.3,
    seed: 9182 + index, textureScale: 0.7, textureRotation: 25,
    textureOffsetX: 13, textureOffsetY: -5,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  }));
  const road = newObject("path", drawingLayer, {
    id: "pattern-cache-road", x: 25, y: 78, w: 130, h: 1,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }],
    pathKind: "road", pathWidth: 12, texture: "grass",
    textureScale: 0.7, textureRotation: 25, textureOffsetX: 13, textureOffsetY: -5,
    color: "#8d6949", edgeStyle: "outlined", edgeNoise: 0
  });
  project.objects = [...strokes, road];
  const canvas = document.createElement("canvas");
  canvas.width = project.width;
  canvas.height = project.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const draw = (targetContext, bypassProceduralPatternCache = false,
    camera = { x: 0, y: 0, zoom: 1 }) => renderMap(targetContext, project, [], {
    camera, width: canvas.width, height: canvas.height,
    grid: false, includeLighting: false, editor: false, bypassTerrainTiles: true,
    bypassProceduralPatternCache
  });
  clearRendererCache();
  resetRendererDiagnostics();
  setRendererDiagnosticsEnabled(true);
  try {
    draw(context);
    const firstPixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let diagnostics = getRendererDiagnostics();
    assert(diagnostics.counters.canvasPatternCacheMisses === 1 &&
      diagnostics.counters.canvasPatternCacheHits === 2,
    "Terreno e caminho não compartilharam o CanvasPattern compatível.");
    draw(context);
    const repeatedPixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    diagnostics = getRendererDiagnostics();
    assert(firstPixels.every((value, index) => value === repeatedPixels[index]) &&
      diagnostics.counters.canvasPatternCacheHits === 5,
    "O CanvasPattern reutilizado alterou pixels ou não produziu hit.");
    draw(context, true);
    const uncachedPixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    assert(firstPixels.every((value, index) => value === uncachedPixels[index]),
      "A reutilização do CanvasPattern divergiu da rasterização direta.");

    const tileMissesBeforeZoom = diagnostics.counters.proceduralTileMisses;
    const patternHitsBeforeZoom = diagnostics.counters.canvasPatternCacheHits;
    draw(context, false, { x: 8, y: -4, zoom: 1.4 });
    diagnostics = getRendererDiagnostics();
    assert(diagnostics.counters.proceduralTileMisses === tileMissesBeforeZoom &&
      diagnostics.counters.canvasPatternCacheHits > patternHitsBeforeZoom,
    "Pan/zoom regenerou os pixels do tile ou não reutilizou o padrão do contexto.");

    strokes[1].textureScale = 1.1;
    draw(context);
    diagnostics = getRendererDiagnostics();
    assert(diagnostics.counters.canvasPatternCacheMisses === 2,
      "A alteração de escala não criou apenas a variante transformada correspondente.");
    strokes[1].textureRotation = 40;
    draw(context);
    assert(getRendererDiagnostics().counters.canvasPatternCacheMisses === 3,
      "A rotação não criou uma variante de transformação independente.");
    strokes[1].textureOffsetX = 20;
    strokes[1].textureOffsetY = 8;
    draw(context);
    diagnostics = getRendererDiagnostics();
    assert(diagnostics.counters.canvasPatternCacheMisses === 4 &&
      diagnostics.counters.proceduralTileMisses === 1,
    "O deslocamento regenerou os pixels ou não criou uma variante de CanvasPattern.");
    strokes[1].seed++;
    draw(context);
    diagnostics = getRendererDiagnostics();
    assert(diagnostics.counters.canvasPatternCacheMisses === 4 &&
      diagnostics.counters.proceduralTileMisses === 1,
      "A seed da pincelada foi incorretamente tratada como identidade dos pixels do tile.");

    const secondCanvas = document.createElement("canvas");
    secondCanvas.width = canvas.width;
    secondCanvas.height = canvas.height;
    draw(secondCanvas.getContext("2d"));
    diagnostics = getRendererDiagnostics();
    assert(diagnostics.counters.canvasPatternCacheMisses === 6,
      "A instância de CanvasPattern foi compartilhada entre contextos Canvas distintos.");

    for (let index = 0; index < 70; index++) {
      strokes[1].textureScale = 0.05 + index * 0.07;
      draw(context);
    }
    diagnostics = getRendererDiagnostics();
    assert(diagnostics.canvasPatternCache.entries <= diagnostics.canvasPatternCache.maxEntries &&
      diagnostics.counters.canvasPatternCacheEvictions > 0,
    "O cache de CanvasPattern não respeitou seu limite ou não descartou variantes antigas.");
    clearRendererCache();
    assert(getRendererDiagnostics().canvasPatternCache.entries === 0,
      "A limpeza do renderer reteve instâncias de CanvasPattern.");
  } finally {
    setRendererDiagnosticsEnabled(false);
    resetRendererDiagnostics();
    clearRendererCache();
    canvas.width = canvas.height = 1;
  }
});
await testAsync("exportações PNG não retêm contextos temporários no LRU de CanvasPattern", async () => {
  const project = createProject("CanvasPattern export lifecycle");
  project.width = 9000;
  project.height = 100;
  project.background = { color: "#404040", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  project.objects = [newObject("background", layer, {
    id: "pattern-export-background", x: 0, y: 0, w: project.width, h: project.height,
    texture: "grass", color: "#788b58"
  })];
  const canvas = document.createElement("canvas");
  canvas.width = 180;
  canvas.height = project.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  clearRendererCache();
  resetRendererDiagnostics();
  setRendererDiagnosticsEnabled(true);
  try {
    const renderEditor = () => renderMap(context, project, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
      grid: false, includeLighting: false, editor: true
    });
    renderEditor();
    const firstPixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let diagnostics = getRendererDiagnostics();
    assert(diagnostics.canvasPatternCache.entries === 1 &&
      diagnostics.counters.canvasPatternCacheMisses === 1,
    "O contexto persistente do editor não aqueceu uma única instância de CanvasPattern.");

    for (let exportIndex = 0; exportIndex < 2; exportIndex++) {
      const png = await renderFullMap(project, [], {
        includeGrid: false, includeLighting: false, tileSize: 128
      });
      assert(png.type === "image/png" && png.size > 0,
        "A exportação de ciclo de vida não produziu um PNG válido.");
      diagnostics = getRendererDiagnostics();
      assert(diagnostics.canvasPatternCache.entries === 1 &&
        diagnostics.counters.canvasPatternCacheEvictions === undefined,
      "A exportação PNG reteve padrões temporários ou expulsou o padrão aquecido do editor.");
    }

    renderEditor();
    const repeatedPixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    diagnostics = getRendererDiagnostics();
    assert(firstPixels.every((value, index) => value === repeatedPixels[index]) &&
      diagnostics.counters.canvasPatternCacheHits === 1 &&
      diagnostics.canvasPatternCache.entries === 1,
    "Após exportações, o contexto do editor deixou de reutilizar o mesmo padrão sem alteração visual.");

    const interruptedProject = createProject("CanvasPattern interrupted export");
    interruptedProject.width = 140;
    interruptedProject.height = 300;
    interruptedProject.background = { color: "#404040", texture: null };
    interruptedProject.grid.visible = false;
    const interruptedLayer = interruptedProject.layers.find(item => item.type === "background");
    interruptedProject.objects = [newObject("background", interruptedLayer, {
      id: "pattern-interrupted-background", x: 0, y: 0, w: 140, h: 300, texture: "grass"
    })];
    const controller = new AbortController();
    let progressCalls = 0;
    let cancellationObserved = false;
    try {
      await renderFullMap(interruptedProject, [], {
        includeGrid: false, includeLighting: false, tileSize: 128,
        signal: controller.signal,
        onProgress: () => { progressCalls++; controller.abort(); }
      });
    } catch (error) {
      cancellationObserved = error instanceof DOMException && error.name === "AbortError";
    }
    diagnostics = getRendererDiagnostics();
    assert(progressCalls === 1 && cancellationObserved &&
      diagnostics.canvasPatternCache.entries === 1,
    "O cancelamento após renderizar mosaicos texturizados contaminou ou limpou o cache do editor.");
    renderEditor();
    assert(getRendererDiagnostics().counters.canvasPatternCacheHits === 2,
      "O contexto do editor perdeu seu hit após o cancelamento da exportação.");

    let exportFailureObserved = false;
    try {
      await renderFullMap(interruptedProject, [], {
        includeGrid: false, includeLighting: false, tileSize: 128,
        onProgress: () => { throw new Error("Falha de exportação de teste."); }
      });
    } catch (error) {
      exportFailureObserved = error instanceof Error && error.message === "Falha de exportação de teste.";
    }
    diagnostics = getRendererDiagnostics();
    assert(exportFailureObserved && diagnostics.canvasPatternCache.entries === 1,
      "A falha após rasterizar mosaicos texturizados contaminou ou limpou o cache do editor.");
    renderEditor();
    assert(getRendererDiagnostics().counters.canvasPatternCacheHits === 3,
      "O contexto do editor perdeu seu hit após a falha da exportação.");
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
    resetRendererDiagnostics();
    canvas.width = canvas.height = 1;
  }
});
test("CanvasPattern trata cada componente de transformação não finita pelo caminho direto", () => {
  const project = createProject("Non-finite CanvasPattern transforms");
  project.width = 160;
  project.height = 90;
  project.background = { color: "#404040", texture: null };
  const layer = project.layers.find(item => item.type === "drawing");
  const road = newObject("path", layer, {
    id: "non-finite-pattern-road", x: 10, y: 30, w: 140, h: 1,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }],
    pathKind: "road", pathWidth: 24, texture: "grass", color: "#8d6949",
    textureOffsetX: 0, textureOffsetY: 0, textureScale: 1, textureRotation: 0,
    edgeStyle: "outlined", edgeNoise: 0
  });
  project.objects = [road];
  const canvas = document.createElement("canvas");
  canvas.width = project.width;
  canvas.height = project.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const transformProperties = {
    offsetX: "textureOffsetX", offsetY: "textureOffsetY",
    rotation: "textureRotation", scale: "textureScale"
  };
  const invalidValues = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  const probeCanvas = document.createElement("canvas");
  probeCanvas.width = probeCanvas.height = 8;
  const probeContext = probeCanvas.getContext("2d");
  const patternSource = document.createElement("canvas");
  patternSource.width = patternSource.height = 2;
  const sourceContext = patternSource.getContext("2d");
  sourceContext.fillStyle = "#ff0000";
  sourceContext.fillRect(0, 0, 1, 1);
  sourceContext.fillStyle = "#00ff00";
  sourceContext.fillRect(1, 0, 1, 1);
  sourceContext.fillStyle = "#0000ff";
  sourceContext.fillRect(0, 1, 1, 1);
  sourceContext.fillStyle = "#ffffff";
  sourceContext.fillRect(1, 1, 1, 1);
  const directRender = (property, value, bypassProceduralPatternCache) => {
    Object.assign(road, {
      textureOffsetX: 0, textureOffsetY: 0, textureScale: 1, textureRotation: 0,
      [property]: value
    });
    context.clearRect(0, 0, canvas.width, canvas.height);
    try {
      renderMap(context, project, [], {
        camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
        grid: false, includeLighting: false, editor: true, bypassTerrainTiles: true,
        bypassProceduralPatternCache
      });
      return { pixels: context.getImageData(0, 0, canvas.width, canvas.height).data };
    } catch (error) {
      return { error: `${error.name}:${error.message}` };
    }
  };
  clearRendererCache();
  resetRendererDiagnostics();
  setRendererDiagnosticsEnabled(true);
  try {
    for (const [component, property] of Object.entries(transformProperties)) {
      for (const value of invalidValues) {
        let nativeCanvasError = null;
        try {
          const transform = new DOMMatrix()
            .translate(component === "offsetX" ? value : 0, component === "offsetY" ? value : 0)
            .rotate(component === "rotation" ? value : 0)
            .scale(component === "scale" ? value : 1);
          const pattern = probeContext.createPattern(patternSource, "repeat");
          pattern.setTransform(transform);
          probeContext.clearRect(0, 0, probeCanvas.width, probeCanvas.height);
          probeContext.fillStyle = pattern;
          probeContext.fillRect(0, 0, probeCanvas.width, probeCanvas.height);
          assert([transform.a, transform.b, transform.c, transform.d,
            transform.e, transform.f].some(number => !Number.isFinite(number)),
          `DOMMatrix não preservou o valor inválido em ${component}/${String(value)}.`);
        } catch (error) {
          nativeCanvasError = `${error.name}:${error.message}`;
        }

        const cachedPath = directRender(property, value, false);
        const bypassPath = directRender(property, value, true);
        assert(nativeCanvasError === null,
          `DOMMatrix/CanvasPattern.setTransform lançou para ${component}/${String(value)}: ${nativeCanvasError}`);
        assert(cachedPath.error === bypassPath.error &&
          (cachedPath.error !== undefined ||
            cachedPath.pixels.every((pixel, index) => pixel === bypassPath.pixels[index])),
        `A transformação ${component}/${String(value)} divergiu do caminho direto.`);
        let invalidProjectRejected = false;
        try { validateProject(project); }
        catch { invalidProjectRejected = true; }
        assert(invalidProjectRejected,
          `O validador aceitou ${component}/${String(value)} em um projeto persistente.`);
      }
    }
    const diagnostics = getRendererDiagnostics();
    assert(diagnostics.canvasPatternCache.entries === 0 &&
      diagnostics.counters.canvasPatternCacheMisses === undefined,
    "Transformações não finitas criaram ou acertaram entradas do LRU.");
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
    resetRendererDiagnostics();
    canvas.width = canvas.height = 1;
    probeCanvas.width = probeCanvas.height = 1;
    patternSource.width = patternSource.height = 1;
  }
});
test("CanvasPattern mantém transformações equivalentes para defaults e zero com sinal", () => {
  const project = createProject("CanvasPattern transform defaults");
  project.width = 160;
  project.height = 90;
  project.background = { color: "#404040", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  const background = newObject("background", layer, {
    id: "pattern-default-background", x: 0, y: 0, w: 160, h: 90, texture: "grass"
  });
  project.objects = [background];
  const canvas = document.createElement("canvas");
  canvas.width = project.width;
  canvas.height = project.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const draw = () => {
    context.clearRect(0, 0, canvas.width, canvas.height);
    renderMap(context, project, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
      grid: false, includeLighting: false, editor: true
    });
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  clearRendererCache();
  resetRendererDiagnostics();
  setRendererDiagnosticsEnabled(true);
  try {
    const defaultPixels = draw();
    background.textureOffsetX = -0;
    background.textureOffsetY = 0;
    background.textureRotation = -0;
    background.textureScale = 1;
    const explicitPixels = draw();
    const diagnostics = getRendererDiagnostics();
    assert(defaultPixels.every((pixel, index) => pixel === explicitPixels[index]) &&
      diagnostics.counters.canvasPatternCacheMisses === 1 &&
      diagnostics.counters.canvasPatternCacheHits === 1,
    "Defaults, zero e zero com sinal não reutilizaram a mesma transformação equivalente.");
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
    resetRendererDiagnostics();
    canvas.width = canvas.height = 1;
  }
});
test("evicção do tile procedural remove seu CanvasPattern mesmo após hit LRU", () => {
  const project = createProject("CanvasPattern tile source eviction");
  project.width = 160;
  project.height = 90;
  project.background = { color: "#404040", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  const stroke = newObject("terrain", layer, {
    id: "pattern-source-eviction-stroke", x: 10, y: 40, w: 140, h: 1,
    brushSize: 24, strokeWidth: 24, texture: "grass", terrainColor: "#100000",
    opacity: 1, brushPreset: "hard-round", softness: 0,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  project.objects = [stroke];
  const canvas = document.createElement("canvas");
  canvas.width = project.width;
  canvas.height = project.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const draw = () => {
    context.clearRect(0, 0, canvas.width, canvas.height);
    renderMap(context, project, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
      grid: false, includeLighting: false, editor: true, bypassTerrainTiles: true
    });
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  clearRendererCache();
  resetRendererDiagnostics();
  setRendererDiagnosticsEnabled(true);
  try {
    const originalPixels = draw();
    draw();
    for (let index = 1; index <= 64; index++) {
      stroke.terrainColor = `#${(0x100000 + index).toString(16).padStart(6, "0")}`;
      draw();
    }
    const beforeReload = getRendererDiagnostics();
    assert(beforeReload.canvasPatternCache.entries === 64 &&
      beforeReload.counters.proceduralTileMisses === 65,
    "A fixture não evictou a fonte mais antiga do cache de tiles.");

    stroke.terrainColor = "#100000";
    const rebuiltPixels = draw();
    const afterEviction = getRendererDiagnostics();
    assert(originalPixels.every((pixel, index) => pixel === rebuiltPixels[index]) &&
      afterEviction.counters.canvasPatternCacheMisses === 66 &&
      afterEviction.canvasPatternCache.entries === 64,
    "O CanvasPattern da fonte evictada continuou retido ou a textura reconstruída mudou.");

    clearRendererCache();
    const cleared = getRendererDiagnostics();
    assert(cleared.canvasPatternCache.entries === 0 &&
      cleared.cacheEntries.proceduralTiles === 0 &&
      cleared.repeatableTextureCache.entries === 0,
    "O reset do renderer reteve padrões, tiles procedurais ou fontes seamless.");
    const resetPixels = draw();
    const afterReset = getRendererDiagnostics();
    assert(rebuiltPixels.every((pixel, index) => pixel === resetPixels[index]) &&
      afterReset.canvasPatternCache.entries === 1 &&
      afterReset.counters.canvasPatternCacheMisses === 67 &&
      afterReset.counters.proceduralTileMisses === 67,
    "O cache não foi reconstruído com pixels idênticos após o reset.");
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
    resetRendererDiagnostics();
    canvas.width = canvas.height = 1;
  }
});
test("predefinições de pincel produzem traços distintos e determinísticos sem quebrar pincéis legados", () => {
  const anchors = [{ x: 20, y: 95 }, { x: 68, y: 64 }, { x: 110, y: 112 }, { x: 180, y: 74 }];
  const render = (object, points = anchors, brushSize = 24) => {
    const project = createProject("Brush preset pixels");
    project.width = 220;
    project.height = 150;
    const layer = project.layers.find(item => item.type === "background");
    project.objects = [newObject("terrain", layer, {
      id: "brush-test", x: 20, y: 64, w: 160, h: 48,
      texture: object.texture, color: "#9baf79", brushSize, strokeWidth: brushSize,
      opacity: 0.85, softness: object.softness, roughness: object.roughness,
      brushMode: object.brushMode, brushPreset: object.brushPreset, seed: 9876,
      points: points.map(point => ({ x: (point.x - 20) / 160, y: (point.y - 64) / 48 }))
    })];
    const canvas = document.createElement("canvas");
    canvas.width = 220;
    canvas.height = 150;
    renderMap(canvas.getContext("2d"), project, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: 220, height: 150,
      grid: false, includeLighting: false, editor: false
    });
    return canvas.getContext("2d").getImageData(0, 0, 220, 150).data;
  };
  const presets = [
    ["hard-round", "soft", 0, 0, "grass"],
    ["soft", "soft", 4, 0, "grass"],
    ["organic", "organic", 0, 0.4, "grass"],
    ["rough-chalk", "organic", 0, 0.75, "stone"],
    ["granular", "soft", 0, 0.55, "dirt"],
    ["scattered", "soft", 0, 0.8, "grass"],
    ["textured", "soft", 0, 0.2, "stone"],
    ["broken-edge", "organic", 0, 0.28, "sand"]
  ].map(([brushPreset, brushMode, softness, roughness, texture]) =>
    render({ brushPreset, brushMode, softness, roughness, texture }));
  const unique = new Set(presets.map(pixels => {
    let hash = 2166136261;
    for (let index = 0; index < pixels.length; index += 4) {
      hash = Math.imul(hash ^ pixels[index], 16777619);
      hash = Math.imul(hash ^ pixels[index + 1], 16777619);
      hash = Math.imul(hash ^ pixels[index + 2], 16777619);
      hash = Math.imul(hash ^ pixels[index + 3], 16777619);
    }
    return hash >>> 0;
  }));
  assert(unique.size === presets.length, "Duas ou mais predefinições produziram a mesma imagem.");
  const legacy = render({ brushMode: "organic", softness: 0, roughness: 0.4, texture: "grass" });
  const explicitLegacy = render({ brushPreset: "organic", brushMode: "organic", softness: 0, roughness: 0.4, texture: "grass" });
  const repeated = render({ brushPreset: "rough-chalk", brushMode: "organic", softness: 0, roughness: 0.75, texture: "stone" });
  assert(legacy.every((value, index) => value === explicitLegacy[index]) &&
    presets[3].every((value, index) => value === repeated[index]),
  "O pincel legado ou a semente determinística mudou a saída.");
  const scatteredDot = render({
    brushPreset: "scattered", brushMode: "soft", softness: 0, roughness: 0.8, texture: "grass"
  }, [anchors[0]]);
  assert(scatteredDot.some((value, index) => index % 4 === 3 && value > 0),
    "O preset disperso não produziu uma marca visível ao clicar sem arrastar.");
  const smallScatteredConfig = {
    brushPreset: "scattered", brushMode: "soft", softness: 0, roughness: 0.8, texture: "grass"
  };
  const smallScattered = render(smallScatteredConfig, anchors, 4);
  const emptyScattered = render(smallScatteredConfig, [], 4);
  let changedPixels = 0;
  for (let offset = 0; offset < smallScattered.length; offset += 4) {
    if (smallScattered[offset] !== emptyScattered[offset] ||
        smallScattered[offset + 1] !== emptyScattered[offset + 1] ||
        smallScattered[offset + 2] !== emptyScattered[offset + 2]) changedPixels++;
  }
  assert(changedPixels >= 80, `O preset disperso ficou pouco visível no tamanho mínimo (${changedPixels} pixels).`);
});
test("cache de oclusão é reutilizado e invalidado ao mover uma parede", () => {
  const project = createProject();
  const layer = project.layers.find(item => item.type === "occlusion");
  const wall = newObject("wall", layer, {
    id: "cached-wall", x: 10, y: 20, w: 100, h: 1, thickness: 4,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  addObject(project, wall, layer.id);
  const first = blockingSegments(project);
  assert(blockingSegments(project) === first, "A geometria estática não foi reutilizada.");
  wall.x += 80;
  const moved = blockingSegments(project);
  assert(moved !== first && Math.min(...moved.flatMap(segment => [segment.a.x, segment.b.x])) > 80,
    "A mudança de geometria não invalidou o cache de oclusão.");
});
test("oclusão incremental recompõe apenas paredes e aberturas afetadas e iguala a referência completa", () => {
  const project = createProject("Incremental wall blockers");
  project.width = 3_000;
  project.height = 1_200;
  project.lighting.enabled = true;
  project.lighting.ambient = 0.35;
  project.grid.visible = false;
  const wallLayer = project.layers.find(item => item.type === "occlusion");
  const lightLayer = project.layers.find(item => item.type === "lighting");
  const walls = [];
  for (let index = 0; index < 36; index++) {
    const wall = newObject("wall", wallLayer, {
      id: `incremental-wall-${index}`, x: 20, y: 40 + index * 30, w: 70, h: 1,
      thickness: 6, blocksLight: true, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
    });
    wall.wallTopology = createWallTopology(wall);
    addObject(project, wall, wallLayer.id);
    walls.push(wall);
  }
  const door = newObject("door", wallLayer, {
    id: "incremental-door", x: 42, y: 35.5, w: 12, h: 10, thickness: 5,
    blocksLight: true, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }],
    wallConnection: {
      version: 1, wallId: walls[0].id, segmentId: walls[0].wallTopology.segmentIds[0],
      startT: 0.3, endT: 0.5
    }
  });
  addObject(project, door, wallLayer.id);
  addObject(project, newObject("light", lightLayer, {
    id: "incremental-light", x: 40, y: 32, w: 12, h: 12,
    radius: 150, intensity: 0.9, enabled: true
  }), lightLayer.id);

  const segmentKeys = segments => segments.map(({ a, b }) => {
    const forward = a.x < b.x || (a.x === b.x && a.y <= b.y);
    const first = forward ? a : b;
    const second = forward ? b : a;
    return `${first.x},${first.y}:${second.x},${second.y}`;
  }).sort();
  setRendererDiagnosticsEnabled(true);
  try {
    clearRendererCache();
    blockingSegments(project);
    resetRendererDiagnostics();
    const afterWallMoveProject = {
      ...project,
      objects: project.objects.map(object => object.id === walls[0].id
        ? { ...object, x: object.x + 2 }
        : object)
    };
    const afterWallMove = blockingSegments(afterWallMoveProject);
    const wallDiagnostics = getRendererDiagnostics();
    assert(wallDiagnostics.counters.blockingObjectsRebuilt === 1,
      `Mover uma parede reconstruiu ${wallDiagnostics.counters.blockingObjectsRebuilt} objetos bloqueadores.`);
    clearRendererCache();
    assert(JSON.stringify(segmentKeys(afterWallMove)) ===
      JSON.stringify(segmentKeys(blockingSegments(afterWallMoveProject))),
    "A oclusão incremental da parede divergiu da reconstrução completa.");

    blockingSegments(afterWallMoveProject);
    resetRendererDiagnostics();
    const afterDoorMoveProject = {
      ...afterWallMoveProject,
      objects: afterWallMoveProject.objects.map(object => object.id === door.id
        ? { ...object, x: object.x + 3 }
        : object)
    };
    const afterDoorMove = blockingSegments(afterDoorMoveProject);
    const doorDiagnostics = getRendererDiagnostics();
    assert(doorDiagnostics.counters.blockingObjectsRebuilt === 2,
      `Mover uma abertura deveria recompor apenas a porta e a parede vinculada, não ${doorDiagnostics.counters.blockingObjectsRebuilt} objetos.`);
    clearRendererCache();
    assert(JSON.stringify(segmentKeys(afterDoorMove)) ===
      JSON.stringify(segmentKeys(blockingSegments(afterDoorMoveProject))),
    "A oclusão incremental da abertura divergiu da reconstrução completa.");

    const connectionWalls = [
      newObject("wall", wallLayer, {
        id: "incremental-connect-first", x: 180, y: 80, w: 40, h: 1,
        thickness: 6, blocksLight: true, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
      }),
      newObject("wall", wallLayer, {
        id: "incremental-connect-second", x: 224, y: 80, w: 40, h: 1,
        thickness: 6, blocksLight: true, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
      })
    ];
    for (const wall of connectionWalls) wall.wallTopology = createWallTopology(wall);
    const connectionBase = {
      ...afterDoorMoveProject,
      objects: [...afterDoorMoveProject.objects, ...connectionWalls]
    };
    blockingSegments(connectionBase);
    resetRendererDiagnostics();
    const connected = connectWallEndpoints(connectionBase,
      connectionWalls[0].id, 1, connectionWalls[1].id, 0);
    const afterConnection = blockingSegments(connected);
    const connectionRebuildCount = getRendererDiagnostics().counters.blockingObjectsRebuilt ?? 0;
    assert(connectionRebuildCount === 1,
      `Conectar extremidades recompôs ${connectionRebuildCount} paredes, não a única geometricamente alterada.`);
    clearRendererCache();
    assert(JSON.stringify(segmentKeys(afterConnection)) ===
      JSON.stringify(segmentKeys(blockingSegments(connected))),
    "A oclusão incremental da conexão divergiu da reconstrução completa.");

    resetRendererDiagnostics();
    const disconnected = disconnectWallEndpoint(connected, connectionWalls[0].id, 1);
    const afterDisconnection = blockingSegments(disconnected);
    assert((getRendererDiagnostics().counters.blockingObjectsRebuilt ?? 0) === 0 &&
      JSON.stringify(segmentKeys(afterDisconnection)) === JSON.stringify(segmentKeys(afterConnection)),
    "Desconectar extremidades alterou a geometria de oclusão ou recompôs paredes sem mudança geométrica.");

    const afterWallDeletionProject = {
      ...disconnected,
      objects: disconnected.objects.filter(object => object.id !== walls[10].id)
    };
    const afterWallDeletion = blockingSegments(afterWallDeletionProject);
    clearRendererCache();
    const rebuiltAfterDeletion = blockingSegments(afterWallDeletionProject);
    assert(JSON.stringify(segmentKeys(afterWallDeletion)) === JSON.stringify(segmentKeys(rebuiltAfterDeletion)),
      `Excluir parede divergiu: incremental ${afterWallDeletion.length} segmentos, referência ${rebuiltAfterDeletion.length}.`);

    const canvas = document.createElement("canvas");
    canvas.width = 600;
    canvas.height = 220;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const options = {
      camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
      grid: false, includeLighting: true, editor: false
    };
    renderMap(context, afterDoorMoveProject, [], options);
    const incrementalPixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    clearRendererCache();
    renderMap(context, afterDoorMoveProject, [], options);
    const referencePixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    assert(incrementalPixels.every((pixel, index) => pixel === referencePixels[index]),
      "A renderização iluminada incremental divergiu da referência reconstruída.");
  } finally {
    setRendererDiagnosticsEnabled(false);
    clearRendererCache();
  }
});
test("dia/noite reutiliza sombras e geometria de luz até os bloqueadores mudarem", () => {
  const project = createProject("Day-night cache");
  project.width = 320;
  project.height = 240;
  project.lighting.enabled = true;
  project.lighting.dayNight.enabled = true;
  const lighting = project.layers.find(layer => layer.type === "lighting");
  const occlusion = project.layers.find(layer => layer.type === "occlusion");
  addObject(project, newObject("wall", occlusion, {
    id: "day-night-wall", x: 30, y: 80, w: 160, h: 1, thickness: 8,
    blocksLight: true, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  }), occlusion.id);
  addObject(project, newObject("light", lighting, {
    id: "day-night-light", x: 80, y: 100, w: 20, h: 20, radius: 100,
    intensity: 0.85, enabled: true
  }), lighting.id);
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 240;
  const context = canvas.getContext("2d");
  const options = {
    camera: { x: 0, y: 0, zoom: 1 }, width: 320, height: 240,
    grid: false, includeLighting: true, editor: false
  };
  setRendererDiagnosticsEnabled(true);
  resetRendererDiagnostics();
  try {
    renderMap(context, project, [], options);
    renderMap(context, project, [], options);
    project.lighting.dayNight.intensity = 0.25;
    renderMap(context, project, [], options);
    let diagnostics = getRendererDiagnostics();
    assert(diagnostics.counters.dayNightShadowGeometryBuilds === 1 &&
      diagnostics.counters.dayNightShadowMaskBuilds === 1 &&
      diagnostics.counters.dayNightShadowMaskCacheHits >= 2 &&
      diagnostics.counters.visibilityCacheHits >= 2,
    "Quadros repetidos ou ajuste de intensidade reconstruíram geometria estática.");
    project.objects.find(object => object.id === "day-night-wall").x += 12;
    renderMap(context, project, [], options);
    diagnostics = getRendererDiagnostics();
    assert(diagnostics.counters.dayNightShadowGeometryBuilds === 2 &&
      diagnostics.counters.dayNightShadowMaskBuilds === 1 &&
      diagnostics.counters.dayNightShadowMaskPatches > 0,
      "Mover o bloqueador deveria atualizar apenas a região afetada da máscara.");
    const patchedPixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    clearRendererCache();
    renderMap(context, project, [], options);
    const rebuiltPixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let maximumPixelDifference = 0;
    for (let index = 0; index < patchedPixels.length; index++) {
      maximumPixelDifference = Math.max(maximumPixelDifference,
        Math.abs(patchedPixels[index] - rebuiltPixels[index]));
    }
    assert(maximumPixelDifference <= 1,
      `A máscara atualizada localmente divergiu da reconstrução integral em mais de 1 nível: ${maximumPixelDifference}.`);
  } finally {
    setRendererDiagnosticsEnabled(false);
  }
});
test("mover bloqueador só reconstrói visibilidade das luzes afetadas", () => {
  const project = createProject("Local visibility cache");
  project.width = 1600;
  project.height = 360;
  project.lighting.enabled = true;
  project.lighting.ambient = 0.45;
  project.grid.visible = false;
  const lighting = project.layers.find(layer => layer.type === "lighting");
  const occlusion = project.layers.find(layer => layer.type === "occlusion");
  for (const [id, x] of [["local-light-a", 90], ["local-light-b", 790], ["local-light-c", 1490]]) {
    addObject(project, newObject("light", lighting, {
      id, x, y: 80, w: 20, h: 20, radius: 150, intensity: 0.85, enabled: true
    }), lighting.id);
  }
  const wall = newObject("wall", occlusion, {
    id: "local-cache-wall", x: 120, y: 160, w: 70, h: 1, thickness: 4,
    blocksLight: true, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  addObject(project, wall, occlusion.id);
  const canvas = document.createElement("canvas");
  canvas.width = project.width;
  canvas.height = project.height;
  const context = canvas.getContext("2d");
  const options = {
    camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
    grid: false, includeLighting: true, editor: false
  };
  clearRendererCache();
  setRendererDiagnosticsEnabled(true);
  resetRendererDiagnostics();
  try {
    renderMap(context, project, [], options);
    wall.x = 820;
    resetRendererDiagnostics();
    renderMap(context, project, [], options);
    const diagnostics = getRendererDiagnostics();
    assert(diagnostics.counters.visibilityLocalCacheHits === 1 &&
      diagnostics.counters.visibilityPolygonsBuilt === 2,
    `Mover um bloqueador deveria reutilizar a luz distante e reconstruir as duas afetadas: ${JSON.stringify(diagnostics.counters)}.`);
    const cachedPixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    clearRendererCache();
    renderMap(context, project, [], options);
    const referencePixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    assert(cachedPixels.every((pixel, index) => pixel === referencePixels[index]),
      "A reutilização local divergiu de uma renderização integral sem cache.");
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
    resetRendererDiagnostics();
  }
});

function updateResults() {
  const running = resultsElement.dataset.running ? `\n\nExecutando: ${resultsElement.dataset.running}` : "";
  resultsElement.textContent = `${results.join("\n")}\n\n${results.filter(result => result.startsWith("PASS")).length}/${results.length} testes passaram.${running}`;
  document.body.dataset.failed = String(results.filter(result => result.startsWith("FAIL")).length);
}
updateResults();
async function testAsync(name, run) {
  resultsElement.dataset.running = name;
  updateResults();
  try { await run(); results.push(`PASS ${name}`); }
  catch (error) { results.push(`FAIL ${name}: ${error.message}`); }
  delete resultsElement.dataset.running;
  updateResults();
}
await testAsync("conexão de paredes preserva histórico, JSON e PNG em escala ampliada", async () => {
  const project = createProject("Connected wall export");
  project.width = 256;
  project.height = 128;
  project.background = { color: "#101010", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "occlusion");
  const first = newObject("wall", layer, {
    id: "export-connected-first", x: 80, y: 40, w: 48, h: 20,
    wallMode: "line", thickness: 8, color: "#ffffff", texture: null,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const second = newObject("wall", layer, {
    id: "export-connected-second", x: 141, y: 40, w: 40, h: 20,
    wallMode: "line", thickness: 8, color: "#ffffff", texture: null,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  first.wallTopology = createWallTopology(first);
  second.wallTopology = createWallTopology(second);
  project.objects = [first, second];
  const before = structuredClone(project);
  const connected = connectWallEndpoints(project, first.id, 1, second.id, 0);
  const history = new DocumentHistory(5);
  assert(history.record(before, connected), "A conexão não foi registrada no histórico.");
  const undone = history.undo();
  assert(undone.objects.find(object => object.id === second.id).wallTopology.nodeIds[0] !==
    undone.objects.find(object => object.id === first.id).wallTopology.nodeIds[1],
  "Undo não restaurou os IDs e a geometria anteriores à conexão.");
  const redone = history.redo();
  const reopened = validateProject(JSON.parse(JSON.stringify(redone)));
  const reopenedFirst = reopened.objects.find(object => object.id === first.id);
  const reopenedSecond = reopened.objects.find(object => object.id === second.id);
  const firstEnd = objectWorldPoints(reopenedFirst).at(-1);
  const secondStart = objectWorldPoints(reopenedSecond)[0];
  assert(reopenedFirst.wallTopology.nodeIds[1] === reopenedSecond.wallTopology.nodeIds[0] &&
    near(firstEnd.x, secondStart.x) && near(firstEnd.y, secondStart.y),
  "Redo/JSON não restaurou os nós compartilhados e as posições das paredes.");

  const png = await renderFullMap(reopened, [], {
    includeGrid: false, includeLighting: false, resolutionScale: 2, tileSize: 128
  });
  const bitmap = await createImageBitmap(png);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const jointPixel = context.getImageData(Math.round(firstEnd.x * 2),
      Math.round(firstEnd.y * 2), 1, 1).data;
    assert(bitmap.width === project.width * 2 && bitmap.height === project.height * 2 &&
      jointPixel[0] > 220 && jointPixel[1] > 220 && jointPixel[2] > 220,
    "A exportação em tiles cortou a junção ou não preservou a resolução 2×.");
  } finally {
    bitmap.close();
  }
});
await testAsync("cruzamento topológico na fronteira de tiles preserva aberturas, luz e PNG", async () => {
  const project = createProject("Wall junction tiled export");
  project.width = 700;
  project.height = 350;
  project.background = { color: "#101010", texture: null };
  project.grid.visible = false;
  project.lighting.enabled = true;
  project.lighting.ambient = 0.3;
  const wallLayer = project.layers.find(item => item.type === "occlusion");
  const lightLayer = project.layers.find(item => item.type === "lighting");
  const makeWall = (id, x, y, w, h, first, second, thickness) => {
    const wall = newObject("wall", wallLayer, {
      id, x, y, w, h, thickness, color: "#d0c0a0", blocksLight: true,
      points: [first, second]
    });
    wall.wallTopology = createWallTopology(wall);
    addObject(project, wall, wallLayer.id);
    return wall;
  };
  const walls = [
    makeWall("tile-junction-left", 432, 167, 80, 16, { x: 0, y: 0.5 }, { x: 1, y: 0.5 }, 8),
    makeWall("tile-junction-right", 512, 167, 80, 16, { x: 0, y: 0.5 }, { x: 1, y: 0.5 }, 12),
    makeWall("tile-junction-up", 504, 95, 16, 80, { x: 0.5, y: 0 }, { x: 0.5, y: 1 }, 16),
    makeWall("tile-junction-down", 504, 175, 16, 80, { x: 0.5, y: 0 }, { x: 0.5, y: 1 }, 6)
  ];
  const sharedNodeId = walls[0].wallTopology.nodeIds[1];
  for (const [index, wall] of walls.entries()) {
    wall.wallTopology.nodeIds[[1, 0, 1, 0][index]] = sharedNodeId;
  }
  const door = newObject("door", wallLayer, {
    id: "tile-junction-door", x: 450, y: 170, w: 16, h: 10, thickness: 5,
    blocksLight: true, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const window = newObject("window", wallLayer, {
    id: "tile-junction-window", x: 506, y: 110, w: 12, h: 16, thickness: 5,
    blocksLight: true, lightPasses: true,
    points: [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }]
  });
  addObject(project, door, wallLayer.id);
  addObject(project, window, wallLayer.id);
  addObject(project, newObject("light", lightLayer, {
    id: "tile-junction-light", x: 460, y: 165, w: 20, h: 20,
    radius: 150, intensity: 0.9, enabled: true
  }), lightLayer.id);
  let linked = connectWallOpening(project, door.id, walls[0].id,
    walls[0].wallTopology.segmentIds[0], 0.18, 0.38);
  linked = connectWallOpening(linked, window.id, walls[2].id,
    walls[2].wallTopology.segmentIds[0], 0.2, 0.4);
  const reopened = validateProject(JSON.parse(JSON.stringify(linked)));
  assert(reopened.formatVersion === FORMAT_VERSION &&
    reopened.objects.find(object => object.id === door.id).wallConnection?.wallId === walls[0].id &&
    reopened.objects.find(object => object.id === window.id).wallConnection?.wallId === walls[2].id,
  "O JSON v3 não preservou as paredes conectadas e as aberturas vinculadas.");

  const exported = await renderFullMap(reopened, [], {
    includeGrid: false, includeLighting: true, resolutionScale: 2, tileSize: 128
  });
  const bitmap = await createImageBitmap(exported);
  try {
    const reference = document.createElement("canvas");
    reference.width = bitmap.width;
    reference.height = bitmap.height;
    const referenceContext = reference.getContext("2d", { willReadFrequently: true });
    renderMap(referenceContext, reopened, [], {
      camera: { x: 0, y: 0, zoom: 2 }, width: bitmap.width, height: bitmap.height,
      grid: false, includeLighting: true, editor: false
    });
    const exportedContext = document.createElement("canvas").getContext("2d", {
      willReadFrequently: true
    });
    exportedContext.canvas.width = bitmap.width;
    exportedContext.canvas.height = bitmap.height;
    exportedContext.drawImage(bitmap, 0, 0);
    const region = { x: 488, y: 147, width: 48, height: 56 };
    const expected = referenceContext.getImageData(
      region.x * 2, region.y * 2, region.width * 2, region.height * 2).data;
    const actual = exportedContext.getImageData(
      region.x * 2, region.y * 2, region.width * 2, region.height * 2).data;
    let maximumChannelDelta = 0;
    for (let index = 0; index < expected.length; index++) {
      maximumChannelDelta = Math.max(maximumChannelDelta,
        Math.abs(expected[index] - actual[index]));
    }
    assert(bitmap.width === project.width * 2 && bitmap.height === project.height * 2 &&
      maximumChannelDelta <= 1,
    `A junção iluminada divergiu na exportação 2× junto à fronteira de tiles (delta ${maximumChannelDelta}).`);
  } finally {
    bitmap.close();
  }
});
await testAsync("distribuição de objetos agrupa histórico, reabre assets e exporta PNG", async () => {
  const project = createProject(`Object distribution ${crypto.randomUUID()}`);
  project.width = 256;
  project.height = 128;
  project.background = { color: "#101010", texture: null };
  project.grid.visible = false;
  const assetCanvas = document.createElement("canvas");
  assetCanvas.width = 16;
  assetCanvas.height = 16;
  const assetContext = assetCanvas.getContext("2d");
  assetContext.fillStyle = "#21dc53";
  assetContext.fillRect(0, 0, 16, 16);
  const asset = {
    id: crypto.randomUUID(), name: "distribution-green.png",
    dataUrl: assetCanvas.toDataURL("image/png"), width: 16, height: 16,
    category: "integration"
  };
  assetCanvas.width = 1;
  assetCanvas.height = 1;
  project.assets = [asset];
  const layer = project.layers.find(item => item.type === "assets");
  const plan = planObjectDistribution({
    points: [{ x: 128, y: 64 }], brushSize: 84, density: 12, minSpacing: 8,
    scaleMin: 1, scaleMax: 1, rotationMin: 0, rotationMax: 0, seed: 782,
    mapWidth: project.width, mapHeight: project.height,
    assets: [{ id: asset.id, width: 16, height: 16, probability: 100 }]
  });
  assert(plan.length > 0 && plan.every(item => item.centerX >= 86 && item.centerX <= 170),
    "Amostras do pincel ficaram fora da área coberta.");
  const before = structuredClone(project);
  for (const placement of plan) {
    addObject(project, newObject("image", layer, {
      x: placement.x, y: placement.y, w: placement.w, h: placement.h,
      assetId: asset.id, name: asset.name, rotation: placement.rotation, opacity: placement.opacity
    }), layer.id);
  }
  const history = new DocumentHistory();
  assert(history.record(before, project) && history.getDiagnostics().undoEntries === 1,
    "A distribuição não foi registrada como uma única operação de histórico.");
  const undone = history.undo();
  assert(undone.objects.length === 0 && undone.assets[0].id === project.assets[0].id &&
    undone.assets[0].dataUrl === project.assets[0].dataUrl,
    "Undo não removeu o gesto como uma única operação ou perdeu a referência do asset.");
  const redone = history.redo();
  assert(redone.objects.length === plan.length, "Redo não restaurou todas as instâncias.");
  const checked = validateProject(redone);
  let database = await openDatabase();
  try {
    await saveProject(database, checked);
    database.close();
    database = await openDatabase();
    const stored = await loadProject(database, checked.id);
    assert(stored, "O projeto com instâncias distribuídas não reabriu do IndexedDB.");
    const reopened = validateProject(stored);
    assert(reopened.objects.length === plan.length &&
      reopened.objects.every(object => object.assetId === asset.id) &&
      reopened.assets[0].id === asset.id,
    "A reabertura perdeu instâncias, propriedades ou referências compartilhadas.");
    for (const resolutionScale of [1, 2, 4]) {
      const png = await renderFullMap(reopened, reopened.assets, {
        includeGrid: false, includeLighting: false, resolutionScale, tileSize: 128
      });
      const bitmap = await createImageBitmap(png);
      try {
        assert(bitmap.width === project.width * resolutionScale &&
          bitmap.height === project.height * resolutionScale,
        "A exportação não preservou dimensões e escala do documento.");
        const pixelsCanvas = document.createElement("canvas");
        pixelsCanvas.width = bitmap.width;
        pixelsCanvas.height = bitmap.height;
        const pixelsContext = pixelsCanvas.getContext("2d", { willReadFrequently: true });
        pixelsContext.drawImage(bitmap, 0, 0);
        let greenPixels = 0;
        const pixels = pixelsContext.getImageData(0, 0, bitmap.width, bitmap.height).data;
        for (let index = 0; index < pixels.length; index += 4) {
          if (pixels[index + 1] > 170 && pixels[index + 1] > pixels[index] * 2) greenPixels++;
        }
        assert(greenPixels >= plan.length * 180 * resolutionScale * resolutionScale,
          `A exportação ${resolutionScale}× não incluiu todas as instâncias distribuídas.`);
        pixelsCanvas.width = 1;
        pixelsCanvas.height = 1;
      } finally {
        bitmap.close();
      }
    }
  } finally {
    try { await deleteProject(database, checked.id); }
    finally { database.close(); }
  }
});
await testAsync("prefab persiste sem payload de asset e insere com histórico, espelhamento e PNG", async () => {
  const project = createProject("Prefab persistence integration");
  project.width = 128;
  project.height = 128;
  project.background = { color: "#101010", texture: null };
  project.grid.visible = false;
  const assetCanvas = document.createElement("canvas");
  assetCanvas.width = 8;
  assetCanvas.height = 8;
  const assetContext = assetCanvas.getContext("2d");
  assetContext.fillStyle = "#ff1010";
  assetContext.fillRect(0, 0, 4, 8);
  assetContext.fillStyle = "#1040ff";
  assetContext.fillRect(4, 0, 4, 8);
  const asset = {
    id: crypto.randomUUID(), name: "prefab-two-colors.png",
    dataUrl: assetCanvas.toDataURL("image/png"), width: 8, height: 8
  };
  assetCanvas.width = assetCanvas.height = 1;
  project.assets = [asset];
  const imageLayer = project.layers.find(layer => layer.type === "assets");
  const source = newObject("image", imageLayer, {
    x: 8, y: 8, w: 32, h: 16, assetId: asset.id, name: asset.name
  });
  addObject(project, source, imageLayer.id);
  const prefab = createPrefab({
    name: `Prefab ${crypto.randomUUID()}`, category: "integration",
    objects: [source], layers: project.layers, assets: project.assets
  });
  assert(!JSON.stringify(prefab).includes(asset.dataUrl),
    "O payload do asset foi duplicado no registro do prefab.");
  const before = structuredClone(project);
  const inserted = preparePrefabInsertion(prefab, {
    project, position: { x: 96, y: 64 }, mirrorX: true
  });
  const candidate = { ...project, objects: [...project.objects, ...inserted] };
  validateProject(candidate);
  const history = new DocumentHistory();
  assert(history.record(before, candidate), "A inserção do prefab não foi registrada no histórico.");
  assert(history.undo().objects.length === 1, "Undo não removeu a inserção inteira do prefab.");
  const redone = validateProject(history.redo());
  assert(redone.objects.length === 2 && redone.objects[1].mirrorX,
    "Redo não restaurou a inserção transformada.");

  let database = await openDatabase();
  let storedPrefabId = prefab.id;
  try {
    assert(database.version >= 2 && database.objectStoreNames.contains("prefabs"),
      "A migração não criou o armazenamento local de prefabs.");
    await savePrefab(database, prefab);
    await saveProject(database, redone);
    database.close();
    database = await openDatabase();
    const restoredPrefab = (await listPrefabs(database)).find(item => item.id === storedPrefabId);
    const reopened = validateProject(await loadProject(database, redone.id));
    assert(restoredPrefab?.formatVersion === 1 && restoredPrefab.assetReferences[0].id === asset.id &&
      reopened.objects.length === 2 && reopened.objects[1].assetId === asset.id,
    "Prefab ou projeto não persistiu após abrir nova conexão.");
    const png = await renderFullMap(reopened, reopened.assets, {
      includeGrid: false, includeLighting: false, tileSize: 128
    });
    const bitmap = await createImageBitmap(png);
    try {
      const pixelsCanvas = document.createElement("canvas");
      pixelsCanvas.width = bitmap.width;
      pixelsCanvas.height = bitmap.height;
      const pixelsContext = pixelsCanvas.getContext("2d", { willReadFrequently: true });
      pixelsContext.drawImage(bitmap, 0, 0);
      const mirroredLeft = pixelsContext.getImageData(84, 64, 1, 1).data;
      const mirroredRight = pixelsContext.getImageData(108, 64, 1, 1).data;
      assert(mirroredLeft[2] > mirroredLeft[0] && mirroredRight[0] > mirroredRight[2],
        "O PNG não preservou o espelhamento horizontal do asset inserido.");
      pixelsCanvas.width = pixelsCanvas.height = 1;
    } finally {
      bitmap.close();
    }
  } finally {
    try {
      await deleteProject(database, redone.id);
      await deletePrefab(database, storedPrefabId);
    } finally { database.close(); }
  }
});
await testAsync("bloqueio de luz em lote mantém histórico, IndexedDB e exportação", async () => {
  let project = createProject("Batch light blocking integration");
  project.width = 200;
  project.height = 120;
  project.background = { color: "#35404b", texture: null };
  project.grid.visible = false;
  project.lighting.enabled = true;
  project.lighting.ambient = 0.1;
  const assetCanvas = document.createElement("canvas");
  assetCanvas.width = assetCanvas.height = 8;
  const assetContext = assetCanvas.getContext("2d");
  assetContext.fillStyle = "#d5d5d5";
  assetContext.fillRect(0, 0, 8, 8);
  const asset = {
    id: crypto.randomUUID(), name: "light-blocker.png",
    dataUrl: assetCanvas.toDataURL("image/png"), width: 8, height: 8
  };
  assetCanvas.width = assetCanvas.height = 1;
  project.assets = [asset];
  const imageLayer = project.layers.find(layer => layer.type === "assets");
  const lightLayer = project.layers.find(layer => layer.type === "lighting");
  const blockers = [
    newObject("image", imageLayer, {
      id: "batch-light-blocker-a", x: 88, y: 0, w: 8, h: 120,
      blocksLight: false, occlusionMode: "bounds", assetId: asset.id, name: asset.name
    }),
    newObject("image", imageLayer, {
      id: "batch-light-blocker-b", x: 96, y: 0, w: 8, h: 120,
      blocksLight: false, occlusionMode: "bounds", assetId: asset.id, name: asset.name
    })
  ];
  const stampInstances = [
    newObject("image", imageLayer, {
      id: "batch-light-stamp-enabled", x: 24, y: 12, w: 8, h: 8,
      blocksLight: true, occlusionMode: "bounds", assetId: asset.id, name: asset.name
    }),
    newObject("image", imageLayer, {
      id: "batch-light-stamp-disabled", x: 40, y: 12, w: 8, h: 8,
      blocksLight: false, occlusionMode: "bounds", assetId: asset.id, name: asset.name
    })
  ];
  const light = newObject("light", lightLayer, {
    id: "batch-light-source", x: 20, y: 54, w: 12, h: 12,
    radius: 180, intensity: 1, enabled: true, color: "#fff2b0"
  });
  project.objects = [...blockers, ...stampInstances, light];
  const before = structuredClone(project);
  const selectionIds = [...blockers.map(object => object.id), light.id];
  const result = planLightBlockingSelection(project.objects, selectionIds, project.layers, true);
  assert(result.changedCount === 2 && result.ignoredCount === 1,
    "A operação integrada não informou corretamente objetos alterados e ignorados.");
  assert(result.objects.find(object => object.id === stampInstances[0].id)?.blocksLight === true &&
    result.objects.find(object => object.id === stampInstances[1].id)?.blocksLight === false,
  "A edição em lote alterou instâncias de carimbo fora da seleção.");
  project.objects = result.objects;
  const history = new DocumentHistory();
  assert(history.record(before, project) && history.getDiagnostics().undoEntries === 1,
    "A alteração em lote não criou exatamente uma operação de histórico.");
  const undone = history.undo();
  assert(undone.objects.filter(object => blockers.some(item => item.id === object.id))
    .every(object => object.blocksLight === false),
  "Um undo não restaurou todos os bloqueadores anteriores.");
  project = validateProject(history.redo());
  let database = await openDatabase();
  try {
    await saveProject(database, project);
    database.close();
    database = await openDatabase();
    try {
      const reopened = validateProject(await loadProject(database, project.id));
      const reopenedBlockers = reopened.objects.filter(object => blockers.some(item => item.id === object.id));
      const reopenedStamps = reopened.objects.filter(object => stampInstances.some(item => item.id === object.id));
      assert(reopenedBlockers.length === 2 && reopenedBlockers.every(object =>
        object.blocksLight === true && object.assetId === asset.id) &&
        reopenedStamps.length === 2 &&
        reopenedStamps.find(object => object.id === stampInstances[0].id)?.blocksLight === true &&
        reopenedStamps.find(object => object.id === stampInstances[1].id)?.blocksLight === false &&
        reopened.objects.find(object => object.id === light.id)?.blocksLight === false,
      "A reabertura alterou o bloqueio por instância, as inserções anteriores, o asset compartilhado ou o objeto incompatível.");
      const unblocked = structuredClone(reopened);
      for (const object of unblocked.objects) {
        if (blockers.some(item => item.id === object.id)) object.blocksLight = false;
      }
      const blockedPng = await renderFullMap(reopened, reopened.assets, {
        includeGrid: false, includeLighting: true, tileSize: 128
      });
      const unblockedPng = await renderFullMap(unblocked, unblocked.assets, {
        includeGrid: false, includeLighting: true, tileSize: 128
      });
      const blockedBitmap = await createImageBitmap(blockedPng);
      const unblockedBitmap = await createImageBitmap(unblockedPng);
      try {
        const readSample = bitmap => {
          const sampleCanvas = document.createElement("canvas");
          sampleCanvas.width = bitmap.width;
          sampleCanvas.height = bitmap.height;
          const context = sampleCanvas.getContext("2d", { willReadFrequently: true });
          context.drawImage(bitmap, 0, 0);
          const pixel = [...context.getImageData(150, 60, 1, 1).data];
          sampleCanvas.width = sampleCanvas.height = 1;
          return pixel;
        };
        const blockedPixel = readSample(blockedBitmap);
        const unblockedPixel = readSample(unblockedBitmap);
        const delta = blockedPixel.slice(0, 3).reduce((sum, channel, index) =>
          sum + Math.abs(channel - unblockedPixel[index]), 0);
        assert(blockedBitmap.width === project.width && blockedBitmap.height === project.height &&
          delta > 20,
        `A exportação não refletiu a oclusão persistida no ponto protegido (delta RGB ${delta}).`);
      } finally {
        blockedBitmap.close();
        unblockedBitmap.close();
      }
    } finally {
      await deleteProject(database, project.id);
    }
  } finally {
    database.close();
  }
});
await testAsync("caminho livre rasteriza em tiles persistentes sem perder sua geometria original", async () => {
  const project = createProject("Freehand path raster");
  project.width = 1_100;
  project.height = 300;
  project.background = { color: "#777777", texture: null };
  const layer = project.layers.find(item => item.type === "drawing");
  const path = newObject("path", layer, {
    id: "freehand-raster-test", creationMode: "freehand", pathKind: "road",
    x: 40, y: 100, w: 950, h: 80, pathWidth: 18, edgeStyle: "blended",
    texture: null, color: "#9b7650",
    points: [{ x: 0, y: 0.4 }, { x: 0.35, y: 0.1 }, { x: 0.7, y: 0.8 }, { x: 1, y: 0.5 }]
  });
  const vectorCanvas = document.createElement("canvas");
  vectorCanvas.width = project.width;
  vectorCanvas.height = project.height;
  addObject(project, path, layer.id);
  renderMap(vectorCanvas.getContext("2d"), project, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: project.width, height: project.height,
    grid: false, includeLighting: false, editor: false
  });
  const referenceTiles = [];
  const margin = Math.ceil(pathVisualBleed(path));
  const minX = Math.floor(-margin / PATH_RASTER_TILE_SIZE) * PATH_RASTER_TILE_SIZE;
  const minY = Math.floor(-margin / PATH_RASTER_TILE_SIZE) * PATH_RASTER_TILE_SIZE;
  const maxX = Math.ceil((path.w + margin) / PATH_RASTER_TILE_SIZE) * PATH_RASTER_TILE_SIZE;
  const maxY = Math.ceil((path.h + margin) / PATH_RASTER_TILE_SIZE) * PATH_RASTER_TILE_SIZE;
  for (let y = minY; y < maxY; y += PATH_RASTER_TILE_SIZE) {
    for (let x = minX; x < maxX; x += PATH_RASTER_TILE_SIZE) {
      const tileCanvas = document.createElement("canvas");
      tileCanvas.width = tileCanvas.height = PATH_RASTER_TILE_SIZE;
      const context = tileCanvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Falha ao criar o canvas de referência do caminho livre.");
      try {
        context.translate(-path.x - x, -path.y - y);
        drawPathRasterSource(context, { ...path, rotation: 0, opacity: 1, pathRaster: null },
          project, project.assets, { ...layer, opacity: 1 });
        const pixels = context.getImageData(0, 0, PATH_RASTER_TILE_SIZE, PATH_RASTER_TILE_SIZE).data;
        let visible = false;
        for (let index = 3; index < pixels.length; index += 4) {
          if (pixels[index]) { visible = true; break; }
        }
        if (visible) referenceTiles.push({ x, y, dataUrl: tileCanvas.toDataURL("image/png") });
      } finally {
        tileCanvas.width = 1;
        tileCanvas.height = 1;
      }
    }
  }
  resultsElement.dataset.running = "caminho livre: rasterizando tiles";
  updateResults();
  path.pathRaster = await rasterizeFreehandPath(path, {
    drawPath: drawPathRasterSource, project, assets: [], layer
  });
  assert(path.pathRaster.tileSize === 512 && path.pathRaster.tiles.length > 0 &&
    path.pathRaster.tiles.some(tile => tile.x === 0) &&
    path.pathRaster.tiles.some(tile => tile.x === 512) &&
    path.creationMode === "freehand" && path.points.length === 4,
  "O raster não atravessou a fronteira de tile ou perdeu os metadados vetoriais do traçado.");
  assert(path.pathRaster.tiles.length === referenceTiles.length &&
    path.pathRaster.tiles.every((tile, index) =>
      tile.x === referenceTiles[index].x && tile.y === referenceTiles[index].y &&
      tile.dataUrl === referenceTiles[index].dataUrl),
  "A reutilização do canvas de rasterização alterou os PNGs persistidos do caminho.");
  const reopened = validateProject(JSON.parse(JSON.stringify(project)));
  assert(reopened.objects[0].pathRaster.tiles.length === path.pathRaster.tiles.length,
    "A superfície raster do caminho não passou pela validação da reabertura.");
  resultsElement.dataset.running = "caminho livre: decodificando tiles persistidos";
  updateResults();
  await waitForPathRasterTiles(reopened.objects);
  const rasterCanvas = document.createElement("canvas");
  rasterCanvas.width = project.width;
  rasterCanvas.height = project.height;
  renderMap(rasterCanvas.getContext("2d"), reopened, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: project.width, height: project.height,
    grid: false, includeLighting: false, editor: false
  });
  const vectorPixels = vectorCanvas.getContext("2d").getImageData(0, 0, project.width, project.height).data;
  const rasterPixels = rasterCanvas.getContext("2d").getImageData(0, 0, project.width, project.height).data;
  let differingPixels = 0;
  let maximumChannelDelta = 0;
  const bounds = { left: project.width, top: project.height, right: 0, bottom: 0 };
  for (let index = 0; index < vectorPixels.length; index += 4) {
    const delta = Math.max(...[0, 1, 2, 3].map(channel =>
      Math.abs(vectorPixels[index + channel] - rasterPixels[index + channel])));
    maximumChannelDelta = Math.max(maximumChannelDelta, delta);
    if (delta) {
      differingPixels++;
      const pixel = index / 4;
      const x = pixel % project.width;
      const y = Math.floor(pixel / project.width);
      bounds.left = Math.min(bounds.left, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.right = Math.max(bounds.right, x);
      bounds.bottom = Math.max(bounds.bottom, y);
    }
  }
  const coreDeltas = [[373, 108], [705, 164], [850, 148]].flatMap(([x, y]) => {
    const index = (y * project.width + x) * 4;
    return [0, 1, 2, 3].map(channel =>
      Math.abs(vectorPixels[index + channel] - rasterPixels[index + channel]));
  });
  const maximumCoreDelta = Math.max(...coreDeltas);
  assert(maximumChannelDelta <= 24 &&
    differingPixels <= project.width * project.height * 0.03 &&
    maximumCoreDelta <= 2,
  `O raster persistente divergiu em ${differingPixels} pixels, delta máximo ${maximumChannelDelta}, ` +
  `limites ${bounds.left},${bounds.top}–${bounds.right},${bounds.bottom}, amostras internas ${maximumCoreDelta}.`);
  const history = new DocumentHistory();
  const before = createProject("Freehand history");
  const after = structuredClone(before);
  after.objects.push(structuredClone(reopened.objects[0]));
  const recorded = history.record(before, after);
  const undone = history.undo();
  const redone = history.redo();
  assert(recorded && undone.objects.length === 0 &&
    redone.objects[0].pathRaster === after.objects[0].pathRaster &&
    redone.objects[0].pathRaster.tiles[0].dataUrl === reopened.objects[0].pathRaster.tiles[0].dataUrl,
  "Undo/redo não restaurou os tiles raster imutáveis do caminho.");
  resultsElement.dataset.running = "caminho livre: exportando PNG";
  updateResults();
  const exported = await renderFullMap(reopened, [], {
    includeGrid: false, includeLighting: false, resolutionScale: 2,
    onStage: stage => {
      resultsElement.dataset.running = `exportação de caminho livre: ${stage}`;
      updateResults();
    },
    onProgress: (completed, total) => {
      resultsElement.dataset.running = `exportação de caminho livre: banda ${completed}/${total}`;
      updateResults();
    }
  });
  const bitmap = await createImageBitmap(exported);
  assert(bitmap.width === 2_200 && bitmap.height === 600,
    "A exportação não preservou a resolução do caminho rasterizado.");
  bitmap.close();
  resultsElement.dataset.running = "caminho livre: rasterizando acabamento novamente";
  updateResults();
  const originalRaster = path.pathRaster;
  const repeatedRaster = await rasterizeFreehandPath(path, {
    drawPath: drawPathRasterSource, project, assets: [], layer
  });
  assert(repeatedRaster.tiles.length === originalRaster.tiles.length &&
    repeatedRaster.tiles.every((tile, index) => tile.dataUrl === originalRaster.tiles[index].dataUrl),
  "Parâmetros iguais não produziram os mesmos pixels rasterizados.");
  path.color = "#3b6f9a";
  path.pathRaster = await rasterizeFreehandPath(path, {
    drawPath: drawPathRasterSource, project, assets: [], layer
  });
  assert(path.pathRaster.tiles.some((tile, index) =>
    tile.dataUrl !== originalRaster.tiles[index]?.dataUrl),
  "A alteração do acabamento não produziu novos pixels persistentes.");
  const invalidRaster = structuredClone(project);
  invalidRaster.objects[0].pathRaster.tiles[0].x++;
  let rejectedTile = false;
  try { validateProject(invalidRaster); } catch { rejectedTile = true; }
  assert(rejectedTile, "A validação aceitou tiles de caminho desalinhados.");
  let attemptedExpensiveDraw = false;
  let rejectedComplexity = false;
  try {
    await rasterizeFreehandPath({
      ...path, w: 100_000, h: 5_000,
      points: Array.from({ length: 20_000 }, () => ({ x: 0.5, y: 0.5 }))
    }, {
      drawPath: () => { attemptedExpensiveDraw = true; },
      project, assets: [], layer
    });
  } catch (error) {
    rejectedComplexity = error.message.includes("limite de processamento");
  }
  assert(rejectedComplexity && !attemptedExpensiveDraw,
    "Uma operação de rasterização desproporcional não foi recusada antes de alocar tiles.");
});
test("histórico compartilha payloads imutáveis de assets sem clonar Data URLs", () => {
  const project = createProject();
  const asset = { id: "large-history-payload", name: "large.png", dataUrl: `data:image/png;base64,${"A".repeat(1024 * 1024)}`, width: 1, height: 1 };
  project.assets = [asset];
  const before = { ...structuredClone({ ...project, assets: [] }), assets: project.assets.slice() };
  project.objects.push(newObject("draw", project.layers.find(layer => layer.type === "drawing"), {
    id: "history-draw", points: [{ x: 1, y: 1 }, { x: 2, y: 2 }]
  }));
  const history = new DocumentHistory();
  assert(history.record(before, project), "A edição não foi adicionada ao histórico.");
  const diagnostics = history.getDiagnostics();
  assert(diagnostics.retainedAssetReferences === 2 && diagnostics.uniqueAssetPayloads === 1 &&
    diagnostics.uniqueAssetDataUrlCharacters === asset.dataUrl.length,
  "O histórico reteve cópias redundantes do payload do asset.");
  assert(history.undo()?.assets[0] === asset && history.redo()?.assets[0] === asset,
    "Desfazer/refazer não preservou a referência portátil ao asset.");
});
test("sondagem de dimensões detecta PNG e rejeita pixels excessivos antes de decodificar", () => {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  bytes.set([73, 72, 68, 82], 12);
  new DataView(bytes.buffer).setUint32(16, 8193);
  new DataView(bytes.buffer).setUint32(20, 1);
  const dimensions = probeImageDimensions("image/png", bytes);
  assert(dimensions.width === 8193 && dimensions.height === 1,
    "A leitura do cabeçalho PNG não encontrou as dimensões antes da decodificação.");
});
await testAsync("importação serial fecha imagens e libera canvas temporário em sucesso e erro", async () => {
  setAssetImportDiagnosticsEnabled(true);
  resetAssetImportDiagnostics();
  try {
    const source = document.createElement("canvas");
    source.width = 8;
    source.height = 6;
    const context = source.getContext("2d");
    context.fillStyle = "#d6a772";
    context.fillRect(0, 0, source.width, source.height);
    const jpeg = await new Promise((resolve, reject) => source.toBlob(blob => blob ? resolve(blob) : reject(new Error("JPEG de teste não foi codificado.")), "image/jpeg"));
    const file = new File([jpeg], "small.jpg", { type: "image/jpeg" });
    const asset = await fileToAsset(file, { source: "folder", folderId: "fixture", path: "small.jpg" });
    const failed = new File(["invalid"], "invalid.png", { type: "image/png" });
    let rejected = false;
    try { await fileToAsset(failed, { source: "folder", folderId: "fixture", path: "invalid.png" }); }
    catch { rejected = true; }
    const diagnostics = getAssetImportDiagnostics();
    assert(asset.width === 8 && asset.height === 6 && asset.dataUrl.startsWith("data:image/png;base64,"),
      "A imagem JPEG não foi convertida para o formato portátil esperado.");
    assert(getAssetThumbnail(asset)?.startsWith("data:image/png;base64,"),
      "A miniatura não foi criada e armazenada em cache separadamente do original.");
    assert(rejected && diagnostics.decodeInProgress === 0 && diagnostics.inFlightDecodedImages === 0 &&
      diagnostics.activeTemporaryCanvasBytes === 0 && diagnostics.temporaryCanvasesCreated === diagnostics.temporaryCanvasesReleased,
    "Uma falha deixou imagem decodificada ou canvas temporário retido.");
  } finally {
    setAssetImportDiagnosticsEnabled(false);
  }
});
await testAsync("importação preserva PNG válido com MIME genérico como PNG canônico", async () => {
  const source = document.createElement("canvas");
  source.width = 3;
  source.height = 2;
  source.getContext("2d").fillRect(0, 0, 3, 2);
  const png = await new Promise((resolve, reject) =>
    source.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG de teste não foi codificado.")), "image/png"));
  const file = new File([png], "legacy-mime.png", { type: "application/octet-stream" });
  const asset = await fileToAsset(file);
  const project = createProject("PNG import");
  project.assets.push(asset);
  const reopened = validateProject(JSON.parse(JSON.stringify(project)));
  assert(asset.dataUrl.startsWith("data:image/png;base64,") && asset.width === 3 && asset.height === 2 &&
    reopened.assets[0].id === asset.id && inspectEmbeddedPng(reopened.assets[0].dataUrl).valid,
  "O arquivo PNG reconhecido pela assinatura não foi embutido como PNG portátil válido.");
});
await testAsync("SVG usa fallback de decodificação compatível e rasteriza para PNG portátil", async () => {
  const svg = new File([
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="#d6a772"/></svg>'
  ], "small.svg", { type: "image/svg+xml" });
  setAssetImportDiagnosticsEnabled(true);
  resetAssetImportDiagnostics();
  try {
    const asset = await fileToAsset(svg, { source: "folder", folderId: "fixture", path: "small.svg" });
    const diagnostics = getAssetImportDiagnostics();
    assert(asset.width === 32 && asset.height === 24 &&
      asset.dataUrl.startsWith("data:image/png;base64,") &&
      diagnostics.decodeCompleted === 1 && diagnostics.decodeFailed === 0 &&
      diagnostics.filesRasterized === 1 && diagnostics.activeTemporaryCanvasBytes === 0,
    "O SVG não foi decodificado, rasterizado ou liberado como esperado.");
  } finally {
    setAssetImportDiagnosticsEnabled(false);
  }
});
await testAsync("imagem com cabeçalho raster acima do limite é rejeitada antes do decoder", async () => {
  setAssetImportDiagnosticsEnabled(true);
  resetAssetImportDiagnostics();
  try {
    const bytes = new Uint8Array(24);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
    bytes.set([73, 72, 68, 82], 12);
    new DataView(bytes.buffer).setUint32(16, 8193);
    new DataView(bytes.buffer).setUint32(20, 1);
    let message = "";
    try {
      await fileToAsset(new File([bytes], "oversized.png"), { source: "folder", folderId: "fixture", path: "oversized.png" });
    } catch (error) {
      message = error.message;
    }
    const diagnostics = getAssetImportDiagnostics();
    assert(message.includes("8.193") && message.includes("KiB"),
      "A rejeição não explicou as dimensões e o custo aproximado do asset.");
    assert(diagnostics.decodeStarted === 0 && diagnostics.temporaryCanvasesCreated === 0,
      "O arquivo sabidamente fora do limite foi decodificado antes de ser rejeitado.");
    let svgRejected = false;
    try {
      await fileToAsset(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="8193" height="1"></svg>'], "oversized.svg"),
        { source: "folder", folderId: "fixture", path: "oversized.svg" });
    } catch (error) {
      svgRejected = error.message.includes("8.193");
    }
    assert(svgRejected && getAssetImportDiagnostics().decodeStarted === 0,
      "O SVG acima do limite foi enviado ao decoder em vez de ser rejeitado previamente.");
  } finally {
    setAssetImportDiagnosticsEnabled(false);
  }
});
await testAsync("cache de miniaturas invalida conteúdo substituído e respeita seus limites", async () => {
  const asset = { id: "thumbnail-cache-test", dataUrl: "original" };
  const thumbnail = "data:image/png;base64,AA==";
  assert(setAssetThumbnail(asset, thumbnail) && getAssetThumbnail(asset) === thumbnail,
    "A miniatura válida não foi reutilizada.");
  asset.dataUrl = "replacement";
  assert(getAssetThumbnail(asset) === null, "A miniatura antiga permaneceu válida após substituir o asset.");
  const diagnostics = getAssetThumbnailDiagnostics();
  assert(diagnostics.entries <= diagnostics.maxEntries &&
    diagnostics.dataUrlCharacters <= diagnostics.maxCharacters,
  "O cache de miniaturas excedeu seu limite documentado.");
});
await testAsync("cache de imagens decodificadas informa pixels e libera referências ao limpar", async () => {
  const project = createProject("Image lifecycle");
  project.width = 100;
  project.height = 100;
  const source = document.createElement("canvas");
  source.width = 4;
  source.height = 3;
  source.getContext("2d").fillRect(0, 0, 4, 3);
  const asset = { id: "image-lifecycle", name: "image.png", dataUrl: source.toDataURL("image/png"), width: 4, height: 3 };
  project.assets.push(asset);
  const layer = project.layers.find(item => item.type === "assets");
  addObject(project, newObject("image", layer, { assetId: asset.id, x: 0, y: 0, w: 4, h: 3 }), layer.id);
  const target = document.createElement("canvas");
  target.width = target.height = 100;
  setRendererDiagnosticsEnabled(true);
  clearRendererCache();
  try {
    for (let attempt = 0; attempt < 20; attempt++) {
      renderMap(target.getContext("2d"), project, project.assets, {
        camera: { x: 0, y: 0, zoom: 1 }, width: 100, height: 100, grid: false, editor: false, includeLighting: false
      });
      if (getRendererDiagnostics().cacheEntries.decodedImages) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const loaded = getRendererDiagnostics();
    assert(loaded.cacheEntries.decodedImages === 1 && loaded.cacheEntries.decodedImagePixels === 12 &&
      loaded.cacheEntries.estimatedDecodedImageBytes === 48,
    "O cache não informou a quantidade real estimada de pixels decodificados.");
    clearRendererCache();
    assert(getRendererDiagnostics().cacheEntries.decodedImages === 0,
      "A limpeza do renderer manteve imagens decodificadas referenciadas.");
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
  }
});
await testAsync("cache preserva imagens ainda referenciadas sem ciclos de expulsão e decodificação", async () => {
  const project = createProject("Pinned image cache");
  project.width = 500;
  project.height = 200;
  const layer = project.layers.find(item => item.type === "assets");
  for (let index = 0; index < 3; index++) {
    const asset = {
      id: `pinned-large-${index}`,
      name: `pinned-large-${index}.svg`,
      dataUrl: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="4096" height="4096"><rect width="4096" height="4096" fill="hsl(${index * 90} 60% 50%)"/></svg>`)}`,
      width: 4096,
      height: 4096
    };
    project.assets.push(asset);
    addObject(project, newObject("image", layer, {
      assetId: asset.id, x: index * 120, y: 0, w: 100, h: 100
    }), layer.id);
  }
  const canvas = document.createElement("canvas");
  canvas.width = 500;
  canvas.height = 200;
  const draw = () => renderMap(canvas.getContext("2d"), project, project.assets, {
    camera: { x: 0, y: 0, zoom: 1 }, width: 500, height: 200,
    grid: false, includeLighting: false, editor: false
  });
  clearRendererCache();
  setRendererDiagnosticsEnabled(true);
  resetRendererDiagnostics();
  try {
    draw();
    for (let attempt = 0; attempt < 100; attempt++) {
      if (getRendererDiagnostics().cacheEntries.decodedImages === 3) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const loaded = getRendererDiagnostics();
    assert(loaded.cacheEntries.decodedImages === 3 &&
      loaded.decodedImageCache.overTargetBytes > 0 &&
      loaded.decodedImageCache.pinnedImages === 3 &&
      (loaded.counters.decodedImageCacheEvictions ?? 0) === 0,
    "Imagens necessárias ao mapa foram expulsas para satisfazer o alvo estimado.");
    draw();
    const redrawn = getRendererDiagnostics();
    assert(redrawn.counters.decodedImageCacheMisses === 3 &&
      redrawn.counters.decodedImageCacheEvictions === undefined,
    "Uma nova renderização repetiu decodificações ou expulsões de imagens ainda referenciadas.");
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
    resetRendererDiagnostics();
  }
});
await testAsync("PixiJS renderiza camadas e sprites e sincroniza zoom/pan", async () => {
  const fixtureUrl = new URL("../tests/fixtures/renderer-basic.atlas.json", import.meta.url);
  const response = await fetch(fixtureUrl);
  assert(response.ok, `Fixture de renderização indisponível (${response.status}).`);
  const project = validateProject(await response.json());
  const source = document.createElement("canvas");
  source.width = source.height = 8;
  const sourceContext = source.getContext("2d");
  sourceContext.fillStyle = "#f0d3ae";
  sourceContext.fillRect(0, 0, 8, 8);
  sourceContext.fillStyle = "#583b2a";
  sourceContext.fillRect(2, 2, 4, 4);
  const asset = {
    id: "renderer-equivalence-sprite",
    name: "fixture-sprite.png",
    dataUrl: source.toDataURL("image/png"),
    width: 8,
    height: 8
  };
  const materialSource = document.createElement("canvas");
  materialSource.width = materialSource.height = 8;
  const materialContext = materialSource.getContext("2d");
  materialContext.fillStyle = "#8fc47b";
  materialContext.fillRect(0, 0, 4, 8);
  materialContext.fillStyle = "#c98c5c";
  materialContext.fillRect(4, 0, 4, 4);
  const material = {
    id: "renderer-equivalence-repeatable-material",
    name: "fixture-material.png",
    dataUrl: materialSource.toDataURL("image/png"),
    width: 8,
    height: 8
  };
  project.assets.push(asset, material);
  const assetLayer = project.layers.find(layer => layer.id === "fixture-assets");
  addObject(project, newObject("image", assetLayer, {
    id: "fixture-sprite", assetId: asset.id, x: 335, y: 115, w: 52, h: 64,
    rotation: 23, opacity: 0.75, mirrorX: true, points: []
  }), assetLayer.id);
  const drawingLayer = project.layers.find(layer => layer.id === "fixture-drawing");
  addObject(project, newObject("polygon", drawingLayer, {
    id: "fixture-textured-polygon", x: 45, y: 35, w: 100, h: 75, opacity: 0.8,
    fillAssetId: material.id, textureScale: 0.8, textureRotation: 17,
    textureOffsetX: 3, textureOffsetY: -2,
    points: [{ x: 0.05, y: 0.2 }, { x: 0.8, y: 0 }, { x: 1, y: 0.75 }, { x: 0.25, y: 1 }]
  }), drawingLayer.id);
  const mount = document.createElement("div");
  const interactionCanvas = document.createElement("canvas");
  mount.style.cssText = "position:fixed;left:-10000px;top:0;width:320px;height:200px";
  document.body.append(mount, interactionCanvas);
  let renderer;
  let contextLosses = 0;
  let contextRestorations = 0;
  try {
    const { createPixiRenderer } = await import("./pixi-renderer.js");
    renderer = await createPixiRenderer({
      mount, interactionCanvas,
      onContextLost: () => { contextLosses++; },
      onContextRestored: () => { contextRestorations++; }
    });
    renderer.resize({ width: 320, height: 200, pixelRatio: 1 });
    const options = {
      camera: { x: 11, y: -5, zoom: 1.25 },
      width: 320, height: 200, grid: false, includeLighting: false, editor: true
    };
    renderer.renderViewport({ project, assets: project.assets, options });
    for (let attempt = 0; attempt < 100 && renderer.getDiagnostics().textures !== 2; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    renderer.renderViewport({ project, assets: project.assets, options });
    let diagnostics = renderer.getDiagnostics();
    const sprite = diagnostics.sprites.find(item => item.id === "fixture-sprite");
    assert(diagnostics.layers === 6 && diagnostics.layerOrder.join(",") ===
      "fixture-background,fixture-drawing,fixture-text,fixture-assets,fixture-occlusion,fixture-lighting",
    "As camadas não foram compostas na ordem do modelo.");
    assert(diagnostics.textures === 2 && diagnostics.webGLVersion === 2 &&
      diagnostics.maxTextureSize > 0 && diagnostics.polygonMaterialCount === 1 &&
      renderer.capabilities.supportedMaterials.includes("polygon-imported-texture") &&
      sprite?.width === 52 && sprite?.height === 64 &&
      sprite.alpha === 0.75 && sprite.rotation > 0.4 && sprite.mirrorX,
    "O backend WebGL 2 não carregou texturas e o material poligonal com transformações.");
    const materialFrame = renderer.extractCanvas();
    const materialPixels = materialFrame.getContext("2d", { willReadFrequently: true })
      .getImageData(70, 50, 130, 105).data;
    const materialColors = new Set();
    for (let index = 0; index < materialPixels.length; index += 4) {
      if (materialPixels[index + 3] > 0) {
        materialColors.add(`${materialPixels[index]},${materialPixels[index + 1]},${materialPixels[index + 2]}`);
      }
    }
    assert(materialColors.size > 2,
      "A textura importada não foi repetida/mapeada no material do polígono.");
    options.camera = { x: 27, y: 14, zoom: 1.6 };
    renderer.renderViewport({ project, assets: project.assets, options });
    diagnostics = renderer.getDiagnostics();
    assert(diagnostics.camera.x === 27 && diagnostics.camera.y === 14 &&
      diagnostics.camera.zoom === 1.6 && diagnostics.frames === 3,
    "A câmera PixiJS não sincronizou pan, zoom e quadros sob demanda.");
    const withoutGrid = renderer.extractCanvas();
    project.grid.visible = true;
    project.grid.shape = "hex";
    project.grid.size = 40;
    project.grid.opacity = 1;
    options.grid = true;
    renderer.renderViewport({ project, assets: project.assets, options });
    const withGrid = renderer.extractCanvas();
    const basePixels = withoutGrid.getContext("2d").getImageData(0, 0, 320, 200).data;
    const gridPixels = withGrid.getContext("2d").getImageData(0, 0, 320, 200).data;
    const changedChannels = gridPixels.reduce((count, value, index) =>
      count + Number(value !== basePixels[index]), 0);
    diagnostics = renderer.getDiagnostics();
    assert(changedChannels > 0 && !diagnostics.unsupportedFeatures.includes("non-square-grid"),
      "A grade hexagonal não foi renderizada pelo backend PixiJS integrado.");
    assert(renderer.capabilities.gridShapes.includes("hex") &&
      renderer.capabilities.unsupportedObjects.includes("terrain") &&
      !diagnostics.unsupportedFeatures.includes("lighting") &&
      diagnostics.unsupportedFeatures.includes("polygon-procedural-texture") === false,
    "A declaração de capacidades PixiJS não refletiu os recursos usados pela fixture.");
    const webglCanvas = mount.querySelector("canvas[data-renderer=\"pixi\"]");
    const gl = webglCanvas?.getContext("webgl2");
    const loseContext = gl?.getExtension("WEBGL_lose_context");
    if (loseContext) {
      loseContext.loseContext();
      for (let attempt = 0; attempt < 100 && contextLosses === 0; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert(contextLosses === 1 && renderer.getDiagnostics().contextLost,
        "A perda real do contexto não ativou o estado de contingência.");
      loseContext.restoreContext();
      for (let attempt = 0; attempt < 100 && contextRestorations === 0; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert(contextRestorations === 1 && !renderer.getDiagnostics().contextLost,
        "A restauração real do contexto não foi detectada.");
      renderer.renderViewport({ project, assets: project.assets, options });
    } else {
      webglCanvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
      assert(contextLosses === 1 && renderer.getDiagnostics().contextLost,
        "O fallback não foi notificado da perda simulada do contexto.");
      webglCanvas.dispatchEvent(new Event("webglcontextrestored"));
      assert(contextRestorations === 1 && !renderer.getDiagnostics().contextLost,
        "A recuperação simulada do contexto não foi detectada.");
    }
    const png = await renderer.exportMap({
      project, assets: project.assets,
      options: { includeGrid: false, includeLighting: false, tileSize: 128 }
    });
    const exportedImage = await createImageBitmap(png);
    try {
      assert(png.type === "image/png" && exportedImage.width === project.width &&
        exportedImage.height === project.height,
      "A exportação PixiJS reutilizou dimensões do viewport em vez das dimensões do mapa.");
    } finally {
      exportedImage.close();
    }
  } finally {
    await renderer?.destroy();
    mount.remove();
    interactionCanvas.remove();
  }
});
await testAsync("cache regional preserva pixels e invalida apenas tiles afetados", async () => {
  let project = createProject("Regional tile cache");
  project.id = "regional-tile-cache-test";
  project.width = 900;
  project.height = 600;
  project.background = { color: "#263544", texture: null };
  project.grid.visible = true;
  project.grid.size = 48;
  project.grid.color = "#d8e0e6";
  project.grid.opacity = 0.28;
  const drawing = project.layers.find(layer => layer.type === "drawing");
  addObject(project, newObject("draw", drawing, {
    id: "cache-stroke", x: 70, y: 65, w: 130, h: 55, strokeWidth: 12, color: "#c58b54",
    points: [{ x: 0, y: .5 }, { x: .3, y: .1 }, { x: .7, y: .9 }, { x: 1, y: .5 }]
  }), drawing.id);
  addObject(project, newObject("line", drawing, {
    id: "cache-line", x: 330, y: 105, w: 180, h: 1, strokeWidth: 7, color: "#8aa8bd",
    points: [{ x: 0, y: .5 }, { x: 1, y: .5 }]
  }), drawing.id);
  addObject(project, newObject("polygon", drawing, {
    id: "cache-polygon", x: 470, y: 230, w: 100, h: 95, color: "#75886b",
    points: [{ x: .05, y: .1 }, { x: .9, y: .05 }, { x: .8, y: .95 }, { x: .1, y: .8 }]
  }), drawing.id);
  const render = (mapProject, width = 640, height = 480, camera = { x: 0, y: 0, zoom: 1 }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    renderMap(context, mapProject, mapProject.assets, {
      camera, width, height, grid: true, selectedIds: [], includeLighting: false, editor: true
    });
    return context.getImageData(0, 0, width, height).data;
  };
  const assertReferencePixels = (mapProject, width, height, camera) => {
    setViewportTileCacheEnabled(false);
    const reference = render(mapProject, width, height, camera);
    setViewportTileCacheEnabled(true);
    const optimized = render(mapProject, width, height, camera);
    assert(reference.every((value, index) => value === optimized[index]),
      "A saída Canvas com cache regional divergiu da referência pixel a pixel.");
  };
  const stats = () => getRendererDiagnostics().counters;
  setRendererDiagnosticsEnabled(true);
  setViewportTileCacheEnabled(true);
  clearRendererCache();
  try {
    try {
      for (const tileSize of [128, 256, 512]) {
        setViewportTileCacheTileSize(tileSize);
        assertReferencePixels(project);
        assert(getRendererDiagnostics().viewportTileCache.tileSize === tileSize,
          `O renderer não aplicou o tamanho de tile ${tileSize}.`);
      }
    } finally {
      setViewportTileCacheTileSize(256);
      setViewportTileCacheEnabled(true);
    }
    resetRendererDiagnostics();
    assertReferencePixels(project, 640, 480);
    assert(Number(stats().viewportTilesRecomposed) >= 6,
      "O cache frio não recompôs os tiles visíveis.");
    resetRendererDiagnostics();
    const warm = render(project);
    assert(getRendererDiagnostics().counters.viewportTileCacheHits === 6,
      "O quadro estático aquecido não reutilizou exatamente os seis tiles visíveis.");
    resetRendererDiagnostics();
    const warmedAgain = render(project);
    assert(getRendererDiagnostics().counters.viewportTileCacheHits === 6,
      "O quadro estático aquecido não reutilizou exatamente os seis tiles visíveis.");
    assert(warm.every((value, index) => value === warmedAgain[index]),
      "O cache aquecido alterou a imagem estática.");

    const stroke = project.objects.find(object => object.id === "cache-stroke");
    stroke.color = "#de7467";
    resetRendererDiagnostics();
    assertReferencePixels(project);
    assert(stats().viewportTileCacheMisses === 1 && stats().viewportTileCacheHits === 5,
      "Uma mudança localizada invalidou tiles fora da região alterada.");

    stroke.x = 310;
    resetRendererDiagnostics();
    assertReferencePixels(project);
    assert(stats().viewportTileCacheMisses === 2,
      "Mover um stroke entre tiles não invalidou somente as regiões de origem e destino.");

    stroke.rotation = 27;
    stroke.w = 155;
    stroke.h = 72;
    project.grid.shape = "hex";
    resetRendererDiagnostics();
    assertReferencePixels(project);
    assert(stats().viewportTileCacheMisses === 1,
      "Rotação/escala localizada ou grade hexagonal causou invalidação inadequada.");

    const beforeEdit = structuredClone(project);
    stroke.opacity = .4;
    const history = new DocumentHistory();
    history.record(beforeEdit, project);
    project = history.undo();
    assertReferencePixels(project);
    project = history.redo();
    assertReferencePixels(project);
    project = validateProject(JSON.parse(JSON.stringify(project)));
    assertReferencePixels(project);

    const beforeRemoval = structuredClone(project);
    project.objects = project.objects.filter(object => object.id !== "cache-line");
    const removalHistory = new DocumentHistory();
    removalHistory.record(beforeRemoval, project);
    resetRendererDiagnostics();
    assertReferencePixels(project);
    assert(stats().viewportTileCacheMisses === 2,
      "Remover um objeto não invalidou todos os tiles abrangidos pelo traço.");
    project = removalHistory.undo();
    assertReferencePixels(project);
    project = removalHistory.redo();
    assertReferencePixels(project);

    const drawingLayer = project.layers.find(layer => layer.type === "drawing");
    drawingLayer.visible = false;
    resetRendererDiagnostics();
    assertReferencePixels(project);
    assert(stats().viewportTileCacheMisses === 6,
      "A mudança global de visibilidade de camada não invalidou todos os tiles visíveis.");
    drawingLayer.visible = true;
    const backgroundLayer = project.layers.find(layer => layer.type === "background");
    backgroundLayer.order = drawingLayer.order + 1;
    resetRendererDiagnostics();
    assertReferencePixels(project);
    assert(stats().viewportTileCacheMisses === 6,
      "A mudança global na ordem de composição não invalidou todos os tiles visíveis.");
    backgroundLayer.order = 0;
    project.background.color = "#324556";
    resetRendererDiagnostics();
    assertReferencePixels(project);
    assert(stats().viewportTileCacheMisses === 6,
      "A mudança global do fundo não invalidou todos os tiles visíveis.");

    assertReferencePixels(project, 800, 520);
    assertReferencePixels(project, 640, 480, { x: -128, y: 64, zoom: 1 });
    resetRendererDiagnostics();
    assertReferencePixels(project, 640, 480, { x: -128.5, y: 64, zoom: .75 });
    assert(stats().viewportTileCacheBypasses === 2,
      "Zoom fracionário não usou o caminho de renderização de referência.");

    const source = document.createElement("canvas");
    source.width = source.height = 8;
    const sourceContext = source.getContext("2d");
    sourceContext.fillStyle = "#ea5544";
    sourceContext.fillRect(0, 0, 8, 8);
    const imageAsset = {
      id: "regional-cache-image",
      name: "regional-cache.png",
      dataUrl: source.toDataURL("image/png"),
      width: 8,
      height: 8
    };
    project.assets.push(imageAsset);
    const assetLayer = project.layers.find(layer => layer.type === "assets");
    addObject(project, newObject("image", assetLayer, {
      id: "regional-cache-image-object", assetId: imageAsset.id,
      x: 140, y: 300, w: 64, h: 64
    }), assetLayer.id);
    resetRendererDiagnostics();
    render(project);
    assert(stats().viewportTileCacheBypasses === 1 && !stats().viewportTileCacheMisses,
      "Uma instância de asset usou tiles estáticos ou reaproveitou conteúdo antigo.");

    sourceContext.fillStyle = "#46aa72";
    sourceContext.fillRect(0, 0, 8, 8);
    imageAsset.dataUrl = source.toDataURL("image/png");
    invalidateAssetCache(imageAsset.id, project);
    resetRendererDiagnostics();
    render(project);
    assert(stats().viewportTileCacheBypasses === 1 && !stats().viewportTileCacheHits,
      "A substituição de asset reutilizou um tile em cache.");
    project.assets = [];
    project.objects = project.objects.filter(object => object.id !== "regional-cache-image-object");

    const terrain = newObject("terrain", project.layers.find(layer => layer.type === "background"), {
      id: "cache-terrain-fallback", x: 80, y: 360, w: 120, h: 30, brushSize: 22,
      strokeWidth: 22, texture: "grass", softness: 2,
      points: [{ x: 0, y: .5 }, { x: 1, y: .5 }]
    });
    project.objects.push(terrain);
    resetRendererDiagnostics();
    assertReferencePixels(project);
    assert(stats().viewportTileCacheBypasses === 2,
      "Terreno vetorial não recorreu ao caminho Canvas original.");

    const secondProject = createProject("Second project");
    secondProject.id = "regional-tile-cache-other-project";
    secondProject.width = project.width;
    secondProject.height = 300;
    secondProject.background = { color: "#164522", texture: null };
    assertReferencePixels(secondProject);

    const dynamicProject = createProject("Dynamic cache fallback");
    dynamicProject.id = "regional-tile-cache-dynamic-project";
    dynamicProject.width = 640;
    dynamicProject.height = 480;
    dynamicProject.background = { color: "#263544", texture: null };
    dynamicProject.lighting.enabled = true;
    const wallLayer = dynamicProject.layers.find(layer => layer.type === "occlusion");
    dynamicProject.objects.push(newObject("wall", wallLayer, {
      id: "dynamic-wall", x: 200, y: 100, w: 180, h: 1, thickness: 6,
      points: [{ x: 0, y: .5 }, { x: 1, y: .5 }]
    }));
    resetRendererDiagnostics();
    assertReferencePixels(dynamicProject);
    assert(stats().viewportTileCacheBypasses === 2 && !stats().viewportTilesRecomposed,
      "Iluminação ou oclusão usaram o cache de conteúdo estático.");

    const png = await renderFullMap(secondProject, [], {
      includeGrid: false, includeLighting: false, tileSize: 128
    });
    const bitmap = await createImageBitmap(png);
    try {
      assert(bitmap.width === secondProject.width && bitmap.height === secondProject.height,
        "A exportação PNG deixou de usar as dimensões lógicas do mapa.");
    } finally {
      bitmap.close();
    }
    assert(!stats().viewportTilesRecomposed && stats().viewportTileCacheBypasses > 2,
      "A exportação integral reutilizou tiles dependentes do viewport.");
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
    setViewportTileCacheEnabled(true);
  }
});
await testAsync("cache regional LRU respeita o limite e libera tiles removidos", async () => {
  const project = createProject("Regional tile LRU");
  project.id = "regional-tile-cache-lru-test";
  project.width = 30_000;
  project.height = 512;
  project.background = { color: "#263544", texture: null };
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext("2d");
  setRendererDiagnosticsEnabled(true);
  setViewportTileCacheEnabled(true);
  clearRendererCache();
  try {
    for (let column = 0; column < 110; column++) {
      renderMap(context, project, [], {
        camera: { x: -column * 256, y: 0, zoom: 1 },
        width: 256, height: 256, grid: false, selectedIds: [],
        includeLighting: false, editor: true
      });
    }
    const full = getRendererDiagnostics();
    assert(full.counters.viewportTileCacheEvictions > 0 &&
      full.cacheEntries.viewportTiles <= full.viewportTileCache.maxEntries &&
      full.viewportTileCache.estimatedBytes <= full.viewportTileCache.maxBytes,
    "O cache regional excedeu o limite de entradas ou de memória estimada.");
    clearRendererCache();
    const cleared = getRendererDiagnostics();
    assert(cleared.cacheEntries.viewportTiles === 0 && cleared.viewportTileCache.estimatedBytes === 0,
      "A limpeza do renderer não liberou os recursos dos tiles regionais.");
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
    setViewportTileCacheEnabled(true);
  }
});
await testAsync("exportação PNG decodificada respeita a grade e ignora a câmera", async () => {
  const cases = [
    { shape: "square", size: 32, width: 321, height: 211 },
    { shape: "square", size: 47, width: 287, height: 193, includeGrid: false, camera: { x: -420, y: 165, zoom: 2.4 } },
    { shape: "hex", size: 32, width: 321, height: 211, includeGrid: true, camera: { x: 70, y: -90, zoom: 0.55 } },
    { shape: "hex", size: 47, width: 287, height: 193, includeGrid: false },
    { shape: "hex", size: 39, width: 301, height: 197, includeGrid: true, visible: false }
  ];
  const renderPixels = async (blob, width, height) => {
    const bitmap = await createImageBitmap(blob);
    try {
      assert(bitmap.width === width && bitmap.height === height,
        `Dimensões PNG incorretas: ${bitmap.width}×${bitmap.height}, esperado ${width}×${height}.`);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      return context.getImageData(0, 0, width, height).data;
    } finally {
      bitmap.close();
    }
  };
  const renderReference = (project, grid) => {
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    renderMap(context, project, [], {
      camera: { x: 0, y: 0, zoom: 1 },
      width: project.width,
      height: project.height,
      grid,
      selectedIds: [],
      includeLighting: false,
      editor: false
    });
    return context.getImageData(0, 0, project.width, project.height).data;
  };
  for (const scenario of cases) {
    const project = createProject("Grid export");
    project.width = scenario.width;
    project.height = scenario.height;
    project.background = { color: "#123456", texture: null };
    project.grid.visible = scenario.visible ?? true;
    project.grid.shape = scenario.shape;
    project.grid.size = scenario.size;
    project.grid.color = "#ffffff";
    project.grid.opacity = 0.8;
    const expectedGrid = scenario.includeGrid ?? project.grid.visible;
    const options = { includeLighting: false, tileSize: 128, camera: scenario.camera };
    if (scenario.includeGrid !== undefined) options.includeGrid = scenario.includeGrid;
    const exported = await renderPixels(await renderFullMap(project, [], options), project.width, project.height);
    const effectiveGrid = expectedGrid && project.grid.visible;
    const expected = renderReference(project, effectiveGrid);
    const withoutGrid = renderReference(project, false);
    let gridPixelsChanged = 0;
    let differingPixels = 0;
    let maximumChannelDelta = 0;
    for (let index = 0; index < exported.length; index += 4) {
      let pixelDelta = 0;
      for (let channel = 0; channel < 4; channel++) {
        const delta = Math.abs(exported[index + channel] - expected[index + channel]);
        pixelDelta = Math.max(pixelDelta, delta);
        maximumChannelDelta = Math.max(maximumChannelDelta, delta);
        if (effectiveGrid && expected[index + channel] !== withoutGrid[index + channel]) gridPixelsChanged++;
      }
      if (pixelDelta) differingPixels++;
    }
    if (effectiveGrid) {
      assert(gridPixelsChanged > 0, `A grade ${scenario.shape} não alterou pixels no PNG decodificado.`);
      assert(maximumChannelDelta <= 3 && differingPixels <= project.width * project.height * 0.01,
        `A grade ${scenario.shape} divergiu da referência além da tolerância de rasterização ` +
        `(${differingPixels} pixels, delta máximo ${maximumChannelDelta}).`);
    } else {
      assert(differingPixels === 0, `A grade ${scenario.shape} apareceu apesar de estar desativada.`);
    }
  }
});
await testAsync("exportação PNG em mosaicos preserva largura acima de 8192 px", async () => {
  const project = createProject("Export tile");
  project.width = 8200;
  project.height = 70;
  project.background = { color: "#123456", texture: null };
  project.grid.shape = "square";
  project.grid.size = 32;
  project.grid.color = "#ffffff";
  project.grid.opacity = 1;
  const drawing = project.layers.find(layer => layer.type === "drawing");
  addObject(project, newObject("line", drawing, {
    id: "tile-crossing-line", x: 500, y: 46, w: 40, h: 2, color: "#ff0000", strokeWidth: 6,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  }), drawing.id);
  const blob = await renderFullMap(project, [], { includeLighting: false, includeGrid: true, tileSize: 256 });
  const image = await createImageBitmap(blob);
  assert(image.width === 8200 && image.height === 70, `Dimensões exportadas incorretas: ${image.width}×${image.height}.`);
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  image.close();
  const left = context.getImageData(10, 20, 1, 1).data;
  const seam = context.getImageData(512, 20, 1, 1).data;
  const right = context.getImageData(8190, 20, 1, 1).data;
  const beforeSeam = context.getImageData(511, 20, 1, 1).data;
  const afterSeam = context.getImageData(513, 20, 1, 1).data;
  assert(left[0] === 18 && right[2] === 86 &&
    beforeSeam[0] !== 18 && seam[0] !== 18 && afterSeam[0] === 18,
  "O fundo variou entre tiles ou a grade não atravessou continuamente a fronteira do mosaico.");
  for (const x of [510, 512, 514]) {
    assert(context.getImageData(x, 47, 1, 1).data[0] > 240, `O traço que cruza uma fronteira foi cortado em x=${x}.`);
  }
});
await testAsync("descoberta de assets percorre subpastas aninhadas", async () => {
  const file = name => ({ kind: "file", getFile: async () => ({ name }) });
  const directory = entries => ({ kind: "directory", entries: async function* () { yield* entries; } });
  const root = directory([
    ["root.png", file("root.png")],
    ["casas", directory([
      ["casa.png", file("casa.png")],
      ["elficas", directory([["elfa.png", file("elfa.png")]])]
    ])]
  ]);
  const discovered = [];
  for await (const asset of walkAssetDirectory(root)) discovered.push(asset);
  const paths = discovered.map(item => item.path);
  assert(paths.includes("root.png") && paths.includes("casas/casa.png") && paths.includes("casas/elficas/elfa.png"),
    `A varredura de diretório não preservou todos os caminhos: ${paths.join(", ")}.`);
});
await testAsync("exportação PNG renderiza textos como objetos do mapa", async () => {
  const project = createProject("Text export");
  project.width = 240;
  project.height = 100;
  project.background = { color: "#102030", texture: null };
  const textLayer = project.layers.find(layer => layer.type === "text");
  addObject(project, newObject("text", textLayer, {
    id: "exported-label", x: 20, y: 20, w: 200, h: 50, text: "Saída Norte",
    fontSize: 28, fontFamily: "sans-serif", color: "#ffffff", textAlign: "left",
    textBaseline: "top", bold: true, italic: false, wrap: true, points: []
  }), textLayer.id);
  const blob = await renderFullMap(project, [], { includeLighting: false, includeGrid: false, tileSize: 128 });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = context.getImageData(20, 20, 200, 50).data;
  let bright = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index] > 180 && pixels[index + 1] > 180 && pixels[index + 2] > 180) bright++;
  }
  assert(bright > 10, "O arquivo PNG não contém a anotação renderizada.");
});
await testAsync("cursor da borracha é uma sobreposição temporária ausente do PNG exportado", async () => {
  const project = createProject("Eraser cursor overlay");
  project.width = 100;
  project.height = 80;
  project.background = { color: "#182838", texture: null };
  project.grid.visible = false;
  const render = (editor, brushCursor = null) => {
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    renderMap(context, project, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
      grid: false, includeLighting: false, editor, brushCursor
    });
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const reference = render(false);
  const editor = render(true, { x: 50, y: 40, size: 30, shape: "square", erasing: true });
  assert(editor.some((value, index) => value !== reference[index]),
    "O cursor de borracha não foi renderizado como sobreposição do editor.");
  const bitmap = await createImageBitmap(await renderFullMap(project, [], {
    includeGrid: false, includeLighting: false, tileSize: 128
  }));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const exported = context.getImageData(0, 0, canvas.width, canvas.height).data;
    assert(exported.every((value, index) => value === reference[index]),
      "O cursor temporário foi incluído na imagem exportada.");
  } finally {
    bitmap.close();
  }
});
await testAsync("exportação por tiles preserva texto, assets e bordas nas emendas e limites do mapa", async () => {
  const project = createProject("Tile edge regression");
  project.width = 320;
  project.height = 180;
  project.background = { color: "#17212a", texture: null };
  project.grid.visible = false;
  const drawing = project.layers.find(layer => layer.type === "drawing");
  const textLayer = project.layers.find(layer => layer.type === "text");
  const assetLayer = project.layers.find(layer => layer.type === "assets");
  const path = newObject("path", drawing, {
    id: "seam-path", pathKind: "road", x: 45, y: 52, w: 255, h: 70, pathWidth: 34,
    color: "#a98254", texture: null, edgeStyle: "soft", edgeWidth: 1.7,
    edgeOpacity: 0.6, edgeSoftness: 16,
    points: [{ x: 0, y: 0.5 }, { x: 0.35, y: 0.1 }, { x: 0.7, y: 0.9 }, { x: 1, y: 0.5 }]
  });
  const label = newObject("text", textLayer, {
    id: "seam-long-label", x: 116, y: 12, w: 18, h: 40, rotation: 11,
    text: "FRONTEIRA DO REINO", fontSize: 30, fontFamily: "sans-serif",
    color: "#ffffff", textAlign: "left", textBaseline: "top", wrap: false, points: []
  });
  const source = document.createElement("canvas");
  source.width = source.height = 24;
  const sourceContext = source.getContext("2d");
  sourceContext.fillStyle = "#f0d050";
  sourceContext.beginPath();
  sourceContext.arc(12, 12, 10, 0, Math.PI * 2);
  sourceContext.fill();
  const asset = {
    id: "seam-transparent-asset", name: "seam.png", dataUrl: source.toDataURL("image/png"),
    width: source.width, height: source.height
  };
  project.assets.push(asset);
  const image = newObject("image", assetLayer, {
    id: "seam-rotated-image", assetId: asset.id, x: 112, y: 38, w: 50, h: 58,
    rotation: 34, points: []
  });
  addObject(project, path, drawing.id);
  addObject(project, label, textLayer.id);
  addObject(project, image, assetLayer.id);

  for (const resolutionScale of [1, 2, 4]) {
    const width = project.width * resolutionScale;
    const height = project.height * resolutionScale;
    let referenceData = null;
    for (const tileSize of [128, 512]) {
      const blob = await renderFullMap(project, project.assets, {
        includeGrid: false, includeLighting: false, tileSize, resolutionScale
      });
      const bitmap = await createImageBitmap(blob);
      try {
        const output = document.createElement("canvas");
        output.width = width;
        output.height = height;
        const outputContext = output.getContext("2d", { willReadFrequently: true });
        outputContext.drawImage(bitmap, 0, 0);
        const actual = outputContext.getImageData(0, 0, width, height).data;
        if (referenceData) {
          assert(actual.every((value, index) => value === referenceData[index]),
            `Tile ${tileSize}px em ${resolutionScale}× divergiu pixel a pixel do tile 128px.`);
        } else {
          referenceData = actual.slice();
        }
      } finally {
        bitmap.close();
      }
    }
  }
});
await testAsync("oclusão alfa acompanha a transformação da instância do asset", async () => {
  const project = createProject();
  const source = document.createElement("canvas");
  source.width = source.height = 8;
  const sourceContext = source.getContext("2d");
  sourceContext.fillStyle = "#ffffff";
  sourceContext.fillRect(2, 1, 4, 6);
  const asset = {
    id: "alpha-obstacle-asset", name: "silhouette.png", dataUrl: source.toDataURL("image/png"),
    width: 8, height: 8
  };
  project.assets.push(asset);
  const layer = project.layers.find(item => item.type === "assets");
  addObject(project, newObject("image", layer, {
    id: "alpha-obstacle", assetId: asset.id, x: 10, y: 10, w: 100, h: 100, rotation: 37,
    blocksLight: true, occlusionMode: "alpha"
  }), layer.id);
  const bounds = segments => {
    const points = segments.flatMap(segment => [segment.a, segment.b]);
    return Math.max(...points.map(point => point.x)) - Math.min(...points.map(point => point.x));
  };
  const rectangularWidth = objectBounds(project.objects[0]).w;
  let alphaWidth = bounds(blockingSegments(project));
  for (let attempt = 0; attempt < 30 && alphaWidth >= rectangularWidth - 10; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 10));
    alphaWidth = bounds(blockingSegments(project));
  }
  assert(alphaWidth < rectangularWidth - 10,
    `O contorno derivado não reduziu o retângulo de oclusão (${rectangularWidth} → ${alphaWidth}).`);
});
await testAsync("sincronizar conteúdo de asset invalida contornos alfa e segmentos derivados", async () => {
  const project = createProject();
  const source = document.createElement("canvas");
  source.width = source.height = 8;
  const sourceContext = source.getContext("2d");
  const makeSilhouette = x => {
    sourceContext.clearRect(0, 0, 8, 8);
    sourceContext.fillStyle = "#ffffff";
    sourceContext.fillRect(x, 1, 3, 6);
    return source.toDataURL("image/png");
  };
  const asset = { id: "folder-asset", name: "wall.png", dataUrl: makeSilhouette(1), width: 8, height: 8 };
  const replacement = makeSilhouette(2);
  assert(asset.dataUrl.length === replacement.length, "O teste requer versões do asset com assinaturas de tamanho idênticas.");
  project.assets.push(asset);
  const layer = project.layers.find(item => item.type === "assets");
  addObject(project, newObject("image", layer, {
    id: "folder-obstacle", assetId: asset.id, x: 10, y: 10, w: 100, h: 100, rotation: 0,
    blocksLight: true, occlusionMode: "alpha"
  }), layer.id);
  const minimumX = segments => Math.min(...segments.flatMap(segment => [segment.a.x, segment.b.x]));
  let left = minimumX(blockingSegments(project));
  for (let attempt = 0; attempt < 100 && left < 20; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 20));
    left = minimumX(blockingSegments(project));
  }
  assert(left > 19 && left < 25, `O contorno alfa inicial não foi carregado (x=${left}).`);
  asset.dataUrl = replacement;
  invalidateAssetCache(asset.id, project);
  left = minimumX(blockingSegments(project));
  for (let attempt = 0; attempt < 100 && left < 27; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 20));
    left = minimumX(blockingSegments(project));
  }
  assert(left > 27, `A geometria antiga permaneceu após a substituição do asset (x=${left}).`);
});
test("dia/noite e iluminação local renderizam sem ativar a escuridão ambiente", () => {
  const project = createProject();
  project.width = 100;
  project.height = 100;
  project.background = { color: "#8090a0", texture: null };
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 100;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const render = () => renderMap(context, project, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: 100, height: 100,
    grid: false, includeLighting: false, editor: false
  });
  render();
  const baseline = [...context.getImageData(50, 50, 1, 1).data];
  project.lighting.dayNight.enabled = true;
  project.lighting.dayNight.period = "night";
  render();
  const night = [...context.getImageData(50, 50, 1, 1).data];
  assert(night[0] !== baseline[0] || night[2] !== baseline[2],
    "O ciclo de dia/noite dependeu de ativar a escuridão ambiente existente.");
  project.lighting.dayNight.enabled = false;
  const layer = project.layers.find(item => item.type === "lighting");
  addObject(project, newObject("lightRegion", layer, {
    id: "rendered-light-region", x: 20, y: 20, w: 60, h: 60, color: "#ffd58a",
    intensity: 0.9, darkness: 0, feather: 12, enabled: true,
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]
  }), layer.id);
  render();
  const local = [...context.getImageData(50, 50, 1, 1).data];
  assert(local[0] > baseline[0] && local[1] > baseline[1],
    "A área de iluminação local não alterou a cena com iluminação ambiente desativada.");
  const beyondWallBefore = [...context.getImageData(70, 50, 1, 1).data];
  const wallLayer = project.layers.find(item => item.type === "occlusion");
  addObject(project, newObject("wall", wallLayer, {
    id: "local-light-blocker", x: 60, y: 0, w: 1, h: 100, thickness: 1,
    blocksLight: true, points: [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }]
  }), wallLayer.id);
  render();
  const beyondWallAfter = [...context.getImageData(70, 50, 1, 1).data];
  assert(beyondWallBefore[0] > baseline[0] && Math.abs(beyondWallAfter[0] - baseline[0]) < 4,
    "A máscara da área local não respeitou a parede de oclusão.");
});
test("luz pontual em mapa novo respeita modo global, cor, alcance, intensidade, câmera e paredes", () => {
  const project = createProject("Point light regression");
  project.width = 120;
  project.height = 100;
  project.background = { color: "#404040", texture: null };
  project.grid.visible = false;
  const canvas = document.createElement("canvas");
  canvas.width = project.width;
  canvas.height = project.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const render = (includeLighting, camera = { x: 0, y: 0, zoom: 1 }) => {
    renderMap(context, project, [], {
      camera, width: canvas.width, height: canvas.height,
      grid: false, includeLighting, editor: false
    });
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const pixel = (pixels, x, y) => [...pixels.slice((y * canvas.width + x) * 4, (y * canvas.width + x) * 4 + 3)];
  const baseline = render(false);
  assert(project.lighting.enabled === false, "Um mapa novo alterou inesperadamente a configuração global de iluminação.");
  const layer = project.layers.find(item => item.type === "lighting");
  const light = newObject("light", layer, {
    id: "point-light-regression", x: 40, y: 40, w: 20, h: 20,
    color: "#ff0000", radius: 45, intensity: 0.9, enabled: true
  });
  addObject(project, light, layer.id);
  const disabled = render(false);
  const baselineCenter = pixel(baseline, 50, 50);
  assert(pixel(disabled, 50, 50).every((value, index) => value === baselineCenter[index]),
    "Uma luz com o modo global desativado alterou a iluminação da cena.");
  project.lighting.enabled = true;
  const red = render(true);
  const redCenter = pixel(red, 50, 50);
  const redFar = pixel(red, 110, 80);
  assert(redCenter[0] > redCenter[1] + 20 && redCenter[0] > redFar[0] + 20,
    `A luz vermelha não produziu brilho localizado perceptível (centro ${redCenter}, longe ${redFar}).`);
  light.color = "#0000ff";
  const blue = render(true);
  const blueCenter = pixel(blue, 50, 50);
  assert(blueCenter[2] > blueCenter[0] + 20, "A cor azul não foi preservada pela composição luminosa.");
  light.color = "#ff0000";
  light.radius = 20;
  const shortRange = pixel(render(true), 75, 50)[0];
  light.radius = 45;
  const longRange = pixel(render(true), 75, 50)[0];
  assert(longRange > shortRange + 5, "Alterar o alcance não mudou o brilho na borda da área iluminada.");
  light.intensity = 0.1;
  const lowIntensity = pixel(render(true), 50, 50)[0];
  light.intensity = 0.9;
  const highIntensity = pixel(render(true), 50, 50)[0];
  assert(highIntensity > lowIntensity + 10, "Alterar a intensidade não mudou o brilho central.");
  light.x += 25;
  const moved = render(true);
  assert(pixel(moved, 75, 50)[0] > pixel(moved, 50, 50)[0] + 10,
    "Mover a luz não deslocou o centro do efeito luminoso.");
  light.x -= 25;

  const wallLayer = project.layers.find(item => item.type === "occlusion");
  addObject(project, newObject("wall", wallLayer, {
    id: "point-light-regression-wall", x: 60, y: 0, w: 2, h: 100, thickness: 2,
    blocksLight: true, points: [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }]
  }), wallLayer.id);
  const shadowed = render(true);
  assert(pixel(red, 80, 50)[0] > pixel(shadowed, 80, 50)[0] + 15,
    "A parede não limitou o efeito da luz pontual.");
  const shifted = render(true, { x: 15, y: 10, zoom: 0.6 });
  const shiftedCenter = pixel(shifted, 45, 40);
  assert(shiftedCenter[0] > shiftedCenter[1] + 15,
    "A luz não acompanhou a posição e o zoom da câmera.");
  project.objects = project.objects.filter(object => object.id !== light.id);
  const deleted = render(true);
  assert(pixel(red, 50, 50)[0] > pixel(deleted, 50, 50)[0] + 20,
    "Excluir a luz não removeu seu efeito da composição.");
});
test("projetos antigos completam propriedades ausentes de luz sem ativar modo desligado", () => {
  const project = createProject("Legacy point light");
  const layer = project.layers.find(item => item.type === "lighting");
  project.lighting = null;
  const legacyLight = newObject("light", layer, {
    id: "legacy-light", x: 10, y: 10, w: 20, h: 20
  });
  delete legacyLight.color;
  project.objects.push(legacyLight);
  const restored = validateProject(project);
  const light = restored.objects.find(object => object.id === "legacy-light");
  assert(restored.lighting.enabled === false && restored.lighting.ambient === 0.32 &&
    light.radius === 220 && light.intensity === 0.85 && light.color === "#ffc26c" &&
    light.enabled && light.blocksLight === false,
  "A migração não completou os defaults seguros sem alterar o modo global legado.");
});
await testAsync("exportação PNG por mosaicos preserva a iluminação pontual e a sombra", async () => {
  const project = createProject("Point light PNG export");
  project.width = 260;
  project.height = 160;
  project.background = { color: "#303030", texture: null };
  project.grid.visible = false;
  project.lighting.enabled = true;
  project.lighting.ambient = 0.25;
  const lightLayer = project.layers.find(layer => layer.type === "lighting");
  addObject(project, newObject("light", lightLayer, {
    id: "png-point-light", x: 90, y: 70, w: 20, h: 20,
    color: "#ffb030", radius: 80, intensity: 0.9, enabled: true
  }), lightLayer.id);
  const wallLayer = project.layers.find(layer => layer.type === "occlusion");
  addObject(project, newObject("wall", wallLayer, {
    id: "png-light-wall", x: 128, y: 0, w: 2, h: 160, thickness: 2,
    blocksLight: true, points: [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }]
  }), wallLayer.id);
  const referenceCanvas = document.createElement("canvas");
  referenceCanvas.width = project.width;
  referenceCanvas.height = project.height;
  const referenceContext = referenceCanvas.getContext("2d", { willReadFrequently: true });
  renderMap(referenceContext, project, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: project.width, height: project.height,
    grid: false, includeLighting: true, editor: false
  });
  const expected = referenceContext.getImageData(0, 0, project.width, project.height).data;
  const blob = await renderFullMap(project, [], { includeGrid: false, tileSize: 128 });
  const bitmap = await createImageBitmap(blob);
  try {
    assert(bitmap.width === project.width && bitmap.height === project.height,
      "A exportação PNG com luz alterou as dimensões do mapa.");
    const exportedCanvas = document.createElement("canvas");
    exportedCanvas.width = bitmap.width;
    exportedCanvas.height = bitmap.height;
    const exportedContext = exportedCanvas.getContext("2d", { willReadFrequently: true });
    exportedContext.drawImage(bitmap, 0, 0);
    const actual = exportedContext.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let maximumChannelDifference = 0;
    for (let index = 0; index < expected.length; index++) {
      maximumChannelDifference = Math.max(maximumChannelDifference, Math.abs(actual[index] - expected[index]));
    }
    assert(maximumChannelDifference <= 1,
      `O PNG em mosaicos divergiu do Canvas de referência em até ${maximumChannelDifference} níveis por canal.`);
  } finally {
    bitmap.close();
  }
});
await testAsync("exportação PNG valida os limites configuráveis dos mosaicos", async () => {
  const project = createProject("Tile size bounds");
  project.width = 140;
  project.height = 130;
  project.background = { color: "#203040", texture: null };
  for (const tileSize of [128, 2048]) {
    const blob = await renderFullMap(project, [], {
      includeGrid: false, includeLighting: false, tileSize
    });
    assert(blob.type === "image/png" && blob.size > 0,
      `O mosaico válido de ${tileSize}px não gerou um PNG.`);
  }
  for (const tileSize of [127, 2049]) {
    let rejected = false;
    try {
      await renderFullMap(project, [], {
        includeGrid: false, includeLighting: false, tileSize
      });
    } catch (error) {
      rejected = error instanceof Error && error.message.includes("entre 128 e 2048");
    }
    assert(rejected, `O tamanho inválido ${tileSize}px não foi recusado explicitamente.`);
  }
});
test("tiles derivados de terreno preservam os pixels e evitam repetir os strokes em quadros estáticos", () => {
  clearRendererCache();
  const project = createProject("Terrain composite pixels");
  project.width = 900;
  project.height = 400;
  project.background = { color: "#334455", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  const strokes = [
    { x: 440, y: 80, w: 180, h: 1, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }], brushPreset: "rough-chalk", softness: 3, texture: "stone" },
    { x: 50, y: 200, w: 200, h: 80, points: [{ x: 0, y: 0.5 }, { x: .45, y: .1 }, { x: 1, y: .8 }], brushPreset: "organic", brushMode: "organic", roughness: .5, texture: "grass" },
    { x: 690, y: 150, w: 1, h: 1, points: [{ x: .5, y: .5 }], brushPreset: "scattered", texture: "dirt" }
  ];
  for (const [index, values] of strokes.entries()) {
    addObject(project, newObject("terrain", layer, {
      id: `composite-terrain-${index}`, brushSize: 28, strokeWidth: 28, opacity: .8, seed: index + 17, ...values
    }), layer.id);
  }
  const directCanvas = document.createElement("canvas");
  const cachedCanvas = document.createElement("canvas");
  const assets = [];
  directCanvas.width = cachedCanvas.width = 900;
  directCanvas.height = cachedCanvas.height = 400;
  setRendererDiagnosticsEnabled(true);
  resetRendererDiagnostics();
  renderMap(directCanvas.getContext("2d"), project, assets, {
    camera: { x: 0, y: 0, zoom: 1 }, width: 900, height: 400,
    grid: false, includeLighting: false, editor: false, bypassTerrainTiles: true
  });
  renderMap(cachedCanvas.getContext("2d"), project, assets, {
    camera: { x: 0, y: 0, zoom: 1 }, width: 900, height: 400,
    grid: false, includeLighting: false, editor: false
  });
  renderMap(cachedCanvas.getContext("2d"), project, assets, {
    camera: { x: 0, y: 0, zoom: 1 }, width: 900, height: 400,
    grid: false, includeLighting: false, editor: false
  });
  const direct = directCanvas.getContext("2d").getImageData(0, 0, 900, 400).data;
  const cached = cachedCanvas.getContext("2d").getImageData(0, 0, 900, 400).data;
  let differingChannels = 0;
  let maximumDifference = 0;
  let maximumDifferenceIndex = -1;
  let minX = 900;
  let minY = 400;
  let maxX = -1;
  let maxY = -1;
  for (let index = 0; index < direct.length; index++) {
    const difference = Math.abs(direct[index] - cached[index]);
    if (difference) differingChannels++;
    if (difference) {
      const pixel = Math.floor(index / 4);
      const x = pixel % 900;
      const y = Math.floor(pixel / 900);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    if (difference > maximumDifference) {
      maximumDifference = difference;
      maximumDifferenceIndex = index;
    }
  }
  const diagnostics = getRendererDiagnostics();
  assert(maximumDifference <= 1 && differingChannels < direct.length * 0.001,
    `O terreno rasterizado divergiu do renderer vetorial em ${differingChannels} canais ` +
    `(máx. ${maximumDifference} em x=${Math.floor(maximumDifferenceIndex / 4) % 900}, ` +
    `y=${Math.floor(maximumDifferenceIndex / 4 / 900)}, região ${minX},${minY}-${maxX},${maxY}, ` +
    `pixels ${[...direct.slice(maximumDifferenceIndex - (maximumDifferenceIndex % 4), maximumDifferenceIndex - (maximumDifferenceIndex % 4) + 4)]}/` +
    `${[...cached.slice(maximumDifferenceIndex - (maximumDifferenceIndex % 4), maximumDifferenceIndex - (maximumDifferenceIndex % 4) + 4)]}).`);
  assert(diagnostics.counters.terrainTileRebuilds > 0 &&
    diagnostics.counters.terrainTileHits > 0 &&
    diagnostics.counters.terrainStrokesRasterized === 4 &&
    diagnostics.counters.terrainStrokesDrawnDirect ===
      project.objects.filter(object => object.type === "terrain").length &&
    diagnostics.counters.renderSceneContextsBuilt === 1,
  `A cache não incorporou os strokes uma vez e reutilizou o índice: ` +
    `${JSON.stringify(diagnostics.counters)}.`);
  assert(diagnostics.terrainTileCache.estimatedBytes <= diagnostics.terrainTileCache.maxBytes,
    "A estimativa de memória residente excedeu o orçamento dos tiles de terreno.");
  setRendererDiagnosticsEnabled(false);
  clearRendererCache();
});
test("terreno translúcido com fundo texturizado evita diferenças do cache intermediário", () => {
  clearRendererCache();
  const project = createProject("Terrain opacity fallback");
  project.width = 256;
  project.height = 192;
  project.background = { color: "#334455", texture: "grass" };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  addObject(project, newObject("terrain", layer, {
    id: "terrain-opacity-fallback", x: 24, y: 80, w: 200, h: 1,
    brushSize: 36, strokeWidth: 36, opacity: 0.6, texture: "stone",
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  }), layer.id);
  const directCanvas = document.createElement("canvas");
  const cachedCanvas = document.createElement("canvas");
  directCanvas.width = cachedCanvas.width = project.width;
  directCanvas.height = cachedCanvas.height = project.height;
  setRendererDiagnosticsEnabled(true);
  resetRendererDiagnostics();
  const options = {
    camera: { x: 0, y: 0, zoom: 1 }, width: project.width, height: project.height,
    grid: false, includeLighting: false, editor: false
  };
  renderMap(directCanvas.getContext("2d"), project, [], { ...options, bypassTerrainTiles: true });
  renderMap(cachedCanvas.getContext("2d"), project, [], options);
  const direct = directCanvas.getContext("2d").getImageData(0, 0, project.width, project.height).data;
  const cached = cachedCanvas.getContext("2d").getImageData(0, 0, project.width, project.height).data;
  assert(direct.every((value, index) => value === cached[index]),
    "O terreno semitransparente mudou de aparência em um fundo texturizado.");
  assert(getRendererDiagnostics().counters.terrainTileOpacityBypasses === 1,
    "O renderer não registrou o bypass seguro do cache para esse fundo.");
  setRendererDiagnosticsEnabled(false);
  clearRendererCache();
});
test("tiles de terreno invalidam somente regiões atingidas e reconstroem do modelo", () => {
  clearRendererCache();
  const project = createProject("Terrain tile invalidation");
  project.width = 1600;
  project.height = 512;
  project.background = { color: "#334455", texture: null };
  const layer = project.layers.find(item => item.type === "background");
  const addStroke = (id, x) => {
    const stroke = newObject("terrain", layer, {
      id, x, y: 120, w: 100, h: 1, points: [{ x: 0, y: .5 }, { x: 1, y: .5 }],
      brushSize: 24, strokeWidth: 24, texture: "grass", color: "#d04030"
    });
    addObject(project, stroke, layer.id);
    return stroke;
  };
  const first = addStroke("terrain-local-a", 80);
  addStroke("terrain-local-b", 700);
  const canvas = document.createElement("canvas");
  canvas.width = 1023;
  canvas.height = 400;
  const draw = () => renderMap(canvas.getContext("2d"), project, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
    grid: false, includeLighting: false, editor: false
  });
  setRendererDiagnosticsEnabled(true);
  resetRendererDiagnostics();
  draw();
  const warmed = getRendererDiagnostics();
  assert(warmed.terrainTileCache.size === 2,
    `Esperavam-se dois tiles residentes, foram encontrados ${warmed.terrainTileCache.size}.`);
  first.color = "#30d080";
  invalidateTerrainTiles(project.id, [first]);
  const invalidated = getRendererDiagnostics();
  assert(invalidated.counters.terrainTilesInvalidated === 1 &&
    invalidated.terrainTileCache.size === 1,
  "A alteração de uma pincelada invalidou tiles fora da sua região.");
  draw();
  const rebuilt = getRendererDiagnostics();
  assert(rebuilt.counters.terrainTileRebuilds === 3 &&
    rebuilt.counters.terrainTileHits >= 1 &&
    rebuilt.terrainTileCache.size === 2,
  "O tile alterado não foi reconstruído mantendo a região distante em cache.");
  const pixels = canvas.getContext("2d").getImageData(110, 120, 1, 1).data;
  assert(pixels[1] > pixels[0], "O tile reconstruído não refletiu os dados autoritativos do stroke.");
  setRendererDiagnosticsEnabled(false);
  clearRendererCache();
});
await testAsync("exportação PNG rasteriza a cena novamente em fatores 1× a 4×", async () => {
  const project = createProject("Scaled PNG export");
  project.width = 140;
  project.height = 100;
  project.background = { color: "#203040", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "drawing");
  addObject(project, newObject("line", layer, {
    id: "scaled-png-line", x: 16, y: 48, w: 108, h: 1,
    color: "#ff4020", strokeWidth: 5, points: [{ x: 0, y: .5 }, { x: 1, y: .5 }]
  }), layer.id);
  for (const scale of [1, 2, 3, 4]) {
    const blob = await renderFullMap(project, [], {
      includeGrid: false, includeLighting: false, tileSize: 128, resolutionScale: scale
    });
    const bitmap = await createImageBitmap(blob);
    try {
      assert(bitmap.width === project.width * scale && bitmap.height === project.height * scale,
        `Fator ${scale}× gerou dimensão incorreta: ${bitmap.width}×${bitmap.height}.`);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      const sample = context.getImageData(70 * scale, 50 * scale, 1, 1).data;
      assert(sample[0] > 200 && sample[1] < 100,
        `O traço vetorial não foi rasterizado na resolução ${scale}×.`);
    } finally {
      bitmap.close();
    }
  }
});
await testAsync("cancelar exportação aborta o compressor e não retorna PNG parcial", async () => {
  const project = createProject("Cancelled PNG export");
  project.width = 140;
  project.height = 400;
  const controller = new AbortController();
  let progressCalls = 0;
  let cancelled = false;
  try {
    await renderFullMap(project, [], {
      includeGrid: false, includeLighting: false, tileSize: 128, resolutionScale: 2,
      signal: controller.signal,
      onProgress: () => { progressCalls++; controller.abort(); }
    });
  } catch (error) {
    cancelled = error instanceof DOMException && error.name === "AbortError";
  }
  assert(progressCalls === 1 && cancelled,
    "A interrupção após uma banda não abortou explicitamente a exportação.");
});
await testAsync("pincelada sem pixels não persiste tile de terreno vazio", async () => {
  const project = createProject("Empty terrain tile");
  const layer = project.layers.find(item => item.type === "background");
  const originalSurfaces = project.terrainSurfaces;
  const stroke = newObject("terrain", layer, {
    id: "empty-terrain-stroke", x: 120, y: 120, w: 40, h: 1,
    brushSize: 24, strokeWidth: 24, opacity: 1,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const result = await rasterizeTerrainOperation(project, layer.id, [stroke], {
    assets: [], drawStroke: () => {}
  });
  assert(result.changedTiles === 0 && project.terrainSurfaces === originalSurfaces &&
    project.terrainSurfaces.length === 0,
  "Uma operação sem pixels adicionou ou substituiu uma superfície vazia.");
});
await testAsync("superfície de terreno raster agrupa 100 traços, preserva bordas, histórico e exportação", async () => {
  const project = createProject("Persistent terrain surface");
  project.width = 900;
  project.height = 400;
  project.background = { color: "#334455", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  const strokes = Array.from({ length: 100 }, (_, index) => newObject("terrain", layer, {
    id: `raster-stroke-${index}`,
    x: 440, y: 100, w: 140, h: 1,
    brushSize: 36, strokeWidth: 36, opacity: 0.2, seed: index + 1,
    texture: "grass", brushPreset: "hard-round", softness: 0,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  }));
  const history = new DocumentHistory(10);
  const beforePaint = structuredClone(project);
  await rasterizeTerrainOperation(project, layer.id, strokes, {
    assets: [], drawStroke: drawTerrainStrokeToContext
  });
  assert(project.objects.length === 0 && project.terrainSurfaces.length === 1 &&
    project.terrainSurfaces[0].tiles.length === 2,
  "Cem pinceladas não foram compostas em uma superfície com tiles nos dois lados da emenda.");
  assert(history.record(beforePaint, project), "A operação rasterizada não foi adicionada ao histórico.");
  const paintedSurface = project.terrainSurfaces[0];
  const tileAt = x => paintedSurface.tiles.find(tile => tile.x === x && tile.y === 0);
  assert(tileAt(0) && tileAt(1), "A pintura que cruzou o limite de x=512 não persistiu os dois tiles.");
  await waitForTerrainSurfaceTiles(project);

  const makeCanvas = () => {
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    return canvas;
  };
  const drawSurface = canvas => renderMap(canvas.getContext("2d"), project, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
    grid: false, includeLighting: false, editor: false
  });
  const cachedCanvas = makeCanvas();
  drawSurface(cachedCanvas);
  const cachedPixels = cachedCanvas.getContext("2d").getImageData(0, 0, 900, 400).data;
  clearRendererCache();
  const rebuiltCanvas = makeCanvas();
  drawSurface(rebuiltCanvas);
  await waitForTerrainSurfaceTiles(project);
  drawSurface(rebuiltCanvas);
  const rebuiltPixels = rebuiltCanvas.getContext("2d").getImageData(0, 0, 900, 400).data;
  assert(cachedPixels.every((pixel, index) => pixel === rebuiltPixels[index]),
    "O descarte do cache alterou pixels da superfície persistente.");

  const serialized = JSON.stringify(project);
  const reopened = validateProject(JSON.parse(serialized));
  assert(reopened.objects.length === 0 && reopened.terrainSurfaces[0].tiles.length === 2 &&
    reopened.terrainSurfaces[0].tiles.every(tile => tile.dataUrl.startsWith("data:image/png;base64,")),
  "A superfície persistida não sobreviveu à serialização e reabertura.");
  const png = await renderFullMap(reopened, [], {
    includeGrid: false, includeLighting: false, resolutionScale: 2
  });
  const exported = await createImageBitmap(png);
  assert(exported.width === 1800 && exported.height === 800,
    "A exportação em alta resolução não renderizou a superfície autoritativa.");
  exported.close();

  const beforeErase = {
    ...structuredClone(project),
    terrainSurfaces: project.terrainSurfaces.map(surface => ({
      ...surface, tiles: surface.tiles.slice()
    }))
  };
  const eraser = newObject("terrain", layer, {
    id: "partial-terrain-eraser", x: 480, y: 76, w: 40, h: 48,
    brushSize: 24, strokeWidth: 24, opacity: 0.5, softness: 0,
    texture: "grass", brushPreset: "hard-round",
    points: [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }]
  });
  await rasterizeTerrainOperation(project, layer.id, [eraser], {
    assets: [], erase: true, drawStroke: drawTerrainStrokeToContext
  });
  assert(history.record(beforeErase, project), "O apagamento parcial não foi registrado no histórico.");
  const erasedDataUrl = project.terrainSurfaces[0].tiles.find(tile => tile.x === 0).dataUrl;
  assert(history.undo()?.terrainSurfaces[0].tiles.find(tile => tile.x === 0).dataUrl !== erasedDataUrl &&
    history.redo()?.terrainSurfaces[0].tiles.find(tile => tile.x === 0).dataUrl === erasedDataUrl,
  "Desfazer/refazer não restauraram exatamente o PNG raster da operação.");
  clearRendererCache();
});
await testAsync("mistura inteligente mantém materiais editáveis e atravessa tiles, histórico e exportação", async () => {
  const project = createProject("Terrain material blending");
  const reportStage = stage => {
    resultsElement.dataset.running = `mistura inteligente: ${stage}`;
    updateResults();
  };
  project.width = 900;
  project.height = 300;
  project.background = { color: "#b0a090", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  const makeStroke = (id, texture, color, brushSize, terrainBlend = null) => newObject("terrain", layer, {
    id, x: 400, y: 120, w: 220, h: 1, brushSize, strokeWidth: brushSize, opacity: 1,
    texture, terrainColor: color, brushPreset: "hard-round", softness: 0, seed: 912,
    ...(terrainBlend ? { terrainBlend } : {}),
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const paint = stroke => rasterizeTerrainOperation(project, layer.id, [stroke], {
    assets: [], drawStroke: drawTerrainStrokeToContext
  });
  reportStage("pintura inicial");
  await paint(makeStroke("blend-grass", "grass", "#d02010", 90));
  reportStage("primeira mistura");
  await paint(makeStroke("blend-dirt", "dirt", "#1040d0", 60, { width: 32, intensity: 1 }));
  reportStage("segundo material");
  await paint(makeStroke("blend-stone", "stone", "#30a050", 24));
  const materialSurfaces = () => project.terrainSurfaces.filter(surface => surface.terrainMaterial);
  assert(materialSurfaces().length === 3 &&
    ["grass", "dirt", "stone"].every(material =>
      materialSurfaces().some(surface => surface.terrainMaterial === material)),
  "Dois ou mais materiais foram achatados na mesma superfície raster.");
  const firstDirtId = materialSurfaces().find(surface => surface.terrainMaterial === "dirt").id;
  reportStage("reaplicação de material");
  await paint(makeStroke("blend-dirt-repeat", "dirt", "#1040d0", 60, { width: 32, intensity: 1 }));
  let dirtSurfaces = materialSurfaces().filter(surface => surface.terrainMaterial === "dirt");
  assert(dirtSurfaces.length === 2 && dirtSurfaces.at(-1).id !== firstDirtId,
    "Uma nova pincelada sobre material posterior não preservou a ordem visual.");
  const topDirtId = dirtSurfaces.at(-1).id;
  reportStage("reaplicação do topo");
  await paint(makeStroke("blend-dirt-repeat-top", "dirt", "#1040d0", 60, { width: 32, intensity: 1 }));
  dirtSurfaces = materialSurfaces().filter(surface => surface.terrainMaterial === "dirt");
  assert(dirtSurfaces.length === 2 && dirtSurfaces.at(-1).id === topDirtId,
    "Repintar o material já no topo criou superfícies ou tiles redundantes.");
  const dirt = dirtSurfaces.at(-1);
  assert(dirt.tiles.some(tile => tile.x === 0) && dirt.tiles.some(tile => tile.x === 1),
    "A mistura não persistiu material nos dois lados da fronteira x=512.");

  const readAlpha = async (surface, x, y) => {
    const tile = surface.tiles.find(item => item.x === Math.floor(x / 512) &&
      item.y === Math.floor(y / 512));
    if (!tile) return 0;
    const bitmap = await createImageBitmap(pngBlobFromDataUrl(tile.dataUrl));
    reportStage(`tile ${tile.x},${tile.y} decodificado`);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, x % 512, y % 512, 1, 1, 0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    } finally {
      bitmap.close();
    }
  };
  reportStage("leitura de tiles");
  const edgeAlpha = await readAlpha(dirt, 510, 93);
  const innerAlpha = await readAlpha(dirt, 510, 110);
  assert(edgeAlpha < innerAlpha && innerAlpha > 180,
    `A borda não formou um gradiente alfa controlável (${edgeAlpha} → ${innerAlpha}).`);

  reportStage("validar e reabrir");
  const serialized = validateProject(JSON.parse(JSON.stringify(project)));
  assert(serialized.terrainSurfaces.filter(surface => surface.terrainMaterial).length === 4 &&
    new Set(serialized.terrainSurfaces.map(surface => surface.terrainMaterial).filter(Boolean)).size === 3,
    "A validação/reabertura perdeu a identidade dos materiais.");
  await waitForTerrainSurfaceTiles(serialized);
  const reference = document.createElement("canvas");
  reference.width = project.width;
  reference.height = project.height;
  const referenceContext = reference.getContext("2d", { willReadFrequently: true });
  reportStage("renderização de referência");
  renderMap(referenceContext, serialized, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: reference.width, height: reference.height,
    grid: false, includeLighting: false, editor: false, bypassTerrainTiles: true
  });
  const edgePixel = referenceContext.getImageData(510, 93, 1, 1).data;
  assert(edgePixel[0] > edgePixel[2],
    "A borda misturada não deixou transparecer o terreno inferior sob o material superior.");
  for (const scale of [1, 2, 3, 4]) {
    const reportExportStage = stage => reportStage(`${scale}×: ${stage}`);
    const png = await renderFullMap(serialized, [], {
      includeGrid: false, includeLighting: false, tileSize: 2048, resolutionScale: scale,
      onStage: reportExportStage
    });
    const bitmap = await createImageBitmap(png);
    try {
      assert(bitmap.width === project.width * scale && bitmap.height === project.height * scale,
        `A mistura não foi exportada na resolução ${scale}× escolhida.`);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      const seamPixel = context.getImageData(511 * scale, 110 * scale, 1, 1).data;
      assert(seamPixel[3] === 255,
        `A exportação em ${scale}× deixou uma falha na fronteira do tile.`);
      const viewport = document.createElement("canvas");
      viewport.width = bitmap.width;
      viewport.height = bitmap.height;
      renderMap(viewport.getContext("2d"), serialized, [], {
        camera: { x: 0, y: 0, zoom: scale }, width: viewport.width, height: viewport.height,
        grid: false, includeLighting: false, editor: false, bypassTerrainTiles: true
      });
      const referencePixel = viewport.getContext("2d").getImageData(511 * scale, 110 * scale, 1, 1).data;
      assert([...seamPixel].every((channel, index) =>
        Math.abs(channel - referencePixel[index]) <= 1),
      `A exportação em ${scale}× divergiu do terreno autoritativo na fronteira do tile.`);
      viewport.width = viewport.height = 1;
    } finally {
      bitmap.close();
    }
  }

  const beforeErase = structuredClone(project);
  const history = new DocumentHistory(10);
  const eraser = newObject("terrain", layer, {
    id: "blend-eraser", x: 480, y: 90, w: 60, h: 60,
    brushSize: 54, strokeWidth: 54, opacity: 1, softness: 0,
    points: [{ x: 0.5, y: 0.5 }, { x: 0.5001, y: 0.5 }]
  });
  reportStage("apagamento e histórico");
  await rasterizeTerrainOperation(project, layer.id, [eraser], {
    assets: [], erase: true, drawStroke: drawTerrainStrokeToContext
  });
  assert(history.record(beforeErase, project), "O apagador não registrou a mistura como uma ação única.");
  for (const material of ["grass", "dirt", "stone"]) {
    const surfaces = materialSurfaces().filter(item => item.terrainMaterial === material);
    for (const surface of surfaces) {
      assert(await readAlpha(surface, 510, 120) === 0,
        `O apagador raster deixou pixels do material ${material} na área apagada.`);
    }
  }
  const erasedState = JSON.stringify(project.terrainSurfaces.map(surface => surface.tiles));
  const undoSnapshot = history.undo();
  const redoSnapshot = history.redo();
  assert(JSON.stringify(undoSnapshot.terrainSurfaces.map(surface => surface.tiles)) ===
    JSON.stringify(beforeErase.terrainSurfaces.map(surface => surface.tiles)) &&
    undoSnapshot.terrainSurfaces[0].tiles[0] === beforeErase.terrainSurfaces[0].tiles[0] &&
    JSON.stringify(redoSnapshot.terrainSurfaces.map(surface => surface.tiles)) === erasedState,
  "Desfazer/refazer não restauraram os PNGs anteriores e posteriores à mistura.");
  const beforeNoOp = {
    ...structuredClone(project),
    terrainSurfaces: project.terrainSurfaces.map(surface => ({
      ...surface, tiles: surface.tiles.slice()
    }))
  };
  const surfaceReference = project.terrainSurfaces;
  const noOpEraser = newObject("terrain", layer, {
    id: "blend-no-op-eraser", x: 780, y: 220, w: 1, h: 1,
    brushSize: 20, strokeWidth: 20, opacity: 1, softness: 0,
    points: [{ x: 0.5, y: 0.5 }, { x: 0.5001, y: 0.5 }]
  });
  const noOpResult = await rasterizeTerrainOperation(project, layer.id, [noOpEraser], {
    assets: [], erase: true, drawStroke: drawTerrainStrokeToContext
  });
  assert(noOpResult.changedTiles === 0 && project.terrainSurfaces === surfaceReference &&
    !new DocumentHistory(10).record(beforeNoOp, project),
  "Um gesto de apagador sem pixels atingidos criou uma alteração ou ação de histórico.");
  clearRendererCache();
});
await testAsync("prévia do apagador de terreno coincide com o raster definitivo", async () => {
  const project = createProject("Terrain eraser preview");
  project.width = 192;
  project.height = 128;
  project.background = { color: "#667788", texture: null };
  const layer = project.layers.find(item => item.type === "background");
  const terrain = newObject("terrain", layer, {
    x: 16, y: 64, w: 160, h: 1, brushSize: 44, strokeWidth: 44, opacity: 1,
    texture: "grass", points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  await rasterizeTerrainOperation(project, layer.id, [terrain], {
    assets: [], drawStroke: drawTerrainStrokeToContext
  });
  const points = [{ x: 78, y: 64 }, { x: 114, y: 64 }];
  const erased = structuredClone(project);
  const eraser = newObject("terrain", layer, {
    x: points[0].x, y: points[0].y, w: points[1].x - points[0].x, h: 1,
    brushSize: 28, strokeWidth: 28, opacity: 1, softness: 0, brushShape: "circle",
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }]
  });
  await rasterizeTerrainOperation(erased, layer.id, [eraser], {
    assets: [], erase: true, drawStroke: drawTerrainStrokeToContext
  });
  const render = (target, preview = null) => {
    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;
    renderMap(canvas.getContext("2d"), target, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: target.width, height: target.height,
      grid: false, includeLighting: false, editor: false, terrainErasePreview: preview
    });
    const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    canvas.width = canvas.height = 1;
    return pixels;
  };
  const previewPixels = render(project, {
    layerId: layer.id, points, size: 28, shape: "circle", opacity: 1, softness: 0
  });
  const finalPixels = render(erased);
  let maximumDifference = 0;
  for (let index = 0; index < finalPixels.length; index++) {
    maximumDifference = Math.max(maximumDifference, Math.abs(previewPixels[index] - finalPixels[index]));
  }
  assert(maximumDifference <= 1,
    `A prévia divergiu do raster definitivo em até ${maximumDifference} níveis de canal.`);
});
test("mistura preserva os detalhes RGB do material fora da transição de alfa", () => {
  const project = createProject("Terrain blend detail preservation");
  project.width = 420;
  project.height = 260;
  const layer = project.layers.find(item => item.type === "background");
  const makeStroke = terrainBlend => newObject("terrain", layer, {
    id: "blend-detail-stroke", x: 30, y: 130, w: 360, h: 1,
    brushSize: 70, strokeWidth: 70, texture: "grass", seed: 912,
    brushPreset: "hard-round", terrainColor: "#62764e",
    ...(terrainBlend ? { terrainBlend } : {}),
    points: [{ x: 0, y: 0.5 }, { x: 0.5, y: 0.38 }, { x: 1, y: 0.5 }]
  });
  const renderStroke = stroke => {
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    drawTerrainStrokeToContext(context, stroke, project, [], layer);
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const normal = renderStroke(makeStroke(null));
  const blended = renderStroke(makeStroke({ width: 24, intensity: 0.8 }));
  let fullyOpaque = 0;
  let colorMismatches = 0;
  let partiallyTransparent = 0;
  for (let index = 0; index < normal.length; index += 4) {
    if (normal[index + 3] === 255 && blended[index + 3] === 255) {
      fullyOpaque++;
      if (normal[index] !== blended[index] || normal[index + 1] !== blended[index + 1] ||
          normal[index + 2] !== blended[index + 2]) colorMismatches++;
    }
    if (blended[index + 3] > 0 && blended[index + 3] < 255) partiallyTransparent++;
  }
  assert(fullyOpaque > 1000 && colorMismatches <= fullyOpaque * 0.01 &&
    partiallyTransparent > 1000,
  `A mistura degradou o material ou não criou uma transição alfa localizada (${colorMismatches}/${fullyOpaque}, ${partiallyTransparent}).`);
});
await testAsync("largura e intensidade da mistura alteram a transição de forma determinística", async () => {
  const alphaFor = async (width, intensity) => {
    const project = createProject("Blend controls");
    project.width = 300;
    project.height = 220;
    const layer = project.layers.find(item => item.type === "background");
    const stroke = newObject("terrain", layer, {
      id: "blend-control-stroke", x: 60, y: 100, w: 180, h: 1,
      brushSize: 60, strokeWidth: 60, opacity: 1, softness: 0, seed: 212,
      texture: "sand", terrainColor: "#e0c080", brushPreset: "hard-round",
      terrainBlend: { width, intensity },
      points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
    });
    await rasterizeTerrainOperation(project, layer.id, [stroke], {
      assets: [], drawStroke: drawTerrainStrokeToContext
    });
    const surface = project.terrainSurfaces[0];
    const bitmap = await createImageBitmap(pngBlobFromDataUrl(surface.tiles[0].dataUrl));
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 150, 126, 1, 1, 0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    } finally {
      bitmap.close();
    }
  };
  const unblended = await alphaFor(48, 0);
  const narrow = await alphaFor(16, 1);
  const wide = await alphaFor(48, 1);
  assert(unblended > narrow && narrow > wide,
    `Os controles não alteraram a borda na direção esperada (${unblended}, ${narrow}, ${wide}).`);
  assert((await alphaFor(32, 0.8)) === (await alphaFor(32, 0.8)),
    "A mesma mistura e seed não produziram pixels determinísticos.");
  const previewProject = createProject("Blend brush preview");
  previewProject.width = 300;
  previewProject.height = 220;
  previewProject.background = { color: "#203040", texture: null };
  previewProject.grid.visible = false;
  const previewLayer = previewProject.layers.find(item => item.type === "background");
  const previewStroke = newObject("terrain", previewLayer, {
    id: "blend-preview", x: 60, y: 100, w: 180, h: 1,
    brushSize: 60, strokeWidth: 60, opacity: 1, softness: 0, seed: 212,
    texture: "sand", terrainColor: "#e0c080", brushPreset: "hard-round",
    terrainBlend: { width: 32, intensity: 1 },
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const previewCanvas = document.createElement("canvas");
  previewCanvas.width = previewProject.width;
  previewCanvas.height = previewProject.height;
  const previewContext = previewCanvas.getContext("2d", { willReadFrequently: true });
  renderMap(previewContext, previewProject, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: previewCanvas.width, height: previewCanvas.height,
    grid: false, includeLighting: false, editor: true, preview: previewStroke
  });
  const previewEdge = previewContext.getImageData(150, 126, 1, 1).data;
  const previewCenter = previewContext.getImageData(150, 100, 1, 1).data;
  assert(previewEdge[0] > 0x20 && previewEdge[0] < previewCenter[0] && previewCenter[0] > 0xc0,
    "A prévia do gesto não mostrou a mesma transição alfa que a pintura confirmada.");
});
await testAsync("prévia de mistura compartilha a composição de iluminação do resultado definitivo", async () => {
  const project = createProject("Lit terrain blend preview");
  project.width = 300;
  project.height = 220;
  project.background = { color: "#203040", texture: null };
  project.grid.visible = false;
  project.lighting.enabled = true;
  project.lighting.dayNight.enabled = true;
  project.lighting.dayNight.period = "night";
  const layer = project.layers.find(item => item.type === "background");
  const stroke = newObject("terrain", layer, {
    id: "lit-blend-preview", x: 60, y: 100, w: 180, h: 1,
    brushSize: 60, strokeWidth: 60, opacity: 1, softness: 0, seed: 212,
    texture: "sand", terrainColor: "#e0c080", brushPreset: "hard-round",
    terrainBlend: { width: 32, intensity: 1 },
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const renderCenter = preview => {
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    renderMap(context, project, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
      grid: false, includeLighting: true, editor: false, preview
    });
    const pixel = [...context.getImageData(150, 100, 1, 1).data];
    canvas.width = canvas.height = 1;
    return pixel;
  };
  const preview = renderCenter(stroke);
  await rasterizeTerrainOperation(project, layer.id, [stroke], {
    assets: [], drawStroke: drawTerrainStrokeToContext
  });
  await waitForTerrainSurfaceTiles(project);
  clearRendererCache();
  const final = renderCenter(null);
  const maximumDifference = Math.max(...final.map((value, index) => Math.abs(value - preview[index])));
  assert(maximumDifference <= 4,
    `A prévia iluminada divergiu do raster definitivo em ${maximumDifference} níveis de canal ` +
    `(${preview.join(",")} vs ${final.join(",")}).`);
  const png = await renderFullMap(project, [], {
    includeGrid: false, includeLighting: true, tileSize: 128, resolutionScale: 1
  });
  const bitmap = await createImageBitmap(png);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const exported = [...context.getImageData(150, 100, 1, 1).data];
    const exportDifference = Math.max(...exported.map((value, index) => Math.abs(value - final[index])));
    assert(exportDifference <= 1,
      `A exportação PNG divergiu do raster final em ${exportDifference} níveis de canal.`);
    bitmap.close();
    canvas.width = canvas.height = 1;
  } catch (error) {
    bitmap.close();
    throw error;
  }
});
await testAsync("mistura respeita bordas do mapa e falhas/limites deixam o projeto intacto", async () => {
  const project = createProject("Blend at document edge");
  project.width = 180;
  project.height = 140;
  project.background = { color: "#203040", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  const edgeStroke = newObject("terrain", layer, {
    id: "blend-map-edge", x: -24, y: 58, w: 70, h: 1,
    brushSize: 44, strokeWidth: 44, opacity: 1, softness: 0,
    texture: "sand", terrainColor: "#e03020", brushPreset: "hard-round", seed: 56,
    terrainBlend: { width: 28, intensity: 0.9 },
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  await rasterizeTerrainOperation(project, layer.id, [edgeStroke], {
    assets: [], drawStroke: drawTerrainStrokeToContext
  });
  const reopened = validateProject(JSON.parse(JSON.stringify(project)));
  await waitForTerrainSurfaceTiles(reopened);
  const png = await renderFullMap(reopened, [], {
    includeGrid: false, includeLighting: false, tileSize: 128, resolutionScale: 1
  });
  const bitmap = await createImageBitmap(png);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const edgePixel = context.getImageData(0, 60, 1, 1).data;
    assert(bitmap.width === project.width && bitmap.height === project.height &&
      edgePixel[0] > edgePixel[2],
    "A mistura próxima à borda documental foi cortada ou alterou as dimensões do mapa.");
  } finally {
    bitmap.close();
  }

  const broken = createProject("Broken terrain tile");
  const brokenLayer = broken.layers.find(item => item.type === "background");
  broken.terrainSurfaces = [{
    id: "broken-terrain-surface", layerId: brokenLayer.id, beforeObjectId: null,
    terrainMaterial: "grass", tiles: [{ x: 0, y: 0, dataUrl: "data:image/png;base64,not-valid" }]
  }];
  const brokenSurfaces = broken.terrainSurfaces;
  const brokenTile = broken.terrainSurfaces[0].tiles[0];
  let decodeFailed = false;
  try {
    await rasterizeTerrainOperation(broken, brokenLayer.id, [{ ...edgeStroke, texture: "grass" }], {
      assets: [], drawStroke: drawTerrainStrokeToContext
    });
  } catch (error) {
    decodeFailed = error instanceof Error && error.message.includes("Não foi possível restaurar");
  }
  assert(decodeFailed && broken.terrainSurfaces === brokenSurfaces &&
    broken.terrainSurfaces[0].tiles[0] === brokenTile,
  "Falha de leitura de tile não foi explícita/atômica ou deixou o projeto parcialmente alterado.");

  const limited = createProject("Terrain tile-count limit");
  const limitedLayer = limited.layers.find(item => item.type === "background");
  const existingTiles = [];
  for (let y = -100; y < 100; y++) {
    for (let x = -100; x < 100; x++) {
      if (x === 0 && y === 0) continue;
      existingTiles.push({ x, y, dataUrl: "data:image/png;base64,AAAA" });
    }
  }
  existingTiles.push({ x: 100, y: 0, dataUrl: "data:image/png;base64,AAAA" });
  assert(existingTiles.length === 40_000, "A fixture não atingiu o limite local de tiles.");
  limited.terrainSurfaces = [{
    id: "terrain-at-tile-limit", layerId: limitedLayer.id, beforeObjectId: null,
    terrainMaterial: "grass", tiles: existingTiles
  }];
  const limitedSurfaces = limited.terrainSurfaces;
  const limitStroke = newObject("terrain", limitedLayer, {
    id: "terrain-limit-stroke", x: 100, y: 100, w: 1, h: 1, brushSize: 20,
    texture: "grass", terrainColor: "#304050", points: [{ x: 0.5, y: 0.5 }]
  });
  let limitRejected = false;
  try {
    await rasterizeTerrainOperation(limited, limitedLayer.id, [limitStroke], {
      assets: [], drawStroke: drawTerrainStrokeToContext
    });
  } catch (error) {
    limitRejected = error instanceof Error && error.message.includes("excederia os limites");
  }
  assert(limitRejected && limited.terrainSurfaces === limitedSurfaces &&
    limited.terrainSurfaces[0].tiles.length === 40_000,
  "A operação além do limite não foi recusada antes de modificar a superfície existente.");

  const unwritable = createProject("Terrain tile encoding failure");
  const unwritableLayer = unwritable.layers.find(item => item.type === "background");
  const originalToDataUrl = HTMLCanvasElement.prototype.toDataURL;
  let writeFailed = false;
  try {
    HTMLCanvasElement.prototype.toDataURL = () => { throw new Error("Falha sintética de codificação."); };
    await rasterizeTerrainOperation(unwritable, unwritableLayer.id, [{
      ...limitStroke, layerId: unwritableLayer.id
    }], {
      assets: [], drawStroke: drawTerrainStrokeToContext
    });
  } catch (error) {
    writeFailed = error instanceof Error && error.message.includes("Falha ao codificar um tile persistente");
  } finally {
    HTMLCanvasElement.prototype.toDataURL = originalToDataUrl;
  }
  assert(writeFailed && unwritable.terrainSurfaces.length === 0,
    "Falha de codificação PNG foi ocultada ou deixou uma superfície parcialmente gravada.");
});
await testAsync("apagador quadrado raster apaga os cantos sem afetar o conteúdo fora do quadrado", async () => {
  const makeProject = async shape => {
    const project = createProject(`Raster ${shape} eraser`);
    project.width = 300;
    project.height = 240;
    const layer = project.layers.find(item => item.type === "background");
    const paint = newObject("terrain", layer, {
      id: `paint-${shape}`, x: 90, y: 140, w: 110, h: 1,
      brushSize: 70, strokeWidth: 70, opacity: 1, softness: 0,
      texture: "grass", terrainColor: "#d04030", brushPreset: "hard-round",
      points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
    });
    resultsElement.dataset.running = `apagador ${shape}: rasterizando a pintura`;
    updateResults();
    await rasterizeTerrainOperation(project, layer.id, [paint], {
      assets: [], drawStroke: drawTerrainStrokeToContext
    });
    const erase = newObject("terrain", layer, {
      id: `erase-${shape}`, x: 140, y: 140, w: 1, h: 1,
      brushSize: 20, strokeWidth: 20, brushShape: shape, opacity: 1, softness: 0,
      points: [{ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }]
    });
    resultsElement.dataset.running = `apagador ${shape}: rasterizando o apagamento`;
    updateResults();
    await rasterizeTerrainOperation(project, layer.id, [erase], {
      assets: [], erase: true, drawStroke: drawTerrainStrokeToContext
    });
    const tile = project.terrainSurfaces[0].tiles.find(item => item.x === 0 && item.y === 0);
    const encoded = atob(tile.dataUrl.slice("data:image/png;base64,".length));
    const bytes = Uint8Array.from(encoded, character => character.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 512;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      return {
        cornerAlpha: context.getImageData(148, 148, 1, 1).data[3],
        outsideAlpha: context.getImageData(154, 154, 1, 1).data[3]
      };
    } finally {
      bitmap.close();
    }
  };
  const square = await makeProject("square");
  const circle = await makeProject("circle");
  assert(square.cornerAlpha === 0 && square.outsideAlpha > 0 &&
    circle.cornerAlpha > 0 && circle.outsideAlpha > 0,
  "O apagamento não distinguiu a área quadrada da circular ou removeu fora do tamanho configurado.");
});
await testAsync("borracha vetorial remove o gesto em camadas visíveis e preserva pixels, histórico e PNG", async () => {
  const project = createProject("Multi-layer vector eraser");
  project.width = 220;
  project.height = 180;
  project.background = { color: "#e0d0c0", texture: null };
  project.grid.visible = false;
  const firstLayer = project.layers.find(layer => layer.type === "drawing");
  const secondLayer = {
    ...firstLayer, id: "second-drawing-layer", name: "Desenho superior", order: 6
  };
  project.layers.push(secondLayer);
  const stroke = (id, layer, y, color, rotation = 0) => newObject("draw", layer, {
    id, x: 30, y, w: 140, h: 1, rotation, color, strokeWidth: 12,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  project.objects.push(
    stroke("lower-stroke", firstLayer, 80, "#d04030"),
    stroke("upper-stroke", secondLayer, 120, "#2050d0")
  );
  const before = structuredClone(project);
  const history = new DocumentHistory(10);
  for (const y of [80.5, 120.5]) {
    for (let x = 82; x <= 118; x += 6) {
      eraseVectorStrokesAt(project, { x, y }, {
        size: 24, shape: "circle", layerId: firstLayer.id
      });
    }
  }
  assert(project.objects.length === 4 &&
    project.objects.filter(object => object.layerId === firstLayer.id).length === 2 &&
    project.objects.filter(object => object.layerId === secondLayer.id).length === 2,
  "O gesto restringido à camada ativa deixou a outra camada sem cortes ou removeu os trechos externos.");
  assert(history.record(before, project), "A operação da borracha não foi registrada no histórico.");
  const undone = history.undo();
  assert(undone?.objects.length === 2 && history.redo()?.objects.length === 4,
    "Desfazer/refazer não restauraram os traços e fragmentos.");
  const reopened = validateProject(JSON.parse(JSON.stringify(project)));
  const canvas = document.createElement("canvas");
  canvas.width = reopened.width;
  canvas.height = reopened.height;
  renderMap(canvas.getContext("2d"), reopened, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
    grid: false, includeLighting: false, editor: false
  });
  const viewportPixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  const pixel = (data, x, y) => Array.from(data.slice((y * reopened.width + x) * 4, (y * reopened.width + x) * 4 + 4));
  const lowerHole = pixel(viewportPixels, 100, 80);
  const upperHole = pixel(viewportPixels, 100, 120);
  const lowerRemainder = pixel(viewportPixels, 55, 80);
  const upperRemainder = pixel(viewportPixels, 55, 120);
  assert(lowerHole.slice(0, 3).every((channel, index) => channel === [0xe0, 0xd0, 0xc0][index]) &&
    upperHole.slice(0, 3).every((channel, index) => channel === [0xe0, 0xd0, 0xc0][index]) &&
    lowerRemainder[0] > lowerRemainder[2] && upperRemainder[2] > upperRemainder[0],
  "A renderização reaberta manteve pixels no apagamento ou perdeu partes não atingidas.");
  const blob = await renderFullMap(reopened, [], {
    includeGrid: false, includeLighting: false, tileSize: 128
  });
  const bitmap = await createImageBitmap(blob);
  try {
    const exportedCanvas = document.createElement("canvas");
    exportedCanvas.width = bitmap.width;
    exportedCanvas.height = bitmap.height;
    const context = exportedCanvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const exported = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    assert([ [100, 80], [100, 120], [55, 80], [55, 120] ].every(([x, y]) =>
      pixel(exported, x, y).every((channel, index) => channel === pixel(viewportPixels, x, y)[index])),
    "A exportação PNG divergiu dos pixels renderizados após o apagamento.");
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 1;
  }
});
await testAsync("migração raster mantém objetos não-terreno e só remove strokes após conversão", async () => {
  const project = createProject("Legacy terrain migration");
  project.width = 700;
  project.height = 400;
  project.background = { color: "#314151", texture: null };
  project.formatVersion = 2;
  delete project.terrainSurfaces;
  const layer = project.layers.find(item => item.type === "drawing");
  const draw = newObject("draw", layer, {
    id: "legacy-draw-kept", x: 80, y: 120, w: 180, h: 1,
    color: "#ff4020", strokeWidth: 9, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  const terrain = newObject("terrain", layer, {
    id: "legacy-terrain-migrated", x: 90, y: 120, w: 160, h: 1,
    texture: "grass", brushSize: 28, strokeWidth: 28, opacity: 0.7, seed: 142,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  project.objects = [draw, terrain];
  const checked = validateProject(project);
  const converted = await migrateLegacyTerrain(checked, {
    assets: [],
    drawStroke: drawTerrainStrokeToContext
  });
  assert(converted === 1 && checked.objects.length === 1 &&
    checked.objects[0].id === "legacy-draw-kept" &&
    checked.terrainSurfaces.length === 1 && checked.terrainSurfaces[0].beforeObjectId === null,
  "A migração descartou outros objetos ou não criou a superfície raster.");
  const reopened = validateProject(JSON.parse(JSON.stringify(checked)));
  assert(await migrateLegacyTerrain(reopened, { assets: [], drawStroke: drawTerrainStrokeToContext }) === 0 &&
    reopened.terrainSurfaces.length === 1,
  "A migração foi aplicada novamente a um projeto já rasterizado.");
});
await testAsync("tiles persistentes de terreno são reamostrados sem emenda na fronteira", async () => {
  const project = createProject("Terrain surface resampling seam");
  project.width = 512;
  project.height = 1024;
  project.background = { color: "#000000", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  const tiles = [];
  for (const tileY of [0, 1]) {
    const source = document.createElement("canvas");
    source.width = source.height = 512;
    const sourceContext = source.getContext("2d", { willReadFrequently: true });
    const pixels = sourceContext.createImageData(512, 512);
    for (let y = 0; y < 512; y++) {
      const worldY = tileY * 512 + y;
      const red = Math.round(worldY * 255 / 1023);
      for (let x = 0; x < 512; x++) {
        const index = (y * 512 + x) * 4;
        pixels.data[index] = red;
        pixels.data[index + 1] = 255 - red;
        pixels.data[index + 2] = x % 256;
        pixels.data[index + 3] = 255;
      }
    }
    sourceContext.putImageData(pixels, 0, 0);
    tiles.push({ x: 0, y: tileY, dataUrl: source.toDataURL("image/png") });
    source.width = source.height = 1;
  }
  project.terrainSurfaces = [{
    id: "resampling-seam-surface",
    layerId: layer.id,
    beforeObjectId: null,
    terrainMaterial: "test",
    tiles
  }];

  const loadImage = dataUrl => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Falha ao carregar tile de teste."));
    image.src = dataUrl;
  });
  const decodedTiles = await Promise.all(tiles.map(tile => loadImage(tile.dataUrl)));
  const sourceCanvas = document.createElement("canvas");
  sourceCanvas.width = 512;
  sourceCanvas.height = 1024;
  const sourceContext = sourceCanvas.getContext("2d");
  decodedTiles.forEach((bitmap, index) => {
    sourceContext.drawImage(bitmap, 0, index * 512);
  });

  const width = project.width * 2;
  const height = project.height * 2;
  const expectedCanvas = document.createElement("canvas");
  expectedCanvas.width = width;
  expectedCanvas.height = height;
  const expectedContext = expectedCanvas.getContext("2d");
  expectedContext.scale(2, 2);
  expectedContext.drawImage(sourceCanvas, 0, 0);
  expectedContext.strokeStyle = "#d6a772";
  expectedContext.lineWidth = 1;
  expectedContext.strokeRect(0, 0, project.width, project.height);

  const actualCanvas = document.createElement("canvas");
  actualCanvas.width = width;
  actualCanvas.height = height;
  const actualContext = actualCanvas.getContext("2d");
  const options = {
    camera: { x: 0, y: 0, zoom: 2 },
    width,
    height,
    grid: false,
    includeLighting: false,
    editor: false,
    bypassTerrainTiles: true
  };
  renderMap(actualContext, project, [], options);
  await Promise.all(tiles.map(tile => loadImage(tile.dataUrl)));
  renderMap(actualContext, project, [], options);

  const expected = expectedContext.getImageData(0, 0, width, height).data;
  const actual = actualContext.getImageData(0, 0, width, height).data;
  assert(expected.length === actual.length &&
    expected.every((value, index) => value === actual[index]),
  "A reamostragem independente dos tiles introduziu uma emenda visível no limite entre eles.");
  sourceCanvas.width = sourceCanvas.height = 1;
  expectedCanvas.width = expectedCanvas.height = 1;
  actualCanvas.width = actualCanvas.height = 1;
});
test("estimativa PNG inclui buffers, banda, assets e bloqueia saídas acima do limite", () => {
  const project = createProject("PNG working set");
  project.width = 1200;
  project.height = 900;
  project.objects.push({
    id: "estimate-image", type: "image", layerId: project.layers.find(layer => layer.type === "assets").id,
    x: 0, y: 0, w: 10, h: 10, rotation: 0, opacity: 1, points: [], assetId: "estimate-asset"
  });
  project.objects.push({
    id: "estimate-raster-path", type: "path", layerId: project.layers.find(layer => layer.type === "drawing").id,
    x: 0, y: 0, w: 10, h: 10, rotation: 0, opacity: 1, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
    pathRaster: { version: 1, tileSize: 512, tiles: [{ x: 0, y: 0, dataUrl: "data:image/png;base64,encoded" }] }
  });
  project.objects.push({
    id: "estimate-wall", type: "wall", layerId: project.layers.find(layer => layer.type === "occlusion").id,
    x: 0, y: 0, w: 100, h: 100, rotation: 0, opacity: 1, thickness: 40, points: []
  });
  const asset = { id: "estimate-asset", width: 100, height: 50 };
  const estimate = estimatePngExportWorkingSet(project, [asset], { resolutionScale: 2 });
  assert(estimate.outputWidth === 2400 && estimate.outputHeight === 1800 &&
    estimate.outputRgbaBytes === 2400 * 1800 * 4 && estimate.decodedAssetsBytes === 20_000 &&
    estimate.decodedPathRasterBytes === 1024 * 1024 &&
    estimate.largestBandRgbaBytes === 2400 * 128 * 4 &&
    estimate.bleedPixels === 43 &&
    estimate.estimatedPeakBytes > estimate.outputRgbaBytes * 2,
  "A estimativa não incluiu os principais buffers e recursos em uso.");
  project.width = 50_000;
  project.height = 50_000;
  assert(estimatePngExportWorkingSet(project, [], { resolutionScale: 1 }).estimatedPeakBytes >
    estimatePngExportWorkingSet(project, [], { resolutionScale: 1 }).limitBytes,
  "Uma exportação de dimensões inseguras não excedeu o limite estimado.");
});
await testAsync("cache de composição do ruído preserva pixels, invalida alterações e respeita os limites", async () => {
  const noisePattern = (await listNoisePatterns()).find(pattern => pattern.compatibleTools.includes("road"));
  assert(noisePattern, "Não há noise pattern local compatível com caminhos.");
  await loadNoisePattern(noisePattern.id);
  const project = createProject("Noise composite cache");
  project.width = 320;
  project.height = 200;
  project.background = { color: "#b8a17e", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "drawing");
  const path = newObject("path", layer, {
    id: "noise-cache-road", x: 25, y: 58, w: 260, h: 82, rotation: 0, opacity: 0.9,
    points: [{ x: 0, y: 0.65 }, { x: 0.42, y: 0.2 }, { x: 1, y: 0.72 }],
    pathKind: "road", pathWidth: 24, edgeStyle: "blended", color: "#8d6949",
    texture: "dirt", noisePatternId: noisePattern.id, noiseIntensity: 0.35,
    noisePatternScale: 0.8, noisePatternRotation: 23, seed: 891
  });
  project.objects.push(path);
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 200;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const options = {
    camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
    grid: false, includeLighting: false
  };
  const renderPixels = (editor, cameraX = 0, zoom = 1, bypassNoiseCompositeCache = false) => {
    context.clearRect(0, 0, canvas.width, canvas.height);
    renderMap(context, project, [], {
      ...options, editor, camera: { x: cameraX, y: 0, zoom }, bypassNoiseCompositeCache
    });
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  clearRendererCache();
  setRendererDiagnosticsEnabled(true);
  try {
    const reference = renderPixels(true, 0, 1, true);
    renderPixels(true);
    const cachedPixels = renderPixels(true);
    const diagnostics = getRendererDiagnostics();
    assert(reference.every((value, index) => value === cachedPixels[index]),
      "A composição armazenada alterou os pixels do caminho com ruído.");
    assert(diagnostics.counters.noiseCompositeCacheHits > 0 &&
      diagnostics.noiseCompositeCache.maxBytes === 16 * 1024 * 1024 &&
      diagnostics.noiseCompositeCache.maxEntries === 32,
    "O cache de composição não registrou hits ou não respeitou seus limites.");
    const hitsBeforePan = getRendererDiagnostics().counters.noiseCompositeCacheHits;
    const panReference = renderPixels(true, 1, 1, true);
    const panCached = renderPixels(true, 1);
    assert(panReference.every((value, index) => value === panCached[index]) &&
      getRendererDiagnostics().counters.noiseCompositeCacheHits === hitsBeforePan,
    "O cache reutilizou pixels de outra posição da câmera.");
    for (let index = 0; index < 36; index++) {
      const zoom = 0.8 + index * 0.02;
      renderPixels(true, 0, zoom);
      renderPixels(true, 0, zoom);
    }
    const boundedCache = getRendererDiagnostics().noiseCompositeCache;
    assert(boundedCache.entries <= boundedCache.maxEntries &&
      boundedCache.estimatedBytes <= boundedCache.maxBytes,
    "O cache LRU excedeu seu limite explícito de memória ou entradas.");

    const hitsBeforeInvalidation = getRendererDiagnostics().counters.noiseCompositeCacheHits;
    project.background.color = "#35485a";
    invalidateRenderScene(project);
    const changedBackground = renderPixels(true);
    assert(changedBackground.some((value, index) => value !== cachedPixels[index]) &&
      getRendererDiagnostics().counters.noiseCompositeCacheHits === hitsBeforeInvalidation,
    "A alteração do conteúdo atrás do caminho reutilizou a composição obsoleta.");

    const hitsBeforeExport = getRendererDiagnostics().counters.noiseCompositeCacheHits;
    await renderFullMap(project, [], { resolutionScale: 1, includeGrid: false, includeLighting: false });
    assert(getRendererDiagnostics().counters.noiseCompositeCacheHits === hitsBeforeExport,
      "A exportação reutilizou a cache de composição exclusiva do editor.");
    const switchedProject = createProject("Noise cache project switch");
    renderMap(context, switchedProject, [], {
      ...options, editor: true, camera: { x: 0, y: 0, zoom: 1 }
    });
    assert(getRendererDiagnostics().noiseCompositeCache.entries === 0,
      "A troca de projeto manteve pixels compostos do mapa anterior.");
  } finally {
    setRendererDiagnosticsEnabled(false);
    resetRendererDiagnostics();
    clearRendererCache();
  }
});
await testAsync("prévia de terreno e caminho pode adiar o ruído sem alterar o resultado detalhado", async () => {
  const noisePattern = (await listNoisePatterns()).find(pattern =>
    pattern.compatibleTools.includes("terrain") && pattern.compatibleTools.includes("road"));
  assert(noisePattern, "Não há noise pattern local compatível com terreno e caminho.");
  await loadNoisePattern(noisePattern.id);
  const project = createProject("Deferred preview noise");
  project.width = 320;
  project.height = 200;
  project.background = { color: "#b8a17e", texture: null };
  project.grid.visible = false;
  const terrainLayer = project.layers.find(layer => layer.type === "background");
  const drawingLayer = project.layers.find(layer => layer.type === "drawing");
  project.objects.push(...[0, 1].map(index => newObject("terrain", terrainLayer, {
    id: `deferred-terrain-background-${index}`, x: 8 + index * 16, y: 20 + index * 28,
    w: 230, h: 110, brushSize: 36, strokeWidth: 36, brushPreset: "organic",
    roughness: 0.25, texture: "grass", terrainColor: "#688847", seed: 70 + index,
    noisePatternId: noisePattern.id, noiseIntensity: 0.75,
    points: [{ x: 0.05, y: 0.55 }, { x: 0.5, y: 0.2 }, { x: 0.95, y: 0.6 }]
  })));
  const terrain = newObject("terrain", terrainLayer, {
    id: "deferred-terrain-preview", x: 30, y: 35, w: 240, h: 120,
    brushSize: 42, strokeWidth: 42, brushPreset: "organic", roughness: 0.3,
    texture: "grass", terrainColor: "#688847", seed: 47,
    noisePatternId: noisePattern.id, noiseIntensity: 0.9,
    points: [{ x: 0.05, y: 0.55 }, { x: 0.5, y: 0.2 }, { x: 0.95, y: 0.6 }]
  });
  const road = newObject("path", drawingLayer, {
    id: "deferred-road-preview", x: 30, y: 55, w: 250, h: 90,
    points: [{ x: 0.02, y: 0.7 }, { x: 0.45, y: 0.2 }, { x: 0.98, y: 0.6 }],
    pathKind: "road", pathWidth: 30, edgeStyle: "blended", color: "#8d6949",
    texture: "dirt", noisePatternId: noisePattern.id, noiseIntensity: 0.9,
    noisePatternScale: 0.8, seed: 891
  });
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 200;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const renderPreview = (object, deferPreviewNoise) => {
    context.clearRect(0, 0, canvas.width, canvas.height);
    renderMap(context, project, [], {
      camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
      grid: false, includeLighting: true, editor: true, preview: object, deferPreviewNoise,
      bypassTerrainTiles: true
    });
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const renderStatic = () => renderMap(context, project, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
    grid: false, includeLighting: true, editor: true, bypassTerrainTiles: true
  });
  clearRendererCache();
  setRendererDiagnosticsEnabled(true);
  try {
    renderStatic();
    renderStatic();
    const terrainWithCache = renderPreview(terrain, false);
    const cacheHits = getRendererDiagnostics().counters.noiseCompositeCacheHits ?? 0;
    const terrainWithoutCache = (() => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      renderMap(context, project, [], {
        camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
        grid: false, includeLighting: true, editor: true, preview: terrain,
        bypassNoiseCompositeCache: true, bypassTerrainTiles: true
      });
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    })();
    assert(cacheHits >= 2 &&
      terrainWithCache.every((value, index) => value === terrainWithoutCache[index]),
    "A prévia iluminada não reutilizou com segurança as composições de terreno abaixo dela.");
  } finally {
    setRendererDiagnosticsEnabled(false);
    resetRendererDiagnostics();
    clearRendererCache();
  }
  for (const object of [terrain, road]) {
    const deferred = renderPreview(object, true);
    const withoutNoise = renderPreview({ ...object, noisePatternId: null }, true);
    const detailed = renderPreview(object, false);
    assert(deferred.every((value, index) => value === withoutNoise[index]),
      `A prévia ${object.type} aplicou ruído enquanto a composição transitória estava adiada.`);
    assert(detailed.some((value, index) => value !== deferred[index]),
      `A renderização detalhada de ${object.type} não reaplicou o ruído.`);
  }
});
await testAsync("migração IndexedDB v2 adiciona metadados sem alterar projetos ou assets existentes", async () => {
  if (!("indexedDB" in globalThis)) throw new Error("IndexedDB não está disponível neste navegador de teste.");
  const databaseName = `atlas-migration-${crypto.randomUUID()}`;
  let legacyDatabase;
  let upgradedDatabase;
  try {
    legacyDatabase = await new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 2);
      request.onupgradeneeded = () => {
        const database = request.result;
        database.createObjectStore("projects", { keyPath: "id" });
        database.createObjectStore("assets", { keyPath: "id" });
        database.createObjectStore("prefabs", { keyPath: "id" });
      };
      request.onerror = () => reject(request.error ?? new Error("Não foi possível criar o banco v2 temporário."));
      request.onsuccess = () => resolve(request.result);
    });
    const project = { id: "legacy-project", formatVersion: 3, name: "Projeto preservado" };
    const asset = { id: "legacy-asset", name: "Asset preservado", dataUrl: "data:image/png;base64,", width: 1, height: 1 };
    await new Promise((resolve, reject) => {
      const transaction = legacyDatabase.transaction(["projects", "assets"], "readwrite");
      transaction.objectStore("projects").put(project);
      transaction.objectStore("assets").put(asset);
      transaction.onerror = () => reject(transaction.error ?? new Error("Não foi possível gravar o banco v2 temporário."));
      transaction.onabort = () => reject(transaction.error ?? new Error("A gravação v2 temporária foi cancelada."));
      transaction.oncomplete = resolve;
    });
    legacyDatabase.close();
    legacyDatabase = null;
    upgradedDatabase = await openDatabase(databaseName);
    const restoredProject = await loadProject(upgradedDatabase, project.id);
    const restoredAssets = await listAssets(upgradedDatabase);
    assert(upgradedDatabase.version === 3 && upgradedDatabase.objectStoreNames.contains("assetMetadata") &&
      restoredProject?.formatVersion === 3 && restoredProject.name === project.name &&
      restoredAssets.some(item => item.id === asset.id && item.name === asset.name),
    "A migração não criou o store de metadados ou alterou dados v2 existentes.");
  } finally {
    legacyDatabase?.close();
    upgradedDatabase?.close();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(databaseName);
      request.onerror = () => reject(request.error ?? new Error("Não foi possível remover o banco temporário."));
      request.onblocked = () => reject(new Error("O banco IndexedDB temporário ficou bloqueado para remoção."));
      request.onsuccess = resolve;
    });
  }
});
await testAsync("IndexedDB persiste metadados da biblioteca e remove-os atomicamente com o asset", async () => {
  if (!("indexedDB" in globalThis)) throw new Error("IndexedDB não está disponível neste navegador de teste.");
  const database = await openDatabase();
  const assetId = `asset-metadata-${crypto.randomUUID()}`;
  try {
    assert(database.objectStoreNames.contains("assets") && database.objectStoreNames.contains("assetMetadata"),
      "A atualização do IndexedDB não preservou a biblioteca nem criou o store de metadados.");
    const asset = { id: assetId, name: "metadata-test.png", dataUrl: "data:image/png;base64,", width: 1, height: 1 };
    const metadata = normalizeAssetMetadata({
      assetId, category: "Criaturas", tags: ["teste", "Rosa"], favorite: true, collections: ["Sessão de teste"]
    });
    await saveAsset(database, asset);
    await saveAssetMetadata(database, metadata);
    const loaded = await loadAssetMetadata(database, assetId);
    const listed = await listAssetMetadata(database);
    assert(loaded?.favorite === true && loaded.tags.join("|") === "teste|Rosa" &&
      listed.some(item => item.assetId === assetId),
    "Os metadados não foram persistidos ou reabertos pelo IndexedDB.");
    await removeAsset(database, assetId);
    assert(await loadAssetMetadata(database, assetId) === undefined &&
      !(await listAssetMetadata(database)).some(item => item.assetId === assetId),
    "A remoção do asset deixou metadados órfãos.");
  } finally {
    await removeAsset(database, assetId);
    database.close();
  }
});
await testAsync("auditoria percorre todos os projetos e prefabs em banco descartável e preserva referências após remoção", async () => {
  if (!("indexedDB" in globalThis)) throw new Error("IndexedDB não está disponível neste navegador de teste.");
  const databaseName = `atlas-asset-audit-${crypto.randomUUID()}`;
  let database;
  const pixelCanvas = document.createElement("canvas");
  pixelCanvas.width = pixelCanvas.height = 2;
  pixelCanvas.getContext("2d").fillRect(0, 0, 2, 2);
  const databaseUrl = pixelCanvas.toDataURL("image/png");
  pixelCanvas.width = pixelCanvas.height = 1;
  const sharedAsset = {
    id: "audit-shared-asset", name: "shared.png", type: "image/png", dataUrl: databaseUrl,
    width: 2, height: 2, source: "upload"
  };
  const missingPayloadAsset = {
    id: "audit-empty-asset", name: "empty.png", type: "image/png", dataUrl: "",
    width: 1, height: 1, source: "upload"
  };
  const projectOnlyAsset = {
    id: "audit-project-only", name: "project-only.png", type: "image/png", dataUrl: databaseUrl,
    width: 2, height: 2, source: "upload"
  };
  const deleteDatabase = name => new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onerror = () => reject(request.error ?? new Error("Não foi possível remover o banco de auditoria temporário."));
    request.onblocked = () => reject(new Error("O banco de auditoria temporário ficou bloqueado para remoção."));
    request.onsuccess = resolve;
  });
  try {
    database = await openDatabase(databaseName);
    await saveAsset(database, sharedAsset);
    await saveAsset(database, missingPayloadAsset);
    await saveAssetMetadata(database, normalizeAssetMetadata({
      assetId: sharedAsset.id, category: "Teste", tags: ["preservada"], favorite: true, collections: []
    }));

    const projectOne = createProject("Auditoria um");
    projectOne.id = "audit-project-one";
    projectOne.assets = [sharedAsset, projectOnlyAsset];
    projectOne.objects = [newObject("image", projectOne.layers.find(layer => layer.type === "assets"), {
      id: "audit-image-one", x: 10, y: 10, w: 1, h: 1, assetId: sharedAsset.id
    }), newObject("image", projectOne.layers.find(layer => layer.type === "assets"), {
      id: "audit-image-project-only", x: 20, y: 10, w: 1, h: 1, assetId: projectOnlyAsset.id
    })];
    validateProject(projectOne);
    await saveProject(database, projectOne);

    const projectTwo = createProject("Auditoria dois");
    projectTwo.id = "audit-project-two";
    projectTwo.assets = [sharedAsset, missingPayloadAsset];
    projectTwo.objects = [
      { id: "audit-image-two-a", type: "image", assetId: sharedAsset.id },
      { id: "audit-image-two-b", type: "image", assetId: sharedAsset.id },
      { id: "audit-texture-missing", type: "polygon", fillAssetId: missingPayloadAsset.id }
    ];
    await saveProject(database, projectTwo);

    const prefabObject = newObject("image", projectOne.layers.find(layer => layer.type === "assets"), {
      id: "audit-prefab-image", x: 0, y: 0, w: 1, h: 1, assetId: sharedAsset.id
    });
    const prefab = createPrefab({
      name: "Auditoria",
      objects: [prefabObject],
      layers: projectOne.layers,
      assets: [sharedAsset]
    });
    await savePrefab(database, prefab);

    database.close();
    database = await openDatabase(databaseName);
    const reopenedProject = await loadProject(database, projectOne.id);
    assert(validateProject(reopenedProject).formatVersion === FORMAT_VERSION &&
      reopenedProject.assets.some(asset => asset.id === projectOnlyAsset.id),
      "O asset exclusivo do projeto não foi preservado ao reabrir.");
    assert((await loadAssetMetadata(database, sharedAsset.id))?.tags[0] === "preservada",
      "A auditoria ou o round-trip alterou os metadados 6.1.");
    const snapshot = await scanAssetLibrarySnapshot(database, {
      currentProject: reopenedProject, currentAssets: [sharedAsset, missingPayloadAsset, projectOnlyAsset]
    });
    const report = summarizeAssetLibrary(snapshot);
    const shared = report.assets.find(asset => asset.id === sharedAsset.id);
    assert(report.coverage.complete && report.coverage.projectsScanned === 2 &&
      report.coverage.prefabsScanned === 1 && shared.projectCount === 2 &&
      shared.objectReferences === 3 && shared.prefabCount === 1 &&
      shared.prefabObjectReferences === 1 && shared.declaredPrefabReferences === 1,
    `A auditoria não percorreu todos os projetos/prefabs nem agregou referências: ${JSON.stringify({ coverage: report.coverage, shared })}.`);
    assert(report.assets.find(asset => asset.id === projectOnlyAsset.id)?.payloadState === "present" &&
      !report.missingReferences.some(item => item.id === projectOnlyAsset.id) &&
      report.missingReferences.some(item => item.id === missingPayloadAsset.id &&
        item.projectNames.includes(projectTwo.name)),
    "A auditoria não distinguiu payload embutido no projeto de referência sem payload.");

    await removeAsset(database, sharedAsset.id);
    assert(await loadAssetMetadata(database, sharedAsset.id) === undefined &&
      (await loadProject(database, projectTwo.id)).objects.filter(object => object.assetId === sharedAsset.id).length === 2 &&
      (await listPrefabs(database)).some(item => item.assetReferences.some(reference => reference.id === sharedAsset.id)),
    "A remoção não foi atômica com metadados ou alterou referências independentes de projeto/prefab.");
  } finally {
    database?.close();
    await deleteDatabase(databaseName);
  }
});
await testAsync("substituição no mapa aberto preserva histórico, projeto v3, metadados e vínculos externos", async () => {
  const databaseName = `atlas-asset-replacement-${crypto.randomUUID()}`;
  let database;
  const sourceAsset = {
    id: "replacement-source", name: "original.png", dataUrl: testPngDataUrl(2, 2),
    width: 2, height: 2, source: "upload"
  };
  const targetAsset = {
    id: "replacement-target", name: "replacement.png", dataUrl: testPngDataUrl(3, 2),
    width: 3, height: 2, source: "upload"
  };
  const openedProject = createProject("Mapa aberto para substituição");
  openedProject.id = "replacement-open-project";
  openedProject.assets = [sourceAsset, targetAsset];
  const imageLayer = openedProject.layers.find(layer => layer.type === "assets");
  const drawingLayer = openedProject.layers.find(layer => layer.type === "drawing");
  openedProject.objects.push(newObject("image", imageLayer, {
    id: "replacement-image", x: 10, y: 10, w: 2, h: 2, assetId: sourceAsset.id
  }));
  openedProject.objects.push(newObject("polygon", drawingLayer, {
    id: "replacement-texture", x: 20, y: 20, w: 10, h: 10,
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }],
    fillAssetId: sourceAsset.id
  }));
  validateProject(openedProject);

  const otherProject = createProject("Outro mapa não alterado");
  otherProject.id = "replacement-other-project";
  otherProject.assets = [sourceAsset, targetAsset];
  otherProject.objects.push(newObject("image", otherProject.layers.find(layer => layer.type === "assets"), {
    id: "replacement-other-image", x: 10, y: 10, w: 2, h: 2, assetId: sourceAsset.id
  }));
  validateProject(otherProject);
  const prefab = createPrefab({
    name: "Prefab não alterado",
    objects: [newObject("image", imageLayer, {
      id: "replacement-prefab-image", x: 10, y: 10, w: 2, h: 2, assetId: sourceAsset.id
    })],
    layers: openedProject.layers,
    assets: [sourceAsset]
  });

  const beforeInvalidReplacement = JSON.stringify(openedProject);
  let invalidReplacementRejected = false;
  try {
    prepareProjectAssetReplacement(openedProject, sourceAsset.id, {
      ...targetAsset, id: sourceAsset.id
    });
  } catch {
    invalidReplacementRejected = true;
  }
  assert(invalidReplacementRejected && JSON.stringify(openedProject) === beforeInvalidReplacement,
    "Uma substituição inválida alterou o projeto antes da confirmação.");

  const prepared = prepareProjectAssetReplacement(openedProject, sourceAsset.id, targetAsset);
  const replacementProject = validateProject({
    ...openedProject, objects: prepared.objects, assets: prepared.assets
  });
  assert(prepared.imageReferences === 1 && prepared.textureReferences === 1 &&
    openedProject.objects.every(object =>
      object.assetId !== targetAsset.id && object.fillAssetId !== targetAsset.id) &&
    replacementProject.objects.some(object => object.assetId === targetAsset.id) &&
    replacementProject.objects.some(object => object.fillAssetId === targetAsset.id),
  "A substituição não preparou exatamente os vínculos do mapa aberto ou alterou a origem.");

  const history = new DocumentHistory();
  assert(history.record(openedProject, replacementProject),
    "A substituição não criou uma única operação de histórico.");
  assert(history.undo().objects.some(object => object.assetId === sourceAsset.id) &&
    history.redo().objects.some(object => object.assetId === targetAsset.id),
  "Undo/Redo não restaurou os IDs de origem/destino.");

  const deleteDatabase = name => new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onerror = () => reject(request.error ?? new Error("Não foi possível remover o banco de substituição temporário."));
    request.onblocked = () => reject(new Error("O banco de substituição temporário ficou bloqueado para remoção."));
    request.onsuccess = resolve;
  });
  try {
    database = await openDatabase(databaseName);
    await saveAssetMetadata(database, normalizeAssetMetadata({
      assetId: sourceAsset.id, category: "Origem", tags: ["mantida"], favorite: true, collections: []
    }));
    await saveAssetMetadata(database, normalizeAssetMetadata({
      assetId: targetAsset.id, category: "Destino", tags: ["destino"], favorite: false, collections: []
    }));
    await saveProject(database, openedProject);
    await saveProject(database, otherProject);
    await savePrefab(database, prefab);
    await saveProject(database, replacementProject);
    database.close();
    database = await openDatabase(databaseName);

    const reopened = validateProject(await loadProject(database, openedProject.id));
    const reopenedOther = validateProject(await loadProject(database, otherProject.id));
    const reopenedPrefab = (await listPrefabs(database)).find(item => item.id === prefab.id);
    assert(reopened.formatVersion === FORMAT_VERSION &&
      reopened.objects.find(object => object.id === "replacement-image")?.assetId === targetAsset.id &&
      reopened.objects.find(object => object.id === "replacement-texture")?.fillAssetId === targetAsset.id &&
      reopened.assets.some(asset => asset.id === sourceAsset.id) &&
      reopened.assets.some(asset => asset.id === targetAsset.id),
    "Salvar/reabrir não preservou os vínculos substituídos nem o projeto v3.");
    assert(reopenedOther.objects.find(object => object.id === "replacement-other-image")?.assetId === sourceAsset.id &&
      reopenedPrefab?.assetReferences.some(reference => reference.id === sourceAsset.id),
    "A substituição no mapa aberto alterou outro projeto ou prefab.");
    assert((await loadAssetMetadata(database, sourceAsset.id))?.tags[0] === "mantida" &&
      (await loadAssetMetadata(database, targetAsset.id))?.tags[0] === "destino",
    "A substituição transferiu ou alterou metadados globais.");

    const portable = await serializeProjectFile(reopened);
    const portableFile = new File([portable], "replacement.atlas.json", { type: portable.type });
    const imported = validateProject(await parseProjectFile(portableFile));
    assert(imported.formatVersion === FORMAT_VERSION &&
      imported.objects.find(object => object.id === "replacement-image")?.assetId === targetAsset.id,
    "A exportação/reimportação portátil perdeu a substituição ou alterou o formato v3.");
  } finally {
    database?.close();
    await deleteDatabase(databaseName);
  }
});
await testAsync("remoção atômica falha sem apagar asset quando o store de metadados não existe", async () => {
  const legacyDatabaseName = `atlas-asset-atomicity-${crypto.randomUUID()}`;
  let legacyDatabase;
  try {
    legacyDatabase = await new Promise((resolve, reject) => {
      const request = indexedDB.open(legacyDatabaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("assets", { keyPath: "id" });
      request.onerror = () => reject(request.error ?? new Error("Não foi possível criar o banco de falha transacional."));
      request.onsuccess = () => resolve(request.result);
    });
    const orphanAsset = { id: "atomicity-asset", name: "atomicity.png", dataUrl: "data:image/png;base64,AA==" };
    await new Promise((resolve, reject) => {
      const transaction = legacyDatabase.transaction("assets", "readwrite");
      transaction.objectStore("assets").put(orphanAsset);
      transaction.onabort = () => reject(transaction.error ?? new Error("A fixture de atomicidade foi cancelada."));
      transaction.onerror = () => reject(transaction.error ?? new Error("A fixture de atomicidade falhou."));
      transaction.oncomplete = resolve;
    });
    let failed = false;
    try { await removeAsset(legacyDatabase, orphanAsset.id); } catch { failed = true; }
    const retained = await new Promise((resolve, reject) => {
      const request = legacyDatabase.transaction("assets", "readonly").objectStore("assets").get(orphanAsset.id);
      request.onerror = () => reject(request.error ?? new Error("Não foi possível verificar a falha atômica."));
      request.onsuccess = () => resolve(request.result);
    });
    assert(failed && retained?.id === orphanAsset.id,
      "Uma falha antes da transação de remoção deixou o asset parcialmente removido.");
  } finally {
    legacyDatabase?.close();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(legacyDatabaseName);
      request.onerror = () => reject(request.error ?? new Error("Não foi possível remover o banco de atomicidade temporário."));
      request.onblocked = () => reject(new Error("O banco de atomicidade temporário ficou bloqueado para remoção."));
      request.onsuccess = resolve;
    });
  }
});
await testAsync("IndexedDB real reabre tiles, assets, caminhos e exporta após nova conexão", async () => {
  if (!("indexedDB" in globalThis)) throw new Error("IndexedDB não está disponível neste navegador de teste.");
  const noisePattern = (await listNoisePatterns()).find(pattern => pattern.compatibleTools.includes("terrain"));
  assert(noisePattern, "Não há noise pattern local disponível para o teste integrado.");
  await loadNoisePattern(noisePattern.id);
  const project = createProject(`IDB integration ${crypto.randomUUID()}`);
  project.width = 320;
  project.height = 240;
  const initialFloor = project.floors[0];
  const hiddenFloor = {
    ...initialFloor, id: "idb-hidden-floor", name: "Andar persistido oculto", order: 1, visible: false
  };
  project.floors.push(hiddenFloor);
  let nextLayerOrder = Math.max(...project.layers.map(layer => layer.order)) + 1;
  for (const layer of [...project.layers].filter(item => item.floorId === initialFloor.id)) {
    project.layers.push({
      ...layer, id: `idb-hidden-${layer.id}`, floorId: hiddenFloor.id,
      order: nextLayerOrder++, backgroundFill: false
    });
  }
  project.toolSettings.terrainBlend = { mode: "blend", width: 44, intensity: 0.7 };
  project.grid.visible = false;
  project.background = { color: "#c0b090", texture: null };
  const assetCanvas = document.createElement("canvas");
  assetCanvas.width = 16;
  assetCanvas.height = 16;
  const assetContext = assetCanvas.getContext("2d");
  assetContext.fillStyle = "#19c45a";
  assetContext.fillRect(0, 0, 16, 16);
  const asset = {
    id: crypto.randomUUID(), name: "idb-green.png", dataUrl: assetCanvas.toDataURL("image/png"),
    width: 16, height: 16, category: "integration"
  };
  assetCanvas.width = 1;
  assetCanvas.height = 1;
  project.assets = [asset];
  const background = project.layers.find(layer => layer.type === "background");
  const drawing = project.layers.find(layer => layer.type === "drawing");
  const assetLayer = project.layers.find(layer => layer.type === "assets");
  const terrain = newObject("terrain", background, {
    id: "idb-terrain", x: 24, y: 35, w: 100, h: 1, brushSize: 22, strokeWidth: 22,
    opacity: 0.8, texture: "grass", terrainColor: "#d04030",
    brushPreset: "organic", roughness: 0.3, seed: 341,
    noisePatternId: noisePattern.id, noisePatternScale: 0.75,
    noisePatternRotation: 20, noisePatternOffsetX: 18, noisePatternOffsetY: -12, noiseIntensity: 0.3,
    points: [{ x: 0, y: 0.5 }, { x: 0.45, y: 0.4 }, { x: 1, y: 0.5 }]
  });
  await rasterizeTerrainOperation(project, background.id, [terrain], {
    assets: project.assets, drawStroke: drawTerrainStrokeToContext
  });
  const blendedTerrain = newObject("terrain", background, {
    id: "idb-terrain-blend", x: 40, y: 42, w: 100, h: 1, brushSize: 26, strokeWidth: 26,
    opacity: 1, texture: "dirt", terrainColor: "#3050d0", brushPreset: "hard-round",
    seed: 342, terrainBlend: { width: 24, intensity: 0.85 },
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  await rasterizeTerrainOperation(project, background.id, [blendedTerrain], {
    assets: project.assets, drawStroke: drawTerrainStrokeToContext
  });
  const road = newObject("path", drawing, {
    id: "idb-road", x: 28, y: 78, w: 230, h: 48, rotation: 0, opacity: 0.9,
    creationMode: "freehand",
    points: [{ x: 0, y: 0.5 }, { x: 0.45, y: 0.15 }, { x: 1, y: 0.7 }],
    pathKind: "road", pathWidth: 20, edgeStyle: "blended", seed: 321,
    texture: "dirt", textureScale: 1.2, textureRotation: 12, color: "#92643e",
    noisePatternId: noisePattern.id, noisePatternScale: 0.9,
    noisePatternRotation: 35, noisePatternOffsetX: 24, noisePatternOffsetY: -8, noiseIntensity: 0.2
  });
  const river = newObject("path", drawing, {
    id: "idb-river", x: 32, y: 140, w: 210, h: 54, rotation: 0, opacity: 0.95,
    creationMode: "bezier",
    points: [{ x: 0, y: 0.7 }, { x: 0.4, y: 0.2 }, { x: 1, y: 0.6 }],
    pathKind: "river", pathWidth: 18, edgeStyle: "worn", seed: 654,
    texture: "stone", textureScale: 1, textureRotation: 0, color: "#548da3"
  });
  const wallLayer = project.layers.find(layer => layer.type === "occlusion");
  const wall = newObject("wall", wallLayer, {
    id: "idb-textured-bezier-wall", x: 20, y: 178, w: 150, h: 42,
    wallMode: "bezier", wallClosed: false, thickness: 18, fillAssetId: asset.id,
    textureScale: 0.8, textureRotation: 15, textureOffsetX: 4, textureOffsetY: -2,
    points: [
      { x: 0, y: 0.6, controlOut: { x: 0.3, y: 0.1 } },
      { x: 1, y: 0.6, controlIn: { x: 0.7, y: 1 } }
    ]
  });
  const image = newObject("image", assetLayer, {
    id: "idb-image", x: 270, y: 10, w: 32, h: 32, assetId: asset.id,
    points: []
  });
  const legacyProject = createProject(`IDB v1 migration ${crypto.randomUUID()}`);
  legacyProject.formatVersion = 1;
  delete legacyProject.background;
  delete legacyProject.grid.align;
  delete legacyProject.grid.selectionMode;
  const legacyWallLayer = legacyProject.layers.find(layer => layer.type === "occlusion");
  const legacyWall = newObject("wall", legacyWallLayer, {
    id: "idb-v1-wall", x: 12, y: 24, w: 80, h: 0, thickness: 13,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  legacyWall.blocksVision = true;
  const legacyFogLayer = { ...legacyProject.layers.find(layer => layer.type === "lighting"), id: "idb-v1-fog-layer", type: "fog", order: 6 };
  legacyProject.layers.push(legacyFogLayer);
  legacyProject.objects.push(
    legacyWall,
    { id: "idb-v1-fog", type: "fog", layerId: legacyFogLayer.id, x: 0, y: 0, w: 1, h: 1,
      rotation: 0, opacity: 1, points: [] }
  );
  legacyProject.fog = { explored: [], visibleRegions: [], strokes: [], exploredTiles: {}, visibleTiles: {} };
  road.pathRaster = await rasterizeFreehandPath(road, {
    drawPath: drawPathRasterSource, project, assets: project.assets, layer: drawing
  });
  project.objects.push(road, river, wall, image);
  const checked = validateProject(project);
  let database = await openDatabase();
  try {
    await saveProject(database, checked);
    await saveProject(database, legacyProject);
    const abortId = `abort-${crypto.randomUUID()}`;
    const aborted = new Promise(resolve => {
      const transaction = database.transaction("projects", "readwrite");
      transaction.objectStore("projects").put({ id: abortId, name: "must not persist" });
      transaction.onabort = () => resolve(true);
      transaction.oncomplete = () => resolve(false);
      transaction.abort();
    });
    assert(await aborted, "A transação de teste não foi abortada.");
    assert(await loadProject(database, abortId) === undefined,
      "Uma gravação abortada deixou um projeto parcial no IndexedDB.");
    database.close();
    database = await openDatabase();
    const stored = await loadProject(database, checked.id);
    const storedLegacy = await loadProject(database, legacyProject.id);
    assert(stored, "O projeto não foi encontrado após abrir uma nova conexão IndexedDB.");
    const reopened = validateProject(stored);
    assert(storedLegacy, "O projeto v1 não foi encontrado após abrir uma nova conexão IndexedDB.");
    const migratedLegacy = validateProject(storedLegacy);
    assert(migratedLegacy.formatVersion === FORMAT_VERSION && migratedLegacy.background.color === "#4d5c41" &&
      migratedLegacy.objects.length === 1 && migratedLegacy.objects[0].id === legacyWall.id &&
      migratedLegacy.objects[0].thickness === 13 && !Object.hasOwn(migratedLegacy.objects[0], "blocksVision") &&
      migratedLegacy.layers.length === 6 && !Object.hasOwn(migratedLegacy, "fog"),
    "A migração v1 persistida perdeu dados do mapa além dos campos legados removidos.");
    assert(reopened.formatVersion === FORMAT_VERSION && reopened.terrainSurfaces.length === 2 &&
      reopened.floors.some(floor => floor.id === hiddenFloor.id && floor.visible === false) &&
      reopened.layers.filter(layer => layer.floorId === hiddenFloor.id).length === 6 &&
      reopened.layers.filter(layer => layer.floorId === hiddenFloor.id)
        .every(layer => layer.backgroundFill === false) &&
      reopened.terrainSurfaces.some(surface => surface.terrainMaterial === "grass") &&
      reopened.terrainSurfaces.some(surface => surface.terrainMaterial === "dirt") &&
      reopened.terrainSurfaces.every(surface => surface.tiles.length === 1) &&
      reopened.toolSettings.terrainBlend.mode === "blend" &&
      reopened.toolSettings.terrainBlend.width === 44 &&
      reopened.toolSettings.terrainBlend.intensity === 0.7 &&
      reopened.objects.find(object => object.id === road.id)?.edgeStyle === "blended" &&
      reopened.objects.find(object => object.id === road.id)?.noisePatternRotation === 35 &&
      reopened.objects.find(object => object.id === road.id)?.noisePatternOffsetX === 24 &&
      reopened.objects.find(object => object.id === road.id)?.pathRaster?.tiles.length > 0 &&
      reopened.objects.find(object => object.id === river.id)?.seed === 654 &&
      reopened.objects.find(object => object.id === wall.id)?.wallMode === "bezier" &&
      reopened.objects.find(object => object.id === wall.id)?.fillAssetId === asset.id &&
      reopened.objects.find(object => object.id === wall.id)?.textureScale === 0.8 &&
      reopened.assets[0].id === asset.id,
    "O IndexedDB não preservou o terreno, metadados dos caminhos ou asset embutido.");
    clearNoisePatternCache();
    const png = await renderFullMap(reopened, reopened.assets, {
      includeGrid: false, includeLighting: false, resolutionScale: 2, tileSize: 128
    });
    const bitmap = await createImageBitmap(png);
    try {
      assert(bitmap.width === 640 && bitmap.height === 480,
        "A exportação do projeto reaberto não respeitou a resolução selecionada.");
      assert(getNoisePatternDiagnostics().entries > 0,
        "A exportação não carregou o noise pattern local referenciado pelo projeto reaberto.");
      const verificationCanvas = document.createElement("canvas");
      verificationCanvas.width = bitmap.width;
      verificationCanvas.height = bitmap.height;
      const context = verificationCanvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      const pixel = context.getImageData(570, 30, 1, 1).data;
      assert(pixel[1] > 150 && pixel[1] > pixel[0],
        "A exportação após reabertura não incluiu o asset embutido.");
      await waitForPathRasterTiles(reopened.objects);
      const referenceCanvas = document.createElement("canvas");
      referenceCanvas.width = bitmap.width;
      referenceCanvas.height = bitmap.height;
      const referenceContext = referenceCanvas.getContext("2d", { willReadFrequently: true });
      renderMap(referenceContext, reopened, reopened.assets, {
        camera: { x: 0, y: 0, zoom: 2 }, width: bitmap.width, height: bitmap.height,
        grid: false, includeLighting: false, editor: false, bypassTerrainTiles: true
      });
      const exportedPixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const referencePixels = referenceContext.getImageData(0, 0, bitmap.width, bitmap.height).data;
      let maximumDelta = 0;
      let maximumDeltaPosition = null;
      let differentPixels = 0;
      const differenceBounds = { left: bitmap.width, top: bitmap.height, right: 0, bottom: 0 };
      for (let pixelIndex = 0; pixelIndex < bitmap.width * bitmap.height; pixelIndex++) {
        let pixelDelta = 0;
        for (let channel = 0; channel < 4; channel++) {
          const index = pixelIndex * 4 + channel;
          pixelDelta = Math.max(pixelDelta, Math.abs(exportedPixels[index] - referencePixels[index]));
        }
        if (pixelDelta) {
          differentPixels++;
          const x = pixelIndex % bitmap.width;
          const y = Math.floor(pixelIndex / bitmap.width);
          differenceBounds.left = Math.min(differenceBounds.left, x);
          differenceBounds.top = Math.min(differenceBounds.top, y);
          differenceBounds.right = Math.max(differenceBounds.right, x);
          differenceBounds.bottom = Math.max(differenceBounds.bottom, y);
        }
        if (pixelDelta > maximumDelta) {
          maximumDelta = pixelDelta;
          maximumDeltaPosition = {
            x: pixelIndex % bitmap.width,
            y: Math.floor(pixelIndex / bitmap.width)
          };
        }
      }
      const coreSamplePositions = [[260, 180], [378, 210], [260, 320], [400, 320]];
      const maximumCoreDelta = Math.max(...coreSamplePositions.flatMap(([x, y]) => {
        const index = (y * bitmap.width + x) * 4;
        return Array.from({ length: 4 }, (_, channel) =>
          Math.abs(exportedPixels[index + channel] - referencePixels[index + channel]));
      }));
      const maximumEdgeDelta = 24;
      const maximumDifferentPixelRatio = 0.02;
      assert(maximumDelta <= maximumEdgeDelta &&
        differentPixels <= bitmap.width * bitmap.height * maximumDifferentPixelRatio &&
        maximumCoreDelta <= 1,
        `Viewport e exportação divergiram em até ${maximumDelta} níveis de canal na posição ` +
        `${maximumDeltaPosition?.x},${maximumDeltaPosition?.y} (${differentPixels} pixels distintos, ` +
        `retângulo ${differenceBounds.left},${differenceBounds.top}–${differenceBounds.right},${differenceBounds.bottom}, ` +
        `${maximumCoreDelta} níveis em amostras internas de caminhos).`);
      referenceCanvas.width = 1;
      referenceCanvas.height = 1;
      verificationCanvas.width = 1;
      verificationCanvas.height = 1;
    } finally {
      bitmap.close();
    }
  } finally {
    try {
      await deleteProject(database, checked.id);
      await deleteProject(database, legacyProject.id);
    }
    finally { database.close(); }
  }
});
await testAsync("noise patterns locais validam manifesto, PNG, dimensões e cache", async () => {
  const patterns = await listNoisePatterns();
  assert(patterns.length >= 4 && new Set(patterns.map(pattern => pattern.id)).size === patterns.length,
    "O catálogo local está vazio ou contém identificadores repetidos.");
  for (const pattern of patterns) {
    const image = await loadNoisePattern(pattern.id);
    assert(image.width === pattern.width && image.height === pattern.height,
      `O pattern "${pattern.id}" não corresponde às dimensões declaradas.`);
  }
  const diagnostics = getNoisePatternDiagnostics();
  assert(diagnostics.entries > 0 && diagnostics.estimatedDecodedBytes > 0 &&
    diagnostics.estimatedDecodedBytes <= diagnostics.maximumDecodedBytes,
  "O cache local do catálogo não reporta consumo e limite coerentes.");
});
await testAsync("texturas importadas usam o preparo compartilhado em terreno, caminho, polígono e parede", async () => {
  const project = createProject("Shared texture fills");
  project.width = 240;
  project.height = 190;
  project.background = { color: "#17212a", texture: null };
  project.grid.visible = false;
  const textureCanvas = document.createElement("canvas");
  textureCanvas.width = 18;
  textureCanvas.height = 12;
  const textureContext = textureCanvas.getContext("2d");
  textureContext.fillStyle = "#e500d8";
  textureContext.fillRect(0, 0, 9, 12);
  textureContext.fillStyle = "#cf20ed";
  textureContext.fillRect(9, 0, 9, 12);
  const asset = {
    id: "shared-texture-qa", name: "irregular-organic.png",
    dataUrl: textureCanvas.toDataURL("image/png"), width: 18, height: 12
  };
  project.assets.push(asset);
  const background = project.layers.find(layer => layer.type === "background");
  const drawing = project.layers.find(layer => layer.type === "drawing");
  const occlusion = project.layers.find(layer => layer.type === "occlusion");
  const objects = [
    newObject("terrain", background, {
      id: "shared-texture-terrain", x: 8, y: 12, w: 70, h: 1, brushSize: 24,
      fillAssetId: asset.id, texture: null, points: [{ x: 0, y: .5 }, { x: 1, y: .5 }]
    }),
    newObject("path", drawing, {
      id: "shared-texture-road", x: 12, y: 54, w: 110, h: 34, pathKind: "road",
      pathWidth: 18, edgeStyle: "classic", fillAssetId: asset.id, texture: null,
      points: [{ x: 0, y: .7 }, { x: .45, y: .1 }, { x: 1, y: .55 }]
    }),
    newObject("polygon", drawing, {
      id: "shared-texture-polygon", x: 138, y: 14, w: 82, h: 52,
      fillAssetId: asset.id, texture: null, color: "#334455", outline: false,
      points: [{ x: 0, y: 0 }, { x: 1, y: .12 }, { x: .78, y: 1 }, { x: .16, y: .82 }]
    }),
    newObject("wall", occlusion, {
      id: "shared-texture-wall", x: 68, y: 110, w: 142, h: 46, thickness: 16,
      wallMode: "bezier", fillAssetId: asset.id, texture: null,
      points: [
        { x: 0, y: .7, controlOut: { x: .24, y: .05 } },
        { x: 1, y: .4, controlIn: { x: .72, y: 1 } }
      ]
    })
  ];
  await waitForTerrainAssets(objects, project.assets);
  for (const object of objects) {
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    renderMap(canvas.getContext("2d"), { ...project, objects: [object] }, project.assets, {
      camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
      grid: false, includeLighting: false, editor: false
    });
    const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    let magentaPixels = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index] > 140 && pixels[index + 1] < 100 && pixels[index + 2] > 140 && pixels[index + 3] > 0) {
        magentaPixels++;
      }
    }
    assert(magentaPixels > 20,
      `A ferramenta "${object.type}" não aplicou a textura importada pelo caminho compartilhado.`);
    canvas.width = canvas.height = 1;
  }
});
await testAsync("noise patterns multiescala têm detalhe e continuidade periódica", async () => {
  const patterns = await listNoisePatterns();
  const signatures = new Set();
  for (const pattern of patterns) {
    const image = await loadNoisePattern(pattern.id);
    assert(image.width === 512 && image.height === 512,
      `O pattern "${pattern.id}" não usa a resolução efetiva revisada.`);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, 512, 512).data;
    const levels = new Set();
    let verticalEdge = 0;
    let verticalInterior = 0;
    let horizontalEdge = 0;
    let horizontalInterior = 0;
    let signature = 0;
    for (let y = 0; y < 512; y++) {
      for (let x = 0; x < 512; x++) {
        const index = (y * 512 + x) * 4;
        const value = pixels[index];
        signature = (signature + value * ((y * 512 + x) % 97 + 1)) >>> 0;
        levels.add(value);
        assert(pixels[index + 3] === 255,
          `O pattern "${pattern.id}" não preservou o canal alfa opaco esperado.`);
        if (x + 1 < 512) verticalInterior += Math.abs(value - pixels[index + 4]);
        if (y + 1 < 512) horizontalInterior += Math.abs(value - pixels[index + 512 * 4]);
      }
      verticalEdge += Math.abs(pixels[y * 512 * 4] - pixels[(y * 512 + 511) * 4]);
    }
    for (let x = 0; x < 512; x++) {
      horizontalEdge += Math.abs(pixels[x * 4] - pixels[((511 * 512) + x) * 4]);
    }
    assert(levels.size >= 24,
      `O pattern "${pattern.id}" não contém detalhe tonal suficiente.`);
    assert(verticalEdge / 512 <= verticalInterior / (512 * 511) * 1.8 + 1 &&
      horizontalEdge / 512 <= horizontalInterior / (512 * 511) * 1.8 + 1,
    `O pattern "${pattern.id}" tem uma emenda periódica mais abrupta que o detalhe interno.`);
    signatures.add(signature);
    canvas.width = canvas.height = 1;
  }
  assert(signatures.size === patterns.length,
    "Os quatro noise patterns não mantiveram assinaturas visuais distintas.");
});
await testAsync("noise pattern de terreno é determinístico no renderer Canvas 2D", async () => {
  const pattern = (await listNoisePatterns()).find(item => item.compatibleTools.includes("terrain"));
  assert(pattern, "Não há pattern compatível com a ferramenta de terreno.");
  await loadNoisePattern(pattern.id);
  const project = createProject("Noise rendering");
  project.width = 128;
  project.height = 96;
  project.background = { color: "#c7b18b", texture: null };
  const layer = project.layers.find(item => item.type === "background");
  const stroke = newObject("terrain", layer, {
    x: 10, y: 20, w: 108, h: 1, brushSize: 30, strokeWidth: 30, opacity: 1,
    texture: "grass", brushPreset: "hard-round", brushMode: "soft", roughness: 0.2,
    seed: 45, noisePatternId: pattern.id, noisePatternScale: 0.8, noisePatternRotation: 15,
    noisePatternOffsetX: 12, noisePatternOffsetY: -16,
    noiseIntensity: 0.4, points: [{ x: 0, y: 0.5 }, { x: 0.5, y: 0.35 }, { x: 1, y: 0.5 }]
  });
  const snapshots = [];
  for (let index = 0; index < 2; index++) {
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.fillStyle = project.background.color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    drawTerrainStrokeToContext(context, stroke, project, [], layer);
    snapshots.push(context.getImageData(0, 0, canvas.width, canvas.height).data);
    canvas.width = 1;
    canvas.height = 1;
  }
  assert(snapshots[0].every((value, index) => value === snapshots[1][index]),
    "O mesmo stroke com os mesmos parâmetros gerou pixels diferentes.");
  assert(snapshots[0].some((value, index) => value !== (index % 4 === 3 ? 255 :
    index % 4 === 0 ? 199 : index % 4 === 1 ? 177 : 139)),
  "O stroke cartográfico não modificou os pixels de referência.");
  const coloredCanvas = document.createElement("canvas");
  coloredCanvas.width = project.width;
  coloredCanvas.height = project.height;
  const coloredContext = coloredCanvas.getContext("2d", { willReadFrequently: true });
  coloredContext.fillStyle = project.background.color;
  coloredContext.fillRect(0, 0, coloredCanvas.width, coloredCanvas.height);
  drawTerrainStrokeToContext(coloredContext, { ...stroke, noiseColor: "#e03020" }, project, [], layer);
  const colored = coloredContext.getImageData(0, 0, coloredCanvas.width, coloredCanvas.height).data;
  const covered = [];
  for (let index = 0; index < colored.length; index += 4) {
    assert(colored[index + 3] === snapshots[0][index + 3],
      "A colorização alterou a máscara alfa do ruído.");
    if (colored[index + 3] > 0) covered.push([colored[index], colored[index + 1], colored[index + 2]]);
  }
  assert(covered.length > 0 && Math.max(...covered.map(pixel => pixel[0])) >
    Math.max(...covered.map(pixel => pixel[2])) + 30 &&
    new Set(covered.map(pixel => pixel.join(","))).size > 8,
  "A cor selecionada ou a variação tonal do pattern não foi preservada.");
  coloredCanvas.width = 1;
  coloredCanvas.height = 1;
});
await testAsync("cache regional de terrenos ruidosos mantém pixels estáveis em zoom, pan e edição local", async () => {
  const pattern = (await listNoisePatterns()).find(item =>
    item.id === "terrain-grain" && item.compatibleTools.includes("terrain"));
  assert(pattern, "O pattern terrain-grain não está disponível para terrenos.");
  await loadNoisePattern(pattern.id);
  const project = createProject("Noisy terrain regional cache");
  project.width = 1800;
  project.height = 1200;
  project.background = { color: "#b9a17c", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  for (const [index, values] of [
    [0, { x: 80, y: 80, w: 340, h: 150, texture: "grass", noiseIntensity: 0.12 }],
    [1, { x: 270, y: 240, w: 340, h: 150, texture: "sand", noiseIntensity: 0.28 }],
    [2, { x: 460, y: 400, w: 340, h: 150, texture: "stone", noiseIntensity: 0.45 }]
  ]) {
    addObject(project, newObject("terrain", layer, {
      id: `noisy-terrain-region-${index}`,
      brushSize: 64,
      strokeWidth: 64,
      opacity: 0.84,
      brushPreset: "organic",
      roughness: 0.35,
      softness: 2,
      seed: 47 + index,
      noisePatternId: pattern.id,
      noisePatternScale: 0.75,
      points: [
        { x: 0.05, y: 0.55 }, { x: 0.24, y: 0.25 }, { x: 0.53, y: 0.72 },
        { x: 0.78, y: 0.3 }, { x: 0.95, y: 0.58 }
      ],
      ...values
    }), layer.id);
  }
  setViewportTileCacheEnabled(false);
  setRendererDiagnosticsEnabled(true);
  const captureCanvas = document.createElement("canvas");
  captureCanvas.width = 960;
  captureCanvas.height = 640;
  const captureContext = captureCanvas.getContext("2d", { willReadFrequently: true });
  const capturePixels = canvas => {
    captureContext.clearRect(0, 0, captureCanvas.width, captureCanvas.height);
    captureContext.drawImage(canvas, 0, 0);
    return new Uint8ClampedArray(captureContext.getImageData(0, 0,
      captureCanvas.width, captureCanvas.height).data);
  };
  const difference = (expected, pixels) => {
    let channels = 0;
    let alphaChannels = 0;
    let maximum = 0;
    let first = -1;
    for (let index = 0; index < expected.length; index++) {
      const delta = Math.abs(expected[index] - pixels[index]);
      if (delta) {
        channels++;
        if (index % 4 === 3) alphaChannels++;
        else maximum = Math.max(maximum, delta);
        if (first < 0) first = index;
      }
    }
    return { channels, alphaChannels, maximum, first };
  };
  const renderPixels = (context, canvas, options) => {
    renderMap(context, project, [], options);
    return capturePixels(canvas);
  };
  const waitForTiles = async minimumSize => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const diagnostics = getRendererDiagnostics();
      if (diagnostics.terrainTileCache.pendingBuilds === 0 &&
          diagnostics.terrainTileCache.size >= minimumSize) return diagnostics;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error(`O preparo regional não terminou: ${JSON.stringify(getRendererDiagnostics().terrainTileCache)}.`);
  };
  const assertRegionPixels = (expected, actual, label) => {
    const delta = difference(expected, actual);
    assert(delta.alphaChannels === 0 && delta.maximum <= 3,
      `${label}: ${JSON.stringify(delta)}.`);
  };
  try {
    for (const zoom of [0.5, 1, 2]) {
      clearRendererCache();
      resetRendererDiagnostics();
      const directCanvas = document.createElement("canvas");
      directCanvas.width = 960;
      directCanvas.height = 640;
      const directContext = directCanvas.getContext("2d");
      const cachedCanvas = document.createElement("canvas");
      cachedCanvas.width = 960;
      cachedCanvas.height = 640;
      const cachedContext = cachedCanvas.getContext("2d");
      assert(directContext.getContextAttributes().willReadFrequently === false &&
        cachedContext.getContextAttributes().willReadFrequently === false,
      "A comparação não usou o contexto Canvas 2D padrão da aplicação.");
      const options = {
        camera: { x: 0, y: 0, zoom },
        width: 960,
        height: 640,
        grid: false,
        includeLighting: false,
        editor: true
      };
      const directFirst = renderPixels(directContext, directCanvas,
        { ...options, bypassTerrainTiles: true });
      const directRepeated = renderPixels(directContext, directCanvas,
        { ...options, bypassTerrainTiles: true });
      assert(!difference(directFirst, directRepeated).channels,
        `A primeira renderização direta divergiu da repetição em zoom ${zoom}×: ` +
        `${JSON.stringify(difference(directFirst, directRepeated))}.`);

      clearRendererCache();
      resetRendererDiagnostics();
      const coldOutput = renderPixels(cachedContext, cachedCanvas, options);
      const cold = getRendererDiagnostics();
      const coldDelta = difference(directRepeated, coldOutput);
      assert(!difference(directRepeated, coldOutput).channels &&
        cold.counters.terrainTileNoiseColdFallbacks > 0 &&
        cold.terrainTileCache.pendingBuilds > 0,
      `O primeiro frame não preservou o desenho direto enquanto as regiões eram preparadas: ` +
      `${JSON.stringify({ delta: coldDelta, counters: cold.counters })}.`);
      const expectedTiles = zoom === 0.5 ? 12 : zoom === 1 ? 4 : 1;
      const prepared = await waitForTiles(expectedTiles);
      const cachedFirst = renderPixels(cachedContext, cachedCanvas, options);
      const cachedRepeated = renderPixels(cachedContext, cachedCanvas, options);
      const repeated = getRendererDiagnostics();
      assertRegionPixels(directRepeated, cachedFirst,
        `O cache regional divergiu do desenho direto em zoom ${zoom}×`);
      assert(!difference(cachedFirst, cachedRepeated).channels,
        `O cache regional mudou os pixels em uma renderização repetida no zoom ${zoom}×.`);
      assert((prepared.counters.terrainTileBuildsCompleted ?? 0) > 0 &&
        (repeated.counters.terrainTileHits ?? 0) > 0 &&
        !repeated.counters.terrainTileNoiseBypasses,
      `O cache regional não reutilizou tiles ruidosos no zoom ${zoom}×: ` +
      `${JSON.stringify(repeated.counters)}.`);

      const panOptions = { ...options, camera: { x: -32, y: -16, zoom } };
      const directPan = renderPixels(directContext, directCanvas,
        { ...panOptions, bypassTerrainTiles: true });
      const cachedPan = renderPixels(cachedContext, cachedCanvas, panOptions);
      assertRegionPixels(directPan, cachedPan,
        `O pan reutilizado divergiu do desenho direto em zoom ${zoom}×`);
      const hitsBeforeEdit = getRendererDiagnostics().counters.terrainTileHits ?? 0;
      if (zoom === 1) {
        const crossingOptions = { ...options, camera: { x: -512, y: -16, zoom } };
        const directCrossing = renderPixels(directContext, directCanvas,
          { ...crossingOptions, bypassTerrainTiles: true });
        const cachedCrossing = renderPixels(cachedContext, cachedCanvas, crossingOptions);
        const crossingDiagnostics = getRendererDiagnostics();
        assertRegionPixels(directCrossing, cachedCrossing,
          "O pan que cruza a fronteira combinou regiões prontas e fallback sem costura");
        assert(crossingDiagnostics.counters.terrainTileNoiseLayerFallbacks > 0 &&
          crossingDiagnostics.terrainTileCache.pendingBuilds > 0,
        "O pan com regiões pendentes não usou o fallback direto da camada inteira.");
        await waitForTiles(6);
        const warmedCrossing = renderPixels(cachedContext, cachedCanvas, crossingOptions);
        assertRegionPixels(directCrossing, warmedCrossing,
          "As regiões preparadas durante o pan divergiram do desenho direto");
      }
      if (zoom === 1) {
        const rebuildsBeforeEdit = getRendererDiagnostics().counters.terrainTileRebuilds ?? 0;
        const editedStroke = project.objects.find(object => object.id === "noisy-terrain-region-0");
        editedStroke.noiseIntensity = 0.2;
        invalidateRenderScene(project);
        invalidateTerrainTiles(project.id, [editedStroke]);
        const directEdited = renderPixels(directContext, directCanvas,
          { ...panOptions, bypassTerrainTiles: true });
        const coldEdited = renderPixels(cachedContext, cachedCanvas, panOptions);
        assertRegionPixels(directEdited, coldEdited,
          "A edição local divergiu durante a reconstrução regional");
        await waitForTiles(expectedTiles);
        const cachedEdited = renderPixels(cachedContext, cachedCanvas, panOptions);
        const editedDiagnostics = getRendererDiagnostics();
        assertRegionPixels(directEdited, cachedEdited,
          "A edição local divergiu do desenho direto");
        assert(editedDiagnostics.counters.terrainTilesInvalidated === 1 &&
          editedDiagnostics.counters.terrainTileRebuilds === rebuildsBeforeEdit + 1 &&
          (editedDiagnostics.counters.terrainTileHits ?? 0) > hitsBeforeEdit,
        `A edição não invalidou somente a região afetada: ${JSON.stringify(editedDiagnostics.counters)}.`);
      }
      const diagnostics = getRendererDiagnostics();
      assert(diagnostics.terrainTileCache.estimatedBytes <= diagnostics.terrainTileCache.maxBytes &&
        diagnostics.noiseDestinationReadback.estimatedBytes <= diagnostics.noiseDestinationReadback.maxBytes,
      `Os buffers regionais excederam o limite estimado em zoom ${zoom}×.`);
      directCanvas.width = directCanvas.height = 1;
      cachedCanvas.width = cachedCanvas.height = 1;
    }
    clearRendererCache();
    resetRendererDiagnostics();
    const zoomDirectCanvas = document.createElement("canvas");
    zoomDirectCanvas.width = 960;
    zoomDirectCanvas.height = 640;
    const zoomDirectContext = zoomDirectCanvas.getContext("2d");
    const zoomCachedCanvas = document.createElement("canvas");
    zoomCachedCanvas.width = 960;
    zoomCachedCanvas.height = 640;
    const zoomCachedContext = zoomCachedCanvas.getContext("2d");
    const zoomBaseOptions = {
      width: 960, height: 640, grid: false, includeLighting: false, editor: true
    };
    for (const [zoom, expectedCacheSize] of [[0.5, 12], [1, 16], [2, 17]]) {
      const zoomOptions = { ...zoomBaseOptions, camera: { x: 0, y: 0, zoom } };
      const directAtZoom = renderPixels(zoomDirectContext, zoomDirectCanvas,
        { ...zoomOptions, bypassTerrainTiles: true });
      renderPixels(zoomCachedContext, zoomCachedCanvas, zoomOptions);
      const preparedAtZoom = await waitForTiles(expectedCacheSize);
      const cachedAtZoom = renderPixels(zoomCachedContext, zoomCachedCanvas, zoomOptions);
      assertRegionPixels(directAtZoom, cachedAtZoom,
        `A variante regional não preservou a qualidade no zoom ${zoom}×`);
      assert(preparedAtZoom.terrainTileCache.size >= expectedCacheSize,
        `O cache não reteve variantes regionais para zoom ${zoom}×.`);
    }
    const beforeZoomReuse = getRendererDiagnostics();
    const zoomBackOptions = { ...zoomBaseOptions, camera: { x: 0, y: 0, zoom: 0.5 } };
    const directAfterZoomBack = renderPixels(zoomDirectContext, zoomDirectCanvas,
      { ...zoomBackOptions, bypassTerrainTiles: true });
    const cachedAfterZoomBack = renderPixels(zoomCachedContext, zoomCachedCanvas, zoomBackOptions);
    const afterZoomReuse = getRendererDiagnostics();
    assertRegionPixels(directAfterZoomBack, cachedAfterZoomBack,
      "A variante regional reutilizada após zoom divergiu do desenho direto");
    assert(afterZoomReuse.counters.terrainTileBuildsScheduled ===
        beforeZoomReuse.counters.terrainTileBuildsScheduled &&
      afterZoomReuse.counters.terrainTileRebuilds === beforeZoomReuse.counters.terrainTileRebuilds &&
      afterZoomReuse.counters.terrainTileHits > beforeZoomReuse.counters.terrainTileHits,
    "Retornar a um zoom já preparado reconstruiu tiles em vez de reutilizar as regiões.");
    const warmedZoomPanOptions = {
      ...zoomBackOptions, camera: { x: -32, y: -16, zoom: 0.5 }
    };
    const directAfterPan = renderPixels(zoomDirectContext, zoomDirectCanvas,
      { ...warmedZoomPanOptions, bypassTerrainTiles: true });
    const cachedAfterPan = renderPixels(zoomCachedContext, zoomCachedCanvas, warmedZoomPanOptions);
    assertRegionPixels(directAfterPan, cachedAfterPan,
      "O pan após alternar zooms divergiu da referência direta");
    assert(getRendererDiagnostics().terrainTileCache.estimatedBytes <=
      getRendererDiagnostics().terrainTileCache.maxBytes,
    "As variantes de resolução excederam o limite de memória do cache.");
    zoomDirectCanvas.width = zoomDirectCanvas.height = 1;
    zoomCachedCanvas.width = zoomCachedCanvas.height = 1;
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
    setViewportTileCacheEnabled(true);
  }
});
await testAsync("cache regional não compõe fallback ruidoso parcial sob pressão de memória", async () => {
  const pattern = (await listNoisePatterns()).find(item =>
    item.id === "terrain-grain" && item.compatibleTools.includes("terrain"));
  assert(pattern, "O pattern terrain-grain não está disponível para a regressão de pressão de cache.");
  await loadNoisePattern(pattern.id);
  const project = createProject("Noisy terrain full-map cache pressure");
  project.width = 1800;
  project.height = 1200;
  project.background = { color: "#b9a17c", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  for (const [index, values] of [
    [0, { x: 80, y: 80, w: 340, h: 150, texture: "grass", noiseIntensity: 0.12 }],
    [1, { x: 270, y: 240, w: 340, h: 150, texture: "sand", noiseIntensity: 0.28 }],
    [2, { x: 460, y: 400, w: 340, h: 150, texture: "stone", noiseIntensity: 0.45 }]
  ]) {
    addObject(project, newObject("terrain", layer, {
      id: `cache-pressure-terrain-${index}`,
      brushSize: 64,
      strokeWidth: 64,
      opacity: 0.84,
      brushPreset: "organic",
      roughness: 0.35,
      softness: 2,
      seed: 47 + index,
      noisePatternId: pattern.id,
      noisePatternScale: 0.75,
      points: [
        { x: 0.05, y: 0.55 }, { x: 0.24, y: 0.25 }, { x: 0.53, y: 0.72 },
        { x: 0.78, y: 0.3 }, { x: 0.95, y: 0.58 }
      ],
      ...values
    }), layer.id);
  }

  const renderOutput = (context, canvas, zoom, bypassTerrainTiles = false) => {
    const width = Math.round(project.width * zoom);
    const height = Math.round(project.height * zoom);
    canvas.width = width;
    canvas.height = height;
    renderMap(context, project, [], {
      camera: { x: 0, y: 0, zoom },
      width,
      height,
      grid: false,
      includeLighting: false,
      editor: true,
      bypassTerrainTiles
    });
  };
  const compareCanvases = (expected, actual) => {
    const width = expected.width;
    const height = expected.height;
    const stripHeight = 128;
    const expectedReadback = document.createElement("canvas");
    const actualReadback = document.createElement("canvas");
    expectedReadback.width = actualReadback.width = width;
    expectedReadback.height = actualReadback.height = stripHeight;
    const expectedContext = expectedReadback.getContext("2d", { willReadFrequently: true });
    const actualContext = actualReadback.getContext("2d", { willReadFrequently: true });
    if (!expectedContext || !actualContext) {
      throw new Error("Não foi possível criar os canvases de comparação por faixas.");
    }
    let channels = 0;
    let alphaChannels = 0;
    let maximum = 0;
    for (let top = 0; top < height; top += stripHeight) {
      const currentHeight = Math.min(stripHeight, height - top);
      expectedContext.clearRect(0, 0, width, stripHeight);
      actualContext.clearRect(0, 0, width, stripHeight);
      expectedContext.drawImage(expected, 0, top, width, currentHeight, 0, 0, width, currentHeight);
      actualContext.drawImage(actual, 0, top, width, currentHeight, 0, 0, width, currentHeight);
      const expectedPixels = expectedContext.getImageData(0, 0, width, currentHeight).data;
      const actualPixels = actualContext.getImageData(0, 0, width, currentHeight).data;
      for (let index = 0; index < expectedPixels.length; index++) {
        const delta = Math.abs(expectedPixels[index] - actualPixels[index]);
        if (!delta) continue;
        channels++;
        if (index % 4 === 3) alphaChannels++;
        else maximum = Math.max(maximum, delta);
      }
    }
    expectedReadback.width = expectedReadback.height = 1;
    actualReadback.width = actualReadback.height = 1;
    return { channels, alphaChannels, maximum };
  };
  const waitFor = async predicate => {
    for (let attempt = 0; attempt < 1200; attempt++) {
      const diagnostics = getRendererDiagnostics();
      if (predicate(diagnostics)) return diagnostics;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error(`O estado esperado do cache não foi atingido: ${JSON.stringify(getRendererDiagnostics().terrainTileCache)}.`);
  };
  const directCanvas = document.createElement("canvas");
  const regionalCanvas = document.createElement("canvas");
  const directContext = directCanvas.getContext("2d");
  const regionalContext = regionalCanvas.getContext("2d");
  assert(directContext?.getContextAttributes().willReadFrequently === false &&
    regionalContext?.getContextAttributes().willReadFrequently === false,
  "A regressão não usou o contexto Canvas 2D padrão da aplicação.");

  clearRendererCache();
  setRendererDiagnosticsEnabled(true);
  try {
    renderOutput(directContext, directCanvas, 2, true);
    clearRendererCache();
    resetRendererDiagnostics();
    renderOutput(regionalContext, regionalCanvas, 2);
    const oversized = getRendererDiagnostics();
    assert(oversized.counters.terrainTileCacheWorkingSetBypasses === 1 &&
      oversized.terrainTileCache.estimatedVisibleWorkingSetBytes > oversized.terrainTileCache.maxBytes &&
      oversized.terrainTileCache.size === 0 &&
      oversized.terrainTileCache.pendingBuilds === 0,
    `O mapa integral 2× não evitou a preparação de um conjunto ruidoso maior que o orçamento: ${JSON.stringify(oversized)}.`);
    const fullMapDifference = compareCanvases(directCanvas, regionalCanvas);
    assert(fullMapDifference.channels === 0,
      `O fallback do mapa integral 2× perdeu conteúdo do terrain-grain: ${JSON.stringify(fullMapDifference)}.`);

    const preparationCanvas = document.createElement("canvas");
    const preparationContext = preparationCanvas.getContext("2d");
    if (!preparationContext) throw new Error("Não foi possível criar a superfície de preparação regional.");
    clearRendererCache();
    resetRendererDiagnostics();
    renderOutput(preparationContext, preparationCanvas, 1.5);
    const scalePrepared = await waitFor(diagnostics =>
      diagnostics.terrainTileCache.pendingBuilds === 0 &&
      diagnostics.terrainTileCache.size === 12);
    const evictionsBeforeScaleChange = scalePrepared.counters.terrainTilesEvicted ?? 0;
    const directPressureCanvas = document.createElement("canvas");
    const regionalPressureCanvas = document.createElement("canvas");
    const directPressureContext = directPressureCanvas.getContext("2d");
    const regionalPressureContext = regionalPressureCanvas.getContext("2d");
    renderOutput(directPressureContext, directPressureCanvas, 1.25, true);
    renderOutput(regionalPressureContext, regionalPressureCanvas, 1.25);
    const partiallyPrepared = await waitFor(diagnostics =>
      (diagnostics.counters.terrainTilesEvicted ?? 0) > evictionsBeforeScaleChange &&
      diagnostics.terrainTileCache.pendingBuilds > 0);
    renderOutput(regionalPressureContext, regionalPressureCanvas, 1.25);
    const pressureDifference = compareCanvases(directPressureCanvas, regionalPressureCanvas);
    const pressureDiagnostics = getRendererDiagnostics();
    assert(pressureDifference.channels === 0 &&
      pressureDiagnostics.counters.terrainTileNoiseLayerFallbacks > 0 &&
      pressureDiagnostics.terrainTileCache.estimatedBytes <= pressureDiagnostics.terrainTileCache.maxBytes,
    `A evicção permitiu composição ruidosa parcial: ${JSON.stringify({
      difference: pressureDifference,
      evictions: pressureDiagnostics.counters.terrainTilesEvicted,
      pendingBuilds: partiallyPrepared.terrainTileCache.pendingBuilds,
      cache: pressureDiagnostics.terrainTileCache
    })}.`);
    await waitFor(diagnostics => diagnostics.terrainTileCache.pendingBuilds === 0);
    const tileHitsBeforeExport = getRendererDiagnostics().counters.terrainTileHits ?? 0;
    const pressurePng = await renderFullMap(project, [], {
      includeGrid: false, includeLighting: false, resolutionScale: 1, tileSize: 512
    });
    const pressureBitmap = await createImageBitmap(pressurePng);
    try {
      assert(pressureBitmap.width === project.width && pressureBitmap.height === project.height,
        "A exportação após pressão/evicção não respeitou as dimensões integrais do mapa.");
      assert((getRendererDiagnostics().counters.terrainTileHits ?? 0) === tileHitsBeforeExport,
        "A exportação após pressão/evicção reutilizou tiles regionais do editor.");
    } finally {
      pressureBitmap.close();
    }
    directCanvas.width = directCanvas.height = 1;
    regionalCanvas.width = regionalCanvas.height = 1;
    preparationCanvas.width = preparationCanvas.height = 1;
    directPressureCanvas.width = directPressureCanvas.height = 1;
    regionalPressureCanvas.width = regionalPressureCanvas.height = 1;
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
  }
});
await testAsync("terreno ruidoso mantém projeto ao reabrir e exporta PNG sem reutilizar tiles do editor", async () => {
  const pattern = (await listNoisePatterns()).find(item =>
    item.id === "terrain-grain" && item.compatibleTools.includes("terrain"));
  assert(pattern, "O pattern terrain-grain não está disponível para persistência.");
  await loadNoisePattern(pattern.id);
  const project = createProject("Noisy regional cache persistence");
  project.width = 320;
  project.height = 200;
  project.background = { color: "#b9a17c", texture: null };
  project.grid.visible = false;
  const layer = project.layers.find(item => item.type === "background");
  addObject(project, newObject("terrain", layer, {
    x: 24, y: 28, w: 260, h: 110, brushSize: 48, strokeWidth: 48,
    opacity: 0.84, texture: "grass", brushPreset: "organic", roughness: 0.3,
    seed: 319, noisePatternId: pattern.id, noisePatternScale: 0.75,
    noiseIntensity: 0.28,
    points: [{ x: 0.04, y: 0.56 }, { x: 0.28, y: 0.24 },
      { x: 0.56, y: 0.73 }, { x: 0.94, y: 0.42 }]
  }), layer.id);
  const checkedProject = validateProject(project);
  let database = await openDatabase();
  setRendererDiagnosticsEnabled(true);
  try {
    await saveProject(database, checkedProject);
    database.close();
    database = await openDatabase();
    const stored = await loadProject(database, checkedProject.id);
    assert(stored, "O projeto de terreno ruidoso não foi reaberto no IndexedDB.");
    const reopened = validateProject(stored);
    assert(reopened.objects.some(object => object.type === "terrain" &&
      object.noisePatternId === pattern.id && object.noiseIntensity === 0.28),
    "A reabertura não preservou o noise pattern ou a intensidade do terreno.");

    clearRendererCache();
    setRendererDiagnosticsEnabled(true);
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 200;
    const context = canvas.getContext("2d");
    renderMap(context, reopened, reopened.assets, {
      camera: { x: 0, y: 0, zoom: 1 }, width: 320, height: 200,
      grid: false, includeLighting: false, editor: true
    });
    for (let attempt = 0; attempt < 200; attempt++) {
      const diagnostics = getRendererDiagnostics();
      if (diagnostics.terrainTileCache.pendingBuilds === 0 &&
          diagnostics.terrainTileCache.size > 0) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const warmedCache = getRendererDiagnostics();
    assert(warmedCache.terrainTileCache.pendingBuilds === 0 &&
      warmedCache.terrainTileCache.size > 0,
    "O cache regional não terminou de preparar o projeto reaberto.");
    const hitsBeforeExport = warmedCache.counters.terrainTileHits ?? 0;
    clearNoisePatternCache();
    const png = await renderFullMap(reopened, reopened.assets, {
      includeGrid: false, includeLighting: false, resolutionScale: 2, tileSize: 128
    });
    const bitmap = await createImageBitmap(png);
    try {
      assert(bitmap.width === 640 && bitmap.height === 400,
        "O PNG do projeto reaberto não respeitou a escala 2×.");
      assert((getNoisePatternDiagnostics().entries ?? 0) > 0,
        "A exportação não recarregou o pattern local do projeto persistido.");
      assert((getRendererDiagnostics().counters.terrainTileHits ?? 0) === hitsBeforeExport,
        "A exportação reutilizou os tiles regionais exclusivos do editor.");
    } finally {
      bitmap.close();
      canvas.width = canvas.height = 1;
    }
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
    await deleteProject(database, checkedProject.id);
    database.close();
  }
});
await testAsync("cache mantém referenciados tiles persistidos de terreno e caminhos durante limpeza", async () => {
  const project = createProject("Pinned persisted raster tiles");
  project.width = 128;
  project.height = 128;
  const background = project.layers.find(layer => layer.type === "background");
  const drawing = project.layers.find(layer => layer.type === "drawing");
  const dataUrl = testPngDataUrl(512, 512);
  project.terrainSurfaces = [{
    id: "pinned-terrain-surface",
    layerId: background.id,
    beforeObjectId: null,
    tiles: [{ x: 0, y: 0, dataUrl }]
  }];
  const path = newObject("path", drawing, {
    id: "pinned-path-raster",
    x: 0, y: 0, w: 128, h: 128,
    pathKind: "road", pathWidth: 8,
    creationMode: "freehand",
    points: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }],
    pathRaster: { version: 1, tileSize: 512, tiles: [{ x: 0, y: 0, dataUrl }] }
  });
  project.objects.push(path);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const context = canvas.getContext("2d");
  const options = {
    camera: { x: 0, y: 0, zoom: 1 }, width: 128, height: 128,
    grid: false, includeLighting: false, editor: true
  };
  setRendererDiagnosticsEnabled(false);
  clearRendererCache();
  await Promise.all([waitForTerrainSurfaceTiles(project), waitForPathRasterTiles([path])]);
  setRendererDiagnosticsEnabled(true);
  resetRendererDiagnostics();
  try {
    renderMap(context, project, project.assets, options);
    assert((getRendererDiagnostics().counters.decodedImagesReleased ?? 0) === 0,
      "A limpeza inicial liberou imagens ainda referenciadas pelos rasters do projeto.");
    await new Promise(resolve => setTimeout(resolve, 2100));
    resetRendererDiagnostics();
    renderMap(context, project, project.assets, options);
    const diagnostics = getRendererDiagnostics();
    assert((diagnostics.counters.decodedImagesReleased ?? 0) === 0 &&
      (diagnostics.counters.decodedImageCacheMisses ?? 0) === 0,
    "A limpeza periódica liberou tiles ativos e provocou novas decodificações.");
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
    resetRendererDiagnostics();
    canvas.width = canvas.height = 1;
  }
});
await testAsync("composição de ruído combinada preserva alfa e aproxima a fórmula de referência em até um nível", async () => {
  const pattern = (await listNoisePatterns()).find(item => item.compatibleTools.includes("terrain"));
  assert(pattern, "Não há pattern compatível com a ferramenta de terreno.");
  const source = await loadNoisePattern(pattern.id);
  const width = 96;
  const height = 64;
  const coverage = document.createElement("canvas");
  coverage.width = width;
  coverage.height = height;
  const coverageContext = coverage.getContext("2d", { willReadFrequently: true });
  coverageContext.lineWidth = 19;
  coverageContext.lineCap = "round";
  coverageContext.lineJoin = "round";
  coverageContext.beginPath();
  coverageContext.moveTo(4, 49);
  coverageContext.bezierCurveTo(25, 2, 67, 63, 91, 14);
  coverageContext.stroke();

  const makeCanvas = () => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, "#18364b");
    gradient.addColorStop(1, "#d4a875");
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    context.clearRect(44, 24, 8, 8);
    context.globalAlpha = 0.73;
    return { canvas, context };
  };
  const makeNoiseCanvas = () => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(source, 0, 0, width, height);
    return canvas;
  };
  const reference = makeCanvas();
  const noise = makeNoiseCanvas();
  const coveragePixels = coverageContext.getImageData(0, 0, width, height).data;
  const noisePixels = noise.getContext("2d", { willReadFrequently: true })
    .getImageData(0, 0, width, height).data;
  const referenceImage = reference.context.getImageData(0, 0, width, height);
  const amount = 0.82 * reference.context.globalAlpha;
  const tint = [0xe0, 0x30, 0x20];
  for (let index = 0; index < referenceImage.data.length; index += 4) {
    const coverageAlpha = coveragePixels[index + 3] / 255;
    const noiseAlpha = noisePixels[index + 3] / 255;
    if (referenceImage.data[index + 3] === 0 || coverageAlpha === 0 || noiseAlpha === 0) continue;
    const luma = (noisePixels[index] * 0.2126 + noisePixels[index + 1] * 0.7152 +
      noisePixels[index + 2] * 0.0722) / 255;
    const factor = 1 + (luma - 0.5) * 2 * 0.4 * amount * coverageAlpha * noiseAlpha;
    const tintAmount = amount * coverageAlpha * noiseAlpha * (0.2 + luma * 0.35);
    for (let channel = 0; channel < 3; channel++) {
      const original = referenceImage.data[index + channel];
      const minimum = original === 0 ? 0 : 1;
      const maximum = original === 255 ? 255 : 254;
      const varied = original * factor;
      referenceImage.data[index + channel] = Math.max(minimum, Math.min(maximum,
        Math.round(varied * (1 - tintAmount) + tint[channel] * factor * tintAmount)));
    }
  }
  reference.context.putImageData(referenceImage, 0, 0);

  const actual = makeCanvas();
  const undiagnosed = makeCanvas();
  const initialDestinationPixels = actual.context.getImageData(0, 0, width, height).data;
  const noiseSample = makeNoiseCanvas();
  const undiagnosedNoiseSample = makeNoiseCanvas();
  const diagnosticsWereEnabled = getRendererDiagnostics().enabled;
  let noiseDiagnostics;
  let undiagnosedDiagnostics;
  resetRendererDiagnostics();
  setRendererDiagnosticsEnabled(true);
  try {
    applyNoiseVariation(actual.context, 0, 0, coverage, noiseSample, 0.82, "#e03020");
    noiseDiagnostics = getRendererDiagnostics();
    setRendererDiagnosticsEnabled(false);
    resetRendererDiagnostics();
    applyNoiseVariation(undiagnosed.context, 0, 0, coverage, undiagnosedNoiseSample, 0.82, "#e03020");
    undiagnosedDiagnostics = getRendererDiagnostics();
  } finally {
    setRendererDiagnosticsEnabled(diagnosticsWereEnabled);
    resetRendererDiagnostics();
  }
  assert(noiseDiagnostics.counters.noiseDestinationReadbackCalls === 1 &&
    noiseDiagnostics.counters.noisePatternReadbackCalls === 1,
    "O diagnóstico não contabilizou as duas leituras do ruído.");
  assert(noiseDiagnostics.counters.noiseDestinationReadPixels === width * height &&
    noiseDiagnostics.counters.noisePatternReadPixels === width * height,
    "O diagnóstico não contabilizou as áreas lidas.");
  const combinedNoisePixels = noiseSample.getContext("2d", { willReadFrequently: true })
    .getImageData(0, 0, width, height).data;
  let expectedActivePixels = 0;
  let expectedCompositedPixels = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let index = 3; index < combinedNoisePixels.length; index += 4) {
    if (combinedNoisePixels[index] === 0) continue;
    const pixelIndex = index >> 2;
    const x = pixelIndex % width;
    const y = Math.floor(pixelIndex / width);
    expectedActivePixels++;
    if (initialDestinationPixels[index] !== 0) expectedCompositedPixels++;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const activeRegion = noiseDiagnostics.noiseActiveRegions[0];
  assert(noiseDiagnostics.noiseActiveRegions.length === 1 &&
    activeRegion.width === width && activeRegion.height === height &&
    activeRegion.activePixels === expectedActivePixels &&
    activeRegion.bounds?.x === minX && activeRegion.bounds?.y === minY &&
    activeRegion.bounds?.width === maxX - minX + 1 &&
    activeRegion.bounds?.height === maxY - minY + 1 &&
    activeRegion.boundsPixels === (maxX - minX + 1) * (maxY - minY + 1) &&
    noiseDiagnostics.counters.noisePixelsWithAlpha === expectedActivePixels &&
    noiseDiagnostics.counters.noisePixelsComposited === expectedCompositedPixels &&
    noiseDiagnostics.phases.noiseActiveRegionDiagnostics.calls === 1,
  "O diagnóstico não correspondeu aos pixels ativos, bounds e pixels compostos.");
  assert(Object.keys(undiagnosedDiagnostics.counters).length === 0 &&
    Object.keys(undiagnosedDiagnostics.phases).length === 0,
  "O caminho sem diagnósticos realizou contagem ou medição adicional.");
  const expectedPixels = reference.context.getImageData(0, 0, width, height).data;
  const actualPixels = actual.context.getImageData(0, 0, width, height).data;
  const undiagnosedPixels = undiagnosed.context.getImageData(0, 0, width, height).data;
  let maximumColorDelta = 0;
  for (let index = 0; index < actualPixels.length; index += 4) {
    assert(actualPixels[index] === undiagnosedPixels[index] &&
      actualPixels[index + 1] === undiagnosedPixels[index + 1] &&
      actualPixels[index + 2] === undiagnosedPixels[index + 2] &&
      actualPixels[index + 3] === undiagnosedPixels[index + 3],
    "Habilitar os diagnósticos alterou os pixels da composição.");
    assert(actualPixels[index + 3] === expectedPixels[index + 3],
      "A composição combinada alterou o alfa do destino.");
    for (let channel = 0; channel < 3; channel++) {
      maximumColorDelta = Math.max(maximumColorDelta,
        Math.abs(actualPixels[index + channel] - expectedPixels[index + channel]));
    }
  }
  assert(maximumColorDelta <= 1,
    `A composição combinada excedeu um nível de diferença de cor (${maximumColorDelta}).`);
  coverage.width = coverage.height = 1;
  noise.width = noise.height = reference.canvas.width = reference.canvas.height = 1;
  actual.canvas.width = actual.canvas.height = undiagnosed.canvas.width = undiagnosed.canvas.height = 1;
  noiseSample.width = noiseSample.height = undiagnosedNoiseSample.width =
    undiagnosedNoiseSample.height = 1;
});
await testAsync("noise preserva a transparência da textura importada em intensidades altas", async () => {
  const patterns = (await listNoisePatterns()).filter(item => item.compatibleTools.includes("terrain"));
  assert(patterns.length >= 2, "Não há variedade suficiente de noise patterns de terreno para o teste.");
  for (const pattern of patterns) await loadNoisePattern(pattern.id);
  const textureCanvas = document.createElement("canvas");
  textureCanvas.width = textureCanvas.height = 4;
  const textureContext = textureCanvas.getContext("2d");
  textureContext.fillStyle = "#d0a060";
  textureContext.fillRect(0, 0, 2, 4);
  const asset = {
    id: "transparent-terrain-texture", name: "transparent.png",
    dataUrl: textureCanvas.toDataURL("image/png"), width: 4, height: 4
  };
  const project = createProject("Noise alpha preservation");
  project.width = 96;
  project.height = 96;
  project.background = { color: "#182838", texture: null };
  project.assets.push(asset);
  const layer = project.layers.find(item => item.type === "background");
  const stroke = newObject("terrain", layer, {
    id: "transparent-texture-stroke", x: 8, y: 48, w: 80, h: 1,
    brushSize: 36, strokeWidth: 36, textureScale: 1, fillAssetId: asset.id,
    noisePatternScale: 1, noiseIntensity: 1,
    brushPreset: "hard-round", softness: 0,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
  });
  await waitForTerrainAssets([stroke], project.assets);
  const render = (patternId, intensity) => {
    const canvas = document.createElement("canvas");
    canvas.width = project.width;
    canvas.height = project.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    drawTerrainStrokeToContext(context, {
      ...stroke, noisePatternId: patternId, noiseIntensity: intensity
    }, project, project.assets, layer);
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const transparentIndex = (48 * project.width + 14) * 4;
  for (const pattern of patterns) {
    const base = render(pattern.id, 0);
    for (const intensity of [0.25, 0.6, 1]) {
      const noisy = render(pattern.id, intensity);
      let changedCoveredColor = false;
      for (let index = 0; index < noisy.length; index += 4) {
        assert(noisy[index + 3] === base[index + 3],
          `O pattern ${pattern.id} alterou o alfa com intensidade ${intensity}.`);
        if (base[index + 3] > 0) {
          if ([0, 1, 2].some(channel => noisy[index + channel] !== base[index + channel])) {
            changedCoveredColor = true;
          }
          assert([0, 1, 2].every(channel => noisy[index + channel] > 0 &&
            noisy[index + channel] < 255),
          `O pattern ${pattern.id} criou pixels pretos ou brancos na intensidade ${intensity}.`);
        }
      }
      assert(base[transparentIndex + 3] === 0 && noisy[transparentIndex + 3] === 0,
        `O pattern ${pattern.id} preencheu a região originalmente transparente.`);
      if (intensity === 1) {
        assert(changedCoveredColor, `O pattern ${pattern.id} não modulou pixels cobertos na intensidade máxima.`);
      }
    }
  }
});
document.body.dataset.failed = String(results.filter(result => result.startsWith("FAIL")).length);
updateResults();
