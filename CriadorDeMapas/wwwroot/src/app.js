import {
  addObject, createLayer, createProject, layerAllows, sortLayers, moveObjectsToLayer, newObject, validateProject,
  MAX_MAP_DIMENSION, MAX_PROJECT_OBJECTS, MAX_PROJECT_TERRAIN_CHARS,
  MAX_PROJECT_TERRAIN_SURFACES, MAX_PROJECT_TERRAIN_TILES, projectAssetCharacterCountExceedsLimit
} from "./model.js";
import { parseProjectFile, serializeProjectFile } from "./project-file.js";
import {
  distanceToSegment, isSimplePolygon, objectBounds, objectIntersectsRectangle, objectLocalPoint,
  flattenSmoothCurve, normalizePointsToBounds, objectWorldPoints, polylineSegments, screenToWorld,
  smoothCurveSegments, snapGridPoint,
  worldToScreen, zoomAt
} from "./geometry.js";
import { DocumentHistory } from "./history.js";
import {
  deletePrefab, deleteProject, listAssetMetadata, listAssets, listPrefabs, listProjectSummaries, loadProject, openDatabase,
  removeAsset, saveAsset, saveAssetMetadata, savePrefab, saveProject, scanAssetLibrarySnapshot
} from "./storage.js";
import {
  assetPathDetails, filterAndPageAssets, getAssetLibraryFacets, getAssetThumbnail, getAssetThumbnailDiagnostics,
  normalizeAssetMetadata, prepareProjectAssetReplacement, reconcileFolderAssets, setAssetThumbnail,
  summarizeAssetLibrary, walkAssetDirectory
} from "./asset-library.js";
import {
  createAssetThumbnail, fileToAsset, getAssetImportDiagnostics, resetAssetImportDiagnostics,
  setAssetImportDiagnosticsEnabled
} from "./asset-import.js";
import { createCanvas2DRenderer } from "./canvas-renderer.js";
import {
  clearRendererCache, getRendererDiagnostics, invalidateAssetCache,
  estimatePngExportWorkingSet, invalidateRenderScene, invalidateTerrainTiles, recordRendererMetric, renderMap,
  resetRendererDiagnostics, setRendererDiagnosticsEnabled, setRenderInvalidator, setViewportTileCacheEnabled,
  drawPanPreviewFrame, drawPathRasterSource, drawTerrainStrokeToContext, waitForTerrainAssets
} from "./renderer.js";
import { layerTypeForObjectType, resolveToolLayer } from "./layer-policy.js";
import {
  detachTerrainAnchorsFromObjects, layerDuplicationImpact, layerRemovalImpact,
  prepareLayerDuplication, prepareLayerRemoval
} from "./layer-operations.js";
import {
  floorDuplicationImpact, floorRemovalImpact, prepareFloorDuplication, prepareFloorRemoval,
  resolveVisibleFloor
} from "./floor-operations.js";
import { getToolHelp } from "./tool-help.js";
import { BRUSH_PRESETS } from "./brush-presets.js";
import { migrateLegacyTerrain, rasterizeTerrainOperation } from "./terrain-surface.js";
import { rasterizeFreehandPath } from "./path-raster.js";
import { listNoisePatterns, loadNoisePattern } from "./noise-patterns.js";
import { flattenWallPath } from "./wall-geometry.js";
import {
  checkWallEndpointConnection, connectWallEndpoints, connectWallOpening,
  connectedWallMovementIds, createWallTopology, disconnectWallEndpoint, moveWallAnchor,
  removeWallRelationships, remapWallRelationships, unlinkWallOpening,
  WALL_ENDPOINT_SNAP_TOLERANCE, WALL_TOPOLOGY_VERSION
} from "./wall-topology.js";
import { eraseVectorStrokesAt } from "./stroke-eraser.js";
import {
  appendDistributedObjects, appendDistributionRoutePoint, createObjectDistributionPlanner,
  finishObjectDistribution, MAX_DISTRIBUTION_ASSETS, MAX_DISTRIBUTION_OBJECTS
} from "./object-distribution.js";
import {
  filterSelectableObjects, normalizeSelectionFilter, isSelectableObject,
  SELECTABLE_OBJECT_TYPES, SELECTION_TYPE_LABELS, selectionFilterForTypes
} from "./selection-filter.js";
import {
  planLightBlockingSelection, summarizeLightBlockingSelection, withLightBlockingState
} from "./light-occlusion.js";
import { createPrefab, preparePrefabInsertion } from "./prefabs.js";
import { createFrameScheduler } from "./frame-scheduler.js";
import { inspectPngBlob } from "./png-validation.js";
import { prepareLocalExport } from "./local-export-destinations.js";

const byId = id => document.getElementById(id);

function configureNoisePatternSelect(select, selectedId, tool) {
  select.replaceChildren(new Option("Sem pattern de ruído", ""));
  for (const pattern of noisePatterns) {
    if (pattern.compatibleTools.includes(tool)) select.add(new Option(pattern.name, pattern.id));
  }
  select.value = selectedId ?? "";
  if (select.value !== (selectedId ?? "")) select.value = "";
}

function reportMissingProjectNoisePatterns(sourceProject) {
  const missing = [...new Set(sourceProject.objects.map(object => object.noisePatternId)
    .filter(id => id && !noisePatterns.some(pattern => pattern.id === id)))];
  if (missing.length) {
    announce(`Noise pattern(s) ausente(s) no catálogo local: ${missing.join(", ")}. O renderizador usa o acabamento procedural de fallback.`);
  }
}

function applyNoisePatternSelection(pattern, tool, parameters = pattern?.parameters) {
  if (tool === "terrain") {
    paintSettings.noisePatternId = pattern?.id ?? null;
    if (parameters) {
      paintSettings.noisePatternScale = parameters.scale;
      paintSettings.noisePatternRotation = parameters.rotation;
      paintSettings.noisePatternOffsetX = parameters.offsetX ?? 0;
      paintSettings.noisePatternOffsetY = parameters.offsetY ?? 0;
      paintSettings.noiseIntensity = parameters.intensity;
    }
    byId("paint-noise-pattern").value = pattern?.id ?? "";
    byId("paint-noise-scale").value = String(paintSettings.noisePatternScale);
    byId("paint-noise-rotation").value = String(paintSettings.noisePatternRotation);
    byId("paint-noise-offset-x").value = String(paintSettings.noisePatternOffsetX);
    byId("paint-noise-offset-y").value = String(paintSettings.noisePatternOffsetY);
    byId("paint-noise-intensity").value = String(paintSettings.noiseIntensity);
    byId("paint-noise-color").value = paintSettings.noiseColor;
  } else {
    const kind = tool === "river" ? "river" : "road";
    pathSettings[`${kind}NoisePatternId`] = pattern?.id ?? null;
    if (parameters) {
      pathSettings.noisePatternScale = parameters.scale;
      pathSettings.noisePatternRotation = parameters.rotation;
      pathSettings.noisePatternOffsetX = parameters.offsetX ?? 0;
      pathSettings.noisePatternOffsetY = parameters.offsetY ?? 0;
      pathSettings.noiseIntensity = parameters.intensity;
    }
    byId("path-noise-pattern").value = pattern?.id ?? "";
    byId("path-noise-scale").value = String(pathSettings.noisePatternScale);
    byId("path-noise-rotation").value = String(pathSettings.noisePatternRotation);
    byId("path-noise-offset-x").value = String(pathSettings.noisePatternOffsetX);
    byId("path-noise-offset-y").value = String(pathSettings.noisePatternOffsetY);
    byId("path-noise-intensity").value = String(pathSettings.noiseIntensity);
    byId("path-noise-color").value = pathSettings.noiseColor;
  }
  render();
}

function loadToolSettings(tool) {
  const saved = project.toolSettings;
  paintSettings.color = saved.terrainColor;
  paintSettings.colorEnabled = saved.terrainColorEnabled;
  paintSettings.noiseColor = saved.terrainNoiseColor;
  paintSettings.blendMode = saved.terrainBlend.mode;
  paintSettings.blendWidth = saved.terrainBlend.width;
  paintSettings.blendIntensity = saved.terrainBlend.intensity;
  eraserSettings = { ...saved.eraser };
  const edge = saved[tool === "river" ? "riverEdge" : "roadEdge"];
  Object.assign(pathSettings, {
    edgeIntensity: edge.intensity,
    edgeWidth: edge.width,
    edgeOpacity: edge.opacity,
    edgeNoise: edge.noise,
    edgeSoftness: edge.softness,
    noiseColor: edge.noiseColor
  });
}

function persistToolSettings(tool = activeTool) {
  project.toolSettings.terrainColor = paintSettings.color;
  project.toolSettings.terrainColorEnabled = paintSettings.colorEnabled;
  project.toolSettings.terrainNoiseColor = paintSettings.noiseColor;
  project.toolSettings.terrainBlend = {
    mode: paintSettings.blendMode,
    width: paintSettings.blendWidth,
    intensity: paintSettings.blendIntensity
  };
  project.toolSettings.eraser = { ...eraserSettings };
  if (tool === "road" || tool === "river") {
    const kind = tool === "river" ? "riverEdge" : "roadEdge";
    project.toolSettings[kind] = {
      intensity: pathSettings.edgeIntensity,
      width: pathSettings.edgeWidth,
      opacity: pathSettings.edgeOpacity,
      noise: pathSettings.edgeNoise,
      softness: pathSettings.edgeSoftness,
      noiseColor: pathSettings.noiseColor
    };
  }
  scheduleAutosave();
}

async function applyNoisePatternPayload(payload) {
  const pattern = noisePatterns.find(item => item.id === payload?.patternId);
  const tool = payload?.tool;
  const parameters = payload?.parameters;
  if (!pattern || !pattern.compatibleTools.includes(tool) || !parameters ||
      !Number.isFinite(parameters.scale) || parameters.scale < 0.1 || parameters.scale > 5 ||
      !Number.isFinite(parameters.rotation) || parameters.rotation < -180 || parameters.rotation > 180 ||
      !Number.isFinite(parameters.offsetX) || Math.abs(parameters.offsetX) > MAX_MAP_DIMENSION ||
      !Number.isFinite(parameters.offsetY) || Math.abs(parameters.offsetY) > MAX_MAP_DIMENSION ||
      !Number.isFinite(parameters.intensity) || parameters.intensity < 0 || parameters.intensity > 1) {
    throw new Error("A seleção de noise pattern recebida pelo editor é inválida ou incompatível.");
  }
  await loadNoisePattern(pattern.id);
  applyNoisePatternSelection(pattern, tool, parameters);
  announce(`Noise pattern "${pattern.name}" selecionado no visualizador.`);
}
const canvas = byId("map-canvas");
let canvasContext = null;
let canvasRenderer = null;
let activeRenderer = null;
const query = new URLSearchParams(window.location.search);
if (query.get("viewportCache") === "1") setViewportTileCacheEnabled(true);
window.AtlasE2EDiagnostics = Object.freeze({
  get: () => ({
    project: clone(project),
    activeFloorId,
    activeLayerId,
    selectedIds: selectedIds.slice(),
    saveStatus: byId("save-status")?.textContent?.trim() ?? "",
    projectDirty,
    databaseReady: Boolean(database),
    history: history.getDiagnostics(),
    homeVisible: !byId("project-home").hidden,
    editorVisible: !byId("editor-shell").hidden
  }),
  waitForSaved: async (timeoutMs = 10_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!projectDirty && byId("save-status")?.textContent?.includes("Salvo neste dispositivo")) {
        await pendingSavePromise.catch(() => {});
        return clone(project);
      }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error("O autosave não terminou dentro do tempo esperado.");
  },
  persistNow: async () => {
    await saveProjectSnapshot(clone(project));
    projectDirty = false;
    lastSavedProject = clone(project);
    byId("save-status").className = "save-status";
    byId("save-status").innerHTML = "<span></span> Salvo neste dispositivo";
    return clone(project);
  }
});
if (query.get("rendererDebug") === "1") {
  setRendererDiagnosticsEnabled(true);
  window.AtlasRendererDiagnostics = Object.freeze({
    get: getRendererDiagnostics,
    reset: resetRendererDiagnostics
  });
}
const assetDebugEnabled = query.get("assetDebug") === "1";

const toolLabels = {
  select: "Selecionar", pan: "Mover câmera", draw: "Desenho livre", line: "Linha", polygon: "Polígono",
  road: "Estrada", river: "Rio",
  terrain: "Terreno", erase: "Borracha", wall: "Parede", door: "Porta", window: "Janela",
  light: "Luz", lightRegion: "Área de luz",
  stamp: "Carimbo", text: "Texto"
};

let database;
let project = createProject();
let activeTool = "select";
let activeLayerId = project.layers[1].id;
let activeFloorId = project.floors[0]?.id ?? null;
let floorDialogOperation = null;
let floorDialogReturnFocus = null;
let toolLayerResolution = null;
let lineMode = "line";
let terrainMode = "brush";
let pathCreationMode = "bezier";
let wallTextureTargetId = null;
let wallTextureDraftAssetId = "";
let wallSettings = {
  mode: "line", closed: false, thickness: 8, color: "#bfc3bb", texture: "stone",
  textureScale: 1, textureRotation: 0, textureOffsetX: 0, textureOffsetY: 0, fillAssetId: null
};
let wallEndpointEdit = null;
let wallEndpointHover = null;
let selectedIds = [];
let selectionFilter = (() => {
  try { return normalizeSelectionFilter(JSON.parse(localStorage.getItem("atlas-selection-filter") ?? "{}")); }
  catch { return normalizeSelectionFilter(null); }
})();
let camera = { x: 0, y: 0, zoom: 0.7 };
let currentPointer = { x: 0, y: 0 };
let currentPointerAlt = false;
let pointerInsideCanvas = false;
let interaction = null;
let terrainOperationInProgress = false;
let pathRasterizationInProgress = false;
let polygonPoints = [];
let lastPolygonClick = null;
let spacePressed = false;
let saveTimer = 0;
let saveGeneration = 0;
let pendingSavePromise = Promise.resolve();
let projectDirty = false;
let lastSavedProject = null;
let pendingLeaveDecision = null;
let homeProjectSummaries = [];
let brushPresetInitialized = false;
let assets = [];
let assetLibraryMetadata = new Map();
const assetThumbnailErrors = new Set();
const assetThumbnailLoaded = new Set();
let currentAssetAuditReport = null;
let assetAuditDisplayLimit = 120;
let selectedAssetForManagementId = "";
let assetMetadataTargetId = "";
let assetReplacementPreview = null;
let prefabs = [];
let selectedPrefabId = "";
let pendingPrefabPlacement = null;
let activeTextureAssetId = "";
let selectedTokenAssetId = "";
let stampSettings = {
  scale: 1, rotation: 0, opacity: 1, randomRotation: false, randomScale: false, blocksLight: false
};
let stampMode = "stamp";
let distributionAssetIds = new Set();
let distributionProbabilities = {};
let distributionSettings = {
  brushSize: 180, density: 4, scaleMin: 0.7, scaleMax: 1.3,
  rotationMin: -180, rotationMax: 180, varyOpacity: false,
  opacityMin: 0.65, opacityMax: 1, minSpacing: 42, seed: 1,
  avoidOverlap: true, restrictToMap: true, layerId: ""
};
let pendingDistribution = null;
let paintSettings = {
  mode: "soft", preset: "soft", size: 36, opacity: 1, softness: 4, roughness: 0.4,
  blendMode: "paint", blendWidth: 32, blendIntensity: 0.8,
  color: "#62764e", colorEnabled: false,
  textureScale: 1, textureRotation: 0, textureOffsetX: 0, textureOffsetY: 0,
  noisePatternId: null, noisePatternScale: 1, noisePatternRotation: 0,
  noisePatternOffsetX: 0, noisePatternOffsetY: 0, noiseIntensity: 0.25,
  noiseColor: "#ffffff", erase: false
};
let paintTextureCustomized = false;
let pathPoints = [];
let lastPathClick = null;
let pathSettings = {
  width: 24, opacity: 1, textureScale: 1, textureRotation: 0, edgeStyle: "classic",
  edgeIntensity: 1, edgeWidth: 1, edgeOpacity: 1, edgeNoise: 0, edgeSoftness: 0,
  roadColor: "#9b7650", riverColor: "#579bb0",
  roadTexture: "dirt", riverTexture: "stone", roadAssetId: null, riverAssetId: null,
  roadNoisePatternId: null, riverNoisePatternId: null, noisePatternScale: 1,
  noisePatternRotation: 0, noisePatternOffsetX: 0, noisePatternOffsetY: 0, noiseIntensity: 0.25,
  noiseColor: "#ffffff"
};
let eraserSettings = { size: 32, shape: "circle" };
let noisePatterns = [];
let assetDisplayLimit = 120;
let assetQuickDisplayLimit = 8;
let assetPickerMode = "";
let assetPickerReplacementSourceId = "";
let assetPickerReplacementTargetId = "";
let pathTextureTarget = null;
let textEditState = null;
const renderScheduler = createFrameScheduler(() => {
  recordRendererMetric("scheduledRenderExecutions");
  renderScheduledFrame();
});
let activeAssetImport = null;
let pngExportController = null;
let activeAssetImportCompletion = Promise.resolve();
let resolveActiveAssetImport = null;
let assetImportHideTimer = 0;
const assetImportSummary = {
  completed: 0, skipped: 0, failed: 0, warnings: 0, inserted: 0, pending: 0, files: 0, sourceBytes: 0,
  failuresByStage: {}
};
let thumbnailGenerationQueue = Promise.resolve();
const thumbnailImageAssets = new WeakMap();
const thumbnailObserver = typeof IntersectionObserver === "function"
  ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      thumbnailObserver.unobserve(entry.target);
      queueAssetThumbnail(entry.target, thumbnailImageAssets.get(entry.target));
    }
  })
  : null;
const history = new DocumentHistory(100);
let historyLimitWarningShown = false;
let historySnapshotForLighting = null;
let historySnapshotForDayNight = null;
const dayNightColors = { day: "#fff4d6", dawn: "#f2a06e", dusk: "#cf735f", night: "#8ba5e8" };

if (assetDebugEnabled) {
  setAssetImportDiagnosticsEnabled(true);
  window.AtlasAssetDiagnostics = Object.freeze({
    get: () => {
      const assetReferences = project.objects.flatMap(object => [object.assetId, object.fillAssetId]).filter(Boolean);
      const embeddedCharacters = assets.reduce((total, asset) => total + (asset.dataUrl?.length ?? 0), 0);
      return {
        enabled: true,
        libraryAssets: assets.length,
        mapAssetReferences: assetReferences.length,
        uniqueReferencedAssetIds: new Set(assetReferences).size,
        embeddedDataUrlCharacters: embeddedCharacters,
        estimatedEmbeddedBytes: Math.floor(embeddedCharacters * 3 / 4),
        sourceBytesLastImport: activeAssetImport?.sourceBytes ?? assetImportSummary.sourceBytes,
        import: { ...assetImportSummary },
        importResources: getAssetImportDiagnostics(),
        history: history.getDiagnostics(),
        thumbnails: getAssetThumbnailDiagnostics(),
        renderer: getRendererDiagnostics(),
        javascriptHeap: performance.memory ? {
          usedBytes: performance.memory.usedJSHeapSize,
          totalBytes: performance.memory.totalJSHeapSize,
          limitBytes: performance.memory.jsHeapSizeLimit
        } : null
      };
    },
    importFiles: files => importAssets(files),
    reset: () => {
      resetAssetImportDiagnostics();
      Object.assign(assetImportSummary, {
        completed: 0, skipped: 0, failed: 0, warnings: 0, inserted: 0, pending: 0, files: 0, sourceBytes: 0,
        failuresByStage: {}
      });
    }
  });
}

function announce(message) {
  byId("live-status").textContent = message;
}

function textLayerMigrationInfo(value) {
  const layers = new Map((Array.isArray(value?.layers) ? value.layers : [])
    .map(layer => [layer?.id, layer?.type]));
  const objects = Array.isArray(value?.objects) ? value.objects : [];
  const movedCount = objects.filter(object =>
    object?.type === "text" && layers.get(object.layerId) !== "text").length;
  return {
    movedCount,
    required: ![...layers.values()].includes("text") || movedCount > 0
  };
}

function announceTextLayerMigration(movedCount) {
  if (movedCount) announce(`${movedCount} texto(s) de um projeto antigo foram transferidos para a camada Texto. A posição e as propriedades do texto foram preservadas; a camada foi colocada junto à camada de desenho.`);
}

function queueAssetThumbnail(image, asset) {
  if (!asset || !image.isConnected) return;
  const task = async () => {
    if (!image.isConnected || assets.find(item => item.id === asset.id) !== asset) return;
    let source = null;
    try {
      const cached = getAssetThumbnail(asset);
      if (cached) {
        image.src = cached;
        assetThumbnailLoaded.add(asset.id);
        return;
      }
      const sourceDataUrl = asset.dataUrl;
      source = new Image();
      source.src = sourceDataUrl;
      await source.decode();
      if (asset.dataUrl !== sourceDataUrl) return;
      const thumbnail = await createAssetThumbnail(source);
      if (!image.isConnected || assets.find(item => item.id === asset.id) !== asset) return;
      setAssetThumbnail(asset, thumbnail);
      assetThumbnailErrors.delete(asset.id);
      assetThumbnailLoaded.add(asset.id);
      image.src = getAssetThumbnail(asset) ?? thumbnail;
    } catch {
      assetThumbnailErrors.add(asset.id);
      assetThumbnailLoaded.delete(asset.id);
      image.dataset.thumbnailError = "true";
      image.alt = `${asset.name} (miniatura indisponível)`;
      image.title = "A miniatura não pôde ser preparada; o asset original permanece no projeto.";
    } finally {
      source?.removeAttribute("src");
    }
  };
  thumbnailGenerationQueue = thumbnailGenerationQueue.then(task, task);
}

function bindAssetThumbnail(image, asset) {
  const cached = getAssetThumbnail(asset);
  if (cached) {
    image.src = cached;
    return;
  }
  thumbnailImageAssets.set(image, asset);
  if (thumbnailObserver) thumbnailObserver.observe(image);
  else queueAssetThumbnail(image, asset);
}

function assetDimensions(asset, requestedScale = 1) {
  const baseScale = Math.min(1, 360 / asset.width, MAX_MAP_DIMENSION / asset.height);
  const baseWidth = asset.width * baseScale;
  const baseHeight = asset.height * baseScale;
  const safeScale = Math.min(requestedScale, MAX_MAP_DIMENSION * 2 / baseWidth, MAX_MAP_DIMENSION * 2 / baseHeight);
  return { width: baseWidth * safeScale, height: baseHeight * safeScale };
}

function messageForError(error) {
  if (error instanceof DOMException && error.name === "QuotaExceededError") {
    return "O armazenamento local está cheio. Exporte o projeto e libere espaço antes de continuar.";
  }
  return error instanceof Error ? error.message : "Ocorreu um erro inesperado.";
}

function showError(error) {
  byId("save-status").className = "save-status error";
  byId("save-status").innerHTML = "<span></span> Falha";
  announce(`Erro: ${messageForError(error)}`);
  window.alert(messageForError(error));
}

function clone(value) {
  if (Array.isArray(value?.assets) && Array.isArray(value?.objects)) {
    const objectMetadata = value.objects.map(({ pathRaster, ...object }) => object);
    const snapshot = structuredClone({ ...value, assets: [], objects: objectMetadata });
    snapshot.assets = value.assets.slice();
    snapshot.objects = value.objects.map((object, index) => {
      const copied = snapshot.objects[index];
      if (object.pathRaster) copied.pathRaster = object.pathRaster;
      return copied;
    });
    if (Array.isArray(value.terrainSurfaces)) {
      snapshot.terrainSurfaces = value.terrainSurfaces.map(surface => ({
        ...surface,
        tiles: surface.tiles.slice()
      }));
    }
    return snapshot;
  }
  return structuredClone(value);
}

function currentLayer() {
  const scopedLayers = sortLayers(project).filter(layer =>
    layer.floorId === null || layer.floorId === activeFloorId);
  return scopedLayers.find(layer => layer.id === activeLayerId) ??
    scopedLayers.find(layer => layer.floorId === activeFloorId && layer.type === "drawing") ??
    scopedLayers[0] ?? sortLayers(project)[0];
}

function currentFloor() {
  const floor = project.floors?.find(item => item.id === activeFloorId && item.visible);
  const activeOrder = project.floors?.find(item => item.id === activeFloorId)?.order;
  return floor ?? resolveVisibleFloor(project.floors ?? [], activeOrder);
}

function resetFloorInteraction() {
  if (interaction?.before) {
    project = interaction.before;
    invalidateRenderScene(project);
  }
  interaction = null;
  pendingDistribution = null;
  pendingPrefabPlacement = null;
  distributionSettings.layerId = "";
  polygonPoints = [];
  pathPoints = [];
  lastPathClick = null;
  lastPolygonClick = null;
  wallEndpointEdit = null;
  wallEndpointHover = null;
  selectedIds = [];
  canvas.style.cursor = "default";
}

function switchActiveFloor(floorId) {
  const floor = project.floors?.find(item => item.id === floorId && item.visible);
  if (!floor || floor.id === activeFloorId) return false;
  if (terrainOperationInProgress || pathRasterizationInProgress) {
    renderFloors();
    announce("Aguarde a operação atual terminar antes de trocar de andar.");
    return false;
  }
  resetFloorInteraction();
  activeFloorId = floor.id;
  activeLayerId = sortLayers(project).find(layer =>
    layer.floorId === floor.id && layer.type === "drawing")?.id ??
    sortLayers(project).find(layer => layer.floorId === floor.id)?.id ??
    sortLayers(project).find(layer => layer.floorId === null)?.id;
  ensureActiveToolLayer(false);
  renderFloors();
  renderLayers();
  updateToolSettings();
  updateSelection();
  byId("layer-status").textContent = `Andar: ${floor.name} · Camada: ${currentLayer().name}`;
  announce(`Andar ativo: ${floor.name}.`);
  return true;
}

function toolLayerModes(tool) {
  return {
    line: tool === "line" ? lineMode : undefined,
    terrain: tool === "terrain" ? terrainMode : undefined
  };
}

function pathDrawingActive() {
  return activeTool === "road" || activeTool === "river";
}

function wallDrawingActive() {
  return activeTool === "wall" && wallSettings.mode !== "line";
}

function pathModeInstructions(kind = activeTool) {
  if (pathCreationMode === "brush") {
    return `Arraste para desenhar ${kind === "river" ? "o rio" : "a estrada"} livremente; Escape cancela.`;
  }
  return "Clique para inserir âncoras; Enter ou clique duplo conclui; Backspace remove a última âncora; Escape cancela.";
}

function setBrushPreset(id) {
  const preset = BRUSH_PRESETS.find(item => item.id === id);
  if (!preset) throw new Error(`Predefinição de pincel desconhecida: ${id}`);
  paintSettings.preset = preset.id;
  paintSettings.mode = preset.mode;
  paintSettings.softness = preset.softness;
  paintSettings.roughness = preset.roughness;
  if (!paintTextureCustomized) {
    byId("terrain-texture").value = preset.texture;
    activeTextureAssetId = "";
  }
  byId("paint-mode").value = preset.mode;
  byId("paint-softness").value = String(preset.softness);
  byId("paint-roughness").value = String(preset.roughness);
  document.querySelectorAll("[data-brush-preset]").forEach(button => {
    const selected = button.dataset.brushPreset === preset.id;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  byId("brush-preset-description").textContent = preset.description;
  scheduleRender();
}

function ensureToolLayer(tool = activeTool, announceChange = true) {
  const resolution = resolveToolLayer(project, tool, activeLayerId, toolLayerModes(tool), activeFloorId);
  if (tool === activeTool) toolLayerResolution = resolution;
  if (resolution.status === "unrestricted" || resolution.status === "ready") return true;
  if (resolution.status === "redirect") {
    const previousName = resolution.activeLayer?.name ?? "nenhuma camada ativa";
    activeLayerId = resolution.layer.id;
    if (tool === activeTool) toolLayerResolution = resolveToolLayer(project, tool, activeLayerId, toolLayerModes(tool));
    renderLayers();
    byId("layer-status").textContent = `Camada: ${currentLayer().name}`;
    if (announceChange) {
      const layerType = layerTypeForObjectType(resolution.objectType);
      const category = project.layers.find(layer =>
        layer.type === layerType && layer.floorId === activeFloorId)?.name ?? resolution.layer.name;
      announce(`Esta ferramenta funciona na camada ${category}. Você estava em "${previousName}"; redirecionei para "${resolution.layer.name}".`);
    }
    return true;
  }
  if (announceChange) {
    const target = resolution.layer;
    const reason = resolution.unavailableReason === "locked" ? "bloqueada" :
      resolution.unavailableReason === "hidden" ? "oculta" : "indisponível";
    if (target) announce(`Não há camada compatível editável para ${toolLabels[tool]}. A camada "${target.name}" está ${reason}; mostre-a ou desbloqueie-a${resolution.canCreate ? " ou crie outra camada compatível" : ""}.`);
    else announce(`Não há camada compatível para ${toolLabels[tool]}. Crie uma camada de tipo compatível antes de editar.`);
  }
  if (tool === activeTool) renderLayerPolicyNotice(byId("tool-settings"));
  return false;
}

function ensureActiveToolLayer(announceChange = true) {
  return ensureToolLayer(activeTool, announceChange);
}

function reconcileActiveToolLayer() {
  const resolution = resolveToolLayer(project, activeTool, activeLayerId, toolLayerModes(activeTool), activeFloorId);
  ensureActiveToolLayer(false);
  renderLayers();
  updateToolSettings();
  if (resolution.status === "redirect") {
    const type = layerTypeForObjectType(resolution.objectType);
    const category = project.layers.find(layer => layer.type === type)?.name ?? currentLayer().name;
    return `Esta ferramenta funciona na camada ${category}; redirecionei para "${currentLayer().name}".`;
  }
  if (resolution.status === "missing" || resolution.status === "unavailable") {
    return `Não há camada compatível editável para ${toolLabels[activeTool]}; mostre ou desbloqueie uma camada adequada.`;
  }
  return "";
}

function createCompatibleLayer() {
  const resolution = resolveToolLayer(project, activeTool, activeLayerId, toolLayerModes(activeTool));
  if (!resolution.canCreate || !resolution.layerType) {
    announce("Não é possível criar outra camada compatível. Mostre ou desbloqueie a camada lógica existente.");
    return;
  }
  const before = clone(project);
  const siblings = project.layers.filter(layer => layer.type === resolution.layerType);
  const layer = createLayer(resolution.layerType, Math.max(-1, ...project.layers.map(item => item.order)) + 1,
    `${project.layers.find(item => item.type === resolution.layerType)?.name ?? resolution.layerType} ${siblings.length + 1}`);
  layer.floorId = activeFloorId;
  project.layers.push(layer);
  activeLayerId = layer.id;
  pushHistory(before, "Camada compatível criada");
  renderLayers();
  updateToolSettings();
  byId("layer-status").textContent = `Camada: ${layer.name}`;
  announce(`Camada "${layer.name}" criada e selecionada para ${toolLabels[activeTool]}.`);
}

function compatibleLayer(type) {
  const layer = currentLayer();
  return layerAllows(layer, type) ? layer : null;
}

function alignedMovement(ids, delta) {
  if (!project.grid.align) return delta;
  const moving = project.objects.filter(object => ids.includes(object.id));
  const stationary = project.objects.filter(object => !ids.includes(object.id) &&
    project.layers.find(layer => layer.id === object.layerId)?.visible &&
    (project.layers.find(layer => layer.id === object.layerId)?.floorId === null ||
      project.layers.find(layer => layer.id === object.layerId)?.floorId === activeFloorId));
  const movingBounds = moving.map(object => objectBounds(object));
  if (!movingBounds.length) return delta;
  const group = {
    left: Math.min(...movingBounds.map(bounds => bounds.x)) + delta.x,
    right: Math.max(...movingBounds.map(bounds => bounds.x + bounds.w)) + delta.x,
    top: Math.min(...movingBounds.map(bounds => bounds.y)) + delta.y,
    bottom: Math.max(...movingBounds.map(bounds => bounds.y + bounds.h)) + delta.y
  };
  const tolerance = 8 / camera.zoom;
  let adjustX = 0;
  let adjustY = 0;
  let bestX = tolerance;
  let bestY = tolerance;
  for (const object of stationary) {
    const bounds = objectBounds(object);
    const xTargets = [bounds.x, bounds.x + bounds.w / 2, bounds.x + bounds.w];
    const yTargets = [bounds.y, bounds.y + bounds.h / 2, bounds.y + bounds.h];
    for (const edge of [group.left, (group.left + group.right) / 2, group.right]) {
      for (const target of xTargets) {
        const difference = target - edge;
        if (Math.abs(difference) < bestX) { bestX = Math.abs(difference); adjustX = difference; }
      }
    }
    for (const edge of [group.top, (group.top + group.bottom) / 2, group.bottom]) {
      for (const target of yTargets) {
        const difference = target - edge;
        if (Math.abs(difference) < bestY) { bestY = Math.abs(difference); adjustY = difference; }
      }
    }
  }
  return { x: delta.x + adjustX, y: delta.y + adjustY };
}

function recordHistorySnapshot(before, after = project) {
  if (!history.record(before, after)) return false;
  if (history.isAtLimit && !historyLimitWarningShown) {
    historyLimitWarningShown = true;
    announce("O histórico atingiu o limite de 100 ações. Se continuar editando, as ações mais antigas deixarão de estar disponíveis para desfazer; as alterações continuam salvas no projeto.");
  }
  return true;
}

function clearHistory() {
  history.clear();
  historyLimitWarningShown = false;
  historySnapshotForLighting = clone(project);
  historySnapshotForDayNight = clone(project);
  updateCommandButtons();
}

function pushHistory(before, label) {
  if (pendingDistribution) {
    pendingDistribution = null;
    updateToolSettings();
  }
  if (!recordHistorySnapshot(before, project)) return false;
  invalidateRenderScene(project);
  const oldSurfaces = before.terrainSurfaces ?? [];
  const newSurfaces = project.terrainSurfaces ?? [];
  const terrainChanged = oldSurfaces.length !== newSurfaces.length ||
    oldSurfaces.some((surface, index) => surface.id !== newSurfaces[index]?.id ||
      surface.tiles.length !== newSurfaces[index]?.tiles.length ||
      surface.tiles.some((tile, tileIndex) => tile !== newSurfaces[index].tiles[tileIndex]));
  if (JSON.stringify(before.layers) !== JSON.stringify(project.layers) || terrainChanged) {
    invalidateTerrainTiles(project.id);
  } else {
    const previousTerrain = new Map(before.objects.filter(object => object.type === "terrain").map(object => [object.id, object]));
    const currentTerrain = new Map(project.objects.filter(object => object.type === "terrain").map(object => [object.id, object]));
    const changedTerrain = [];
    for (const id of new Set([...previousTerrain.keys(), ...currentTerrain.keys()])) {
      const previous = previousTerrain.get(id);
      const current = currentTerrain.get(id);
      if (previous && current && JSON.stringify(previous) === JSON.stringify(current)) continue;
      if (previous) changedTerrain.push(previous);
      if (current) changedTerrain.push(current);
    }
    if (changedTerrain.length) invalidateTerrainTiles(project.id, changedTerrain);
  }
  refreshLightingFeedback();
  announce(`${label}.`);
  scheduleAutosave();
  updateCommandButtons();
  render();
  return true;
}

function refreshLightingFeedback() {
  const status = byId("lighting-status");
  const enableButton = byId("enable-lighting");
  if (!status || !enableButton || !project) return;
  const scopedLayers = project.layers.filter(item =>
    item.type === "lighting" && (item.floorId === null || item.floorId === activeFloorId));
  const layer = scopedLayers.find(item => item.floorId === activeFloorId) ?? scopedLayers[0];
  const layerIds = new Set(scopedLayers.map(item => item.id));
  const lights = project.objects.filter(item => item.type === "light" && layerIds.has(item.layerId));
  const activeLights = lights.filter(light => light.enabled !== false);
  enableButton.classList.add("hidden");

  if (!layer?.visible) {
    status.textContent = "A camada de iluminação está oculta; mostre-a na lista de camadas para exibir as luzes.";
  } else if (layer.opacity <= 0) {
    status.textContent = "A opacidade da camada de iluminação está em 0%; aumente-a para ver o efeito.";
  } else if (!project.lighting.enabled && activeLights.length) {
    status.textContent = `${activeLights.length} fonte(s) ativa(s), mas o modo de iluminação está desativado.`;
    enableButton.classList.remove("hidden");
  } else if (!project.lighting.enabled) {
    status.textContent = "Ao inserir uma fonte de luz, o modo de iluminação será ativado automaticamente.";
  } else if (!activeLights.length && lights.length) {
    status.textContent = "As fontes de luz deste mapa estão desativadas nas propriedades.";
  } else if (!activeLights.length) {
    status.textContent = "Modo de iluminação ativo; ainda não há fontes pontuais no mapa.";
  } else if (activeLights.every(light => (light.intensity ?? 0.85) <= 0)) {
    status.textContent = "As fontes estão ativas, mas a intensidade está em 0.";
  } else if (project.lighting.ambient >= 0.95) {
    status.textContent = "Fontes ativas. A escuridão ambiente está quase em 0%; reduzi-la pode aumentar o contraste.";
  } else {
    status.textContent = `${activeLights.length} fonte(s) ativa(s); a iluminação dinâmica está sendo composta.`;
  }
}

function setLightingEnabled(enabled) {
  if (project.lighting.enabled === enabled) return;
  const before = clone(project);
  project.lighting.enabled = enabled;
  byId("lighting-enabled").checked = enabled;
  pushHistory(before, enabled ? "Modo de iluminação ativado" : "Modo de iluminação desativado");
}

function updateCommandButtons() {
  byId("undo").disabled = !history.canUndo;
  byId("redo").disabled = !history.canRedo;
}

function initializeCanvasRenderer() {
  if (canvasRenderer) return;
  canvasContext = canvas.getContext("2d");
  if (!canvasContext) throw new Error("Este navegador não oferece suporte ao canvas 2D.");
  canvasRenderer = createCanvas2DRenderer(canvas, canvasContext);
  activeRenderer = canvasRenderer;
}

function saveProjectSnapshot(snapshot) {
  const save = pendingSavePromise.catch(error => {
    announce(`Um salvamento anterior falhou; tentando novamente. ${messageForError(error)}`);
  }).then(() => saveProject(database, snapshot));
  pendingSavePromise = save;
  return save;
}

function scheduleAutosave() {
  window.clearTimeout(saveTimer);
  const generation = ++saveGeneration;
  const targetProjectId = project.id;
  projectDirty = true;
  byId("save-status").className = "save-status saving";
  byId("save-status").innerHTML = "<span></span> Salvando alterações…";
  saveTimer = window.setTimeout(async () => {
    try {
      if (generation !== saveGeneration || project.id !== targetProjectId) return;
      const snapshot = clone(project);
      snapshot.updatedAt = new Date().toISOString();
      await saveProjectSnapshot(snapshot);
      if (generation !== saveGeneration || project.id !== targetProjectId) return;
      lastSavedProject = clone(snapshot);
      projectDirty = false;
      localStorage.setItem("atlas-last-project", snapshot.id);
      byId("save-status").className = "save-status";
      byId("save-status").innerHTML = "<span></span> Salvo neste dispositivo";
      await refreshProjectList();
    } catch (error) {
      if (generation !== saveGeneration) return;
      byId("save-status").className = "save-status error";
      byId("save-status").innerHTML = "<span></span> Não salvo";
      announce(`Falha no salvamento automático: ${messageForError(error)}`);
    }
  }, 1200);
}

function applySnapshot(snapshot, message) {
  pendingDistribution = null;
  const previousLayerId = activeLayerId;
  const previousFloorOrder = project.floors?.find(floor => floor.id === activeFloorId)?.order;
  snapshot.toolSettings = project.toolSettings;
  project = snapshot;
  activeFloorId = project.floors?.some(floor => floor.id === activeFloorId && floor.visible)
    ? activeFloorId
    : resolveVisibleFloor(project.floors ?? [], previousFloorOrder)?.id ?? null;
  if (!project.layers.some(layer => layer.id === activeLayerId &&
      (layer.floorId === null || layer.floorId === activeFloorId))) {
    activeLayerId = sortLayers(project).find(layer =>
      layer.floorId === activeFloorId && layer.type === "drawing")?.id;
  }
  historySnapshotForLighting = clone(project);
  historySnapshotForDayNight = clone(project);
  invalidateRenderScene(project);
  invalidateTerrainTiles(project.id);
  const canContinue = ensureActiveToolLayer(false);
  selectedIds = selectedIds.filter(id => project.objects.some(object => object.id === id));
  refreshAssetPanel();
  syncDocumentInputs();
  renderFloors();
  renderLayers();
  updateToolSettings();
  scheduleAutosave();
  updateCommandButtons();
  render();
  if (previousLayerId !== activeLayerId) {
    announce(`A camada restaurada não era compatível com ${toolLabels[activeTool]}; redirecionei para "${currentLayer().name}".`);
  } else if (message) announce(message);
  if (!canContinue) announce(`Ação restaurada, mas ${toolLabels[activeTool]} não pode editar até existir uma camada compatível visível e desbloqueada.`);
}

function undo() {
  if (pendingPrefabPlacement) { cancelPrefabPlacement(); return; }
  if (terrainOperationInProgress) return;
  const snapshot = history.undo();
  if (snapshot) applySnapshot(snapshot, "Ação desfeita");
  updateCommandButtons();
}

function redo() {
  if (pendingPrefabPlacement) { cancelPrefabPlacement(); return; }
  if (terrainOperationInProgress) return;
  const snapshot = history.redo();
  if (snapshot) applySnapshot(snapshot, "Ação refeita");
  updateCommandButtons();
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  if (activeRenderer.resize({ width: rect.width, height: rect.height, pixelRatio })) render();
}

function fitMap() {
  const rect = canvas.getBoundingClientRect();
  const margin = 65;
  camera.zoom = Math.min((rect.width - margin * 2) / project.width, (rect.height - margin * 2) / project.height, 1);
  camera.zoom = Math.max(camera.zoom, 0.08);
  camera.x = (rect.width - project.width * camera.zoom) / 2;
  camera.y = (rect.height - project.height * camera.zoom) / 2;
  updateZoomLabel();
  render();
}

function updateZoomLabel() {
  byId("zoom-label").textContent = `${Math.round(camera.zoom * 100)}%`;
}

function updateSelection() {
  const scopedLayerIds = new Set(project.layers.filter(layer =>
    layer.floorId === null || layer.floorId === activeFloorId).map(layer => layer.id));
  selectedIds = selectedIds.filter(id =>
    scopedLayerIds.has(project.objects.find(object => object.id === id)?.layerId));
  selectedIds = filterSelectableObjects(
    selectedIds.map(id => project.objects.find(object => object.id === id)).filter(Boolean),
    selectionFilter, project, activeFloorId
  ).map(object => object.id);
  const descriptions = selectedIds.map(id => project.objects.find(object => object.id === id)).filter(Boolean);
  renderProperties(descriptions);
  updatePrefabActionState();
  render();
}

function startWallEndpointEdit(kind, wall) {
  if (!wall || wall.type !== "wall") return;
  if (activeTool !== "select") setActiveTool("select");
  if (activeTool !== "select") return;
  wallEndpointEdit = { kind, wallId: wall.id, source: null };
  wallEndpointHover = null;
  updateSelection();
  const instructions = {
    connect: "Clique em uma extremidade desta parede e depois em uma extremidade de outra parede dentro de 14 px.",
    disconnect: "Clique em uma extremidade conectada para separá-la.",
    move: "Arraste uma extremidade para ajustar o nó; paredes conectadas e aberturas vinculadas acompanham a alteração."
  };
  announce(instructions[kind]);
}

function cancelWallEndpointEdit(announceCancellation = true) {
  if (!wallEndpointEdit) return false;
  wallEndpointEdit = null;
  wallEndpointHover = null;
  updateSelection();
  if (announceCancellation) announce("Edição de conexões cancelada sem alterar o documento.");
  return true;
}

function wallEndpointWorldPoint(wall, index) {
  return objectWorldPoints(wall)[index];
}

function nearestWallEndpoint(screen, wallId = null) {
  let nearest = null;
  for (const wall of project.objects) {
    if (wall.type !== "wall" || wall.wallClosed || wallId && wall.id !== wallId) continue;
    const layer = project.layers.find(item => item.id === wall.layerId);
    if (!layer?.visible || (layer.floorId !== null && layer.floorId !== activeFloorId)) continue;
    for (const index of [0, wall.points.length - 1]) {
      const point = wallEndpointWorldPoint(wall, index);
      const position = worldToScreen(point, camera);
      const distance = Math.hypot(position.x - screen.x, position.y - screen.y);
      if (distance <= 12 && (!nearest || distance < nearest.distance)) {
        nearest = { wall, index, point, distance };
      }
    }
  }
  return nearest;
}

function wallEndpointPairStatus(source, target) {
  if (!target) return { accepted: false, reason: `Aponte para uma extremidade visível; limite de conexão ${WALL_ENDPOINT_SNAP_TOLERANCE} px.` };
  const targetLayer = project.layers.find(layer => layer.id === target.wall.layerId);
  if (!targetLayer?.visible || targetLayer.locked || target.wall.locked) {
    return { accepted: false, reason: "A parede de destino está oculta ou bloqueada." };
  }
  const sourceWall = project.objects.find(object => object.id === source.wallId);
  const originLayer = project.layers.find(layer => layer.id === sourceWall?.layerId);
  if (!originLayer?.visible || originLayer.locked || sourceWall?.locked) {
    return { accepted: false, reason: "A parede de origem está oculta ou bloqueada." };
  }
  return checkWallEndpointConnection(project, source.wallId, source.index,
    target.wall.id, target.index);
}

function updateWallEndpointHover(screen) {
  if (wallEndpointEdit?.kind !== "connect" || !wallEndpointEdit.source) return;
  const target = nearestWallEndpoint(screen);
  const status = wallEndpointPairStatus(wallEndpointEdit.source, target);
  wallEndpointHover = target ? {
    wallId: target.wall.id, index: target.index, accepted: status.accepted
  } : null;
  const message = byId("wall-topology-status");
  if (message) message.textContent = status.reason;
}

function wallEndpointOverlay() {
  if (!wallEndpointEdit) return null;
  return {
    mode: wallEndpointEdit.kind,
    selectedWallId: wallEndpointEdit.wallId,
    source: wallEndpointEdit.source,
    hover: wallEndpointHover
  };
}

function canEditWallObjects(ids) {
  return ids.every(id => {
    const object = project.objects.find(item => item.id === id);
    const layer = object && project.layers.find(item => item.id === object.layerId);
    return object && !object.locked && layer?.visible && !layer.locked &&
      (layer.floorId === null || layer.floorId === activeFloorId);
  });
}

function handleWallEndpointPointerDown(screen, world) {
  const mode = wallEndpointEdit;
  if (!mode) return false;
  const restrictToWall = mode.kind === "connect" && !mode.source ||
    mode.kind !== "connect" ? mode.wallId : null;
  const endpoint = nearestWallEndpoint(screen, restrictToWall);
  if (!endpoint) {
    announce("Clique próximo a uma extremidade aberta da parede.");
    return true;
  }
  if (mode.kind === "connect") {
    if (!mode.source) {
      const sourceLayer = project.layers.find(layer => layer.id === endpoint.wall.layerId);
      if (endpoint.wall.locked || sourceLayer?.locked) {
        announce("Desbloqueie a parede antes de conectar suas extremidades.");
        return true;
      }
      mode.source = { wallId: endpoint.wall.id, index: endpoint.index };
      wallEndpointHover = null;
      updateWallEndpointStatus();
      render();
      announce("Origem definida. Clique na extremidade de outra parede; Escape cancela.");
      return true;
    }
    const status = wallEndpointPairStatus(mode.source, endpoint);
    if (!status.accepted) {
      const message = byId("wall-topology-status");
      if (message) message.textContent = status.reason;
      announce(status.reason);
      return true;
    }
    const before = clone(project);
    try {
      project = connectWallEndpoints(project, mode.source.wallId, mode.source.index,
        endpoint.wall.id, endpoint.index);
      wallEndpointEdit = null;
      wallEndpointHover = null;
      pushHistory(before, "Extremidades de paredes conectadas");
      updateSelection();
      announce("Paredes conectadas. A geometria foi ajustada dentro da tolerância.");
    } catch (error) {
      announce(messageForError(error));
    }
    return true;
  }
  if (mode.kind === "disconnect") {
    try {
      const before = clone(project);
      project = disconnectWallEndpoint(project, endpoint.wall.id, endpoint.index);
      wallEndpointEdit = null;
      wallEndpointHover = null;
      pushHistory(before, "Extremidade de parede desconectada");
      updateSelection();
      announce("Extremidade desconectada.");
    } catch (error) {
      announce(messageForError(error));
    }
    return true;
  }
  const affectedIds = connectedWallMovementIds(project, [endpoint.wall.id]);
  if (!canEditWallObjects(affectedIds)) {
    announce("Desbloqueie e exiba todas as paredes e aberturas relacionadas antes de mover este nó.");
    return true;
  }
  interaction = {
    mode: "moveWallEndpoint", wallId: endpoint.wall.id, index: endpoint.index,
    start: world, before: clone(project), moved: false
  };
  return true;
}

function updateWallEndpointStatus() {
  const status = byId("wall-topology-status");
  if (!status || !wallEndpointEdit) return;
  if (wallEndpointEdit.kind === "connect" && wallEndpointEdit.source) {
    status.textContent = `Origem marcada. Aproxime uma extremidade de outra parede até ${WALL_ENDPOINT_SNAP_TOLERANCE} px.`;
  } else if (wallEndpointEdit.kind === "connect") {
    status.textContent = `Selecione uma extremidade da parede. Distância máxima entre extremidades: ${WALL_ENDPOINT_SNAP_TOLERANCE} px.`;
  } else if (wallEndpointEdit.kind === "disconnect") {
    status.textContent = "Selecione uma extremidade compartilhada para desconectar.";
  } else {
    status.textContent = "Arraste uma extremidade. Todos os segmentos que compartilham o nó e suas aberturas vinculadas acompanharão o movimento.";
  }
}

function render() {
  cancelScheduledRender();
  if (!project || !canvasContext || byId("editor-shell").hidden) return;
  recordRendererMetric("appRenderExecutions");
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  if (canvas.width !== Math.round(rect.width * Math.min(window.devicePixelRatio || 1, 2)) ||
      canvas.height !== Math.round(rect.height * Math.min(window.devicePixelRatio || 1, 2))) resizeCanvas();
  if (interaction?.mode === "pathBrush" && interaction.points.length > 1) {
    interaction.preview = pathObjectFromAnchors(interaction.points, interaction.kind, true);
  }
  const preview = interaction?.preview ?? (pendingDistribution
    ? pendingDistribution.objects.map(object => ({ ...object, opacity: object.opacity * 0.55 }))
    : pendingPrefabPlacement ? pendingPrefabPreview() :
      pathDrawingActive() && pathPoints.length ? pathPreview() :
      polygonDrawingActive() && polygonPoints.length ? polygonPreview() :
        activeTool === "stamp" && stampMode === "stamp" ? stampPreview() : null);
  const deferPreviewNoise = interaction?.type === "terrain" ||
    interaction?.mode === "pathBrush" ||
    (pathDrawingActive() && pathPoints.length > 0);
  const marquee = interaction?.mode === "marquee" ? {
    x: Math.min(interaction.start.x, interaction.current.x),
    y: Math.min(interaction.start.y, interaction.current.y),
    w: Math.abs(interaction.current.x - interaction.start.x),
    h: Math.abs(interaction.current.y - interaction.start.y)
  } : null;
  const options = {
    camera, width: rect.width, height: rect.height,
    selectedIds, preview, marquee, floorId: activeFloorId, includeLighting: project.lighting.enabled,
    deferPreviewNoise,
    wallEndpointOverlay: wallEndpointOverlay(),
    bypassTerrainTiles: interaction?.mode === "eraseBrush" ||
      (["move", "resize", "rotate"].includes(interaction?.mode) &&
        interaction.ids?.some(id => project.objects.find(object => object.id === id)?.type === "terrain")),
    terrainErasePreview: interaction?.mode === "eraseBrush" && interaction.terrainErasePoints?.length
      ? {
        layerId: interaction.layerId,
        points: interaction.terrainErasePoints,
        size: interaction.brushOnly ? paintSettings.size : eraserSettings.size,
        shape: interaction.brushOnly ? "circle" : interaction.brushShape,
        opacity: interaction.brushOnly ? paintSettings.opacity : 1,
        softness: interaction.brushOnly ? paintSettings.softness : 0
      }
      : null,
    brushCursor: pointerInsideCanvas && activeTool === "terrain" && byId("terrain-mode")?.value !== "polygon"
      ? { ...screenToWorld(currentPointer, camera), ...paintSettings,
        seed: interaction?.eraseSeed ?? interaction?.preview?.seed ?? 1,
        blendMode: paintSettings.blendMode === "blend", blendWidth: paintSettings.blendWidth,
        erasing: byId("paint-erase").checked } :
      pointerInsideCanvas && activeTool === "erase"
        ? { ...screenToWorld(currentPointer, camera), size: eraserSettings.size, shape: eraserSettings.shape, erasing: true }
        : null
  };
  try {
    activeRenderer.renderViewport({ project, assets, options });
  } catch (error) {
    if (activeRenderer === canvasRenderer) throw error;
    fallbackToCanvasRenderer(error);
    canvasRenderer.renderViewport({ project, assets, options });
  }
  updateZoomLabel();
  byId("canvas-empty").classList.toggle("visible",
    project.objects.length === 0 && !(project.terrainSurfaces ?? []).some(surface => surface.tiles.length) &&
    project.name === "Mapa sem título");
}

function createPanSnapshot() {
  const snapshot = document.createElement("canvas");
  snapshot.width = canvas.width;
  snapshot.height = canvas.height;
  const context = snapshot.getContext("2d");
  if (!context) throw new Error("O navegador não conseguiu criar a imagem temporária do pan.");
  context.drawImage(canvas, 0, 0);
  return snapshot;
}

function releasePanSnapshot(snapshot) {
  if (!snapshot) return;
  snapshot.width = 1;
  snapshot.height = 1;
}

function renderScheduledFrame() {
  const snapshot = interaction?.mode === "pan" && activeTool === "pan"
    ? interaction.panSnapshot : null;
  const rect = canvas.getBoundingClientRect();
  if (snapshot && canvasContext && rect.width > 0 && rect.height > 0 &&
      snapshot.width === canvas.width && snapshot.height === canvas.height) {
    const pixelRatio = canvas.width / rect.width;
    drawPanPreviewFrame(canvasContext, snapshot,
      (camera.x - interaction.camera.x) * pixelRatio,
      (camera.y - interaction.camera.y) * pixelRatio);
    updateZoomLabel();
    return;
  }
  render();
}

function scheduleRender() {
  recordRendererMetric("scheduledRenderRequests");
  if (!renderScheduler.schedule()) recordRendererMetric("coalescedRenderRequests");
}

function cancelScheduledRender() {
  if (renderScheduler.cancel()) recordRendererMetric("scheduledRenderCancellations");
}

function fallbackToCanvasRenderer(error, retainFailedRenderer = false) {
  const failedRenderer = activeRenderer;
  activeRenderer = canvasRenderer;
  canvas.style.opacity = "";
  byId("renderer-status").textContent = "Canvas 2D · fallback";
  byId("renderer-notice").hidden = true;
  window.AtlasRendererBackend = canvasRenderer;
  announce(`O backend PixiJS falhou; a renderização voltou ao Canvas 2D. ${messageForError(error)}`);
  if (retainFailedRenderer) return;
  try {
    const cleanup = failedRenderer.destroy();
    if (cleanup && typeof cleanup.then === "function") {
      cleanup.catch(cleanupError => announce(`Canvas 2D ativo; falha ao liberar PixiJS: ${messageForError(cleanupError)}`));
    }
  } catch (cleanupError) {
    announce(`Canvas 2D ativo; falha ao liberar PixiJS: ${messageForError(cleanupError)}`);
  }
}

async function initializeExperimentalRenderer() {
  if (new URLSearchParams(window.location.search).get("renderer") !== "pixi") return;
  let pixiRenderer;
  try {
    const { createPixiRenderer } = await import("./pixi-renderer.js");
    pixiRenderer = await createPixiRenderer({
      mount: byId("canvas-wrap"),
      interactionCanvas: canvas,
      onInvalidate: scheduleRender,
      onContextLost(error) {
        if (activeRenderer === pixiRenderer) fallbackToCanvasRenderer(error, true);
      },
      onContextRestored() {
        if (activeRenderer !== canvasRenderer) return;
        activeRenderer = pixiRenderer;
        canvas.style.opacity = "0";
        byId("renderer-status").textContent = "PixiJS · WebGL 2";
        byId("renderer-notice").hidden = false;
        window.AtlasRendererBackend = pixiRenderer;
        announce("O contexto WebGL foi recuperado; renderização acelerada reativada.");
        scheduleRender();
      }
    });
    const rect = canvas.getBoundingClientRect();
    pixiRenderer.resize({
      width: rect.width, height: rect.height,
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2)
    });
    activeRenderer = pixiRenderer;
    canvas.style.opacity = "0";
    byId("renderer-status").textContent = "PixiJS · WebGL 2";
    byId("renderer-notice").hidden = false;
    announce("PixiJS experimental ativo. Texturas de polígonos, imagens e formas básicas usam WebGL; iluminação, terrenos, caminhos e texto permanecem no Canvas 2D.");
    window.AtlasRendererBackend = pixiRenderer;
  } catch (error) {
    if (pixiRenderer) {
      try { await pixiRenderer.destroy(); }
      catch (cleanupError) { announce(`PixiJS não iniciou e a limpeza falhou: ${messageForError(cleanupError)}`); }
    }
    byId("renderer-status").textContent = "Canvas 2D · Pixi indisponível";
    announce(`PixiJS experimental indisponível; Canvas 2D continua ativo. ${messageForError(error)}`);
  }
}

function polygonDrawingActive() {
  return activeTool === "polygon" ||
    activeTool === "lightRegion" ||
    wallDrawingActive() ||
    (activeTool === "terrain" && byId("terrain-mode")?.value === "polygon");
}

function renderLayers() {
  const container = byId("layer-list");
  container.replaceChildren();
  const icons = { eye: "◉", hidden: "◌", lock: "▣", unlocked: "□" };
  for (const layer of sortLayers(project).filter(item =>
    item.floorId === null || item.floorId === activeFloorId)) {
    const row = document.createElement("div");
    row.className = `layer-row${layer.id === activeLayerId ? " active" : ""}${layer.visible ? "" : " hidden-layer"}${layer.locked ? " locked-layer" : ""}`;
    row.dataset.layerId = layer.id;
    row.draggable = true;
    const icon = document.createElement("span");
    icon.className = "layer-icon";
    icon.textContent = `${({ background: "▧", drawing: "✎", text: "T", assets: "▣", occlusion: "━", lighting: "☼" })[layer.type]} `;
    const name = document.createElement("button");
    name.className = "layer-name";
    name.textContent = layer.name;
    name.title = `${layer.name} · ${layer.floorId === null ? "compartilhada" : currentFloor()?.name ?? "andar"} · ${layer.locked ? "bloqueada" : "editar"}`;
    name.addEventListener("click", () => {
      const previousLayerId = activeLayerId;
      activeLayerId = layer.id;
      const canContinue = ensureActiveToolLayer();
      renderLayers();
      byId("layer-status").textContent = `Camada: ${currentLayer().name}`;
      if (canContinue && previousLayerId === activeLayerId) announce(`Camada ativa: ${currentLayer().name}`);
      updateToolSettings();
    });
    const visibility = document.createElement("button");
    visibility.textContent = layer.visible ? icons.eye : icons.hidden;
    visibility.title = layer.visible ? "Ocultar camada" : "Mostrar camada";
    visibility.setAttribute("aria-label", visibility.title);
    visibility.addEventListener("click", event => {
      event.stopPropagation();
      const before = clone(project);
      layer.visible = !layer.visible;
      if (!layer.visible) selectedIds = selectedIds.filter(id =>
        project.objects.find(object => object.id === id)?.layerId !== layer.id);
      pushHistory(before, layer.visible ? "Camada exibida" : "Camada ocultada");
      ensureActiveToolLayer();
      renderLayers();
      updateToolSettings();
      updateSelection();
    });
    const lock = document.createElement("button");
    lock.textContent = layer.locked ? icons.lock : icons.unlocked;
    lock.title = layer.locked ? "Desbloquear camada" : "Bloquear camada";
    lock.setAttribute("aria-label", lock.title);
    lock.addEventListener("click", event => {
      event.stopPropagation();
      const before = clone(project);
      layer.locked = !layer.locked;
      if (layer.locked) selectedIds = selectedIds.filter(id => project.objects.find(object => object.id === id)?.layerId !== layer.id);
      pushHistory(before, layer.locked ? "Camada bloqueada" : "Camada desbloqueada");
      ensureActiveToolLayer();
      renderLayers();
      updateToolSettings();
      updateSelection();
    });
    const up = document.createElement("button");
    up.textContent = "↑";
    up.title = "Mover para cima";
    up.setAttribute("aria-label", up.title);
    up.disabled = sortLayers(project).at(-1)?.id === layer.id;
    up.addEventListener("click", event => { event.stopPropagation(); shiftLayer(layer, 1); });
    const down = document.createElement("button");
    down.textContent = "↓";
    down.title = "Mover para baixo";
    down.setAttribute("aria-label", down.title);
    down.disabled = sortLayers(project)[0]?.id === layer.id;
    down.addEventListener("click", event => { event.stopPropagation(); shiftLayer(layer, -1); });
    row.append(icon, name, visibility, lock, up, down);
    row.addEventListener("contextmenu", event => {
      event.preventDefault();
      editLayerMenu(layer);
    });
    row.addEventListener("dblclick", () => renameLayer(layer));
    row.addEventListener("dragstart", event => {
      event.dataTransfer.setData("application/x-atlas-layer", layer.id);
      event.dataTransfer.effectAllowed = "move";
    });
    row.addEventListener("dragover", event => {
      if (event.dataTransfer.types.includes("application/x-atlas-layer")) event.preventDefault();
    });
    row.addEventListener("drop", event => {
      const sourceId = event.dataTransfer.getData("application/x-atlas-layer");
      const source = project.layers.find(item => item.id === sourceId);
      if (!source || source.id === layer.id) return;
      event.preventDefault();
      reorderLayer(source, sortLayers(project).findIndex(item => item.id === layer.id));
    });
    container.append(row);
  }
  byId("layer-opacity").value = String(currentLayer().opacity);
}

function renderFloors() {
  const select = byId("active-floor");
  const floors = [...(project.floors ?? [])].sort((a, b) => a.order - b.order);
  const visibleFloors = floors.filter(floor => floor.visible);
  const activeOrder = floors.find(floor => floor.id === activeFloorId)?.order;
  const selected = visibleFloors.find(floor => floor.id === activeFloorId) ??
    resolveVisibleFloor(floors, activeOrder);
  if (selected && selected.id !== activeFloorId) activeFloorId = selected.id;
  select.replaceChildren(...floors.map(floor => {
    return new Option(`${floor.name}${floor.visible ? "" : " (oculto)"}`, floor.id);
  }));
  select.value = activeFloorId ?? "";
  const floor = currentFloor();
  byId("rename-floor").disabled = !floor;
  byId("toggle-floor-visibility").disabled = !floor || (floor.visible && visibleFloors.length <= 1);
  byId("toggle-floor-visibility").textContent = floor?.visible ? "◉" : "◌";
  byId("toggle-floor-visibility").title = floor?.visible ? "Ocultar andar" : "Mostrar andar";
  byId("toggle-floor-visibility").setAttribute("aria-label", byId("toggle-floor-visibility").title);
  const activeIndex = floors.findIndex(item => item.id === floor?.id);
  byId("move-floor-up").disabled = !floor || activeIndex <= 0;
  byId("move-floor-down").disabled = !floor || activeIndex < 0 || activeIndex >= floors.length - 1;
  byId("duplicate-floor").disabled = !floor;
  byId("delete-floor").disabled = !floor || floors.length <= 1;
  refreshLightingFeedback();
}

function createFloor() {
  if (terrainOperationInProgress || pathRasterizationInProgress) {
    announce("Aguarde a operação atual terminar antes de criar um andar.");
    return;
  }
  if (project.layers.length + 6 > 100) {
    announce("Não é possível adicionar um andar: o limite atual de 100 camadas seria excedido.");
    return;
  }
  resetFloorInteraction();
  const before = clone(project);
  const order = Math.max(-1, ...project.layers.map(layer => layer.order)) + 1;
  const names = new Set(project.floors.map(item => item.name.trim().toLowerCase()));
  let name = `Andar ${project.floors.length + 1}`;
  let suffix = 2;
  while (names.has(name.toLowerCase())) name = `Andar ${project.floors.length + 1} (${suffix++})`;
  const floor = {
    id: crypto.randomUUID(),
    name,
    order: Math.max(-1, ...project.floors.map(item => item.order)) + 1,
    visible: true
  };
  const types = ["background", "drawing", "text", "assets", "occlusion", "lighting"];
  const candidate = clone(project);
  candidate.floors.push(floor);
  for (const [index, type] of types.entries()) {
    const layer = createLayer(type, order + index,
      `${({ background: "Fundo", drawing: "Desenho", text: "Texto", assets: "Tokens", occlusion: "Paredes", lighting: "Luzes" })[type]} ${floor.name}`);
    layer.floorId = floor.id;
    candidate.layers.push(layer);
  }
  try {
    project = validateProject(candidate);
  } catch (error) {
    showError(error);
    return;
  }
  activeFloorId = floor.id;
  activeLayerId = project.layers.find(layer => layer.floorId === floor.id && layer.type === "drawing").id;
  selectedIds = [];
  pushHistory(before, "Andar criado");
  renderFloors();
  renderLayers();
  updateToolSettings();
  updateSelection();
  byId("layer-status").textContent = `Andar: ${floor.name} · Camada: ${currentLayer().name}`;
}

function openFloorOperation(mode) {
  const floor = currentFloor();
  if (!floor) return;
  if (terrainOperationInProgress || pathRasterizationInProgress) {
    announce("Aguarde a operação atual terminar antes de alterar o andar.");
    return;
  }
  floorDialogOperation = { mode, floorId: floor.id };
  floorDialogReturnFocus = document.activeElement;
  const dialog = byId("floor-operation-dialog");
  const sections = ["floor-rename-section", "floor-duplicate-section", "floor-delete-section"];
  sections.forEach(id => byId(id).classList.toggle("hidden",
    id !== `floor-${mode}-section`));
  byId("floor-dialog-error").textContent = "";
  byId("floor-dialog-error").classList.add("hidden");
  byId("floor-dialog-title").textContent = {
    rename: "Renomear andar",
    duplicate: "Duplicar andar",
    delete: "Excluir andar"
  }[mode];
  byId("floor-dialog-confirm").textContent = {
    rename: "Salvar nome",
    duplicate: "Duplicar andar",
    delete: "Confirmar exclusão"
  }[mode];
  byId("floor-dialog-confirm").disabled = false;

  if (mode === "rename") {
    const input = byId("floor-name-input");
    input.value = floor.name;
    dialog.showModal();
    input.focus();
    input.select();
    return;
  }
  if (mode === "duplicate") {
    const impact = floorDuplicationImpact(project, floor.id);
    const addedTiles = impact.surfaces.reduce((total, surface) => total + surface.tiles.length, 0);
    const totalTiles = project.terrainSurfaces.reduce((total, surface) => total + surface.tiles.length, 0);
    const tileCharacters = impact.surfaces.reduce((total, surface) =>
      total + surface.tiles.reduce((sum, tile) => sum + (tile.dataUrl?.length ?? 0), 0), 0);
    const totalTileCharacters = project.terrainSurfaces.reduce((total, surface) =>
      total + surface.tiles.reduce((sum, tile) => sum + (tile.dataUrl?.length ?? 0), 0), 0);
    const exceeded = [];
    if (project.layers.length + impact.layers.length > 100) exceeded.push("limite de 100 camadas");
    if (project.objects.length + impact.objects.length > MAX_PROJECT_OBJECTS) {
      exceeded.push(`limite de ${MAX_PROJECT_OBJECTS.toLocaleString("pt-BR")} objetos`);
    }
    if (project.terrainSurfaces.length + impact.surfaces.length > MAX_PROJECT_TERRAIN_SURFACES) {
      exceeded.push("limite local de superfícies raster");
    }
    if (totalTiles + addedTiles > MAX_PROJECT_TERRAIN_TILES) {
      exceeded.push("limite local de tiles raster");
    }
    if (totalTileCharacters + tileCharacters > MAX_PROJECT_TERRAIN_CHARS) {
      exceeded.push("limite local de dados raster");
    }
    byId("floor-duplicate-impact").textContent =
      `Serão copiadas ${impact.layers.length} camada(s), ${impact.objects.length} objeto(s), ` +
      `${impact.surfaces.length} superfície(s) e ${addedTiles} tile(s) raster.`;
    byId("floor-duplicate-limit").textContent = exceeded.length
      ? `Não é possível duplicar: a operação excederia o ${exceeded.join(", ")}.`
      : "Os limites de camadas, objetos e dados raster serão verificados novamente antes de aplicar.";
    byId("floor-duplicate-limit").classList.toggle("floor-dialog-error", exceeded.length > 0);
    byId("floor-dialog-confirm").disabled = exceeded.length > 0;
  }
  if (mode === "delete") {
    const impact = floorRemovalImpact(project, floor.id);
    const destination = byId("floor-delete-destination");
    const destinations = project.floors.filter(item => item.id !== floor.id)
      .sort((a, b) => a.order - b.order);
    destination.replaceChildren(...destinations.map(item =>
      new Option(`${item.name}${item.visible ? "" : " (oculto)"}`, item.id)));
    byId("floor-delete-impact").textContent =
      `${impact.layers.length} camada(s), ${impact.objects.length} objeto(s) e ` +
      `${impact.surfaces.length} superfície(s) pertencem a "${floor.name}".`;
    byId("floor-delete-warning").dataset.removalImpact =
      `${impact.externalConnections.length} vínculo(s) externo(s) de porta/janela e ` +
      `${impact.externalAnchors.length} âncora(s) externa(s) serão afetados se o conteúdo for excluído.`;
    dialog.querySelectorAll('input[name="floor-removal-mode"]').forEach(input => {
      input.checked = input.value === "move";
    });
    updateFloorRemovalChoice();
    byId("floor-dialog-confirm").disabled = project.floors.length <= 1;
  }
  dialog.showModal();
}

function updateFloorRemovalChoice() {
  const moving = byId("floor-operation-dialog")
    .querySelector('input[name="floor-removal-mode"]:checked')?.value === "move";
  byId("floor-delete-destination").disabled = !moving;
  byId("floor-delete-warning").textContent = moving
    ? "As camadas serão vinculadas ao destino sem alterar sua ordem global; objetos, topologia, superfícies raster e referências de assets serão preservados."
    : byId("floor-delete-warning").dataset.removalImpact;
}

function closeFloorOperation() {
  byId("floor-operation-dialog").close();
}

function showFloorDialogError(message) {
  byId("floor-dialog-error").textContent = message;
  byId("floor-dialog-error").classList.remove("hidden");
  byId("floor-dialog-error").focus();
}

function confirmFloorOperation(event) {
  event.preventDefault();
  if (!floorDialogOperation) return;
  const { mode, floorId } = floorDialogOperation;
  const floor = project.floors.find(item => item.id === floorId);
  if (!floor) {
    showFloorDialogError("O andar selecionado não está mais disponível.");
    return;
  }
  if (terrainOperationInProgress || pathRasterizationInProgress) {
    showFloorDialogError("Aguarde a operação atual terminar antes de alterar o andar.");
    return;
  }
  try {
    if (mode === "rename") {
      const name = byId("floor-name-input").value.trim();
      if (!name) return showFloorDialogError("Informe um nome para o andar.");
      if (name.length > 80) return showFloorDialogError("O nome pode ter no máximo 80 caracteres.");
      if (project.floors.some(item => item.id !== floor.id &&
          item.name.trim().toLowerCase() === name.toLowerCase())) {
        return showFloorDialogError("Já existe um andar com esse nome.");
      }
      if (name === floor.name) {
        closeFloorOperation();
        return;
      }
      resetFloorInteraction();
      const before = clone(project);
      const candidate = clone(project);
      candidate.floors.find(item => item.id === floor.id).name = name;
      project = validateProject(candidate);
      pushHistory(before, "Andar renomeado");
      renderFloors();
      renderLayers();
      closeFloorOperation();
      return;
    }
    if (mode === "duplicate") {
      resetFloorInteraction();
      const before = clone(project);
      const prepared = prepareFloorDuplication(project, floor.id);
      project = prepared.project;
      activeFloorId = prepared.floor.id;
      activeLayerId = project.layers.find(layer =>
        layer.floorId === activeFloorId && layer.type === "drawing").id;
      selectedIds = [];
      pushHistory(before, "Andar duplicado");
      renderFloors();
      renderLayers();
      updateToolSettings();
      updateSelection();
      renderAssets();
      closeFloorOperation();
      return;
    }
    if (mode === "delete") {
      const removeContent = byId("floor-operation-dialog")
        .querySelector('input[name="floor-removal-mode"]:checked')?.value === "delete";
      const destinationId = removeContent ? null : byId("floor-delete-destination").value;
      if (!removeContent && !destinationId) {
        showFloorDialogError("Escolha um andar de destino para preservar o conteúdo.");
        return;
      }
      resetFloorInteraction();
      const before = clone(project);
      const prepared = prepareFloorRemoval(project, floor.id, { moveToFloorId: destinationId });
      project = prepared.project;
      const next = resolveVisibleFloor(project.floors, floor.order);
      if (!next) throw new Error("O projeto precisa manter pelo menos um andar visível.");
      activeFloorId = next.id;
      activeLayerId = sortLayers(project).find(layer =>
        layer.floorId === next.id && layer.type === "drawing")?.id;
      ensureActiveToolLayer(false);
      selectedIds = [];
      pushHistory(before, removeContent ? "Andar removido" : "Andar removido; conteúdo movido");
      renderFloors();
      renderLayers();
      updateToolSettings();
      updateSelection();
      renderAssets();
      closeFloorOperation();
    }
  } catch (error) {
    showFloorDialogError(messageForError(error));
    announce(`A operação do andar falhou: ${messageForError(error)}`);
  }
}

function toggleActiveFloorVisibility() {
  const floor = currentFloor();
  if (!floor) return;
  if (floor.visible && project.floors.filter(item => item.visible).length <= 1) {
    announce("Pelo menos um andar precisa permanecer visível.");
    return;
  }
  if (terrainOperationInProgress || pathRasterizationInProgress) {
    announce("Aguarde a operação atual terminar antes de alterar a visibilidade do andar.");
    return;
  }
  resetFloorInteraction();
  const before = clone(project);
  const candidate = clone(project);
  candidate.floors.find(item => item.id === floor.id).visible = !floor.visible;
  try {
    project = validateProject(candidate);
  } catch (error) {
    showError(error);
    return;
  }
  if (floor.visible) {
    const next = resolveVisibleFloor(project.floors, floor.order);
    activeFloorId = next.id;
    activeLayerId = sortLayers(project).find(layer =>
      layer.floorId === next.id && layer.type === "drawing")?.id;
    selectedIds = [];
    ensureActiveToolLayer(false);
  }
  pushHistory(before, floor.visible ? "Andar ocultado" : "Andar exibido");
  renderFloors();
  renderLayers();
  updateToolSettings();
  updateSelection();
  refreshLightingFeedback();
  renderAssets();
}

function showSelectedFloor(floorId) {
  const floor = project.floors.find(item => item.id === floorId && !item.visible);
  if (!floor) return switchActiveFloor(floorId);
  if (terrainOperationInProgress || pathRasterizationInProgress) {
    renderFloors();
    announce("Aguarde a operação atual terminar antes de mostrar o andar.");
    return false;
  }
  resetFloorInteraction();
  const before = clone(project);
  const candidate = clone(project);
  candidate.floors.find(item => item.id === floor.id).visible = true;
  try {
    project = validateProject(candidate);
  } catch (error) {
    showError(error);
    return false;
  }
  activeFloorId = floor.id;
  activeLayerId = sortLayers(project).find(layer =>
    layer.floorId === floor.id && layer.type === "drawing")?.id;
  ensureActiveToolLayer(false);
  pushHistory(before, "Andar exibido");
  renderFloors();
  renderLayers();
  updateToolSettings();
  updateSelection();
  renderAssets();
  return true;
}

function moveActiveFloor(delta) {
  const floor = currentFloor();
  if (!floor) return;
  if (terrainOperationInProgress || pathRasterizationInProgress) {
    announce("Aguarde a operação atual terminar antes de reordenar os andares.");
    return;
  }
  resetFloorInteraction();
  const ordered = [...project.floors].sort((a, b) => a.order - b.order);
  const index = ordered.findIndex(item => item.id === floor.id);
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= ordered.length) return;
  const before = clone(project);
  [ordered[index], ordered[targetIndex]] = [ordered[targetIndex], ordered[index]];
  const orderById = new Map(ordered.map((item, order) => [item.id, order]));
  const candidate = clone(project);
  candidate.floors.forEach(item => { item.order = orderById.get(item.id); });
  project = validateProject(candidate);
  pushHistory(before, "Ordem de navegação dos andares alterada");
  renderFloors();
}

function editLayerMenu(layer) {
  const action = window.prompt(`Camada: ${layer.name}\n1 — renomear\n2 — duplicar\n3 — mover para cima\n4 — excluir\n5 — mover para baixo${layer.type === "background" ? "\n6 — alternar preenchimento do mapa" : ""}`, "");
  if (action === "1") renameLayer(layer);
  else if (action === "2") duplicateLayer(layer);
  else if (action === "3") shiftLayer(layer, 1);
  else if (action === "4") removeLayer(layer);
  else if (action === "5") shiftLayer(layer, -1);
  else if (action === "6" && layer.type === "background") toggleLayerBackgroundFill(layer);
}

function toggleLayerBackgroundFill(layer) {
  const before = clone(project);
  layer.backgroundFill = !layer.backgroundFill;
  try {
    project = validateProject(project);
  } catch (error) {
    project = before;
    showError(error);
    return;
  }
  pushHistory(before, layer.backgroundFill
    ? "Preenchimento do mapa ativado na camada"
    : "Preenchimento do mapa desativado na camada");
  renderLayers();
}

function renameLayer(layer) {
  const name = window.prompt("Novo nome da camada:", layer.name);
  if (name === null || !name.trim()) return;
  const before = clone(project);
  layer.name = name.trim().slice(0, 60);
  pushHistory(before, "Camada renomeada");
  renderLayers();
  byId("layer-status").textContent = `Camada: ${layer.name}`;
}

function duplicateLayer(layer) {
  let impact;
  try { impact = layerDuplicationImpact(project, layer.id); }
  catch (error) { announce(messageForError(error)); return; }
  const unlinkExternalConnections = impact.externalConnections.length > 0;
  const detachExternalAnchors = impact.externalAnchors.length > 0;
  if ((unlinkExternalConnections || detachExternalAnchors) &&
      !window.confirm([
        `Duplicar "${layer.name}" com ${impact.objects.length} objeto(s) e ${impact.surfaces.length} superfície(s)?`,
        unlinkExternalConnections
          ? `${impact.externalConnections.length} vínculo(s) de porta/janela com paredes fora da camada serão removidos da cópia.`
          : "",
        detachExternalAnchors
          ? `${impact.externalAnchors.length} âncora(s) externa(s) de superfície passarão ao fim da camada duplicada.`
          : ""
      ].filter(Boolean).join("\n\n"))) return;
  let prepared;
  try {
    prepared = prepareLayerDuplication(project, layer.id, {
      unlinkExternalConnections, detachExternalAnchors
    });
  } catch (error) {
    announce(`Não foi possível duplicar a camada: ${messageForError(error)}`);
    return;
  }
  const before = clone(project);
  project = prepared.project;
  activeLayerId = prepared.layer.id;
  selectedIds = prepared.objectIds;
  pushHistory(before, "Camada duplicada");
  ensureActiveToolLayer();
  renderLayers();
  updateToolSettings();
  updateSelection();
}

function shiftLayer(layer, direction) {
  const group = sortLayers(project);
  const index = group.findIndex(item => item.id === layer.id);
  const neighbor = group[index + direction];
  if (!neighbor) return;
  const before = clone(project);
  [layer.order, neighbor.order] = [neighbor.order, layer.order];
  pushHistory(before, "Ordem da camada alterada");
  renderLayers();
}

function reorderLayer(layer, targetIndex) {
  const ordered = sortLayers(project);
  const fromIndex = ordered.findIndex(item => item.id === layer.id);
  if (fromIndex < 0 || targetIndex < 0 || fromIndex === targetIndex) return;
  const before = clone(project);
  ordered.splice(fromIndex, 1);
  ordered.splice(targetIndex, 0, layer);
  ordered.forEach((item, index) => { item.order = index; });
  pushHistory(before, "Ordem da camada alterada");
  renderLayers();
}

function removeLayer(layer) {
  let impact;
  try { impact = layerRemovalImpact(project, layer.id); }
  catch (error) { announce(messageForError(error)); return; }
  let prepared;
  try {
    prepared = prepareLayerRemoval(project, layer.id, { detachExternalAnchors: true });
  } catch (error) {
    announce(messageForError(error));
    return;
  }
  if (!window.confirm([
    `Excluir a camada "${layer.name}"?`,
    `${impact.objects.length} objeto(s) e ${impact.surfaces.length} superfície(s) serão removidos.`,
    `${impact.externalConnections.length} vínculo(s) externo(s) de porta/janela serão desfeitos.`,
    `${impact.externalAnchors.length} superfície(s) de outras camadas ancoradas a objetos removidos passarão ao fim da camada.`,
    layer.backgroundFill ? "O preenchimento associado a esta camada também será removido." : ""
  ].filter(Boolean).join("\n"))) return;
  const before = clone(project);
  project = prepared.project;
  selectedIds = selectedIds.filter(id => project.objects.some(item => item.id === id));
  if (activeLayerId === layer.id) activeLayerId = sortLayers(project)[0].id;
  pushHistory(before, "Camada removida");
  ensureActiveToolLayer();
  renderLayers();
  updateToolSettings();
  updateSelection();
}

function createNewLayer() {
  const type = byId("new-layer-type").value;
  const siblings = project.layers.filter(layer => layer.type === type);
  const before = clone(project);
  const layer = createLayer(type, Math.max(-1, ...project.layers.map(item => item.order)) + 1,
    `${({ background: "Fundo", drawing: "Desenho", text: "Texto", assets: "Tokens", occlusion: "Paredes", lighting: "Luzes" })[type]} ${siblings.length + 1}`);
  layer.floorId = activeFloorId;
  project.layers.push(layer);
  activeLayerId = layer.id;
  pushHistory(before, "Camada criada");
  ensureActiveToolLayer();
  renderLayers();
  updateToolSettings();
  updateSelection();
  byId("layer-adder").classList.add("hidden");
  byId("layer-status").textContent = `Camada: ${currentLayer().name}`;
}

function updatePrefabActionState() {
  const saveButton = byId("prefab-save-selection");
  if (saveButton) saveButton.disabled = !database || !selectedIds.some(id => project?.objects.some(object => object.id === id));
}

function renderPrefabPreview(prefab) {
  const canvas = byId("prefab-preview");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Não foi possível criar o contexto de pré-visualização do prefab.");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!prefab || !project) return;
  const previewProject = createProject(prefab.name);
  previewProject.width = Math.max(100, Math.ceil(prefab.width));
  previewProject.height = Math.max(100, Math.ceil(prefab.height));
  previewProject.background = { color: "#11161c", texture: null };
  previewProject.grid.visible = false;
  previewProject.lighting.enabled = false;
  previewProject.assets = project.assets;
  const sourceLayers = new Map(prefab.layers.map(layer => [layer.id, layer]));
  const assetMap = collectPrefabAssetMap();
  previewProject.objects = prefab.objects.map(snapshot => {
    const object = structuredClone(snapshot);
    const sourceLayer = sourceLayers.get(object.sourceLayerId);
    delete object.sourceLayerId;
    object.id = crypto.randomUUID();
    object.layerId = previewProject.layers.find(layer => layer.type === sourceLayer.type).id;
    for (const key of ["assetId", "fillAssetId"]) {
      if (Object.hasOwn(assetMap, object[key]) && assetMap[object[key]]) object[key] = assetMap[object[key]];
    }
    return object;
  });
  const padding = 18;
  const zoom = Math.min((canvas.width - padding * 2) / previewProject.width,
    (canvas.height - padding * 2) / previewProject.height);
  renderMap(ctx, previewProject, project.assets, {
    camera: {
      x: (canvas.width - previewProject.width * zoom) / 2,
      y: (canvas.height - previewProject.height * zoom) / 2,
      zoom
    },
    width: canvas.width,
    height: canvas.height,
    selectedIds: [],
    includeLighting: false
  });
}

function selectedPrefab() {
  return prefabs.find(prefab => prefab.id === selectedPrefabId) ?? null;
}

function updatePrefabInsertButton() {
  const prefab = selectedPrefab();
  const mappings = [...byId("prefab-asset-mappings").querySelectorAll("select[data-source-asset]")];
  const mappingsReady = mappings.every(select =>
    project.assets.some(asset => asset.id === select.value));
  const scale = Number(byId("prefab-scale").value);
  const rotation = Number(byId("prefab-rotation").value);
  byId("prefab-insert").disabled = !prefab || !mappingsReady ||
    !Number.isFinite(scale) || scale < 0.05 || scale > 20 ||
    !Number.isFinite(rotation) || Math.abs(rotation) > 360_000;
}

function collectPrefabAssetMap() {
  return Object.fromEntries([...byId("prefab-asset-mappings")
    .querySelectorAll("select[data-source-asset]")].map(select => [select.dataset.sourceAsset, select.value]));
}

function renderPrefabDetails() {
  const prefab = selectedPrefab();
  const mappings = byId("prefab-asset-mappings");
  mappings.replaceChildren();
  byId("prefab-delete").disabled = !prefab;
  byId("prefab-insert").disabled = !prefab;
  if (!prefab) {
    byId("prefab-selected-name").textContent = "Selecione um prefab";
    byId("prefab-selected-description").textContent = "";
    renderPrefabPreview(null);
    updatePrefabInsertButton();
    return;
  }
  byId("prefab-selected-name").textContent = prefab.name;
  byId("prefab-selected-description").textContent =
    `${prefab.category || "Sem categoria"} · ${prefab.objects.length} objeto(s) · ${Math.round(prefab.width)} × ${Math.round(prefab.height)} px`;
  try { renderPrefabPreview(prefab); }
  catch (error) {
    renderPrefabPreview(null);
    showError(error);
  }
  const missing = prefab.assetReferences.filter(reference =>
    !project.assets.some(asset => asset.id === reference.id));
  if (missing.length) {
    const message = document.createElement("p");
    message.textContent = "Este prefab referencia assets ausentes. Escolha um substituto para cada referência antes de inserir.";
    mappings.append(message);
    for (const reference of missing) {
      const label = document.createElement("label");
      label.textContent = `Substituir "${reference.name}"`;
      const select = document.createElement("select");
      select.dataset.sourceAsset = reference.id;
      select.add(new Option("Selecione um asset deste projeto", ""));
      for (const asset of project.assets) select.add(new Option(asset.name, asset.id));
      label.append(select);
      mappings.append(label);
    }
    if (!project.assets.length) {
      const note = document.createElement("p");
      note.textContent = "Adicione um asset ao projeto para recuperar as referências ausentes.";
      mappings.append(note);
    }
  }
  updatePrefabInsertButton();
}

function renderPrefabLibrary() {
  const list = byId("prefab-list");
  list.replaceChildren();
  const query = byId("prefab-search").value.trim().toLocaleLowerCase("pt-BR");
  const matching = prefabs.filter(prefab =>
    `${prefab.name} ${prefab.category}`.toLocaleLowerCase("pt-BR").includes(query));
  for (const prefab of matching) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `prefab-list-item${prefab.id === selectedPrefabId ? " active" : ""}`;
    const name = document.createElement("strong");
    name.textContent = prefab.name;
    const metadata = document.createElement("small");
    metadata.textContent = `${prefab.category || "Sem categoria"} · ${prefab.objects.length} objeto(s)`;
    button.append(name, metadata);
    button.addEventListener("click", () => {
      selectedPrefabId = prefab.id;
      renderPrefabLibrary();
    });
    list.append(button);
  }
  if (!matching.length) {
    const empty = document.createElement("p");
    empty.className = "panel-note";
    empty.textContent = prefabs.length ? "Nenhum prefab corresponde à busca." : "Sua biblioteca local ainda não tem prefabs.";
    list.append(empty);
  }
  renderPrefabDetails();
}

async function openPrefabLibrary() {
  if (!database || !project) {
    announce("Abra um projeto antes de usar a biblioteca de prefabs.");
    return;
  }
  cancelPrefabPlacement();
  try {
    prefabs = await listPrefabs(database);
    selectedPrefabId = prefabs.some(prefab => prefab.id === selectedPrefabId) ? selectedPrefabId : "";
    if (!byId("prefab-name").value) byId("prefab-name").value = `Modelo ${prefabs.length + 1}`;
    updatePrefabActionState();
    renderPrefabLibrary();
    byId("prefab-dialog").showModal();
  } catch (error) {
    showError(error);
  }
}

async function saveSelectionAsPrefab() {
  try {
    const selectedSet = new Set(selectedIds);
    const selected = project.objects.filter(object => selectedSet.has(object.id));
    const prefab = createPrefab({
      name: byId("prefab-name").value,
      category: byId("prefab-category").value,
      objects: selected,
      layers: project.layers,
      assets: project.assets
    });
    await savePrefab(database, prefab);
    prefabs = [...prefabs.filter(item => item.id !== prefab.id), prefab]
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    selectedPrefabId = prefab.id;
    renderPrefabLibrary();
    announce(`Prefab "${prefab.name}" salvo na biblioteca local.`);
  } catch (error) {
    showError(error);
  }
}

function pendingPrefabPreview() {
  const point = pointerInsideCanvas
    ? screenToWorld(currentPointer, camera)
    : { x: project.width / 2, y: project.height / 2 };
  return pendingPrefabPlacement.objects.map(object => ({
    ...object,
    x: object.x + point.x,
    y: object.y + point.y,
    opacity: object.opacity * 0.55
  }));
}

function promptPrefabLayerMapping(prefab) {
  const mapping = {};
  const usedTargets = new Set();
  for (const sourceLayer of [...prefab.layers].sort((a, b) => a.order - b.order)) {
    const candidates = project.layers.filter(layer =>
      layer.type === sourceLayer.type && layer.visible && !layer.locked &&
      (layer.floorId === activeFloorId ||
        (layer.floorId === null && layer.id === activeLayerId)));
    const available = candidates.filter(layer => !usedTargets.has(layer.id));
    let target = available.find(layer => layer.id === activeLayerId);
    if (!target && available.length === 1) target = available[0];
    if (!target && available.length > 1) {
      const choices = available.map((layer, index) =>
        `${index + 1}. ${layer.name}${layer.floorId === null ? " (compartilhada)" : ""}`).join("\n");
      const answer = window.prompt(
        `Escolha a camada de destino para "${sourceLayer.name}" (digite o número):\n${choices}`);
      const index = Number(answer) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= available.length) {
        throw new Error("O mapeamento de camadas do prefab foi cancelado.");
      }
      target = available[index];
    }
    if (target) {
      mapping[sourceLayer.id] = target.id;
      usedTargets.add(target.id);
    }
  }
  return mapping;
}

function beginPrefabPlacement() {
  const prefab = selectedPrefab();
  if (!prefab) return;
  try {
    const layerMap = promptPrefabLayerMapping(prefab);
    const options = {
      project,
      activeFloorId,
      activeLayerId,
      layerMap,
      position: { x: 0, y: 0 },
      scale: Number(byId("prefab-scale").value),
      rotation: Number(byId("prefab-rotation").value),
      mirrorX: byId("prefab-mirror-x").checked,
      assetMap: collectPrefabAssetMap()
    };
    const objects = preparePrefabInsertion(prefab, options);
    validateProject({ ...project, objects: [...project.objects, ...objects] });
    pendingPrefabPlacement = { prefab, options, objects };
    byId("prefab-dialog").close();
    canvas.style.cursor = "crosshair";
    announce(`Prefab "${prefab.name}" pronto para posicionar. Clique no mapa ou pressione Esc para cancelar.`);
    render();
  } catch (error) {
    showError(error);
  }
}

function adjustPendingPrefab(key, shift = false) {
  if (!pendingPrefabPlacement) return false;
  const options = pendingPrefabPlacement.options;
  if (key === "r") options.rotation += shift ? -15 : 15;
  else if (key === "[") options.scale = Math.max(0.05, Number((options.scale / 1.1).toFixed(3)));
  else if (key === "]") options.scale = Math.min(20, Number((options.scale * 1.1).toFixed(3)));
  else if (key === "m") options.mirrorX = !options.mirrorX;
  else return false;
  try {
    pendingPrefabPlacement.objects = preparePrefabInsertion(pendingPrefabPlacement.prefab, options);
    const controls = `${options.scale.toFixed(2)}× · ${options.rotation}°${options.mirrorX ? " · espelhado" : ""}`;
    announce(`Transformação do prefab: ${controls}.`);
    render();
  } catch (error) {
    showError(error);
  }
  return true;
}

function cancelPrefabPlacement() {
  if (!pendingPrefabPlacement) return false;
  pendingPrefabPlacement = null;
  canvas.style.cursor = "default";
  render();
  announce("Inserção do prefab cancelada; o mapa não foi alterado.");
  return true;
}

function insertPendingPrefab(position) {
  if (!pendingPrefabPlacement) return;
  const before = clone(project);
  const candidate = { ...project, objects: [...project.objects] };
  const inserted = pendingPrefabPlacement.objects.map(object => ({
    ...object,
    x: object.x + position.x,
    y: object.y + position.y
  }));
  for (const object of inserted) addObject(candidate, object, object.layerId);
  validateProject(candidate);
  project = candidate;
  selectedIds = inserted.map(object => object.id);
  const name = pendingPrefabPlacement.prefab.name;
  pendingPrefabPlacement = null;
  canvas.style.cursor = "default";
  pushHistory(before, `Prefab "${name}" inserido`);
  updateSelection();
}

function assetMetadataFor(asset) {
  return assetLibraryMetadata.get(asset.id) ?? {
    assetId: asset.id, category: "", tags: [], favorite: false, collections: []
  };
}

function updateAssetOrganizationControls() {
  const asset = assets.find(item => item.id === selectedAssetForManagementId);
  const organize = byId("organize-selected-asset");
  const favorite = byId("toggle-selected-asset-favorite");
  if (!organize || !favorite) return;
  organize.disabled = !asset;
  favorite.disabled = !asset;
  if (!asset) {
    favorite.textContent = "Favoritar selecionado";
    favorite.setAttribute("aria-pressed", "false");
    return;
  }
  const isFavorite = assetMetadataFor(asset).favorite;
  favorite.textContent = isFavorite ? "Remover dos favoritos" : "Adicionar aos favoritos";
  favorite.setAttribute("aria-pressed", String(isFavorite));
}

function renderAssets() {
  const container = byId("asset-list");
  container.replaceChildren();
  updateAssetOrganizationControls();
  const libraryActive = activeTool === "terrain" || activeTool === "stamp";
  byId("assets-section").classList.toggle("hidden", !libraryActive);
  if (!libraryActive) return;
  byId("asset-library-hint").textContent = activeTool === "terrain"
    ? "Clique em um asset para usá-lo como textura do terreno."
    : stampMode === "distribute"
      ? "Clique nos cards para selecionar múltiplos assets; clique novamente para removê-los da distribuição."
      : "Arraste um asset para o mapa ou clique para selecionar o carimbo tradicional.";
  const search = byId("asset-search")?.value.trim().toLocaleLowerCase("pt-BR") ?? "";
  const category = byId("asset-category")?.value ?? "";
  const kind = byId("asset-kind")?.value ?? "";
  const collectionFilter = byId("asset-collection-filter")?.value ?? "";
  const favoritesOnly = byId("asset-favorites-only")?.checked ?? false;
  const { categories, collections } = getAssetLibraryFacets(assets, assetLibraryMetadata);
  const categorySelect = byId("asset-category");
  if (categorySelect) {
    const selected = categorySelect.value;
    categorySelect.replaceChildren(new Option("Todas as categorias", ""));
    for (const item of categories) categorySelect.add(new Option(item, item));
    categorySelect.value = categories.includes(selected) ? selected : "";
  }
  const collectionSelect = byId("asset-collection-filter");
  if (collectionSelect) {
    const selected = collectionSelect.value;
    collectionSelect.replaceChildren(new Option("Todas as coleções", ""));
    for (const collection of collections) collectionSelect.add(new Option(collection, collection));
    collectionSelect.value = collections.includes(selected) ? selected : "";
  }

  if (!assets.length) {
    const empty = document.createElement("div");
    empty.className = "empty-assets";
    const heading = document.createElement("b");
    heading.textContent = activeTool === "terrain" ? "Nenhuma textura disponível" : "Sua biblioteca está vazia";
    const hint = document.createElement("small");
    hint.textContent = "Importe PNG, JPEG, WebP, GIF ou SVG.";
    const icon = document.createElement("span");
    icon.textContent = "▧";
    empty.append(icon, heading, hint);
    const button = document.createElement("button");
    button.className = "button quiet";
    button.textContent = "Importar imagem";
    button.addEventListener("click", () => byId("asset-files").click());
    empty.append(button);
    container.append(empty);
    return;
  }
  const selectedQuickId = activeTool === "terrain" ? activeTextureAssetId : selectedTokenAssetId;
  const quickAssets = [...assets].sort((a, b) => {
    const score = asset => {
      if (asset.id === selectedQuickId) return 3;
      if (assetLibraryMetadata.get(asset.id)?.favorite) return 2;
      return 1;
    };
    return score(b) - score(a);
  });
  const { matched: matches, page: filtered } = filterAndPageAssets(quickAssets, assetLibraryMetadata, {
    search, category, format: kind, favoritesOnly, collection: collectionFilter
  }, assetQuickDisplayLimit);
  if (!matches.length) {
    const empty = document.createElement("div");
    empty.className = "empty-assets";
    empty.textContent = "Nenhum asset corresponde aos filtros.";
    container.append(empty);
    return;
  }
  const tree = { assets: [], children: new Map() };
  for (const asset of filtered) {
    let node = tree;
    for (const part of (asset.category ?? "").split("/").filter(Boolean)) {
      if (!node.children.has(part)) node.children.set(part, { assets: [], children: new Map() });
      node = node.children.get(part);
    }
    node.assets.push(asset);
  }
  const cards = document.createElement("div");
  cards.className = "asset-category-cards";
  for (const asset of tree.assets) cards.append(createAssetCard(asset));
  if (tree.assets.length) container.append(cards);
  function renderCategory(node, name, depth = 0) {
    const group = document.createElement("details");
    group.className = "asset-category-group";
    group.open = depth === 0;
    const summary = document.createElement("summary");
    summary.textContent = `${name} (${countAssets(node)})`;
    group.append(summary);
    if (node.assets.length) {
      const grid = document.createElement("div");
      grid.className = "asset-category-cards";
      for (const asset of node.assets) grid.append(createAssetCard(asset));
      group.append(grid);
    }
    for (const [childName, child] of node.children) group.append(renderCategory(child, childName, depth + 1));
    container.append(group);
  }
  for (const [name, node] of tree.children) renderCategory(node, name);
  if (matches.length > filtered.length) {
    const more = document.createElement("button");
    more.className = "button quiet full asset-load-more";
    more.textContent = `Abrir biblioteca completa (${matches.length} compatíveis)`;
    more.addEventListener("click", () => openAssetPicker(activeTool === "terrain" ? "texture" : "token"));
    container.append(more);
  }
}

function assetAuditFilters() {
  return {
    search: byId("asset-search").value,
    category: byId("asset-category").value,
    format: byId("asset-kind").value,
    favoritesOnly: byId("asset-favorites-only").checked,
    collection: byId("asset-collection-filter").value
  };
}

function projectAssetReferenceCounts(assetId) {
  const imageReferences = project.objects.filter(object => object.assetId === assetId).length;
  const textureReferences = project.objects.filter(object => object.fillAssetId === assetId).length;
  return { imageReferences, textureReferences, total: imageReferences + textureReferences };
}

function appendAssetReplacementAction(row, assetId, name) {
  const references = projectAssetReferenceCounts(assetId);
  if (!references.total) return;
  const replace = document.createElement("button");
  replace.className = "button quiet";
  replace.type = "button";
  replace.dataset.replaceAsset = assetId;
  replace.textContent = "Substituir neste mapa";
  replace.setAttribute("aria-label", `Substituir ${references.total} referência(s) de ${name} neste mapa`);
  row.append(replace);
}

function appendAuditIssueSection(container, title, items, describe, allowLocate = false, allowReplace = false) {
  const section = document.createElement("section");
  section.className = "asset-audit-issues";
  const heading = document.createElement("h3");
  heading.textContent = `${title} (${items.length})`;
  section.append(heading);
  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "panel-note";
    empty.textContent = "Nenhum item encontrado nesta categoria.";
    section.append(empty);
  } else {
    const list = document.createElement("ul");
    for (const item of items.slice(0, 120)) {
      const row = document.createElement("li");
      const detail = document.createElement("span");
      detail.textContent = describe(item);
      row.append(detail);
      if (allowLocate && item.id && assets.some(asset => asset.id === item.id)) {
        const locate = document.createElement("button");
        locate.className = "button quiet";
        locate.type = "button";
        locate.dataset.locateAsset = item.id;
        locate.textContent = "Localizar";
        row.append(locate);
      }
      if (allowReplace && item.id) appendAssetReplacementAction(row, item.id, item.name ?? item.id);
      list.append(row);
    }
    section.append(list);
    if (items.length > 120) {
      const more = document.createElement("p");
      more.className = "panel-note";
      more.textContent = `Exibindo 120 de ${items.length}. Use a busca e os filtros da biblioteca para localizar outros assets.`;
      section.append(more);
    }
  }
  container.append(section);
}

function renderAssetAuditResults() {
  const container = byId("asset-audit-results");
  if (!container || !currentAssetAuditReport) return;
  container.replaceChildren();
  const report = currentAssetAuditReport;
  const summary = document.createElement("p");
  summary.className = "panel-note";
  summary.textContent = `${report.coverage.projectsScanned} projeto(s), ${report.coverage.prefabsScanned} prefab(s) e ${report.assets.length} asset(s) no escopo verificado. ${report.coverage.scope}`;
  container.append(summary);
  if (!report.coverage.complete) {
    const warning = document.createElement("p");
    warning.className = "panel-note";
    warning.textContent = `Relatório parcial: ${report.coverage.incompleteRecords} registro(s) do catálogo, projeto ou prefab não tinham todos os campos necessários. A contagem de uso e a ausência de referências não podem ser garantidas.`;
    container.append(warning);
  }

  const identity = document.createElement("section");
  identity.className = "asset-audit-issues";
  const identityHeading = document.createElement("h3");
  identityHeading.textContent = "Identidade e duplicatas";
  const identityText = document.createElement("p");
  identityText.className = "panel-note";
  identityText.textContent = `${report.identity.explanation} Nenhum grupo de payload duplicado independente é inferido.`;
  identity.append(identityHeading, identityText);
  if (report.identity.sharedContentIdentities.length) {
    const groups = document.createElement("ul");
    for (const group of report.identity.sharedContentIdentities.slice(0, 120)) {
      const row = document.createElement("li");
      const detail = document.createElement("span");
      detail.textContent = `${group.name} — um único ID de conteúdo aparece em ${group.projectNames.length} projeto(s) (${group.projectNames.join(", ") || "nenhum"}) e ${group.prefabNames.length} prefab(s) (${group.prefabNames.join(", ") || "nenhum"}); ${group.objectReferences} referência(s) de objeto. Isso é compartilhamento, não uma duplicata a excluir.`;
      row.append(detail);
      if (assets.some(asset => asset.id === group.id)) {
        const locate = document.createElement("button");
        locate.className = "button quiet";
        locate.type = "button";
        locate.dataset.locateAsset = group.id;
        locate.textContent = "Localizar";
        row.append(locate);
      }
      groups.append(row);
    }
    identity.append(groups);
  } else {
    const noGroups = document.createElement("p");
    noGroups.className = "panel-note";
    noGroups.textContent = "Nenhum ID de conteúdo de upload compartilhado por múltiplos projetos/prefabs foi encontrado. O histórico de nomes de arquivos repetidos não é armazenado.";
    identity.append(noGroups);
  }
  container.append(identity);

  const filtered = filterAndPageAssets(report.assets, assetLibraryMetadata,
    assetAuditFilters(), assetAuditDisplayLimit);
  const usage = document.createElement("section");
  usage.className = "asset-audit-issues";
  const usageHeading = document.createElement("h3");
  usageHeading.textContent = `Uso e biblioteca (${filtered.matched.length} resultado(s))`;
  usage.append(usageHeading);
  if (!filtered.matched.length) {
    const empty = document.createElement("p");
    empty.className = "panel-note";
    empty.textContent = "Nenhum asset corresponde aos filtros atuais da biblioteca.";
    usage.append(empty);
  } else {
    const list = document.createElement("ul");
    for (const asset of filtered.page) {
      const row = document.createElement("li");
      const detail = document.createElement("span");
      const payload = asset.payloadState === "missing" ? "sem payload local" :
        asset.payloadState === "invalid" ? "formato de payload inesperado" :
          asset.originUnavailable ? "origem indisponível; cópia local presente" :
            asset.source === "folder" ? "origem da pasta não verificada" :
              asset.thumbnailErrorObserved ? "erro de leitura/decodificação observado na miniatura" :
                assetThumbnailLoaded.has(asset.id) ? "miniatura carregada; payload presente" :
                  "miniatura ainda não carregada/verificada";
      const use = asset.unusedInScannedRecords
        ? report.coverage.complete
          ? "não encontrado nos projetos/prefabs locais verificados"
          : "nenhum uso encontrado, mas a contagem é indeterminada"
        : `${asset.projectCount} projeto(s) (${asset.projectNames.join(", ")}), ${asset.objectReferences} referência(s) de objeto, ${asset.prefabCount} prefab(s) (${asset.prefabNames.join(", ")}), ${asset.prefabObjectReferences} referência(s) de objeto em prefab`;
      detail.textContent = `${asset.name ?? asset.id} · ${use} · ${payload}`;
      row.append(detail);
      if (assets.some(item => item.id === asset.id)) {
        const locate = document.createElement("button");
        locate.className = "button quiet";
        locate.type = "button";
        locate.dataset.locateAsset = asset.id;
        locate.textContent = "Localizar";
        row.append(locate);
      }
      appendAssetReplacementAction(row, asset.id, asset.name ?? asset.id);
      list.append(row);
    }
    usage.append(list);
    if (filtered.matched.length > filtered.page.length) {
      const more = document.createElement("button");
      more.className = "button quiet full";
      more.type = "button";
      more.textContent = `Carregar mais (${filtered.page.length} de ${filtered.matched.length})`;
      more.addEventListener("click", () => {
        assetAuditDisplayLimit += 120;
        renderAssetAuditResults();
      });
      usage.append(more);
    }
  }
  container.append(usage);

  appendAuditIssueSection(container, "Referências sem payload local", report.missingReferences, item =>
    `${item.id} · projetos: ${item.projectNames.join(", ") || "nenhum"} · prefabs: ${item.prefabNames.join(", ") || "nenhum"}`,
  true, true);
  appendAuditIssueSection(container, "Origem de pasta indisponível na última sincronização", report.unavailableOrigins, item =>
    `${item.name ?? item.id} · ${item.filePath || item.folderId || item.id} · cópia local ${item.payloadState === "present" ? "presente" : "ausente"}`,
  true);
  appendAuditIssueSection(container, "Formato de payload inesperado", report.invalidPayloads, item =>
    `${item.name ?? item.id} · ${item.filePath || item.id}`, true);
  appendAuditIssueSection(container, "Falhas observadas ao preparar miniatura lazy", report.observedThumbnailErrors, item =>
    `${item.name ?? item.id} · payload permanece no catálogo; leitura/decodificação da miniatura falhou.`,
  true);
  appendAuditIssueSection(container, "Origem de pasta não verificada nesta sessão", report.unverifiedFolderOrigins, item =>
    `${item.name ?? item.id} · ${item.filePath || item.id} · a auditoria não reabre nem verifica a pasta local.`,
  true);
  const limitation = document.createElement("p");
  limitation.className = "panel-note";
  limitation.textContent = "A auditoria não decodifica imagens. Um payload presente cuja miniatura ainda não foi carregada é desconhecido, não ausente. Erros só são listados após uma tentativa lazy real. Assets declarados não utilizados foram encontrados em todos os projetos/prefabs locais lidos, mas isso não prova ausência de cópias externas ou não importadas.";
  container.append(limitation);
}

async function runAssetLibraryAudit() {
  const dialog = byId("asset-audit-dialog");
  byId("asset-audit-status").textContent = "Lendo projetos, prefabs e identificadores do catálogo local...";
  byId("asset-audit-results").replaceChildren();
  currentAssetAuditReport = null;
  assetAuditDisplayLimit = 120;
  dialog.classList.remove("hidden");
  byId("audit-assets").setAttribute("aria-expanded", "true");
  try {
    const snapshot = await scanAssetLibrarySnapshot(database, { currentProject: project, currentAssets: assets });
    currentAssetAuditReport = summarizeAssetLibrary(snapshot, assetThumbnailErrors);
    byId("asset-audit-status").textContent = "Auditoria concluída. A leitura é somente de consulta e não altera projetos, assets ou metadados.";
    renderAssetAuditResults();
  } catch (error) {
    byId("asset-audit-status").textContent = `A auditoria não foi concluída: ${messageForError(error)}`;
    throw error;
  }
}

function locateAuditedAsset(assetId) {
  const asset = assets.find(item => item.id === assetId);
  if (!asset) {
    announce("Este identificador não tem um asset disponível na biblioteca para localizar.");
    return;
  }
  byId("asset-audit-dialog").classList.add("hidden");
  byId("audit-assets").setAttribute("aria-expanded", "false");
  byId("asset-search").value = asset.name ?? "";
  byId("asset-category").value = "";
  byId("asset-collection-filter").value = "";
  byId("asset-favorites-only").checked = false;
  byId("asset-kind").value = "";
  assetDisplayLimit = 120;
  selectedAssetForManagementId = asset.id;
  if (!["terrain", "stamp"].includes(activeTool)) setActiveTool("stamp");
  renderAssets();
  requestAnimationFrame(() => {
    const card = [...byId("asset-list").querySelectorAll(".asset-card")]
      .find(item => item.dataset.assetId === asset.id);
    card?.scrollIntoView({ block: "nearest" });
    updateAssetOrganizationControls();
  });
}

function stampPreview() {
  const asset = assets.find(item => item.id === selectedTokenAssetId);
  const layer = compatibleLayer("image");
  if (!asset || !layer || layer.locked) return null;
  const scale = stampSettings.scale;
  const { width, height } = assetDimensions(asset, scale);
  const point = snapIfNeeded(screenToWorld(currentPointer, camera), { altKey: currentPointerAlt });
  return {
    id: "stamp-preview", type: "image", layerId: layer.id,
    x: point.x - width / 2, y: point.y - height / 2, w: width, h: height,
    rotation: stampSettings.rotation, opacity: stampSettings.opacity * 0.6,
    assetId: asset.id, color: "#ffffff", points: [], blocksLight: stampSettings.blocksLight
  };
}

function placeStamp(point) {
  if (!ensureToolLayer("stamp")) return;
  const asset = assets.find(item => item.id === selectedTokenAssetId);
  const layer = compatibleLayer("image");
  if (!asset) { announce("Selecione um asset na biblioteca de tokens antes de carimbar."); return; }
  if (!layer) { announce(`A camada ativa "${currentLayer().name}" não aceita imagens. Selecione uma camada de tokens.`); return; }
  if (layer.locked) { announce(`A camada ativa "${layer.name}" está bloqueada.`); return; }
  const scale = stampSettings.scale * (stampSettings.randomScale ? 0.85 + Math.random() * 0.3 : 1);
  const rotation = stampSettings.rotation + (stampSettings.randomRotation ? -15 + Math.random() * 30 : 0);
  const { width, height } = assetDimensions(asset, scale);
  const before = clone(project);
  const object = withLightBlockingState(newObject("image", layer, {
    x: point.x - width / 2, y: point.y - height / 2, w: width, h: height,
    rotation, opacity: stampSettings.opacity, assetId: asset.id, name: asset.name,
    color: "#ffffff", occlusionMode: "alpha"
  }), stampSettings.blocksLight);
  addObject(project, object, layer.id);
  selectedIds = [object.id];
  pushHistory(before, "Carimbo aplicado");
  updateSelection();
}

function distributionAssets() {
  return assets.filter(asset => distributionAssetIds.has(asset.id)).map(asset => ({
    id: asset.id,
    ...assetDimensions(asset),
    probability: distributionProbabilities[asset.id] ?? 100
  }));
}

function beginObjectDistribution(point) {
  const layer = project.layers.find(item => item.id === distributionSettings.layerId);
  if (!layer || !layerAllows(layer, "image") || !layer.visible || layer.locked ||
      (layer.floorId !== null && layer.floorId !== activeFloorId)) {
    announce("Selecione uma camada de imagens visível e desbloqueada para distribuir assets.");
    return;
  }
  const selectedAssets = distributionAssets();
  if (!selectedAssets.length) {
    announce("Selecione um ou mais assets na biblioteca antes de pintar a distribuição.");
    return;
  }
  const visibleLayerIds = new Set(project.layers.filter(item => item.visible &&
    (item.floorId === null || item.floorId === activeFloorId)).map(item => item.id));
  const settings = { ...distributionSettings, seed: Number(distributionSettings.seed) };
  try {
    const planner = createObjectDistributionPlanner({
      ...settings,
      mapWidth: project.width,
      mapHeight: project.height,
      assets: selectedAssets,
      opacityMin: settings.varyOpacity ? settings.opacityMin : 1,
      opacityMax: settings.varyOpacity ? settings.opacityMax : 1,
      restrictToMap: settings.restrictToMap,
      existingObjects: project.objects.filter(object => object.type === "image" &&
        visibleLayerIds.has(object.layerId))
    });
    interaction = {
      mode: "objectDistribution",
      layerId: layer.id,
      overflow: false,
      settings: { ...settings, blocksLight: stampSettings.blocksLight },
      assets: selectedAssets,
      planner,
      previewObjects: [],
      preview: []
    };
    appendDistributionPreview(interaction, appendDistributionRoutePoint(planner, point));
  } catch (error) {
    interaction = null;
    announce(messageForError(error));
  }
}

function appendDistributionPreview(current, placements) {
  if (!placements.length) return;
  const layer = project.layers.find(item => item.id === current.layerId);
  if (!layer) throw new Error("A camada escolhida para a distribuição não existe.");
  const assetById = new Map(assets.map(asset => [asset.id, asset]));
  for (const placement of placements) {
    const asset = assetById.get(placement.assetId);
    if (!asset) throw new Error("Um asset selecionado deixou de estar disponível durante a prévia.");
    const object = withLightBlockingState(newObject("image", layer, {
      x: placement.x,
      y: placement.y,
      w: placement.w,
      h: placement.h,
      rotation: placement.rotation,
      opacity: placement.opacity,
      assetId: asset.id,
      name: asset.name,
      color: "#ffffff",
      occlusionMode: "alpha"
    }), current.settings.blocksLight);
    current.previewObjects.push(object);
    current.preview.push({ ...object, opacity: object.opacity * 0.55 });
  }
}

function prepareObjectDistribution(current) {
  if (current.overflow) {
    announce(current.overflowReason ??
      "O trajeto excedeu o limite de pontos. Divida a distribuição em gestos menores; nenhuma instância foi inserida.");
    return;
  }
  const layer = project.layers.find(item => item.id === current.layerId);
  if (!layer || !layerAllows(layer, "image") || !layer.visible || layer.locked) {
    announce("A camada de imagens não está mais disponível. Nenhuma instância foi inserida.");
    return;
  }
  if (current.assets.some(item => !assets.some(asset => asset.id === item.id))) {
    announce("Um asset selecionado deixou de estar disponível. Nenhuma instância foi inserida.");
    return;
  }
  try {
    const beforeFinalization = current.planner.placements.length;
    finishObjectDistribution(current.planner);
    appendDistributionPreview(current, current.planner.placements.slice(beforeFinalization));
    if (!current.previewObjects.length) {
      announce("Nenhuma posição válida foi encontrada. Ajuste a densidade, o espaçamento ou as probabilidades.");
      return;
    }
    const objects = current.previewObjects;
    pendingDistribution = { layerId: layer.id, objects };
    updateToolSettings();
    render();
    announce(`Prévia pronta com ${objects.length} objeto(s). Confirme ou descarte a distribuição.`);
  } catch (error) {
    announce(messageForError(error));
  }
}

function confirmObjectDistribution() {
  if (!pendingDistribution) return;
  const layer = project.layers.find(item => item.id === pendingDistribution.layerId);
  if (!layer || !layerAllows(layer, "image") || !layer.visible || layer.locked) {
    announce("A camada da prévia está indisponível. Descarte a prévia e escolha outra camada.");
    return;
  }
  if (pendingDistribution.objects.some(object => !assets.some(asset => asset.id === object.assetId))) {
    announce("Um asset da prévia não está mais disponível. Nenhuma instância foi inserida.");
    return;
  }
  const before = clone(project);
  const objects = pendingDistribution.objects;
  try {
    appendDistributedObjects(project, objects, layer.id);
  } catch (error) {
    project = before;
    invalidateRenderScene(project);
    pendingDistribution = null;
    updateToolSettings();
    render();
    showError(error);
    return;
  }
  pendingDistribution = null;
  selectedIds = objects.map(object => object.id);
  pushHistory(before, `Distribuição de ${objects.length} objetos`);
  renderLayers();
  updateSelection();
  updateToolSettings();
  announce(`${objects.length} objeto(s) distribuído(s) em uma única operação.`);
}

function discardObjectDistribution() {
  if (!pendingDistribution) return;
  pendingDistribution = null;
  updateToolSettings();
  render();
  announce("Prévia de distribuição descartada.");
}

function openTextEditor(position = null, object = null) {
  if (object) {
    const layer = project.layers.find(item => item.id === object.layerId);
    if (!layer || layer.locked || object.locked) {
      announce("Desbloqueie o objeto e sua camada para editar o texto.");
      return;
    }
  } else {
    if (!ensureToolLayer("text")) return;
    const layer = compatibleLayer("text");
    if (!layer) {
      announce(`A camada ativa "${currentLayer().name}" não aceita texto. Selecione uma camada Texto.`);
      return;
    }
    if (layer.locked) { announce(`A camada ativa "${layer.name}" está bloqueada.`); return; }
  }
  textEditState = { position, objectId: object?.id ?? null };
  byId("text-editor-content").value = object?.text ?? "";
  byId("text-editor-size").value = String(object?.fontSize ?? 32);
  byId("text-editor-width").value = String(object?.w ?? 400);
  byId("text-editor-color").value = object?.color ?? "#ffffff";
  byId("text-editor-font").value = object?.fontFamily ?? "sans-serif";
  byId("text-editor-align").value = object?.textAlign ?? "left";
  byId("text-editor-baseline").value = object?.textBaseline ?? "top";
  byId("text-editor-bold").checked = Boolean(object?.bold);
  byId("text-editor-italic").checked = Boolean(object?.italic);
  byId("text-editor-wrap").checked = object?.wrap !== false;
  byId("text-editor-dialog").showModal();
  byId("text-editor-content").focus();
}

function confirmTextEditor() {
  if (!textEditState) return;
  if (!textEditState.objectId && !ensureToolLayer("text")) return;
  const values = {
    text: byId("text-editor-content").value,
    fontSize: Number(byId("text-editor-size").value),
    w: Number(byId("text-editor-width").value),
    color: byId("text-editor-color").value,
    fontFamily: byId("text-editor-font").value,
    textAlign: byId("text-editor-align").value,
    textBaseline: byId("text-editor-baseline").value,
    bold: byId("text-editor-bold").checked,
    italic: byId("text-editor-italic").checked,
    wrap: byId("text-editor-wrap").checked
  };
  if (!Number.isFinite(values.fontSize) || values.fontSize < 4 || values.fontSize > 512 ||
      !Number.isFinite(values.w) || values.w < 20 || values.w > MAX_MAP_DIMENSION) {
    announce("O tamanho da fonte deve estar entre 4 e 512 px e a largura entre 20 e o limite do mapa.");
    return;
  }
  const before = clone(project);
  let object = textEditState.objectId && project.objects.find(item => item.id === textEditState.objectId);
  const wasExisting = Boolean(object);
  if (object) {
    Object.assign(object, values);
    object.h = Math.max(object.h, values.fontSize * 1.2);
  } else {
    const layer = compatibleLayer("text");
    if (!layer || layer.locked) {
      announce("A camada ativa não aceita texto ou está bloqueada.");
      return;
    }
    const contentLines = values.text.split("\n").length;
    object = newObject("text", layer, {
      ...values, x: textEditState.position.x, y: textEditState.position.y,
      w: values.w, h: Math.max(values.fontSize * 1.4, values.fontSize * 1.2 * contentLines),
      rotation: 0, opacity: 1, points: [], textBaseline: "top"
    });
    addObject(project, object, layer.id);
  }
  selectedIds = [object.id];
  textEditState = null;
  byId("text-editor-dialog").close();
  pushHistory(before, wasExisting ? "Texto atualizado" : "Texto criado");
  updateSelection();
}

function countAssets(node) {
  return node.assets.length + [...node.children.values()].reduce((sum, child) => sum + countAssets(child), 0);
}

function createAssetCard(asset) {
    const card = document.createElement("div");
    const selected = activeTool === "terrain" ? asset.id === activeTextureAssetId :
        activeTool === "stamp" && (stampMode === "distribute"
          ? distributionAssetIds.has(asset.id) : asset.id === selectedTokenAssetId);
    card.className = `asset-card${selected ? " selected" : ""}`;
    card.dataset.assetId = asset.id;
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-pressed", String(selected));
    card.draggable = activeTool !== "terrain";
    card.title = `${asset.filePath ?? asset.name} · ${asset.source === "folder" ? "pasta local" : "upload"} · ${activeTool === "terrain" ? "clique para usar como textura" : activeTool === "stamp" ? stampMode === "distribute" ? "clique para incluir/remover na distribuição" : "clique para selecionar para carimbo" : "clique para inserir"}; duplo clique para remover da biblioteca`;
    const image = document.createElement("img");
    image.loading = "lazy";
    image.decoding = "async";
    image.alt = asset.name;
    bindAssetThumbnail(image, asset);
    const name = document.createElement("span");
    name.textContent = asset.name;
    const origin = document.createElement("small");
    const metadata = assetMetadataFor(asset);
    origin.textContent = [...new Set([
      asset.category,
      metadata.category,
      asset.source === "folder" ? "pasta" : asset.source === "missing" ? "origem indisponível" : "upload"
    ].filter(Boolean))].join(" · ");
    card.append(image, name, origin);
    const chooseCard = () => {
      selectedAssetForManagementId = asset.id;
      updateAssetOrganizationControls();
      if (activeTool === "terrain") {
        activeTextureAssetId = asset.id;
        announce(`Textura "${asset.name}" selecionada para o pincel.`);
        renderAssets();
        updateToolSettings();
        render();
      } else if (activeTool === "stamp") {
        if (stampMode === "distribute") {
          if (distributionAssetIds.has(asset.id)) distributionAssetIds.delete(asset.id);
          else if (distributionAssetIds.size >= MAX_DISTRIBUTION_ASSETS) {
            announce(`A distribuição aceita até ${MAX_DISTRIBUTION_ASSETS} assets por gesto.`);
            return;
          } else distributionAssetIds.add(asset.id);
          announce(distributionAssetIds.has(asset.id)
            ? `"${asset.name}" incluído na distribuição.`
            : `"${asset.name}" removido da distribuição.`);
        } else {
          selectedTokenAssetId = asset.id;
          announce(`"${asset.name}" selecionado para o carimbo.`);
        }
        renderAssets();
        updateToolSettings();
        render();
      } else insertAsset(asset);
    };
    card.addEventListener("click", chooseCard);
    card.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); chooseCard(); }
    });
    card.addEventListener("dragstart", event => {
      if (activeTool === "terrain") { event.preventDefault(); return; }
      event.dataTransfer.setData("application/x-atlas-asset", asset.id);
      event.dataTransfer.effectAllowed = "copy";
    });
    card.addEventListener("dblclick", event => { event.stopPropagation(); void forgetAsset(asset).catch(showError); });
  return card;
}

function openAssetMetadataEditor(asset) {
  assetMetadataTargetId = asset.id;
  const metadata = assetMetadataFor(asset);
  byId("asset-organization-name").textContent = asset.name;
  byId("asset-organization-category").value = metadata.category;
  byId("asset-organization-tags").value = metadata.tags.join(", ");
  byId("asset-organization-collections").value = metadata.collections.join(", ");
  byId("asset-organization-favorite").checked = metadata.favorite;
  byId("asset-organization-dialog").showModal();
}

async function saveAssetOrganization() {
  const asset = assets.find(item => item.id === assetMetadataTargetId);
  if (!asset) throw new Error("O asset selecionado não está mais disponível na biblioteca.");
  const metadata = normalizeAssetMetadata({
    assetId: asset.id,
    category: byId("asset-organization-category").value,
    tags: byId("asset-organization-tags").value.split(/[,\n;]/),
    favorite: byId("asset-organization-favorite").checked,
    collections: byId("asset-organization-collections").value.split(/[,\n;]/)
  });
  await saveAssetMetadata(database, metadata);
  assetLibraryMetadata.set(asset.id, metadata);
  byId("asset-organization-dialog").close();
  renderAssets();
  renderAssetPicker();
  renderAssetAuditResults();
  announce(`Organização de "${asset.name}" salva na biblioteca local.`);
}

async function toggleSelectedAssetFavorite() {
  const asset = assets.find(item => item.id === selectedAssetForManagementId);
  if (!asset) throw new Error("Selecione um asset da biblioteca primeiro.");
  const metadata = normalizeAssetMetadata({
    ...assetMetadataFor(asset),
    favorite: !assetMetadataFor(asset).favorite
  });
  await saveAssetMetadata(database, metadata);
  assetLibraryMetadata.set(asset.id, metadata);
  renderAssets();
  renderAssetPicker();
  renderAssetAuditResults();
  announce(metadata.favorite
    ? `"${asset.name}" adicionado aos favoritos.`
    : `"${asset.name}" removido dos favoritos.`);
}

function assetMetadataPreviewText(asset) {
  const metadata = assetMetadataFor(asset);
  return [
    `Categoria: ${metadata.category || asset.category || "sem categoria"}`,
    `Tags: ${metadata.tags.join(", ") || "nenhuma"}`,
    `Favorito: ${metadata.favorite ? "sim" : "não"}`,
    `Coleções: ${metadata.collections.join(", ") || "nenhuma"}`
  ].join(" · ");
}

function openAssetReplacementPreview(sourceAssetId, targetAssetId) {
  const targetAsset = assets.find(asset => asset.id === targetAssetId);
  const sourceAsset = assets.find(asset => asset.id === sourceAssetId) ??
    project.assets.find(asset => asset.id === sourceAssetId) ??
    { id: sourceAssetId, name: sourceAssetId };
  if (!targetAsset || targetAsset.id === sourceAssetId) {
    throw new Error("Escolha um asset de destino diferente e disponível na biblioteca.");
  }
  const references = projectAssetReferenceCounts(sourceAssetId);
  if (!references.total) throw new Error("O asset de origem não possui referências no projeto aberto.");

  assetReplacementPreview = { sourceAssetId, targetAssetId };
  byId("asset-replacement-source-name").textContent = sourceAsset.name ?? sourceAssetId;
  byId("asset-replacement-source-metadata").textContent = assetMetadataPreviewText(sourceAsset);
  byId("asset-replacement-target-name").textContent = targetAsset.name;
  byId("asset-replacement-target-metadata").textContent = assetMetadataPreviewText(targetAsset);
  byId("asset-replacement-impact").textContent =
    `No mapa aberto: ${references.imageReferences} referência(s) de imagem e ${references.textureReferences} referência(s) de preenchimento. Outros projetos e prefabs não serão alterados. Os metadados permanecem associados aos respectivos assetId; o destino não recebe cópia dos metadados da origem.`;
  byId("asset-replacement-dialog").showModal();
}

function confirmAssetReferenceReplacement() {
  const preview = assetReplacementPreview;
  if (!preview) throw new Error("Não há uma prévia de substituição ativa.");
  const targetAsset = assets.find(asset => asset.id === preview.targetAssetId);
  const prepared = prepareProjectAssetReplacement(project, preview.sourceAssetId, targetAsset);
  const before = clone(project);
  const after = clone(project);
  after.objects = prepared.objects;
  after.assets = prepared.assets;
  validateProject(after, { clone: false });

  project = after;
  assets = project.assets;
  if (!pushHistory(before, project)) {
    project = before;
    assets = project.assets;
    throw new Error("A substituição não foi adicionada ao histórico do mapa.");
  }
  assetReplacementPreview = null;
  byId("asset-replacement-dialog").close();
  renderAssets();
  void runAssetLibraryAudit().catch(showError);
  announce(`Substituídas ${prepared.imageReferences + prepared.textureReferences} referência(s) no mapa aberto. Use Desfazer para reverter.`);
}

function applyWallMaterial(texture, fillAssetId) {
  const values = { texture, fillAssetId };
  if (wallTextureTargetId) {
    updateObject(wallTextureTargetId, values, "Material da parede alterado");
  } else {
    Object.assign(wallSettings, values);
    updateToolSettings();
    render();
  }
}

function openAssetPicker(mode, targetId = null) {
  assetPickerMode = mode;
  assetPickerReplacementSourceId = mode === "replace" ? targetId : "";
  assetPickerReplacementTargetId = "";
  assetReplacementPreview = null;
  wallTextureTargetId = mode === "wall-texture" ? targetId : null;
  wallTextureDraftAssetId = mode === "wall-texture"
    ? targetId
      ? project.objects.find(object => object.id === targetId)?.fillAssetId ?? ""
      : wallSettings.fillAssetId ?? ""
    : "";
  byId("asset-picker-title").textContent = mode === "replace" ? "Substituir referências neste mapa" :
    mode === "token" ? "Biblioteca de tokens" :
    mode === "wall-texture" ? "Materiais de parede" : "Biblioteca de texturas";
  byId("asset-picker-eyebrow").textContent = mode === "replace" ? "MAPA ABERTO" :
    mode === "token" ? "INSERÇÃO DE PERSONAGENS" :
    mode === "wall-texture" ? "TEXTURAS REPETÍVEIS" : "PREENCHIMENTOS E TERRENOS";
  byId("asset-picker-search").value = "";
  byId("asset-picker-category").value = "";
  assetDisplayLimit = 120;
  renderAssetPicker();
  byId("asset-picker").showModal();
}

function renderAssetPicker() {
  const list = byId("asset-picker-list");
  list.replaceChildren();
  byId("clear-token-selection").classList.toggle("hidden", assetPickerMode !== "token");
  const search = byId("asset-picker-search").value.trim();
  const pickerAssets = assetPickerMode === "replace"
    ? assets.filter(asset => asset.id !== assetPickerReplacementSourceId)
    : assets;
  const { categories } = getAssetLibraryFacets(pickerAssets, assetLibraryMetadata);
  const category = byId("asset-picker-category");
  const selectedCategory = category.value;
  category.replaceChildren(new Option("Todas as categorias", ""));
  for (const item of categories) category.add(new Option(item, item));
  category.value = categories.includes(selectedCategory) ? selectedCategory : "";
  const { matched, page } = filterAndPageAssets(
    pickerAssets, assetLibraryMetadata, { search, category: category.value }, assetDisplayLimit
  );
  const selectedId = assetPickerMode === "token" ? selectedTokenAssetId :
    assetPickerMode === "wall-texture" ? wallTextureDraftAssetId :
      assetPickerMode === "replace" ? assetPickerReplacementTargetId : activeTextureAssetId;
  const previewAsset = ["texture", "path-texture"].includes(assetPickerMode)
    ? assets.find(asset => asset.id === activeTextureAssetId)
    : assetPickerMode === "wall-texture" ? assets.find(asset => asset.id === wallTextureDraftAssetId)
      : assetPickerMode === "replace" ? assets.find(asset => asset.id === assetPickerReplacementTargetId) : null;
  byId("asset-picker-preview").classList.toggle("hidden", !previewAsset);
  if (previewAsset) {
    bindAssetThumbnail(byId("asset-picker-preview-image"), previewAsset);
    byId("asset-picker-preview-name").textContent = previewAsset.name;
    byId("asset-picker-preview-category").textContent = assetPickerMode === "replace"
      ? assetMetadataPreviewText(previewAsset)
      : assetMetadataFor(previewAsset).category || previewAsset.category || "Sem categoria";
    byId("confirm-texture-selection").textContent = assetPickerMode === "replace"
      ? "Pré-visualizar substituição" : assetPickerMode === "wall-texture"
        ? "Usar como material repetível" : "Usar esta textura";
  }
  byId("asset-picker-selected").textContent = assetPickerMode === "replace"
    ? `Origem: ${assets.find(asset => asset.id === assetPickerReplacementSourceId)?.name ?? assetPickerReplacementSourceId}. Escolha um asset de destino; somente as referências do mapa aberto serão alteradas.`
    : assetPickerMode === "wall-texture"
    ? selectedId
      ? `Material selecionado: ${assets.find(asset => asset.id === selectedId)?.name ?? "indisponível"}. O renderer prepara uma repetição contínua, sem alterar o arquivo original.`
      : "Selecione apenas materiais repetíveis. Assets decorativos devem ser inseridos como imagens independentes."
    : selectedId
      ? `Selecionado: ${assets.find(asset => asset.id === selectedId)?.name ?? "indisponível"}`
      : "Nenhum recurso selecionado.";
  if (["texture", "path-texture", "wall-texture"].includes(assetPickerMode)) {
    const patterns = document.createElement("div");
    patterns.className = "asset-picker-patterns";
    for (const [id, label] of [["grass", "Grama"], ["dirt", "Terra"], ["sand", "Areia"], ["stone", "Pedra"], ["snow", "Neve"]]) {
      const button = document.createElement("button");
      button.className = "button quiet";
      button.textContent = `Procedural: ${label}`;
      button.addEventListener("click", () => {
        if (assetPickerMode === "wall-texture") {
          applyWallMaterial(id, null);
        } else if (assetPickerMode === "path-texture") {
          if (pathTextureTarget?.objectId) {
            updateObject(pathTextureTarget.objectId, { texture: id, fillAssetId: null }, "Textura procedural do caminho alterada");
          } else if (pathTextureTarget?.kind) {
            pathSettings[`${pathTextureTarget.kind}AssetId`] = null;
            pathSettings[`${pathTextureTarget.kind}Texture`] = id;
            byId("path-texture").value = id;
            updateToolSettings();
          }
        } else {
          activeTextureAssetId = "";
          byId("terrain-texture").value = id;
          paintTextureCustomized = true;
        }
        activeTextureAssetId = "";
        byId("asset-picker").close();
        render();
        announce(`Textura procedural "${label}" selecionada.`);
      });
      patterns.append(button);
    }
    list.append(patterns);
  }
  const grid = document.createElement("div");
  grid.className = "asset-picker-grid";
  for (const asset of page) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = `asset-picker-card${asset.id === selectedId ? " selected" : ""}`;
    const image = document.createElement("img");
    image.loading = "lazy";
    image.decoding = "async";
    image.alt = "";
    bindAssetThumbnail(image, asset);
    const name = document.createElement("span");
    name.textContent = asset.name;
    const categoryName = document.createElement("small");
    categoryName.textContent = assetMetadataFor(asset).category || asset.category ||
      (asset.source === "missing" ? "Origem indisponível" : asset.source === "folder" ? "Pasta raiz" : "Upload");
    card.append(image, name, categoryName);
    card.addEventListener("click", () => {
      if (assetPickerMode === "token") {
        selectedTokenAssetId = asset.id;
        stampSettings = { ...stampSettings, scale: 1, rotation: 0, opacity: 1 };
        byId("asset-picker").close();
        setActiveTool("stamp");
        announce(`Token "${asset.name}" selecionado. Clique no mapa para carimbar; pressione Escape para cancelar.`);
      } else if (assetPickerMode === "wall-texture") {
        wallTextureDraftAssetId = asset.id;
        renderAssetPicker();
      } else if (assetPickerMode === "replace") {
        assetPickerReplacementTargetId = asset.id;
        renderAssetPicker();
      } else {
        activeTextureAssetId = asset.id;
        renderAssetPicker();
      }
    });
    grid.append(card);
  }
  list.append(grid);
  if (matched.length > page.length) {
    const more = actionButton(`Carregar mais (${page.length} de ${matched.length})`, () => {
      assetDisplayLimit += 120;
      renderAssetPicker();
    });
    list.append(more);
  }
  if (!matched.length) {
    const empty = document.createElement("p");
    empty.className = "panel-note";
    empty.textContent = "Nenhum asset corresponde à busca.";
    list.append(empty);
  }
}

function refreshAssetPanel() {
  assets = project.assets;
  renderAssets();
  render();
}

function insertAsset(asset, position = { x: project.width / 2, y: project.height / 2 }) {
  if (!ensureToolLayer("stamp")) return false;
  const layer = compatibleLayer("image");
  if (!layer) {
    announce(`A camada ativa "${currentLayer().name}" não aceita imagens. Selecione uma camada de imagens e tokens para inserir o asset.`);
    return false;
  }
  if (layer.locked) {
    announce(`A camada ativa "${layer.name}" está bloqueada. Desbloqueie-a antes de inserir o asset.`);
    return false;
  }
  const before = clone(project);
  const { width, height } = assetDimensions(asset);
  const object = withLightBlockingState(newObject("image", layer, {
    x: position.x - width / 2, y: position.y - height / 2, w: width, h: height,
    assetId: asset.id, name: asset.name, color: "#ffffff",
    occlusionMode: "alpha"
  }), stampSettings.blocksLight);
  try { addObject(project, object, layer.id); }
  catch (error) { project = before; showError(error); return false; }
  selectedIds = [object.id];
  pushHistory(before, "Imagem adicionada ao mapa");
  renderLayers();
  updateSelection();
  return true;
}

async function forgetAsset(asset) {
  const imageUsers = project.objects.filter(object => object.assetId === asset.id);
  const textureUsers = project.objects.filter(object => object.fillAssetId === asset.id);
  const snapshot = await scanAssetLibrarySnapshot(database, { currentProject: project, currentAssets: assets });
  const usage = summarizeAssetLibrary(snapshot).assets.find(item => item.id === asset.id);
  const consequences = [];
  if (imageUsers.length) consequences.push(`${imageUsers.length} imagem(ns) deste mapa serão excluídas`);
  if (textureUsers.length) consequences.push(`${textureUsers.length} objeto(s) deste mapa perderão a textura`);
  const otherProjectCount = Math.max(0,
    (usage?.projectCount ?? 0) - (usage?.projectIds.includes(project.id) ? 1 : 0));
  if (otherProjectCount) {
    consequences.push(`${otherProjectCount} outro(s) projeto(s) local(is) mantêm suas cópias embutidas; a biblioteca compartilhada deixará de oferecer este asset`);
  }
  if (usage?.prefabCount) {
    consequences.push(`${usage.prefabCount} prefab(s) referenciam o asset e poderão exigir remapeamento explícito ao inserir`);
  }
  if (!usage?.usageCountCertain) {
    consequences.push("a auditoria encontrou registros incompletos; referências nesses registros não puderam ser contadas");
  }
  const impact = consequences.length ? `\n\nImpacto: ${consequences.join("; ")}.` : "";
  if (!window.confirm(`Remover "${asset.name}" da biblioteca local?${impact}\n\nEsta ação não remove nem reescreve referências em outros projetos ou prefabs.`)) return;
  const before = clone(project);
  if (imageUsers.length) project.objects = project.objects.filter(object => object.assetId !== asset.id);
  for (const object of textureUsers) object.fillAssetId = null;
  project.assets = project.assets.filter(item => item.id !== asset.id);
  assets = project.assets;
  if (activeTextureAssetId === asset.id) activeTextureAssetId = "";
  try {
    await removeAsset(database, asset.id);
  } catch (error) {
    project = before;
    assets = project.assets;
    throw error;
  }
  assetLibraryMetadata.delete(asset.id);
  assetThumbnailErrors.delete(asset.id);
  assetThumbnailLoaded.delete(asset.id);
  if (selectedAssetForManagementId === asset.id) selectedAssetForManagementId = "";
  clearRendererCache();
  pushHistory(before, "Asset removido");
  renderLayers();
  renderAssets();
  updateToolSettings();
  updateSelection();
}

function applyLightBlockingToSelection(blocksLight) {
  if (pathRasterizationInProgress) {
    announce("Aguarde a rasterização do caminho terminar antes de iniciar outra edição.");
    renderProperties(selectedIds.map(id => project.objects.find(object => object.id === id)).filter(Boolean));
    return;
  }
  const result = planLightBlockingSelection(project.objects, selectedIds, project.layers, blocksLight);
  if (!result.changedCount) {
    announce(`Bloqueio de luz: 0 alterado(s), ${result.ignoredCount} ignorado(s); nenhum histórico foi criado.`);
    renderProperties(selectedIds.map(id => project.objects.find(object => object.id === id)).filter(Boolean));
    return;
  }
  const before = clone(project);
  project.objects = result.objects;
  try {
    if (!recordHistorySnapshot(before, project)) {
      project = before;
      invalidateRenderScene(project);
      render();
      announce("A alteração não foi registrada; o projeto foi restaurado sem mudanças.");
      return;
    }
  } catch (error) {
    project = before;
    invalidateRenderScene(project);
    render();
    showError(error);
    return;
  }
  if (pendingDistribution) {
    pendingDistribution = null;
    updateToolSettings();
  }
  invalidateRenderScene(project);
  refreshLightingFeedback();
  announce(`Bloqueio de luz atualizado: ${result.changedCount} alterado(s), ${result.ignoredCount} ignorado(s).`);
  scheduleAutosave();
  updateCommandButtons();
  render();
  renderProperties(selectedIds.map(id => project.objects.find(object => object.id === id)).filter(Boolean));
}

function renderProperties(objects) {
  const container = byId("properties");
  container.replaceChildren();
  if (!objects.length) {
    const empty = document.createElement("div");
    empty.className = "property-empty";
    empty.innerHTML = "<span>⌖</span><p>Selecione um objeto no mapa para editar suas propriedades.</p>";
    container.append(empty);
    return;
  }
  if (objects.length > 1) {
    const group = document.createElement("div");
    group.className = "compact-fields";
    const label = document.createElement("label");
    label.textContent = `${objects.length} objetos selecionados`;
    const actions = document.createElement("div");
    actions.className = "property-actions";
    actions.append(actionButton("Duplicar", duplicateSelection), actionButton("Excluir", deleteSelection));
    group.append(label, actions);
    const lightSummary = summarizeLightBlockingSelection(project.objects, selectedIds, project.layers);
    const lightLabel = document.createElement("label");
    lightLabel.textContent = "Bloqueio de luz";
    const lightSelect = document.createElement("select");
    if (lightSummary.state === "mixed") lightSelect.add(new Option("Valores mistos", "", true, true));
    else if (lightSummary.state === "unsupported") lightSelect.add(new Option("Sem objetos compatíveis", "", true, true));
    lightSelect.add(new Option("Não bloquear luz", "false"));
    lightSelect.add(new Option("Bloquear luz", "true"));
    lightSelect.value = lightSummary.state === "true" || lightSummary.state === "false"
      ? lightSummary.state : "";
    lightSelect.disabled = lightSummary.editableCount === 0;
    lightSelect.setAttribute("aria-label", "Bloqueio de luz dos objetos selecionados");
    lightSelect.addEventListener("change", () => {
      if (lightSelect.value === "true" || lightSelect.value === "false") {
        applyLightBlockingToSelection(lightSelect.value === "true");
      }
    });
    lightLabel.append(lightSelect);
    group.append(lightLabel);
    const lightNote = document.createElement("div");
    lightNote.className = "panel-note";
    lightNote.textContent = `${lightSummary.supportedCount} compatível(is); ${lightSummary.ignoredCount} bloqueado(s), oculto(s) ou incompatível(is) será(ão) ignorado(s).`;
    group.append(lightNote);
    const transfer = document.createElement("label");
    transfer.textContent = "Mover seleção para";
    const select = document.createElement("select");
    const validTargets = project.layers.filter(layer => layer.visible && !layer.locked &&
      objects.every(object => layerAllows(layer, object.type)));
    select.add(new Option("Escolher camada...", ""));
    for (const layer of validTargets) select.add(new Option(layer.name, layer.id));
    select.addEventListener("change", () => {
      if (select.value) moveSelectionToLayer(select.value);
    });
    transfer.append(select);
    group.append(transfer);
    container.append(group);
    return;
  }
  const object = objects[0];
  const fields = document.createElement("div");
  fields.className = "compact-fields";
  const wallHasRelations = object.type === "wall" && object.wallTopology?.nodeIds?.some(nodeId =>
    project.objects.some(other => other.type === "wall" && other.id !== object.id &&
      other.wallTopology?.nodeIds?.includes(nodeId))) ||
    object.type === "wall" && project.objects.some(other => other.wallConnection?.wallId === object.id);
  fields.append(
    numberField("Posição X", object.x, value => updateObject(object.id, { x: value }, "Posição ajustada"), 1),
    numberField("Posição Y", object.y, value => updateObject(object.id, { y: value }, "Posição ajustada"), 1),
    ...(!wallHasRelations ? [
      numberField("Largura", Math.abs(object.w), value => updateSize(object.id, "w", value), 1, 1, MAX_MAP_DIMENSION),
      numberField("Altura", Math.abs(object.h), value => updateSize(object.id, "h", value), 1, 1, MAX_MAP_DIMENSION),
      numberField("Rotação", object.rotation, value => updateObject(object.id, { rotation: value }, "Rotação ajustada"), 1, -360, 360)
    ] : []),
    numberField("Opacidade", object.opacity, value => updateObject(object.id, { opacity: value }, "Opacidade ajustada"), 0.05, 0, 1)
  );
  const type = document.createElement("div");
  type.className = "property-subheading";
  type.textContent = `${object.type} · ${project.layers.find(layer => layer.id === object.layerId)?.name ?? "Camada removida"}`;
  fields.append(type);
  fields.append(toggleField("Bloquear objeto", Boolean(object.locked), value =>
    updateObject(object.id, { locked: value }, value ? "Objeto bloqueado" : "Objeto desbloqueado")));
  if (object.type === "text") {
    fields.append(actionButton("Editar texto e tipografia", () => openTextEditor(null, object)));
  }
  if (object.type === "wall") {
    const topologyStatus = document.createElement("div");
    topologyStatus.id = "wall-topology-status";
    topologyStatus.className = "panel-note";
    fields.append(topologyStatus);
    const connectionActions = document.createElement("div");
    connectionActions.className = "property-actions";
    connectionActions.append(
      actionButton("Conectar extremidade", () => startWallEndpointEdit("connect", object)),
      actionButton("Desconectar extremidade", () => startWallEndpointEdit("disconnect", object)),
      actionButton("Ajustar extremidade", () => startWallEndpointEdit("move", object))
    );
    fields.append(connectionActions);
    if (wallHasRelations) {
      const relationNote = document.createElement("div");
      relationNote.className = "panel-note";
      relationNote.textContent = "A geometria do grupo é preservada ao mover a parede. Para alterar a forma, ajuste suas extremidades no canvas; rotação e redimensionamento do grupo estão desativados.";
      fields.append(relationNote);
    } else if (!object.wallTopology) {
      const legacyNote = document.createElement("div");
      legacyNote.className = "panel-note";
      legacyNote.textContent = "Parede legada: a topologia só será criada quando você iniciar uma conexão ou ajustar uma extremidade.";
      fields.append(legacyNote);
    }
    if (wallEndpointEdit?.wallId === object.id) {
      updateWallEndpointStatus();
      fields.append(actionButton("Cancelar edição de conexões (Esc)", () => cancelWallEndpointEdit()));
    }
    const geometryStatus = document.createElement("div");
    geometryStatus.className = "panel-note";
    geometryStatus.textContent = object.wallMode === "bezier"
      ? "Arraste os quadrados para mover âncoras e os círculos para ajustar tangentes Bézier."
      : "Arraste os vértices quadrados para ajustar o caminho da parede.";
    fields.append(geometryStatus);
    const modeLabel = document.createElement("label");
    modeLabel.textContent = "Geometria";
    const modeSelect = document.createElement("select");
    for (const [label, value] of [
      ["Linha", "line"], ["Curva de Bézier", "bezier"], ["Caminho poligonal", "polyline"]
    ]) modeSelect.add(new Option(label, value));
    modeSelect.value = object.wallMode ?? "line";
    modeSelect.addEventListener("change", () =>
      updateObject(object.id, { wallMode: modeSelect.value }, "Geometria da parede alterada"));
    modeLabel.append(modeSelect);
    fields.append(modeLabel);
    fields.append(numberField("Espessura", object.thickness ?? 8, value =>
      updateObject(object.id, { thickness: value }, "Espessura da parede ajustada"), 1, 1, 5000));
    fields.append(colorField("Cor estrutural", object.color ?? "#bfc3bb", value =>
      updateObject(object.id, { color: value }, "Cor estrutural da parede alterada")));
    fields.append(toggleField("Fechar percurso", Boolean(object.wallClosed), value =>
      updateObject(object.id, { wallClosed: value }, "Fechamento da parede alterado")));
    const materialLabel = document.createElement("label");
    materialLabel.textContent = "Material procedural";
    const materialSelect = document.createElement("select");
    materialSelect.add(new Option("Cor estrutural", ""));
    for (const [label, value] of [
      ["Pedra", "stone"], ["Tijolo/terra", "dirt"], ["Madeira/grama", "grass"],
      ["Areia", "sand"], ["Neve", "snow"]
    ]) materialSelect.add(new Option(label, value));
    materialSelect.value = object.fillAssetId ? "" : object.texture ?? "";
    materialSelect.addEventListener("change", () =>
      updateObject(object.id, { texture: materialSelect.value || null, fillAssetId: null },
        "Material procedural da parede alterado"));
    materialLabel.append(materialSelect);
    fields.append(materialLabel);
    fields.append(actionButton("Escolher material repetível", () =>
      openAssetPicker("wall-texture", object.id)));
    fields.append(numberField("Escala do material", object.textureScale ?? 1, value =>
      updateObject(object.id, { textureScale: value }, "Escala do material ajustada"), 0.1, 0.1, 20));
    fields.append(numberField("Orientação do material", object.textureRotation ?? 0, value =>
      updateObject(object.id, { textureRotation: value }, "Orientação do material ajustada"), 1, -360, 360));
    fields.append(numberField("Deslocamento longitudinal", object.textureOffsetX ?? 0, value =>
      updateObject(object.id, { textureOffsetX: value }, "Deslocamento longitudinal ajustado"),
    1, -MAX_MAP_DIMENSION, MAX_MAP_DIMENSION));
    fields.append(numberField("Deslocamento transversal", object.textureOffsetY ?? 0, value =>
      updateObject(object.id, { textureOffsetY: value }, "Deslocamento transversal ajustado"),
    1, -MAX_MAP_DIMENSION, MAX_MAP_DIMENSION));
  }
  if (object.type === "path") {
    if (object.creationMode === "freehand") {
      const rasterStatus = document.createElement("div");
      rasterStatus.className = "panel-note";
      rasterStatus.textContent = object.pathRaster
        ? "Traçado livre: tiles PNG persistentes no projeto; a geometria original é preservada. Alterações de acabamento atualizam o raster."
        : "Traçado vetorial legado sem raster persistente.";
      fields.append(rasterStatus);
    } else if (object.creationMode === "bezier") {
      const geometryStatus = document.createElement("div");
      geometryStatus.className = "panel-note";
      geometryStatus.textContent = "Arraste os quadrados para mover âncoras e os círculos para ajustar tangentes Bézier.";
      fields.append(geometryStatus);
    }
    fields.append(numberField("Largura do caminho", object.pathWidth, value =>
      updateObject(object.id, { pathWidth: value }, "Largura do caminho ajustada"), 1, 2, 1000));
    fields.append(colorField("Cor", object.color, value =>
      updateObject(object.id, { color: value }, "Cor do caminho ajustada")));
    const textureLabel = document.createElement("label");
    textureLabel.textContent = "Padrão";
    const texture = document.createElement("select");
    for (const [label, value] of [["Terra", "dirt"], ["Areia", "sand"], ["Pedra", "stone"], ["Grama", "grass"], ["Neve", "snow"]]) {
      texture.add(new Option(label, value));
    }
    texture.value = object.texture ?? "dirt";
    texture.addEventListener("change", () => updateObject(object.id, { texture: texture.value }, "Padrão do caminho alterado"));
    textureLabel.append(texture);
    fields.append(textureLabel);
    fields.append(numberField("Escala da textura", object.textureScale ?? 1, value =>
      updateObject(object.id, { textureScale: value }, "Escala da textura ajustada"), 0.1, 0.1, 5));
    fields.append(numberField("Rotação da textura", object.textureRotation ?? 0, value =>
      updateObject(object.id, { textureRotation: value }, "Rotação da textura ajustada"), 1, -360, 360));
    const edgeLabel = document.createElement("label");
    edgeLabel.textContent = "Borda";
    const edgeSelect = document.createElement("select");
    for (const [label, value] of [
      ["Clássica", "classic"], ["Suave", "soft"], ["Marcada", "outlined"],
      ["Integrada ao terreno", "blended"], ["Desgastada", "worn"]
    ]) {
      edgeSelect.add(new Option(label, value));
    }
    edgeSelect.value = object.edgeStyle ?? "classic";
    edgeSelect.addEventListener("change", () => updateObject(object.id, { edgeStyle: edgeSelect.value }, "Borda do caminho alterada"));
    edgeLabel.append(edgeSelect);
    fields.append(edgeLabel);
    const noiseLabel = document.createElement("label");
    noiseLabel.textContent = "Noise pattern";
    const noiseSelect = document.createElement("select");
    configureNoisePatternSelect(noiseSelect, object.noisePatternId,
      object.pathKind === "river" ? "river" : "road");
    noiseSelect.addEventListener("change", async () => {
      const selected = noisePatterns.find(pattern => pattern.id === noiseSelect.value) ?? null;
      try {
        if (selected) await loadNoisePattern(selected.id);
        updateObject(object.id, {
          noisePatternId: selected?.id ?? null,
          noisePatternScale: selected?.parameters.scale ?? object.noisePatternScale ?? 1,
          noisePatternRotation: selected?.parameters.rotation ?? object.noisePatternRotation ?? 0,
          noisePatternOffsetX: selected?.parameters.offsetX ?? object.noisePatternOffsetX ?? 0,
          noisePatternOffsetY: selected?.parameters.offsetY ?? object.noisePatternOffsetY ?? 0,
          noiseIntensity: selected?.parameters.intensity ?? object.noiseIntensity ?? 0.25
        }, "Noise pattern do caminho alterado");
      } catch (error) {
        noiseSelect.value = object.noisePatternId ?? "";
        showError(error);
      }
    });
    noiseLabel.append(noiseSelect);
    fields.append(noiseLabel);
    if (object.noisePatternId) {
      fields.append(colorField("Cor do ruído", object.noiseColor ?? "#ffffff", value =>
        updateObject(object.id, { noiseColor: value }, "Cor do ruído alterada")));
      fields.append(numberField("Escala do ruído", object.noisePatternScale ?? 1, value =>
        updateObject(object.id, { noisePatternScale: value }, "Escala do ruído ajustada"), 0.1, 0.1, 5));
      fields.append(numberField("Rotação do ruído", object.noisePatternRotation ?? 0, value =>
        updateObject(object.id, { noisePatternRotation: value }, "Rotação do ruído ajustada"), 1, -360, 360));
      fields.append(numberField("Deslocamento X do ruído", object.noisePatternOffsetX ?? 0, value =>
        updateObject(object.id, { noisePatternOffsetX: value }, "Deslocamento X do ruído ajustado"),
      4, -MAX_MAP_DIMENSION, MAX_MAP_DIMENSION));
      fields.append(numberField("Deslocamento Y do ruído", object.noisePatternOffsetY ?? 0, value =>
        updateObject(object.id, { noisePatternOffsetY: value }, "Deslocamento Y do ruído ajustado"),
      4, -MAX_MAP_DIMENSION, MAX_MAP_DIMENSION));
      fields.append(numberField("Intensidade do ruído", object.noiseIntensity ?? 0.25, value =>
        updateObject(object.id, { noiseIntensity: value }, "Intensidade do ruído ajustada"), 0.05, 0, 1));
    }
    fields.append(actionButton("Escolher textura da biblioteca", () => {
      pathTextureTarget = { objectId: object.id, previousTextureAssetId: activeTextureAssetId };
      activeTextureAssetId = object.fillAssetId ?? "";
      openAssetPicker("path-texture");
    }));
    const textureName = assets.find(asset => asset.id === object.fillAssetId)?.name;
    if (object.fillAssetId) {
      const textureStatus = document.createElement("div");
      textureStatus.className = "panel-note";
      textureStatus.textContent = textureName ? `Textura: ${textureName}` : "Textura ausente; usando fallback de cor.";
      fields.append(textureStatus);
    }
  }
  const layerLabel = document.createElement("label");
  layerLabel.textContent = "Camada";
  const layerSelect = document.createElement("select");
  const objectLayer = project.layers.find(layer => layer.id === object.layerId);
  for (const layer of project.layers.filter(item =>
    item.floorId === objectLayer?.floorId && layerAllows(item, object.type) &&
    (!item.locked || item.id === object.layerId))) {
    layerSelect.add(new Option(layer.name, layer.id));
  }
  layerSelect.value = object.layerId;
  layerSelect.addEventListener("change", () => moveObjectToLayer(object.id, layerSelect.value));
  layerLabel.append(layerSelect);
  fields.append(layerLabel);
  if (["wall", "door", "window"].includes(object.type)) {
    fields.append(numberField("Espessura", object.thickness ?? 6, value => updateObject(object.id, { thickness: value }, "Espessura atualizada"), 1, 1, 40));
    if (object.type !== "door" && object.type !== "window") fields.append(toggleField("Bloqueia luz", object.blocksLight !== false, value => updateObject(object.id, { blocksLight: value }, "Oclusão atualizada")));
    if (object.type === "door" || object.type === "window") {
      if (object.wallConnection) {
        const wall = project.objects.find(item => item.id === object.wallConnection.wallId);
        const linkedStatus = document.createElement("div");
        linkedStatus.className = "panel-note";
        linkedStatus.textContent = `Vinculada ao segmento ${object.wallConnection.segmentId.slice(0, 8)} de ${wall?.name || "parede"}. Abertura acompanha a geometria desse segmento.`;
        fields.append(linkedStatus);
        fields.append(actionButton("Desvincular da parede", () => {
          try {
            const before = clone(project);
            project = unlinkWallOpening(project, object.id);
            pushHistory(before, "Abertura desvinculada da parede");
            updateSelection();
          } catch (error) {
            showError(error);
          }
        }));
      } else {
        fields.append(actionButton("Vincular à parede mais próxima", () =>
          linkOpeningToNearestWall(object)));
        const legacyStatus = document.createElement("div");
        legacyStatus.className = "panel-note";
        legacyStatus.textContent = "Sem vínculo topológico; o encaixe geométrico legado continua funcionando.";
        fields.append(legacyStatus);
      }
      fields.append(toggleField("Aberta", Boolean(object.open), value => updateObject(object.id, { open: value }, "Abertura atualizada")));
      fields.append(toggleField("Bloqueia luz", object.blocksLight !== false, value => updateObject(object.id, { blocksLight: value }, "Oclusão atualizada")));
      if (object.type === "window") fields.append(toggleField("Deixa passar luz", Boolean(object.lightPasses), value => updateObject(object.id, { lightPasses: value }, "Janela atualizada")));
      if (object.type === "door") fields.append(actionButton(object.open ? "Fechar porta" : "Abrir porta", () => updateObject(object.id, { open: !object.open }, object.open ? "Porta fechada" : "Porta aberta")));
      if (object.type === "window") fields.append(actionButton(object.open ? "Fechar janela" : "Abrir janela", () => updateObject(object.id, { open: !object.open }, object.open ? "Janela fechada" : "Janela aberta")));
    }
  }
  if (["image", "polygon", "line", "draw", "terrain"].includes(object.type)) {
    fields.append(toggleField("Bloquear luz", Boolean(object.blocksLight), value =>
      updateObject(object.id, { blocksLight: value }, "Oclusão de luz atualizada")));
  }
  if (["image", "polygon"].includes(object.type)) {
    const modeLabel = document.createElement("label");
    modeLabel.textContent = "Geometria de oclusão";
    const modeSelect = document.createElement("select");
    modeSelect.add(new Option("Retângulo delimitador", "bounds"));
    if (object.type === "image") modeSelect.add(new Option("Contorno da transparência", "alpha"));
    modeSelect.add(new Option(object.type === "polygon" ? "Forma do polígono" : "Polígono personalizado", "polygon"));
    modeSelect.value = object.occlusionMode ?? "bounds";
    modeSelect.addEventListener("change", () => updateObject(object.id, {
      occlusionMode: modeSelect.value,
      ...(modeSelect.value === "polygon" && object.type === "image" && !object.occlusionPoints
        ? { occlusionPoints: [{ x: .1, y: .1 }, { x: .9, y: .1 }, { x: .9, y: .9 }, { x: .1, y: .9 }] }
        : {})
    }, "Geometria de oclusão atualizada"));
    modeLabel.append(modeSelect);
    fields.append(modeLabel);
    if (object.type === "image" && (object.occlusionMode ?? "bounds") === "alpha") {
      const alphaNote = document.createElement("div");
      alphaNote.className = "panel-note";
      alphaNote.textContent = "A silhueta usa até 256 × 256 amostras. Assets opacos, ilegíveis ou excessivamente complexos usam o retângulo delimitador como fallback.";
      fields.append(alphaNote);
    }
    if (object.type === "image" && (object.occlusionMode ?? "bounds") === "polygon") {
      const pointsLabel = document.createElement("label");
      pointsLabel.textContent = "Vértices normalizados (x,y; ...)";
      const pointsInput = document.createElement("input");
      pointsInput.type = "text";
      pointsInput.value = (object.occlusionPoints ?? []).map(point => `${point.x},${point.y}`).join("; ");
      pointsInput.placeholder = "0.1,0.1; 0.9,0.1; 0.9,0.9; 0.1,0.9";
      pointsInput.addEventListener("change", () => {
        const parsed = pointsInput.value.split(";").map(pair => pair.split(",").map(Number));
        if (parsed.length < 3 || parsed.some(pair => pair.length !== 2 ||
            pair.some(value => !Number.isFinite(value) || value < 0 || value > 1))) {
          announce("Informe ao menos três pares x,y entre 0 e 1. A geometria não foi alterada.");
          pointsInput.value = (object.occlusionPoints ?? []).map(point => `${point.x},${point.y}`).join("; ");
          return;
        }
        updateObject(object.id, { occlusionPoints: parsed.map(([x, y]) => ({ x, y })) }, "Contorno de oclusão atualizado");
      });
      pointsLabel.append(pointsInput);
      fields.append(pointsLabel);
    }
  }
  if (object.type === "light") {
    fields.append(numberField("Alcance", object.radius, value => {
      const x = object.x + object.w / 2 - value;
      const y = object.y + object.h / 2 - value;
      updateObject(object.id, { x, y, radius: value, w: value * 2, h: value * 2 }, "Alcance da luz ajustado");
    }, 10, 20, 1500));
    fields.append(numberField("Intensidade", object.intensity, value => updateObject(object.id, { intensity: value }, "Intensidade ajustada"), 0.05, 0.05, 1));
    fields.append(colorField("Cor da luz", object.color, value => updateObject(object.id, { color: value }, "Cor da luz ajustada")));
    fields.append(toggleField("Ativa", object.enabled !== false, value => updateObject(object.id, { enabled: value }, "Luz atualizada")));
  }
  if (object.type === "lightRegion") {
    fields.append(toggleField("Área ativa", object.enabled !== false, value =>
      updateObject(object.id, { enabled: value }, "Área de iluminação atualizada")));
    fields.append(colorField("Cor da luz local", object.color ?? "#ffd58a", value =>
      updateObject(object.id, { color: value }, "Cor da iluminação local alterada")));
    fields.append(numberField("Intensidade local", object.intensity ?? 0.65, value =>
      updateObject(object.id, { intensity: value }, "Intensidade local ajustada"), 0.05, 0, 1));
    fields.append(numberField("Escuridão local", object.darkness ?? 0, value =>
      updateObject(object.id, { darkness: value }, "Escuridão local ajustada"), 0.05, 0, 1));
    fields.append(numberField("Suavidade da borda", object.feather ?? 24, value =>
      updateObject(object.id, { feather: value }, "Transição da área ajustada"), 2, 0, 200));
  }
  if (object.type === "polygon" || object.type === "background") {
    fields.append(colorField("Preenchimento", object.color, value => updateObject(object.id, { color: value }, "Preenchimento alterado")));
    if (object.type === "background") {
      fields.append(toggleField("Textura", Boolean(object.texture), value => updateObject(object.id, { texture: value ? byId("terrain-texture").value : null }, "Textura alterada")));
    }
  }
  if (object.type === "image") {
    const actions = document.createElement("div");
    actions.className = "property-actions";
    actions.append(actionButton("Girar 90°", () => updateObject(object.id, { rotation: object.rotation + 90 }, "Imagem girada")));
    fields.append(actions);
  }
  if (["draw", "line", "terrain"].includes(object.type)) {
    fields.append(colorField("Cor", object.color ?? "#dcaa70", value => updateObject(object.id, { color: value }, "Cor do objeto alterada")));
    if (object.type === "terrain") {
      if (object.noisePatternId) {
        fields.append(colorField("Cor do ruído", object.noiseColor ?? "#ffffff", value =>
          updateObject(object.id, { noiseColor: value }, "Cor do ruído alterada")));
      }
      const label = document.createElement("label");
      label.textContent = "Textura";
      const select = document.createElement("select");
      for (const [value, text] of [["grass", "Grama"], ["dirt", "Terra"], ["sand", "Areia"], ["stone", "Pedra"], ["snow", "Neve"]]) select.add(new Option(text, value));
      select.value = object.texture;
      select.addEventListener("change", () => updateObject(object.id, { texture: select.value }, "Textura do terreno alterada"));
      label.append(select);
      fields.append(label);
    }
  }
  if (object.type === "polygon" || object.type === "terrain") {
    const textureLabel = document.createElement("label");
    textureLabel.textContent = "Preenchimento";
    const textureSelect = document.createElement("select");
    const proceduralDefault = object.type === "terrain" ? "pattern:grass" : "solid";
    textureSelect.add(new Option(object.type === "terrain" ? "Procedural: grama" : "Cor sólida", proceduralDefault));
    for (const [value, name] of [["grass", "Grama"], ["dirt", "Terra"], ["sand", "Areia"], ["stone", "Pedra"], ["snow", "Neve"]]) {
      if (object.type === "terrain" && value === "grass") continue;
      textureSelect.add(new Option(`Procedural: ${name.toLowerCase()}`, `pattern:${value}`));
    }
    for (const asset of assets) textureSelect.add(new Option(`Imagem: ${asset.name}`, `asset:${asset.id}`));
    textureSelect.value = object.fillAssetId ? `asset:${object.fillAssetId}` :
      object.texture ? `pattern:${object.texture}` : proceduralDefault;
    textureSelect.addEventListener("change", () => {
      const value = textureSelect.value;
      updateObject(object.id, {
        fillAssetId: value.startsWith("asset:") ? value.slice(6) : null,
        texture: value.startsWith("pattern:") ? value.slice(8) : null
      }, "Textura do objeto alterada");
    });
    textureLabel.append(textureSelect);
    fields.append(textureLabel);
    if (object.fillAssetId) {
      fields.append(numberField("Escala da textura", object.textureScale ?? 1,
        value => updateObject(object.id, { textureScale: value }, "Escala da textura ajustada"), 0.1, 0.05, 20));
      fields.append(numberField("Rotação da textura", object.textureRotation ?? 0,
        value => updateObject(object.id, { textureRotation: value }, "Rotação da textura ajustada"), 1, -360, 360));
      fields.append(numberField("Deslocamento X", object.textureOffsetX ?? 0,
        value => updateObject(object.id, { textureOffsetX: value }, "Textura deslocada"), 1, -MAX_MAP_DIMENSION, MAX_MAP_DIMENSION));
      fields.append(numberField("Deslocamento Y", object.textureOffsetY ?? 0,
        value => updateObject(object.id, { textureOffsetY: value }, "Textura deslocada"), 1, -MAX_MAP_DIMENSION, MAX_MAP_DIMENSION));
    }
  }
  const actions = document.createElement("div");
  actions.className = "property-actions";
  actions.append(actionButton("Para trás", () => shiftObject(object.id, -1)));
  actions.append(actionButton("Para frente", () => shiftObject(object.id, 1)));
  actions.append(actionButton("Duplicar", duplicateSelection), actionButton("Excluir", deleteSelection));
  fields.append(actions);
  container.append(fields);
}

function moveObjectToLayer(id, layerId) {
  const object = project.objects.find(item => item.id === id);
  const target = project.layers.find(item => item.id === layerId);
  if (!object || !target) {
    announce("O objeto ou a camada de destino não existem.");
    updateSelection();
    return;
  }
  if (target.id === object.layerId) return;
  const before = clone(project);
  try { moveObjectsToLayer(project, [id], layerId); }
  catch (error) { announce(messageForError(error)); updateSelection(); return; }
  pushHistory(before, `Objeto movido para "${target.name}"`);
  renderLayers();
  updateSelection();
}

function moveSelectionToLayer(layerId) {
  const objects = selectedIds.map(id => project.objects.find(item => item.id === id)).filter(Boolean);
  const target = project.layers.find(layer => layer.id === layerId);
  if (!objects.length || !target || objects.every(object => object.layerId === target.id)) return;
  const before = clone(project);
  try { moveObjectsToLayer(project, objects.map(object => object.id), target.id); }
  catch (error) { announce(`${messageForError(error)} Nenhum objeto foi movido.`); updateSelection(); return; }
  pushHistory(before, `${objects.length} objeto(s) movido(s) para "${target.name}"`);
  renderLayers();
  updateSelection();
}

function numberField(labelText, value, onChange, step = 1, min = -MAX_MAP_DIMENSION * 2, max = MAX_MAP_DIMENSION * 2) {
  const label = document.createElement("label");
  label.textContent = labelText;
  const input = document.createElement("input");
  input.type = "number"; input.value = String(Number(value) || 0); input.step = String(step); input.min = String(min); input.max = String(max);
  input.addEventListener("change", () => {
    const next = Number(input.value);
    if (!Number.isFinite(next) || next < min || next > max) { input.value = String(value); return; }
    onChange(next);
  });
  label.append(input);
  return label;
}

function colorField(labelText, value, onChange) {
  const label = document.createElement("label");
  label.textContent = labelText;
  const input = document.createElement("input");
  input.type = "color"; input.value = /^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff";
  input.addEventListener("change", () => onChange(input.value));
  label.append(input);
  return label;
}

function toggleField(labelText, value, onChange) {
  const label = document.createElement("label");
  label.textContent = labelText;
  const toggle = document.createElement("span");
  toggle.className = "switch tiny";
  const input = document.createElement("input");
  input.type = "checkbox"; input.checked = value;
  input.addEventListener("change", () => onChange(input.checked));
  toggle.append(input, Object.assign(document.createElement("span"), { textContent: "" }));
  label.append(toggle);
  return label;
}

function actionButton(text, onClick) {
  const button = document.createElement("button");
  button.className = "button quiet";
  button.textContent = text;
  button.addEventListener("click", onClick);
  return button;
}

function wallHasTopologicalRelations(wall) {
  if (!wall || wall.type !== "wall") return false;
  const nodeIds = new Set(wall.wallTopology?.nodeIds ?? []);
  return project.objects.some(object =>
    object.type === "wall" && object.id !== wall.id &&
      object.wallTopology?.nodeIds?.some(id => nodeIds.has(id)) ||
    object.wallConnection?.wallId === wall.id);
}

function updateObject(id, values, label) {
  if (pathRasterizationInProgress) {
    announce("Aguarde a rasterização do caminho terminar antes de iniciar outra edição.");
    return;
  }
  const object = project.objects.find(item => item.id === id);
  const layer = object && project.layers.find(item => item.id === object.layerId);
  if (!object) return;
  if ((object.locked && values.locked !== false) || !layer?.visible || layer.locked) {
    announce("Desbloqueie o objeto e mantenha sua camada visível e desbloqueada antes de editá-lo.");
    return;
  }
  if (object.type === "wall" && ["x", "y", "w", "h", "rotation", "points", "wallClosed"]
    .some(key => Object.hasOwn(values, key)) && wallHasTopologicalRelations(object)) {
    if (Object.keys(values).every(key => key === "x" || key === "y")) {
      const before = clone(project);
      const dx = Object.hasOwn(values, "x") ? values.x - object.x : 0;
      const dy = Object.hasOwn(values, "y") ? values.y - object.y : 0;
      const ids = connectedWallMovementIds(project, [object.id]);
      if (!canEditWallObjects(ids)) {
        announce("Desbloqueie e exiba todas as paredes e aberturas relacionadas antes de mover este grupo.");
        return;
      }
      for (const related of project.objects.filter(item => ids.includes(item.id))) {
        related.x += dx;
        related.y += dy;
      }
      pushHistory(before, label);
      updateSelection();
    } else {
      announce("Esta parede está conectada. Mova o grupo ou ajuste as extremidades no canvas para preservar os vínculos.");
    }
    return;
  }
  const before = clone(project);
  Object.assign(object, values);
  const rasterAffectingFields = [
    "w", "h", "pathKind", "pathWidth", "edgeStyle", "texture", "fillAssetId",
    "textureScale", "textureRotation", "noisePatternId", "noisePatternScale",
    "noisePatternRotation", "noisePatternOffsetX", "noisePatternOffsetY",
    "noiseIntensity", "seed", "color", "points"
  ];
  const refreshRaster = object.type === "path" && object.creationMode === "freehand" &&
    object.pathRaster && rasterAffectingFields.some(key => Object.hasOwn(values, key));
  if (refreshRaster) {
    pathRasterizationInProgress = true;
    void rasterizePathObject(object).then(() => {
      pushHistory(before, label);
      updateSelection();
    }).catch(error => {
      project = before;
      invalidateRenderScene(project);
      render();
      showError(error);
    }).finally(() => {
      pathRasterizationInProgress = false;
    });
    return;
  }
  pushHistory(before, label);
  updateSelection();
}

function updateSize(id, axis, value) {
  const object = project.objects.find(item => item.id === id);
  if (!object) return;
  if (object.type === "light" && (axis === "w" || axis === "h")) {
    const radius = axis === "w" ? value / 2 : value / 2;
    updateObject(id, { [axis]: value, radius }, "Tamanho da luz ajustado");
  } else updateObject(id, { [axis]: value }, "Tamanho ajustado");
}

function duplicateSelection() {
  const objects = selectedIds.map(id => project.objects.find(item => item.id === id)).filter(Boolean);
  if (!objects.length) return;
  const before = clone(project);
  const sources = [];
  const copies = [];
  for (const original of objects) {
    const layer = project.layers.find(item => item.id === original.layerId);
    if (!layer || !layer.visible || layer.locked || original.locked || !layerAllows(layer, original.type)) continue;
    const copy = clone(original);
    copy.id = crypto.randomUUID();
    copy.x += 24;
    copy.y += 24;
    copy.locked = false;
    sources.push(original);
    copies.push(copy);
  }
  if (!copies.length) { announce("Desbloqueie as camadas selecionadas antes de duplicar."); return; }
  remapWallRelationships(sources, copies);
  project.objects.push(...copies);
  selectedIds = copies.map(copy => copy.id);
  pushHistory(before, "Objetos duplicados");
  updateSelection();
}

function shiftObject(id, direction) {
  const objectIndex = project.objects.findIndex(item => item.id === id);
  if (objectIndex < 0) return;
  const object = project.objects[objectIndex];
  const layer = project.layers.find(item => item.id === object.layerId);
  if (!layer?.visible || layer.locked || object.locked) {
    announce("Desbloqueie o objeto e sua camada visível antes de alterar a ordem.");
    return;
  }
  const siblingIndices = project.objects.map((item, index) => item.layerId === object.layerId ? index : -1).filter(index => index >= 0);
  const siblingPosition = siblingIndices.indexOf(objectIndex);
  const neighborIndex = siblingIndices[siblingPosition + direction];
  if (neighborIndex === undefined) return;
  const before = clone(project);
  [project.objects[objectIndex], project.objects[neighborIndex]] = [project.objects[neighborIndex], project.objects[objectIndex]];
  pushHistory(before, direction > 0 ? "Objeto trazido para frente" : "Objeto enviado para trás");
  updateSelection();
}

function deleteSelection() {
  const movable = selectedIds.filter(id => {
    const item = project.objects.find(object => object.id === id);
    const layer = item && project.layers.find(candidate => candidate.id === item.layerId);
    return item && !item.locked && layer?.visible && !layer.locked;
  });
  if (!movable.length) return;
  const before = clone(project);
  removeWallRelationships(project, movable);
  detachTerrainAnchorsFromObjects(project, movable);
  project.objects = project.objects.filter(object => !movable.includes(object.id));
  selectedIds = selectedIds.filter(id => !movable.includes(id));
  pushHistory(before, `${movable.length} objeto(s) removido(s)`);
  updateSelection();
}

function setActiveTool(tool) {
  if (pendingPrefabPlacement && tool !== activeTool) cancelPrefabPlacement();
  if ((polygonDrawingActive() && polygonPoints.length) || (pathDrawingActive() && pathPoints.length)) {
    if (!window.confirm("Descartar o caminho ou polígono que está sendo desenhado?")) return;
  }
  if (pendingDistribution && !window.confirm("Descartar a prévia de distribuição que ainda não foi confirmada?")) return;
  pendingDistribution = null;
  if (wallEndpointEdit && tool !== "select") {
    wallEndpointEdit = null;
    wallEndpointHover = null;
  }
  if (interaction?.before) {
    if (!window.confirm("Cancelar a operação atual e descartar suas alterações?")) return;
    project = interaction.before;
  }
  activeTool = tool;
  loadToolSettings(tool);
  polygonPoints = [];
  pathPoints = [];
  lastPathClick = null;
  lastPolygonClick = null;
  interaction = null;
  byId("tool-settings").replaceChildren();
  ensureActiveToolLayer();
  document.querySelectorAll(".tool[data-tool]").forEach(button => button.classList.toggle("active", button.dataset.tool === tool));
  byId("active-tool-label").textContent = toolLabels[tool];
  byId("options-title").textContent = toolLabels[tool];
  canvas.style.cursor = tool === "select" ? "default" : tool === "pan" ? "grab" : "crosshair";
  byId("paint-settings").classList.toggle("hidden", tool !== "terrain");
  byId("path-settings").classList.toggle("hidden", !pathDrawingActive());
  byId("assets-section").classList.toggle("hidden", tool !== "terrain" && tool !== "stamp");
  byId("asset-library-title").textContent = tool === "terrain" ? "Texturas" : "Imagens e tokens";
  byId("asset-library-eyebrow").textContent = tool === "terrain" ? "BIBLIOTECA DE TEXTURAS" : "BIBLIOTECA LOCAL";
  byId("paint-help-button").setAttribute("aria-label", "Ajuda sobre pintura de terreno");
  byId("assets-help-button").setAttribute("aria-label",
    tool === "terrain" ? "Ajuda sobre texturas de terreno" : "Ajuda sobre assets e carimbo");
  byId("open-token-picker").classList.toggle("hidden", tool !== "stamp" || stampMode === "distribute");
  byId("open-texture-picker").classList.toggle("hidden", tool !== "terrain");
  byId("path-width").value = String(pathSettings.width);
  byId("path-creation-mode").value = pathCreationMode;
  byId("path-mode-help").textContent = pathModeInstructions();
  byId("path-opacity").value = String(pathSettings.opacity);
  byId("path-color").value = pathDrawingActive()
    ? tool === "river" ? pathSettings.riverColor : pathSettings.roadColor
    : pathSettings.roadColor;
  byId("path-texture").value = tool === "river" ? pathSettings.riverTexture : pathSettings.roadTexture;
  byId("path-texture-scale").value = String(pathSettings.textureScale);
  byId("path-texture-rotation").value = String(pathSettings.textureRotation);
  byId("path-edge-style").value = pathSettings.edgeStyle;
  byId("path-edge-intensity").value = String(pathSettings.edgeIntensity);
  byId("path-edge-width").value = String(pathSettings.edgeWidth);
  byId("path-edge-opacity").value = String(pathSettings.edgeOpacity);
  byId("path-edge-noise").value = String(pathSettings.edgeNoise);
  byId("path-edge-softness").value = String(pathSettings.edgeSoftness);
  byId("paint-color").value = paintSettings.color;
  byId("paint-blend-mode").value = paintSettings.blendMode;
  byId("paint-blend-controls").classList.toggle("hidden", paintSettings.blendMode !== "blend");
  byId("paint-blend-width").value = String(paintSettings.blendWidth);
  byId("paint-blend-intensity").value = String(paintSettings.blendIntensity);
  configureNoisePatternSelect(byId("paint-noise-pattern"), paintSettings.noisePatternId, "terrain");
  configureNoisePatternSelect(byId("path-noise-pattern"),
    pathSettings[`${tool === "river" ? "river" : "road"}NoisePatternId`], tool === "river" ? "river" : "road");
  byId("paint-noise-scale").value = String(paintSettings.noisePatternScale);
  byId("paint-noise-rotation").value = String(paintSettings.noisePatternRotation);
  byId("paint-noise-offset-x").value = String(paintSettings.noisePatternOffsetX);
  byId("paint-noise-offset-y").value = String(paintSettings.noisePatternOffsetY);
  byId("paint-noise-intensity").value = String(paintSettings.noiseIntensity);
  byId("paint-noise-color").value = paintSettings.noiseColor;
  byId("path-noise-scale").value = String(pathSettings.noisePatternScale);
  byId("path-noise-rotation").value = String(pathSettings.noisePatternRotation);
  byId("path-noise-offset-x").value = String(pathSettings.noisePatternOffsetX);
  byId("path-noise-offset-y").value = String(pathSettings.noisePatternOffsetY);
  byId("path-noise-intensity").value = String(pathSettings.noiseIntensity);
  byId("path-noise-color").value = pathSettings.noiseColor;
  const pathAssetId = tool === "river" ? pathSettings.riverAssetId : pathSettings.roadAssetId;
  const pathAsset = assets.find(asset => asset.id === pathAssetId);
  byId("path-texture-asset-status").textContent = pathAsset
    ? `Usando textura: ${pathAsset.name}`
    : "Usando padrão procedural selecionado.";
  renderLayers();
  renderAssets();
  updateToolSettings();
  render();
}

function updateToolSettings() {
  byId("layer-status").textContent = `Camada: ${currentLayer().name}`;
  byId("tool-help-button").setAttribute("aria-label", `Ajuda contextual para ${toolLabels[activeTool]}`);
  byId("tool-help-button").title = `Ajuda: ${toolLabels[activeTool]}`;
  const settings = byId("tool-settings");
  settings.replaceChildren();
  const note = document.createElement("div");
  note.className = "panel-note";
  const descriptions = {
    select: "Clique para selecionar; arraste para mover. Imagens têm alças de rotação e redimensionamento. A seleção por área pode usar interseção ou contenção.",
    pan: "Arraste o mapa. O espaço também ativa a movimentação temporária da câmera.",
    draw: "Desenhe traços vetoriais editáveis nesta camada.",
    road: pathCreationMode === "brush"
      ? "Arraste para criar um caminho livre contínuo, interpolado e reversível."
      : "Clique para inserir âncoras da estrada; Enter conclui, Backspace ajusta e Escape cancela.",
    river: pathCreationMode === "brush"
      ? "Arraste para criar um rio livre contínuo, interpolado e reversível."
      : "Clique para inserir âncoras do rio; Enter conclui, Backspace ajusta e Escape cancela.",
    line: "Escolha linha visual ou parede; clique e arraste para criar o segmento.",
    polygon: "Clique para inserir vértices; clique no primeiro ponto, clique duplo ou Enter conclui o polígono.",
    terrain: "Pinte caminhos com o pincel ou selecione Polígono para criar uma região preenchida. Enter conclui; Escape cancela.",
    erase: "Clique em um objeto para removê-lo ou arraste para apagar localmente traços vetoriais e terreno.",
    wall: "Desenhe paredes em linha, curva de Bézier ou caminho poligonal; feche perímetros quando necessário.",
    door: "Arraste para criar um segmento de porta. Clique nela na ferramenta Selecionar para alternar o estado.",
    window: "Arraste para criar uma janela. Ajuste abertura e passagem de luz nas propriedades.",
    light: "Clique para criar uma fonte de luz com sombra geométrica; ajuste alcance e cor nas propriedades.",
    lightRegion: "Clique para desenhar o perímetro de uma área de iluminação. Enter ou clique duplo finaliza; Escape cancela.",
    text: "Clique no mapa para criar uma anotação editável, renderizada e exportada junto ao mapa.",
    stamp: "Clique repetidamente no mapa para colocar instâncias independentes do asset selecionado."
  };
  note.textContent = descriptions[activeTool];
  settings.append(note);
  if (activeTool === "line") {
    const label = document.createElement("label");
    label.textContent = "Criar";
    const select = document.createElement("select");
    select.id = "line-mode";
    select.add(new Option("Linha visual", "line"));
    select.add(new Option("Segmento de parede", "wall"));
    select.value = lineMode;
    select.addEventListener("change", () => {
      lineMode = select.value;
      ensureActiveToolLayer();
      renderLayerPolicyNotice(settings);
      renderLayers();
    });
    label.append(select);
    settings.append(label);
  }
  if (activeTool === "select") {
    settings.append(toggleField("Área totalmente contida", project.grid.selectionMode === "contained", value => {
      const before = clone(project);
      project.grid.selectionMode = value ? "contained" : "intersect";
      pushHistory(before, value ? "Seleção por contenção ativada" : "Seleção por interseção ativada");
      updateToolSettings();
    }));
    const filterDetails = document.createElement("details");
    filterDetails.className = "selection-filter";
    filterDetails.open = false;
    const filterSummary = document.createElement("summary");
    const activeCount = SELECTABLE_OBJECT_TYPES.filter(type => selectionFilter[type]).length;
    filterSummary.textContent = `Tipos selecionáveis (${activeCount}/${SELECTABLE_OBJECT_TYPES.length})`;
    filterDetails.append(filterSummary);
    const filterControls = document.createElement("div");
    filterControls.className = "compact-fields";
    const allButton = actionButton("Selecionar todos", () => {
      selectionFilter = selectionFilterForTypes(SELECTABLE_OBJECT_TYPES);
      localStorage.setItem("atlas-selection-filter", JSON.stringify(selectionFilter));
      updateSelection();
      updateToolSettings();
    });
    const noneButton = actionButton("Desativar todos", () => {
      selectionFilter = selectionFilterForTypes([]);
      localStorage.setItem("atlas-selection-filter", JSON.stringify(selectionFilter));
      selectedIds = [];
      updateSelection();
      updateToolSettings();
    });
    filterControls.append(allButton, noneButton);
    for (const type of SELECTABLE_OBJECT_TYPES) {
      filterControls.append(toggleField(
        SELECTION_TYPE_LABELS[type],
        selectionFilter[type],
        value => {
          selectionFilter = { ...selectionFilter, [type]: value };
          localStorage.setItem("atlas-selection-filter", JSON.stringify(selectionFilter));
          updateSelection();
          updateToolSettings();
        }
      ));
    }
    filterDetails.append(filterControls);
    settings.append(filterDetails);
  }
  if (activeTool === "stamp") {
    const modeLabel = document.createElement("label");
    modeLabel.textContent = "Modo";
    const modeSelect = document.createElement("select");
    modeSelect.id = "stamp-mode";
    modeSelect.add(new Option("Carimbo tradicional", "stamp"));
    modeSelect.add(new Option("Distribuir com pincel", "distribute"));
    modeSelect.value = stampMode;
    modeSelect.addEventListener("change", () => {
      if (pendingDistribution) pendingDistribution = null;
      stampMode = modeSelect.value;
      renderAssets();
      updateToolSettings();
      render();
    });
    modeLabel.append(modeSelect);
    settings.append(modeLabel);
    if (stampMode === "stamp") {
      const selected = assets.find(asset => asset.id === selectedTokenAssetId);
      note.textContent = selected ? `Carimbando: ${selected.name}. Cada clique cria uma instância independente.` :
        "Escolha um token na biblioteca para iniciar o carimbo.";
      settings.append(actionButton("Escolher token", () => openAssetPicker("token")));
      settings.append(numberField("Escala", stampSettings.scale, value => { stampSettings.scale = value; render(); }, .1, .1, 4));
      settings.append(numberField("Rotação", stampSettings.rotation, value => { stampSettings.rotation = value; render(); }, 1, -360, 360));
      settings.append(numberField("Opacidade", stampSettings.opacity, value => { stampSettings.opacity = value; render(); }, .05, 0, 1));
      if (selected) {
        settings.append(toggleField("Bloqueia luz", stampSettings.blocksLight, value => {
          stampSettings.blocksLight = value;
          render();
        }));
        const occlusionNote = document.createElement("div");
        occlusionNote.className = "panel-note";
        occlusionNote.textContent = "Define a oclusão de luz desta e das próximas instâncias; não altera objetos já inseridos nem o bloqueio de visão.";
        settings.append(occlusionNote);
      }
      settings.append(toggleField("Rotação aleatória ±15°", stampSettings.randomRotation, value => { stampSettings.randomRotation = value; }));
      settings.append(toggleField("Escala aleatória ±15%", stampSettings.randomScale, value => { stampSettings.randomScale = value; }));
    } else {
      const selectedAssets = assets.filter(asset => distributionAssetIds.has(asset.id));
      note.textContent = pendingDistribution
        ? `Prévia de ${pendingDistribution.objects.length} objeto(s) na camada "${project.layers.find(layer => layer.id === pendingDistribution.layerId)?.name ?? "indisponível"}".`
        : selectedAssets.length
          ? `${selectedAssets.length} asset(s) elegível(is). Pinte uma região; a prévia será exibida antes da confirmação.`
          : `Clique nos assets da biblioteca para selecionar até ${MAX_DISTRIBUTION_ASSETS} opções.`;
      if (selectedAssets.length && !pendingDistribution) {
        settings.append(toggleField("Bloqueia luz nas instâncias", stampSettings.blocksLight, value => {
          stampSettings.blocksLight = value;
          render();
        }));
        const occlusionNote = document.createElement("div");
        occlusionNote.className = "panel-note";
        occlusionNote.textContent = "A configuração vale para as novas instâncias distribuídas; imagens já existentes não são alteradas.";
        settings.append(occlusionNote);
      }
      if (pendingDistribution) {
        const confirm = actionButton(`Confirmar ${pendingDistribution.objects.length} objeto(s)`, confirmObjectDistribution);
        confirm.classList.add("primary");
        settings.append(confirm, actionButton("Descartar prévia", discardObjectDistribution));
      } else {
        const destinationLabel = document.createElement("label");
        destinationLabel.textContent = "Camada de destino";
        const destinationSelect = document.createElement("select");
        destinationSelect.id = "distribution-layer";
        const eligibleLayers = project.layers.filter(layer =>
          (layer.floorId === activeFloorId || layer.floorId === null) &&
          layerAllows(layer, "image") && layer.visible && !layer.locked);
        for (const layer of eligibleLayers) destinationSelect.add(new Option(layer.name, layer.id));
        destinationSelect.value = eligibleLayers.some(layer => layer.id === distributionSettings.layerId)
          ? distributionSettings.layerId : currentLayer().id;
        if (!eligibleLayers.some(layer => layer.id === destinationSelect.value)) {
          destinationSelect.value = eligibleLayers[0]?.id ?? "";
        }
        distributionSettings.layerId = destinationSelect.value;
        destinationSelect.addEventListener("change", () => {
          distributionSettings.layerId = destinationSelect.value;
          render();
        });
        destinationLabel.append(destinationSelect);
        settings.append(destinationLabel);
        settings.append(numberField("Área do pincel (px)", distributionSettings.brushSize,
          value => { distributionSettings.brushSize = value; render(); }, 1, 20, 1000));
        settings.append(numberField("Densidade por amostra", distributionSettings.density,
          value => { distributionSettings.density = Math.round(value); updateToolSettings(); }, 1, 1, 30));
        settings.append(numberField("Escala mínima", distributionSettings.scaleMin,
          value => { distributionSettings.scaleMin = value; render(); }, .05, .1, 4));
        settings.append(numberField("Escala máxima", distributionSettings.scaleMax,
          value => { distributionSettings.scaleMax = value; render(); }, .05, .1, 4));
        settings.append(numberField("Rotação mínima (°)", distributionSettings.rotationMin,
          value => { distributionSettings.rotationMin = value; render(); }, 1, -360, 360));
        settings.append(numberField("Rotação máxima (°)", distributionSettings.rotationMax,
          value => { distributionSettings.rotationMax = value; render(); }, 1, -360, 360));
        settings.append(toggleField("Variar opacidade", distributionSettings.varyOpacity, value => {
          distributionSettings.varyOpacity = value;
          updateToolSettings();
        }));
        if (distributionSettings.varyOpacity) {
          settings.append(numberField("Opacidade mínima", distributionSettings.opacityMin,
            value => { distributionSettings.opacityMin = value; render(); }, .05, 0, 1));
          settings.append(numberField("Opacidade máxima", distributionSettings.opacityMax,
            value => { distributionSettings.opacityMax = value; render(); }, .05, 0, 1));
        }
        settings.append(numberField("Espaçamento mínimo (px)", distributionSettings.minSpacing,
          value => { distributionSettings.minSpacing = value; render(); }, 1, 1, 500));
        settings.append(numberField("Semente aleatória", distributionSettings.seed,
          value => {
            if (!Number.isInteger(value)) {
              announce("A semente deve ser um número inteiro entre 0 e 4.294.967.295.");
              updateToolSettings();
              return;
            }
            distributionSettings.seed = value;
            render();
          }, 1, 0, 0xffffffff));
        settings.append(toggleField("Evitar sobreposição", distributionSettings.avoidOverlap,
          value => { distributionSettings.avoidOverlap = value; }));
        settings.append(toggleField("Restringir centros ao mapa", distributionSettings.restrictToMap,
          value => { distributionSettings.restrictToMap = value; }));
        if (selectedAssets.length) {
          const probabilityHeading = document.createElement("div");
          probabilityHeading.className = "panel-note";
          probabilityHeading.textContent = "Probabilidade de inclusão por asset (%)";
          settings.append(probabilityHeading);
          for (const asset of selectedAssets) {
            settings.append(numberField(asset.name, distributionProbabilities[asset.id] ?? 100,
              value => { distributionProbabilities[asset.id] = value; }, 1, 0, 100));
          }
        }
        const constraints = document.createElement("div");
        constraints.className = "panel-note";
        constraints.textContent = `Densidade por amostra ao longo do trajeto (intervalo de ~45% do pincel). Cada gesto é determinístico e limitado a ${MAX_DISTRIBUTION_OBJECTS} tentativas; confirme a prévia para gravar uma ação de histórico.`;
        settings.append(constraints);
      }
    }
  }
  if (activeTool === "wall") {
    note.textContent = wallSettings.mode === "line"
      ? "Arraste para criar uma parede em linha."
      : "Clique para inserir pontos; Enter ou clique duplo conclui. Selecione a parede e arraste âncoras ou tangentes para editar.";
    const modeLabel = document.createElement("label");
    modeLabel.textContent = "Modo de desenho";
    const modeSelect = document.createElement("select");
    modeSelect.id = "wall-creation-mode";
    modeSelect.add(new Option("Linha (arrastar)", "line"));
    modeSelect.add(new Option("Curva de Bézier", "bezier"));
    modeSelect.add(new Option("Caminho poligonal", "polyline"));
    modeSelect.value = wallSettings.mode;
    modeSelect.addEventListener("change", () => {
      if (polygonPoints.length) {
        modeSelect.value = wallSettings.mode;
        announce("Conclua ou cancele o percurso atual antes de trocar o modo da parede.");
        return;
      }
      wallSettings.mode = modeSelect.value;
      render();
      updateToolSettings();
    });
    modeLabel.append(modeSelect);
    settings.append(modeLabel);
    settings.append(toggleField("Fechar percurso", wallSettings.closed, value => {
      wallSettings.closed = value;
      render();
    }));
    settings.append(numberField("Espessura", wallSettings.thickness, value => {
      wallSettings.thickness = value;
    }, 1, 1, 500));
    settings.append(colorField("Cor estrutural", wallSettings.color, value => {
      wallSettings.color = value;
    }));
    const textureLabel = document.createElement("label");
    textureLabel.textContent = "Material procedural";
    const textureSelect = document.createElement("select");
    textureSelect.add(new Option("Cor estrutural", ""));
    for (const [label, value] of [
      ["Pedra", "stone"], ["Tijolo/terra", "dirt"], ["Madeira/grama", "grass"],
      ["Areia", "sand"], ["Neve", "snow"]
    ]) textureSelect.add(new Option(label, value));
    textureSelect.value = wallSettings.fillAssetId ? "" : wallSettings.texture ?? "";
    textureSelect.addEventListener("change", () => {
      wallSettings.texture = textureSelect.value || null;
      wallSettings.fillAssetId = null;
      render();
    });
    textureLabel.append(textureSelect);
    settings.append(textureLabel);
    settings.append(actionButton("Escolher material da biblioteca", () => openAssetPicker("wall-texture")));
    const materialStatus = document.createElement("p");
    materialStatus.className = "panel-note";
    const selectedMaterial = assets.find(asset => asset.id === wallSettings.fillAssetId);
    materialStatus.textContent = selectedMaterial
      ? `Material repetido ao longo da parede: ${selectedMaterial.name}. As bordas são preparadas de forma determinística; transparência e asset original são preservados.`
      : "Texturas importadas recebem preparo repetível determinístico; assets decorativos devem permanecer imagens independentes.";
    settings.append(materialStatus);
    settings.append(numberField("Escala do material", wallSettings.textureScale, value => {
      wallSettings.textureScale = value;
    }, 0.1, 0.1, 5));
    settings.append(numberField("Orientação", wallSettings.textureRotation, value => {
      wallSettings.textureRotation = value;
    }, 1, -360, 360));
    settings.append(numberField("Deslocamento longitudinal", wallSettings.textureOffsetX, value => {
      wallSettings.textureOffsetX = value;
    }, 1, -100000, 100000));
    settings.append(numberField("Deslocamento transversal", wallSettings.textureOffsetY, value => {
      wallSettings.textureOffsetY = value;
    }, 1, -100000, 100000));
  }
  if (pathDrawingActive()) {
    note.textContent = pathModeInstructions();
    byId("path-mode-help").textContent = pathModeInstructions();
  }
  if (activeTool === "text") {
    settings.append(actionButton("Novo texto", () => {
      openTextEditor(snapIfNeeded(screenToWorld(currentPointer, camera), { altKey: true }));
    }));
  }
  if (activeTool === "erase") {
    const sizeLabel = document.createElement("label");
    sizeLabel.textContent = "Tamanho da borracha (px do mapa)";
    const controls = document.createElement("span");
    const range = document.createElement("input");
    range.id = "erase-size-range";
    range.type = "range";
    range.min = "2";
    range.max = "500";
    range.step = "1";
    range.value = String(eraserSettings.size);
    const numeric = document.createElement("input");
    numeric.id = "erase-size";
    numeric.type = "number";
    numeric.min = "2";
    numeric.max = "500";
    numeric.step = "1";
    numeric.value = String(eraserSettings.size);
    const updateSize = value => {
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) {
        numeric.value = String(eraserSettings.size);
        range.value = String(eraserSettings.size);
        announce("O tamanho da borracha deve ser um número entre 2 e 500 pixels do mapa.");
        return;
      }
      eraserSettings.size = Math.max(2, Math.min(500, Math.round(parsed)));
      numeric.value = String(eraserSettings.size);
      range.value = String(eraserSettings.size);
      persistToolSettings();
      scheduleRender();
    };
    range.addEventListener("input", () => updateSize(range.value));
    numeric.addEventListener("change", () => updateSize(numeric.value));
    controls.append(range, numeric);
    sizeLabel.append(controls);
    settings.append(sizeLabel);
    const shapeLabel = document.createElement("label");
    shapeLabel.textContent = "Formato";
    const shapeSelect = document.createElement("select");
    shapeSelect.id = "erase-shape";
    shapeSelect.add(new Option("Circular", "circle"));
    shapeSelect.add(new Option("Quadrado", "square"));
    shapeSelect.value = eraserSettings.shape;
    shapeSelect.addEventListener("change", () => {
      eraserSettings.shape = shapeSelect.value === "square" ? "square" : "circle";
      persistToolSettings();
      render();
    });
    shapeLabel.append(shapeSelect);
    settings.append(shapeLabel);
  }

  if (["line", "draw", "polygon"].includes(activeTool)) settings.append(colorField("Cor", byId("draw-color").value, value => { byId("draw-color").value = value; }));
  if (activeTool === "terrain") {
    const modeLabel = document.createElement("label");
    modeLabel.textContent = "Forma";
    const modeSelect = document.createElement("select");
    modeSelect.id = "terrain-mode";
    modeSelect.add(new Option("Pincel", "brush"));
    modeSelect.add(new Option("Polígono", "polygon"));
    modeSelect.value = terrainMode;
    let previousTerrainMode = modeSelect.value;
    modeSelect.addEventListener("change", () => {
      if (polygonPoints.length) {
        modeSelect.value = previousTerrainMode;
        announce("Conclua o polígono ou pressione Escape antes de trocar o modo do terreno.");
        return;
      }
      previousTerrainMode = modeSelect.value;
      terrainMode = modeSelect.value;
      polygonPoints = [];
      lastPolygonClick = null;
      interaction = null;
      byId("paint-settings").classList.toggle("hidden", modeSelect.value === "polygon");
      ensureActiveToolLayer();
      renderLayers();
      renderLayerPolicyNotice(settings);
      render();
    });
    modeLabel.append(modeSelect);
    settings.append(modeLabel);
    const label = document.createElement("label");
    label.textContent = "Padrão";
    const select = document.createElement("select");
    for (const [value, text] of [["grass", "Grama"], ["dirt", "Terra"], ["sand", "Areia"], ["stone", "Pedra"], ["snow", "Neve"]]) select.add(new Option(text, value));
    select.value = byId("terrain-texture").value;
    select.addEventListener("change", () => { byId("terrain-texture").value = select.value; });
    label.append(select);
    settings.append(label);
    settings.append(actionButton("Escolher textura da biblioteca", () => openAssetPicker("texture")));
  }
  if (activeTool === "polygon") settings.append(actionButton("Escolher textura da biblioteca", () => openAssetPicker("texture")));
  if (activeTool === "polygon") {
    const label = document.createElement("label");
    label.textContent = "Textura de imagem";
    const select = document.createElement("select");
    select.add(new Option("Sem textura importada", ""));
    for (const asset of assets) select.add(new Option(asset.name, asset.id));
    select.value = activeTextureAssetId;
    select.addEventListener("change", () => { activeTextureAssetId = select.value; });
    label.append(select);
    settings.append(label);
  }
  renderLayerPolicyNotice(settings);
}

function renderLayerPolicyNotice(settings) {
  if (!settings) return;
  settings.querySelector(".layer-policy-notice")?.remove();
  if (toolLayerResolution?.status !== "unavailable" && toolLayerResolution?.status !== "missing") return;
  const notice = document.createElement("div");
  notice.className = "layer-policy-notice";
  notice.setAttribute("role", "status");
  const layerName = toolLayerResolution.layer?.name;
  const reason = toolLayerResolution.unavailableReason === "locked" ? "está bloqueada" :
    toolLayerResolution.unavailableReason === "hidden" ? "está oculta" : "não existe";
  notice.append(document.createTextNode(layerName
    ? `Não há camada compatível editável. "${layerName}" ${reason}.`
    : `Não há camada compatível para ${toolLabels[activeTool]}.`));
  if (toolLayerResolution.canCreate) {
    const createButton = actionButton("Criar camada compatível", createCompatibleLayer);
    createButton.setAttribute("aria-label", `Criar uma camada compatível com ${toolLabels[activeTool]}`);
    notice.append(createButton);
  } else {
    const nextStep = document.createElement("p");
    nextStep.textContent = "Mostre ou desbloqueie a camada existente para continuar.";
    notice.append(nextStep);
  }
  settings.append(notice);
}

function openToolHelp() {
  const help = getToolHelp(activeTool);
  if (!help) return;
  const dialog = byId("tool-help-dialog");
  const content = byId("tool-help-content");
  byId("tool-help-title").textContent = `Ajuda: ${toolLabels[activeTool]}`;
  content.replaceChildren();
  const sections = [
    ["O que faz", help.purpose, "tool-help-purpose"],
    ["Como usar", help.use],
    ["Configurações", help.settings],
    ["Camada", help.layer],
    ["Problemas comuns", help.troubleshooting],
    ["Desfazer e refazer", help.undo]
  ];
  for (const [title, text, id] of sections) {
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.textContent = title;
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    if (id) paragraph.id = id;
    section.append(heading, paragraph);
    content.append(section);
  }
  dialog.showModal();
  byId("tool-help-close").focus();
}

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function snapIfNeeded(point, event) {
  return event.altKey ? point : snapGridPoint(point, project.grid);
}

function objectHit(object, point) {
  if (object.type === "light") {
    const center = { x: object.x + object.w / 2, y: object.y + object.h / 2 };
    return Math.hypot(point.x - center.x, point.y - center.y) <= 10 / camera.zoom;
  }
  const local = objectLocalPoint(object, point);
  const left = Math.min(object.x, object.x + object.w);
  const right = Math.max(object.x, object.x + object.w);
  const top = Math.min(object.y, object.y + object.h);
  const bottom = Math.max(object.y, object.y + object.h);
  if (object.type === "path") {
    const points = flattenSmoothCurve(objectWorldPoints(object), Math.max(0.75, object.pathWidth / 12));
    return points.some((current, index) => index > 0 &&
      distanceToSegment(point, points[index - 1], current) <= object.pathWidth / 2 + 8);
  }
  if (object.type === "wall") {
    const points = flattenWallPath(objectWorldPoints(object), object.wallMode ?? "line", object.wallClosed);
    return points.some((current, index) => index > 0 &&
      distanceToSegment(point, points[index - 1], current) <= (object.thickness ?? 8) / 2 + 8);
  }
  if (object.type === "line" || ["door", "window"].includes(object.type)) {
    const points = objectWorldPoints(object);
    return points.length > 1 && distanceToSegment(point, points[0], points[1]) <= Math.max(8, (object.thickness ?? 5) / 2);
  }
  if (["draw", "terrain"].includes(object.type) && object.points.length > 1) {
    const points = objectWorldPoints(object);
    return points.some((current, index) => index > 0 && distanceToSegment(point, points[index - 1], current) < Math.max(10, object.strokeWidth ?? object.brushSize ?? 8));
  }
  return local.x >= left && local.x <= right && local.y >= top && local.y <= bottom;
}

function topObjectAt(point) {
  const sortedLayers = sortLayers(project).filter(layer =>
    layer.floorId === null || layer.floorId === activeFloorId).reverse();
  for (const layer of sortedLayers) {
    if (!layer.visible || layer.locked) continue;
    const hit = [...project.objects].reverse().find(object =>
      object.layerId === layer.id && isSelectableObject(object, selectionFilter, project, activeFloorId) &&
      objectHit(object, point));
    if (hit) return hit;
  }
  return null;
}

function isSelectedResizeHandle(screenPoint) {
  if (selectedIds.length !== 1) return false;
  const object = project.objects.find(item => item.id === selectedIds[0]);
  if (!object || ["line", "wall", "door", "window", "light"].includes(object.type)) return false;
  const angle = object.rotation * Math.PI / 180;
  const center = { x: object.x + object.w / 2, y: object.y + object.h / 2 };
  const localX = object.w / 2;
  const localY = object.h / 2;
  const handle = worldToScreen({
    x: center.x + localX * Math.cos(angle) - localY * Math.sin(angle),
    y: center.y + localX * Math.sin(angle) + localY * Math.cos(angle)
  }, camera);
  return Math.hypot(screenPoint.x - handle.x, screenPoint.y - handle.y) <= 10;
}

function selectedLightRadiusHandle(screenPoint) {
  const light = project.objects.find(object => object.id === selectedIds[0] && object.type === "light");
  if (!light) return null;
  const radius = light.radius ?? 220;
  const handle = worldToScreen({
    x: light.x + light.w / 2 + Math.max(radius, 18 / camera.zoom),
    y: light.y + light.h / 2
  }, camera);
  return Math.hypot(screenPoint.x - handle.x, screenPoint.y - handle.y) <= 10 ? light : null;
}

function isSelectedRotateHandle(screenPoint) {
  if (selectedIds.length !== 1) return false;
  const object = project.objects.find(item => item.id === selectedIds[0]);
  if (object?.type !== "image") return false;
  const angle = object.rotation * Math.PI / 180;
  const center = { x: object.x + object.w / 2, y: object.y + object.h / 2 };
  const localY = -object.h / 2 - 24 / camera.zoom;
  const handle = worldToScreen({
    x: center.x - localY * Math.sin(angle),
    y: center.y + localY * Math.cos(angle)
  }, camera);
  return Math.hypot(screenPoint.x - handle.x, screenPoint.y - handle.y) <= 10;
}

function bezierPathLocalPoints(object) {
  return object.points.map(point => ({
    x: point.x * object.w,
    y: point.y * object.h,
    ...(point.controlIn ? { controlIn: { x: point.controlIn.x * object.w, y: point.controlIn.y * object.h } } : {}),
    ...(point.controlOut ? { controlOut: { x: point.controlOut.x * object.w, y: point.controlOut.y * object.h } } : {})
  }));
}

function bezierPathLocalToScreen(object, localPoint) {
  const angle = object.rotation * Math.PI / 180;
  const dx = localPoint.x - object.w / 2;
  const dy = localPoint.y - object.h / 2;
  return worldToScreen({
    x: object.x + object.w / 2 + dx * Math.cos(angle) - dy * Math.sin(angle),
    y: object.y + object.h / 2 + dx * Math.sin(angle) + dy * Math.cos(angle)
  }, camera);
}

function selectedBezierHandleAt(screenPoint) {
  if (selectedIds.length !== 1) return null;
  const object = project.objects.find(item => item.id === selectedIds[0]);
  const editablePath = object?.type === "path" && object.creationMode !== "freehand";
  const editableWall = object?.type === "wall" && object.wallMode !== "line";
  if (!object || (!editablePath && !editableWall) ||
      object.w <= 0 || object.h <= 0) return null;
  const layer = project.layers.find(item => item.id === object.layerId);
  if (object.locked || !layer?.visible || layer.locked) return null;
  const points = bezierPathLocalPoints(object);
  const curves = smoothCurveSegments(points);
  const controls = new Map();
  for (const curve of curves) {
    controls.set(`${curve.startIndex}:controlOut`, curve.control1);
    controls.set(`${curve.endIndex}:controlIn`, curve.control2);
  }
  for (const [key, control] of editableWall && object.wallMode !== "bezier" ? [] : controls) {
    if (Math.hypot(screenPoint.x - bezierPathLocalToScreen(object, control).x,
      screenPoint.y - bezierPathLocalToScreen(object, control).y) <= 9) {
      const [index, handle] = key.split(":");
      return { id: object.id, index: Number(index), handle };
    }
  }
  for (const [index, point] of points.entries()) {
    const screen = bezierPathLocalToScreen(object, point);
    if (Math.hypot(screenPoint.x - screen.x, screenPoint.y - screen.y) <= 10) {
      return { id: object.id, index, handle: "anchor" };
    }
  }
  return null;
}

function editBezierPoint(point) {
  const object = project.objects.find(item => item.id === interaction?.id);
  if (!object || object.w <= 0 || object.h <= 0) return;
  if (object.type === "path") object.creationMode = "bezier";
  const anchor = object.points[interaction.index];
  const local = objectLocalPoint(object, point);
  const normalized = {
    x: Math.max(object.type === "wall" ? 0 : -1000,
      Math.min(object.type === "wall" ? 1 : 1000, (local.x - object.x) / object.w)),
    y: Math.max(object.type === "wall" ? 0 : -1000,
      Math.min(object.type === "wall" ? 1 : 1000, (local.y - object.y) / object.h))
  };
  if (interaction.handle === "anchor") {
    const delta = { x: normalized.x - anchor.x, y: normalized.y - anchor.y };
    anchor.x = normalized.x;
    anchor.y = normalized.y;
    for (const handle of ["controlIn", "controlOut"]) {
      if (anchor[handle]) {
        anchor[handle].x += delta.x;
        anchor[handle].y += delta.y;
      }
    }
  } else {
    anchor[interaction.handle] = normalized;
  }
}

function interpolatePoints(start, end, spacing) {
  const distance = Math.hypot(end.x - start.x, end.y - start.y);
  if (distance < 0.001) return [];
  const steps = Math.max(1, Math.ceil(distance / Math.max(1, spacing)));
  return Array.from({ length: steps }, (_, index) => {
    const amount = (index + 1) / steps;
    return { x: start.x + (end.x - start.x) * amount, y: start.y + (end.y - start.y) * amount };
  });
}

function snapOpeningToWall(opening, createTopology = false) {
  if (opening.type !== "door" && opening.type !== "window") return false;
  delete opening.wallConnection;
  const points = objectWorldPoints(opening);
  if (points.length < 2) return false;
  const center = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
  const dx = points[1].x - points[0].x;
  const dy = points[1].y - points[0].y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return false;
  let nearest = null;
  for (const wall of project.objects.filter(item => item.type === "wall" && item.id !== opening.id)) {
    const wallPoints = objectWorldPoints(wall);
    if (wallPoints.length < 2) continue;
    const wallLength = Math.hypot(wallPoints[1].x - wallPoints[0].x, wallPoints[1].y - wallPoints[0].y);
    if (wallLength < length - 1) continue;
    const directionX = (wallPoints[1].x - wallPoints[0].x) / wallLength;
    const directionY = (wallPoints[1].y - wallPoints[0].y) / wallLength;
    if (Math.abs((dx * directionX + dy * directionY) / length) < 0.96) continue;
    const projected = (center.x - wallPoints[0].x) * directionX + (center.y - wallPoints[0].y) * directionY;
    const clamped = Math.max(length / 2, Math.min(wallLength - length / 2, projected));
    const target = { x: wallPoints[0].x + directionX * clamped, y: wallPoints[0].y + directionY * clamped };
    const distance = Math.hypot(center.x - target.x, center.y - target.y);
    const tolerance = Math.max(14, (wall.thickness ?? 8) + (opening.thickness ?? 5));
    if (distance <= tolerance && (!nearest || distance < nearest.distance)) {
      nearest = { wall, target, directionX, directionY, distance, projected, clamped, wallLength };
    }
  }
  if (!nearest) return false;
  const half = length / 2;
  const snapped = [
    { x: nearest.target.x - nearest.directionX * half, y: nearest.target.y - nearest.directionY * half },
    { x: nearest.target.x + nearest.directionX * half, y: nearest.target.y + nearest.directionY * half }
  ];
  const minX = Math.min(snapped[0].x, snapped[1].x);
  const minY = Math.min(snapped[0].y, snapped[1].y);
  opening.x = minX;
  opening.y = minY;
  opening.w = Math.max(1, Math.abs(snapped[1].x - snapped[0].x));
  opening.h = Math.max(1, Math.abs(snapped[1].y - snapped[0].y));
  opening.rotation = 0;
  opening.points = snapped.map(point => ({ x: (point.x - minX) / opening.w, y: (point.y - minY) / opening.h }));
  if (nearest.wall.wallTopology || createTopology) {
    nearest.wall.wallTopology ??= createWallTopology(nearest.wall);
    opening.wallConnection = {
      version: WALL_TOPOLOGY_VERSION,
      wallId: nearest.wall.id,
      segmentId: nearest.wall.wallTopology.segmentIds[0],
      startT: Math.max(0, (nearest.clamped - length / 2) / nearest.wallLength),
      endT: Math.min(1, (nearest.clamped + length / 2) / nearest.wallLength)
    };
  }
  return nearest;
}

function linkOpeningToNearestWall(opening) {
  const before = clone(project);
  const match = snapOpeningToWall(opening, true);
  if (!match) {
    project = before;
    announce("Nenhuma parede compatível foi encontrada dentro da tolerância de encaixe.");
    updateSelection();
    return;
  }
  try {
    project = connectWallOpening(project, opening.id, match.wall.id,
      match.wall.wallTopology.segmentIds[0], opening.wallConnection.startT, opening.wallConnection.endT);
    pushHistory(before, "Abertura vinculada à parede");
    updateSelection();
    announce("Abertura vinculada; ela acompanhará a geometria do segmento.");
  } catch (error) {
    project = before;
    showError(error);
  }
}

function newStrokeObject(type, start) {
  let layer;
  try { layer = compatibleLayer(type); }
  catch (error) { showError(error); return null; }
  if (!layer) { announce(`Crie uma camada compatível com ${type}.`); return null; }
  if (layer.locked) { announce(`A camada "${layer.name}" está bloqueada.`); return null; }
  return newObject(type, layer);
}

function normalizedStroke(type, start, end, color, strokeWidth) {
  const w = Math.max(Math.abs(end.x - start.x), 1);
  const h = Math.max(Math.abs(end.y - start.y), 1);
  return {
    x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w, h,
    points: [{ x: (start.x - Math.min(start.x, end.x)) / w, y: (start.y - Math.min(start.y, end.y)) / h },
      { x: (end.x - Math.min(start.x, end.x)) / w, y: (end.y - Math.min(start.y, end.y)) / h }],
    color, strokeWidth
  };
}

function pathObjectFromAnchors(points, kind, preview = false) {
  const geometry = normalizePointsToBounds(points);
  const color = kind === "river" ? pathSettings.riverColor : pathSettings.roadColor;
  return {
    id: preview ? "cartographic-path-preview" : crypto.randomUUID(),
    type: "path",
    layerId: currentLayer().id,
    x: geometry.x,
    y: geometry.y,
    w: geometry.w,
    h: geometry.h,
    rotation: 0,
    opacity: preview ? Math.min(0.75, pathSettings.opacity) : pathSettings.opacity,
    pathKind: kind,
    creationMode: pathCreationMode === "brush" ? "freehand" : "bezier",
    pathWidth: pathSettings.width,
    edgeStyle: pathSettings.edgeStyle,
    edgeIntensity: pathSettings.edgeIntensity,
    edgeWidth: pathSettings.edgeWidth,
    edgeOpacity: pathSettings.edgeOpacity,
    edgeNoise: pathSettings.edgeNoise,
    edgeSoftness: pathSettings.edgeSoftness,
    texture: kind === "river" ? pathSettings.riverTexture : pathSettings.roadTexture,
    fillAssetId: pathSettings[`${kind}AssetId`] ?? null,
    textureScale: pathSettings.textureScale,
    textureRotation: pathSettings.textureRotation,
    noisePatternId: pathSettings[`${kind}NoisePatternId`],
    noisePatternScale: pathSettings.noisePatternScale,
    noisePatternRotation: pathSettings.noisePatternRotation,
    noisePatternOffsetX: pathSettings.noisePatternOffsetX,
    noisePatternOffsetY: pathSettings.noisePatternOffsetY,
    noiseIntensity: pathSettings.noiseIntensity,
    noiseColor: pathSettings.noiseColor,
    seed: preview ? 1 : crypto.getRandomValues(new Uint32Array(1))[0],
    color,
    points: geometry.points
  };
}

async function rasterizePathObject(path) {
  await waitForTerrainAssets([path], assets);
  if (path.noisePatternId) {
    try {
      await loadNoisePattern(path.noisePatternId);
    } catch (error) {
      announce(`Não foi possível carregar o pattern ${path.noisePatternId}; o caminho será rasterizado com o acabamento de fallback.`);
    }
  }
  const layer = project.layers.find(item => item.id === path.layerId);
  if (!layer) throw new Error("A camada do caminho não existe.");
  path.pathRaster = await rasterizeFreehandPath(path, {
    drawPath: drawPathRasterSource,
    project,
    assets,
    layer
  });
  const retainedCharacters = project.objects
    .filter(object => object.id !== path.id)
    .reduce((total, object) => total +
      (object.pathRaster?.tiles ?? []).reduce((sum, tile) => sum + tile.dataUrl.length, 0), 0);
  const encodedCharacters = path.pathRaster.tiles.reduce((total, tile) => total + tile.dataUrl.length, 0);
  if (retainedCharacters + encodedCharacters > 100 * 1024 * 1024) {
    throw new Error("Os caminhos rasterizados ultrapassariam o limite local de 100 MB. Remova caminhos antigos ou divida o novo traçado.");
  }
}

function beginPathBrush(point) {
  const layer = currentLayer();
  if (!layer || layer.locked || !layer.visible) {
    announce("A camada do caminho não está disponível para edição.");
    return;
  }
  interaction = {
    mode: "pathBrush",
    kind: activeTool,
    layer,
    before: clone(project),
    points: [point],
    previous: point,
    preview: pathObjectFromAnchors([point, { x: point.x + 0.001, y: point.y + 0.001 }], activeTool, true)
  };
}

function pathPreview() {
  const point = snapIfNeeded(screenToWorld(currentPointer, camera), { altKey: currentPointerAlt });
  const anchors = pathPoints.length ? [...pathPoints, point] : [point, point];
  return pathObjectFromAnchors(anchors, activeTool, true);
}

function finishPath() {
  if (pathPoints.length < 2 || !ensureActiveToolLayer()) return;
  const distinct = pathPoints.filter((point, index) =>
    index === 0 || Math.hypot(point.x - pathPoints[index - 1].x, point.y - pathPoints[index - 1].y) > 1e-4);
  if (distinct.length < 2) {
    announce("Um caminho precisa de pelo menos dois pontos distintos.");
    return;
  }
  const layer = currentLayer();
  const before = clone(project);
  const path = pathObjectFromAnchors(distinct, activeTool);
  addObject(project, newObject("path", layer, path), layer.id);
  selectedIds = [path.id];
  pathPoints = [];
  lastPathClick = null;
  pushHistory(before, activeTool === "river" ? "Rio criado" : "Estrada criada");
  updateSelection();
}

function wallObjectFromAnchors(points, preview = false, mode = wallSettings.mode, closed = wallSettings.closed) {
  if (points.length < 2) return null;
  const minX = Math.min(...points.map(point => point.x));
  const maxX = Math.max(...points.map(point => point.x));
  const minY = Math.min(...points.map(point => point.y));
  const maxY = Math.max(...points.map(point => point.y));
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const layer = currentLayer();
  const wall = newObject("wall", layer, {
    id: preview ? "wall-path-preview" : crypto.randomUUID(),
    x: minX, y: minY, w: width, h: height, rotation: 0,
    opacity: preview ? 0.82 : 1,
    wallMode: mode,
    wallClosed: Boolean(closed && points.length > 2),
    thickness: wallSettings.thickness,
    color: wallSettings.color,
    texture: wallSettings.fillAssetId ? null : wallSettings.texture,
    fillAssetId: wallSettings.fillAssetId,
    textureScale: wallSettings.textureScale,
    textureRotation: wallSettings.textureRotation,
    textureOffsetX: wallSettings.textureOffsetX,
    textureOffsetY: wallSettings.textureOffsetY,
    blocksLight: true,
    points: points.map(point => ({ x: (point.x - minX) / width, y: (point.y - minY) / height }))
  });
  if (!preview) wall.wallTopology = createWallTopology(wall);
  return wall;
}

function polygonPreview() {
  const points = [...polygonPoints, snapIfNeeded(screenToWorld(currentPointer, camera), { altKey: true })];
  const minX = Math.min(...points.map(point => point.x));
  const maxX = Math.max(...points.map(point => point.x));
  const minY = Math.min(...points.map(point => point.y));
  const maxY = Math.max(...points.map(point => point.y));
  if (wallDrawingActive()) return wallObjectFromAnchors(points, true);
  const terrainMode = activeTool === "terrain" && byId("terrain-mode")?.value === "polygon";
  return {
    id: "polygon-preview", type: "polygon", layerId: currentLayer().id,
    x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY), rotation: 0, opacity: 0.65,
    color: terrainMode ? paintSettings.colorEnabled ? paintSettings.color : "#ffffff" : byId("draw-color").value,
    texture: terrainMode ? byId("terrain-texture").value : null,
    fillAssetId: terrainMode ? activeTextureAssetId || null : null,
    fill: byId("draw-color").value, strokeWidth: 2,
    points: points.map(point => ({ x: (point.x - minX) / Math.max(1, maxX - minX), y: (point.y - minY) / Math.max(1, maxY - minY) })),
    outline: !terrainMode
  };
}

function finishPolygon(closeWall = false) {
  if (!ensureActiveToolLayer()) return;
  const terrainMode = activeTool === "terrain" && byId("terrain-mode")?.value === "polygon";
  const lightRegionMode = activeTool === "lightRegion";
  const wallTool = activeTool === "wall";
  const wallMode = wallTool;
  const closed = wallMode && polygonPoints.length >= 3 &&
    (closeWall || wallSettings.closed);
  if (wallMode) {
    if (polygonPoints.length < 2) { announce("Uma sequência de paredes precisa de pelo menos dois vértices."); return; }
    if (closed && polygonPoints.length < 3) {
      announce("Uma parede fechada precisa de pelo menos três vértices.");
      return;
    }
    const layer = compatibleLayer("wall");
    if (!layer) { announce(`A camada ativa "${currentLayer().name}" não aceita paredes. Selecione uma camada de oclusão.`); return; }
    if (layer.locked) { announce(`A camada ativa "${layer.name}" está bloqueada.`); return; }
    const before = clone(project);
    const distinct = polygonPoints.filter((point, index) =>
      index === 0 || Math.hypot(point.x - polygonPoints[index - 1].x,
        point.y - polygonPoints[index - 1].y) > 1e-4);
    if (distinct.length < 2) { announce("A parede precisa de pelo menos dois pontos distintos."); return; }
    const wall = wallObjectFromAnchors(distinct, false, wallTool ? wallSettings.mode : "polyline", closed);
    if (!wall) return;
    wall.layerId = layer.id;
    addObject(project, wall, layer.id);
    selectedIds = [wall.id];
    polygonPoints = [];
    lastPolygonClick = null;
    pushHistory(before, closed ? "Parede fechada criada" : "Parede contínua criada");
    updateSelection();
    return;
  }
  if (polygonPoints.length < 3) { announce("Um polígono precisa de pelo menos três vértices."); return; }
  if (!isSimplePolygon(polygonPoints)) { announce("O polígono é degenerado ou se auto-intersecta e não foi criado."); return; }
  const objectType = lightRegionMode ? "lightRegion" : "polygon";
  const layer = compatibleLayer(objectType);
  if (!layer) {
    announce(`A camada ativa "${currentLayer().name}" não aceita ${lightRegionMode ? "áreas de iluminação" : "polígonos"}. Selecione uma camada compatível.`);
    return;
  }
  if (layer.locked) { announce(`A camada ativa "${layer.name}" está bloqueada.`); return; }
  const before = clone(project);
  const minX = Math.min(...polygonPoints.map(point => point.x));
  const maxX = Math.max(...polygonPoints.map(point => point.x));
  const minY = Math.min(...polygonPoints.map(point => point.y));
  const maxY = Math.max(...polygonPoints.map(point => point.y));
  const texture = byId("terrain-texture").value;
  const object = newObject(objectType, layer, {
    x: minX, y: minY, w: maxX - minX, h: maxY - minY,
    color: lightRegionMode ? "#ffd58a" :
      terrainMode ? paintSettings.colorEnabled ? paintSettings.color : "#ffffff" : byId("draw-color").value,
    texture: terrainMode ? texture : texture === "grass" || lightRegionMode ? null : texture,
    fillAssetId: lightRegionMode ? null : activeTextureAssetId || null,
    strokeWidth: 3, outline: true,
    ...(terrainMode ? { outline: false, isTerrain: true } : {}),
    ...(lightRegionMode ? { intensity: 0.65, darkness: 0, feather: 24, enabled: true, outline: false } : {}),
    points: polygonPoints.map(point => ({ x: (point.x - minX) / (maxX - minX), y: (point.y - minY) / (maxY - minY) }))
  });
  addObject(project, object, layer.id);
  selectedIds = [object.id];
  polygonPoints = [];
  lastPolygonClick = null;
  pushHistory(before, terrainMode ? "Região de terreno criada" :
    lightRegionMode ? "Área de iluminação criada" : "Polígono criado");
  updateSelection();
}

function beginStroke(point) {
  if (!ensureActiveToolLayer()) return;
  const lineAsWall = activeTool === "line" && byId("line-mode")?.value === "wall";
  const wallToolLine = activeTool === "wall" && wallSettings.mode === "line";
  const type = lineAsWall || wallToolLine ? "wall" : activeTool;
  const object = newStrokeObject(type, point);
  if (!object) return;
  const before = clone(project);
  const layer = compatibleLayer(type);
  if (!layer) { announce(`A camada ativa "${currentLayer().name}" não aceita "${type}". Selecione uma camada compatível antes de desenhar.`); return; }
  if (layer.locked) { announce(`A camada ativa "${layer.name}" está bloqueada.`); return; }
  const settings = { before, type, start: point, points: [point], layer, object, moved: false };
  if (type === "line" || type === "wall" || type === "door" || type === "window") {
    settings.preview = newObject(type, layer, {
      x: point.x, y: point.y, w: 1, h: 1,
      color: type === "wall" ? wallSettings.color : "#dcaa70",
      points: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
      thickness: type === "wall" ? wallSettings.thickness : 5,
      blocksLight: true,
      ...(type === "wall" ? {
        wallMode: "line", wallClosed: false,
        texture: wallSettings.fillAssetId ? null : wallSettings.texture,
        fillAssetId: wallSettings.fillAssetId,
        textureScale: wallSettings.textureScale,
        textureRotation: wallSettings.textureRotation,
        textureOffsetX: wallSettings.textureOffsetX,
        textureOffsetY: wallSettings.textureOffsetY
      } : {}),
      ...(type === "door" || type === "window" ? { open: false } : {}),
      ...(type === "window" ? { lightPasses: false } : {})
    });
  } else if (type === "terrain") {
    settings.preview = newObject(type, layer, {
      x: point.x, y: point.y, w: 1, h: 1, texture: byId("terrain-texture").value,
      fillAssetId: activeTextureAssetId || null,
      brushSize: paintSettings.size, strokeWidth: paintSettings.size,
      terrainColor: paintSettings.colorEnabled ? paintSettings.color : null,
      opacity: paintSettings.opacity, brushMode: paintSettings.mode,
      brushPreset: paintSettings.preset,
      softness: paintSettings.softness, roughness: paintSettings.roughness,
      noisePatternId: paintSettings.noisePatternId,
      noisePatternScale: paintSettings.noisePatternScale,
      noisePatternRotation: paintSettings.noisePatternRotation,
      noisePatternOffsetX: paintSettings.noisePatternOffsetX,
      noisePatternOffsetY: paintSettings.noisePatternOffsetY,
      noiseIntensity: paintSettings.noiseIntensity,
      noiseColor: paintSettings.noiseColor,
      textureScale: paintSettings.textureScale, textureRotation: paintSettings.textureRotation,
      textureOffsetX: paintSettings.textureOffsetX, textureOffsetY: paintSettings.textureOffsetY,
      ...(paintSettings.blendMode === "blend" ? {
        terrainBlend: {
          width: paintSettings.blendWidth,
          intensity: paintSettings.blendIntensity
        }
      } : {}),
      seed: crypto.getRandomValues(new Uint32Array(1))[0],
      points: [{ x: 0, y: 0 }]
    });
  } else if (type === "draw") {
    settings.preview = newObject(type, layer, { x: point.x, y: point.y, w: 1, h: 1, color: byId("draw-color").value,
      strokeWidth: Number(byId("draw-size").value), points: [{ x: 0, y: 0 }] });
  }
  interaction = settings;
}

function erasePaintAt(point, brushOnly = false, layerId = null, seed = 1) {
  eraseVectorStrokesAt(project, point, {
    size: brushOnly ? paintSettings.size : eraserSettings.size,
    shape: brushOnly ? "circle" : eraserSettings.shape,
    brushOnly,
    layerId,
    seed,
    brushMode: paintSettings.mode,
    roughness: paintSettings.roughness
  });
}

function terrainEraseStroke(points, layerId, size, opacity, softness, roughness, seed, shape = "circle") {
  const distinct = points.filter((point, index) =>
    index === 0 || Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) > 1e-4);
  if (!distinct.length) return null;
  if (distinct.length === 1) distinct.push({ x: distinct[0].x + 0.001, y: distinct[0].y + 0.001 });
  const minX = Math.min(...distinct.map(point => point.x));
  const minY = Math.min(...distinct.map(point => point.y));
  const maxX = Math.max(...distinct.map(point => point.x));
  const maxY = Math.max(...distinct.map(point => point.y));
  const layer = project.layers.find(item => item.id === layerId);
  if (!layer) throw new Error("A camada escolhida para apagar o terreno não existe.");
  return newObject("terrain", layer, {
    x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY),
    brushSize: size, strokeWidth: size, opacity, softness, roughness, brushShape: shape,
    brushMode: "soft", brushPreset: "hard-round", seed, texture: "grass",
    points: distinct.map(point => ({
      x: (point.x - minX) / Math.max(1, maxX - minX),
      y: (point.y - minY) / Math.max(1, maxY - minY)
    }))
  });
}

async function migrateTerrainIfNeeded(targetProject) {
  const legacyStrokes = targetProject.objects.filter(object => object.type === "terrain");
  if (!legacyStrokes.length) return 0;
  await waitForTerrainAssets(legacyStrokes, targetProject.assets);
  return migrateLegacyTerrain(targetProject, {
    assets: targetProject.assets,
    drawStroke: drawTerrainStrokeToContext
  });
}

function updatePaintSetting(id, key, minimum, maximum) {
  const value = Number(byId(id).value);
  if (!Number.isFinite(value)) return;
  paintSettings[key] = Math.max(minimum, Math.min(maximum, value));
  if (key === "size") byId("draw-size").value = String(paintSettings.size);
  scheduleRender();
}

function addPointToInteraction(point) {
  if (!interaction || interaction.mode === "pan" || interaction.mode === "marquee") return;
  if (interaction.mode === "objectDistribution") {
    if (interaction.overflow) return;
    try {
      const added = appendDistributionRoutePoint(interaction.planner, point);
      appendDistributionPreview(interaction, added);
    } catch (error) {
      interaction.overflow = true;
      interaction.overflowReason = `${messageForError(error)} Nenhuma instância será inserida.`;
    }
    return;
  }
  if (interaction.mode === "pathBrush") {
    const spacing = Math.max(1, pathSettings.width / 5);
    for (const sample of interpolatePoints(interaction.previous, point, spacing)) {
      const last = interaction.points.at(-1);
      if (Math.hypot(sample.x - last.x, sample.y - last.y) > 0.1) interaction.points.push(sample);
    }
    interaction.previous = point;
    return;
  }
  if (interaction.mode === "resizeLight") {
    const light = project.objects.find(object => object.id === interaction.id);
    if (light) {
      const center = { x: light.x + light.w / 2, y: light.y + light.h / 2 };
      const distance = Math.hypot(point.x - center.x, point.y - center.y);
      const radius = Math.max(10, Math.min(1500,
        interaction.startRadius + distance - interaction.startDistance));
      light.x = center.x - light.w / 2;
      light.y = center.y - light.h / 2;
      light.radius = radius;
    }
    return;
  }
  if (interaction.mode === "eraseObjectPending") {
    if (Math.hypot(point.x - interaction.start.x, point.y - interaction.start.y) > 3 / camera.zoom) {
      interaction.mode = "eraseBrush";
      interaction.previous = interaction.start;
      addPointToInteraction(point);
    }
    return;
  }
  if (interaction.mode === "eraseBrush") {
    const previous = interaction.previous ?? point;
    const spacing = Math.max(1, (interaction.brushOnly ? paintSettings.size : eraserSettings.size) / 4);
    for (const sample of interpolatePoints(previous, point, spacing)) {
      interaction.terrainErasePoints?.push(sample);
      if (!interaction.brushOnly) {
        erasePaintAt(sample, false, interaction.layerId ?? null, interaction.eraseSeed);
      }
    }
    interaction.previous = point;
    return;
  }
  if (interaction.mode === "editBezier") {
    editBezierPoint(point);
    const object = project.objects.find(item => item.id === interaction.id);
    if (object?.type === "wall") {
      moveWallAnchor(project, object.id, interaction.index,
        objectWorldPoints(object)[interaction.index]);
    }
    return;
  }
  if (interaction.mode === "moveWallEndpoint") {
    try {
      moveWallAnchor(project, interaction.wallId, interaction.index, point);
      interaction.moved = true;
    } catch (error) {
      project = interaction.before;
      interaction = null;
      wallEndpointEdit = null;
      wallEndpointHover = null;
      updateSelection();
      announce(messageForError(error));
    }
    return;
  }
  if (interaction.mode === "move") {
    const delta = alignedMovement(interaction.ids, {
      x: point.x - interaction.previous.x, y: point.y - interaction.previous.y
    });
    for (const object of project.objects.filter(item => interaction.ids.includes(item.id))) {
      object.x += delta.x;
      object.y += delta.y;
    }
    interaction.previous = point;
    return;
  }
  if (interaction.mode === "resize") {
    const object = project.objects.find(item => item.id === interaction.id);
    if (object) {
      const local = objectLocalPoint(object, point);
      let width = Math.max(1, local.x - object.x);
      let height = Math.max(1, local.y - object.y);
      if (interaction.shift) {
        const ratio = interaction.aspect || 1;
        if (width / height > ratio) height = width / ratio;
        else width = height * ratio;
      }
      object.w = width;
      object.h = height;
      if (object.type === "light") object.radius = Math.max(width, height) / 2;
    }
    return;
  }
  if (interaction.mode === "rotate") {
    const object = project.objects.find(item => item.id === interaction.id);
    if (object) {
      const center = { x: object.x + object.w / 2, y: object.y + object.h / 2 };
      const angle = Math.atan2(point.y - center.y, point.x - center.x);
      object.rotation = interaction.rotation + (angle - interaction.startAngle) * 180 / Math.PI;
    }
    return;
  }
  if (interaction.mode === "toggle-or-move") {
    if (Math.hypot(point.x - interaction.start.x, point.y - interaction.start.y) > 3 / camera.zoom) {
      interaction.mode = "move";
      addPointToInteraction(point);
    }
    return;
  }
  const { type, start, preview } = interaction;
  if (type === "draw" || type === "terrain") {
    const last = interaction.points.at(-1);
    const spacing = type === "terrain" ? Math.max(1, paintSettings.size / 4) :
      Math.max(1, Number(byId("draw-size").value) / 4);
    interaction.points.push(...interpolatePoints(last, point, spacing));
    const minX = Math.min(...interaction.points.map(item => item.x));
    const minY = Math.min(...interaction.points.map(item => item.y));
    const maxX = Math.max(...interaction.points.map(item => item.x));
    const maxY = Math.max(...interaction.points.map(item => item.y));
    preview.x = minX; preview.y = minY; preview.w = Math.max(maxX - minX, 1); preview.h = Math.max(maxY - minY, 1);
    preview.points = interaction.points.map(item => ({ x: (item.x - minX) / preview.w, y: (item.y - minY) / preview.h }));
  } else if (["line", "wall", "door", "window"].includes(type)) {
    Object.assign(preview, normalizedStroke(type, start, point, preview.color, preview.strokeWidth));
    interaction.moved = true;
  }
}

function handlePointerDown(event) {
  if (terrainOperationInProgress) return;
  if (pathRasterizationInProgress) {
    announce("Aguarde a rasterização do caminho terminar antes de iniciar outra edição.");
    return;
  }
  if (event.button !== 0 && event.button !== 1) return;
  canvas.setPointerCapture(event.pointerId);
  const screen = pointerPosition(event);
  const world = snapIfNeeded(screenToWorld(screen, camera), event);
  currentPointer = screen;
  pointerInsideCanvas = true;
  currentPointerAlt = event.altKey;
  if (pendingPrefabPlacement && event.button === 0 && !spacePressed) {
    try { insertPendingPrefab(world); }
    catch (error) { showError(error); }
    return;
  }
  if (event.button === 1 || spacePressed || activeTool === "pan") {
    const canBlitPan = event.button === 0 && !spacePressed && activeTool === "pan" &&
      activeRenderer === canvasRenderer;
    interaction = {
      mode: "pan", start: screen, camera: { ...camera },
      panSnapshot: canBlitPan ? createPanSnapshot() : null
    };
    canvas.style.cursor = "grabbing";
    return;
  }
  if (!ensureActiveToolLayer()) return;
  if (activeTool === "stamp") {
    if (stampMode === "distribute") {
      if (pendingDistribution) {
        announce("Confirme ou descarte a prévia atual antes de iniciar outro gesto.");
        return;
      }
      beginObjectDistribution(world);
      render();
    } else placeStamp(world);
    return;
  }
  if (activeTool === "text") {
    const hit = topObjectAt(world);
    openTextEditor(world, hit?.type === "text" ? hit : null);
    return;
  }
  if (pathDrawingActive() && pathCreationMode === "brush") {
    beginPathBrush(world);
    render();
    return;
  }
  if (pathDrawingActive()) {
    if (!ensureActiveToolLayer()) return;
    const now = performance.now();
    if (lastPathClick && now - lastPathClick.time < 450 &&
        Math.hypot(screen.x - lastPathClick.x, screen.y - lastPathClick.y) <= 8) {
      if (pathPoints.length >= 2) finishPath();
      else {
        lastPathClick = { x: screen.x, y: screen.y, time: now };
        announce("Insira mais um ponto antes de concluir o caminho.");
      }
      return;
    }
    pathPoints.push(world);
    lastPathClick = { x: screen.x, y: screen.y, time: now };
    render();
    return;
  }
  if (polygonDrawingActive()) {
    const wallMode = wallDrawingActive();
    const minimumVertices = wallMode ? 2 : 3;
    const now = performance.now();
    if (polygonPoints.length >= minimumVertices &&
        Math.hypot(world.x - polygonPoints[0].x, world.y - polygonPoints[0].y) <= 14 / camera.zoom) {
      finishPolygon(wallMode);
      lastPolygonClick = null;
      render();
      return;
    }
    if (lastPolygonClick && now - lastPolygonClick.time < 450 &&
        Math.hypot(screen.x - lastPolygonClick.x, screen.y - lastPolygonClick.y) <= 8) {
      if (polygonPoints.length >= minimumVertices) finishPolygon();
      lastPolygonClick = null;
      render();
      return;
    }
    polygonPoints.push(world);
    lastPolygonClick = { x: screen.x, y: screen.y, time: now };
    render();
    return;
  }
  if (activeTool === "terrain" && byId("paint-erase").checked) {
    const layer = currentLayer();
    if (layer.locked) { announce(`A camada "${layer.name}" está bloqueada.`); return; }
    const eraseSeed = crypto.getRandomValues(new Uint32Array(1))[0];
    interaction = { mode: "eraseBrush", brushOnly: true, layerId: layer.id, eraseSeed,
      before: clone(project), previous: world, terrainErasePoints: [world] };
    render();
    return;
  }
  if (activeTool === "light") {
    const layer = compatibleLayer("light");
    if (!layer || layer.locked) { announce("Desbloqueie a camada de iluminação."); return; }
    const before = clone(project);
    const enabledLighting = !project.lighting.enabled;
    project.lighting.enabled = true;
    byId("lighting-enabled").checked = true;
    const radius = 230;
    const light = newObject("light", layer, {
      x: world.x - 10, y: world.y - 10, w: 20, h: 20,
      color: "#ffc26c", radius, intensity: 0.85, enabled: true, blocksLight: false
    });
    addObject(project, light, layer.id);
    selectedIds = [light.id];
    pushHistory(before, enabledLighting
      ? "Fonte de luz criada; modo de iluminação ativado"
      : "Fonte de luz criada");
    updateSelection();
    return;
  }
  if (activeTool === "select") {
    if (handleWallEndpointPointerDown(screen, world)) return;
    const bezierHandle = selectedBezierHandleAt(screen);
    if (bezierHandle) {
      const object = project.objects.find(item => item.id === bezierHandle.id);
      const isWallEndpoint = object?.type === "wall" && bezierHandle.handle === "anchor" &&
        !object.wallClosed && [0, object.points.length - 1].includes(bezierHandle.index);
      if (isWallEndpoint && !canEditWallObjects(connectedWallMovementIds(project, [object.id]))) {
        announce("Desbloqueie e exiba todas as paredes e aberturas relacionadas antes de mover este nó.");
        return;
      }
      interaction = isWallEndpoint
        ? {
          mode: "moveWallEndpoint", wallId: object.id, index: bezierHandle.index,
          start: world, before: clone(project), moved: false
        }
        : { mode: "editBezier", ...bezierHandle, before: clone(project) };
      return;
    }
    const lightHandle = selectedLightRadiusHandle(screen);
    if (lightHandle) {
      const center = { x: lightHandle.x + lightHandle.w / 2, y: lightHandle.y + lightHandle.h / 2 };
      interaction = {
        mode: "resizeLight", id: lightHandle.id, before: clone(project),
        startRadius: lightHandle.radius ?? 220,
        startDistance: Math.hypot(world.x - center.x, world.y - center.y)
      };
      return;
    }
    if (isSelectedRotateHandle(screen)) {
      const object = project.objects.find(item => item.id === selectedIds[0]);
      const center = { x: object.x + object.w / 2, y: object.y + object.h / 2 };
      interaction = {
        mode: "rotate", id: object.id, before: clone(project), rotation: object.rotation,
        startAngle: Math.atan2(screenToWorld(screen, camera).y - center.y, screenToWorld(screen, camera).x - center.x)
      };
      return;
    }
    if (isSelectedResizeHandle(screen)) {
      const object = project.objects.find(item => item.id === selectedIds[0]);
      interaction = { mode: "resize", id: object.id, before: clone(project), shift: event.shiftKey, aspect: Math.abs(object.w / object.h) || 1 };
      return;
    }
    const hit = topObjectAt(world);
    if (hit) {
      if (event.shiftKey) selectedIds = selectedIds.includes(hit.id) ? selectedIds.filter(id => id !== hit.id) : [...selectedIds, hit.id];
      else if (!selectedIds.includes(hit.id)) selectedIds = [hit.id];
        if ((hit.type === "door" || hit.type === "window") && !event.shiftKey) {
          selectedIds = [hit.id];
          interaction = { mode: "toggle-or-move", id: hit.id, ids: [hit.id], start: world, previous: world, before: clone(project) };
          updateSelection();
          return;
        }
        const locked = hit.locked || project.layers.find(layer => layer.id === hit.layerId)?.locked;
      if (!locked && selectedIds.includes(hit.id)) {
        const ids = connectedWallMovementIds(project, selectedIds);
        if (!canEditWallObjects(ids)) {
          announce("Desbloqueie e exiba todas as paredes e aberturas relacionadas antes de mover este grupo.");
          updateSelection();
          return;
        }
        interaction = { mode: "move", ids, start: world, previous: world, before: clone(project) };
      }
      updateSelection();
      return;
    }
    if (!event.shiftKey) selectedIds = [];
    interaction = { mode: "marquee", start: world, current: world, before: clone(project), append: event.shiftKey };
    updateSelection();
    return;
  }
  if (activeTool === "erase") {
    const hit = topObjectAt(world);
    if (hit) {
      if (hit.locked || project.layers.find(layer => layer.id === hit.layerId)?.locked) {
        announce("Desbloqueie o objeto ou sua camada antes de removê-lo.");
        return;
      }
      interaction = { mode: "eraseObjectPending", id: hit.id, start: world, before: clone(project) };
      return;
    }
    interaction = { mode: "eraseBrush", before: clone(project), previous: world, brushShape: eraserSettings.shape,
      layerId: currentLayer().id, eraseSeed: crypto.getRandomValues(new Uint32Array(1))[0],
      terrainErasePoints: [world] };
    erasePaintAt(world);
    render();
    return;
  }
  beginStroke(world);
}

function handlePointerMove(event) {
  const screen = pointerPosition(event);
  const rawWorld = screenToWorld(screen, camera);
  currentPointer = screen;
  pointerInsideCanvas = true;
  currentPointerAlt = event.altKey;
  updateWallEndpointHover(screen);
  byId("cursor-coordinates").textContent = `x ${Math.round(rawWorld.x)} · y ${Math.round(rawWorld.y)}`;
  if (interaction?.mode === "pan") {
    camera.x = interaction.camera.x + screen.x - interaction.start.x;
    camera.y = interaction.camera.y + screen.y - interaction.start.y;
    scheduleRender();
    return;
  }
  const coalesced = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
  const samples = (activeTool === "draw" || activeTool === "terrain" || activeTool === "erase" ||
    interaction?.mode === "objectDistribution" ||
    pathDrawingActive() && pathCreationMode === "brush") && coalesced.length
    ? coalesced : [event];
  for (const sample of samples) {
    const sampleScreen = pointerPosition(sample);
    const sampleWorld = screenToWorld(sampleScreen, camera);
    const point = ["rotate", "editBezier", "resizeLight", "moveWallEndpoint"].includes(interaction?.mode)
      ? sampleWorld : snapIfNeeded(sampleWorld, sample);
    if (interaction?.mode === "marquee") interaction.current = point;
    else addPointToInteraction(point);
  }
  scheduleRender();
}

async function handlePointerUp() {
  if (!interaction) return;
  const current = interaction;
  interaction = null;
  if (current.mode === "objectDistribution") {
    prepareObjectDistribution(current);
    return;
  }
  if (current.mode === "pan") {
    releasePanSnapshot(current.panSnapshot);
    if (activeTool === "pan") canvas.style.cursor = "grab";
    if (current.panSnapshot) scheduleRender();
    return;
  }
  if (current.mode === "moveWallEndpoint") {
    if (current.moved) pushHistory(current.before, "Extremidade de parede ajustada");
    updateSelection();
    return;
  }
  if (current.mode === "move" || current.mode === "resize" || current.mode === "resizeLight" ||
      current.mode === "rotate" || current.mode === "editBezier") {
    if (current.mode === "move") {
      let snapped = false;
      for (const id of current.ids) {
        const object = project.objects.find(item => item.id === id);
        const original = current.before.objects.find(item => item.id === id);
        const attachedWallMoved = original?.wallConnection &&
          current.ids.includes(original.wallConnection.wallId);
        if (object && !attachedWallMoved && snapOpeningToWall(object)) snapped = true;
      }
      if (snapped) announce("Porta ou janela encaixada na parede.");
    }
    if (current.mode === "resize") {
      const resizedPath = project.objects.find(object => object.id === current.id);
      if (resizedPath?.type === "path" && resizedPath.creationMode === "freehand" && resizedPath.pathRaster) {
        pathRasterizationInProgress = true;
        try {
          await rasterizePathObject(resizedPath);
        } catch (error) {
          project = current.before;
          invalidateRenderScene(project);
          render();
          showError(error);
          return;
        } finally {
          pathRasterizationInProgress = false;
        }
      }
    }
    const label = current.mode === "move" ? "Objetos movidos" :
      current.mode === "resizeLight" ? "Alcance da luz ajustado" :
      current.mode === "rotate" ? "Objeto rotacionado" :
        current.mode === "editBezier" ? "Curva Bézier ajustada" : "Objeto redimensionado";
    pushHistory(current.before, label);
    updateSelection();
    return;
  }
  if (current.mode === "toggle-or-move") {
    const object = project.objects.find(item => item.id === current.id);
    if (object) {
      object.open = !object.open;
      pushHistory(current.before, object.open ? "Abertura aberta" : "Abertura fechada");
      updateSelection();
    }
    return;
  }
  if (current.mode === "marquee") {
    const bounds = {
      left: Math.min(current.start.x, current.current.x), right: Math.max(current.start.x, current.current.x),
      top: Math.min(current.start.y, current.current.y), bottom: Math.max(current.start.y, current.current.y)
    };
    const enclosed = filterSelectableObjects(project.objects, selectionFilter, project, activeFloorId).filter(object => {
      const box = objectBounds(object);
      if (project.grid.selectionMode === "contained") {
        return box.x >= bounds.left && box.y >= bounds.top && box.x + box.w <= bounds.right && box.y + box.h <= bounds.bottom;
      }
      return objectIntersectsRectangle(object, bounds);
    }).map(object => object.id);
    selectedIds = current.append ? [...new Set([...selectedIds, ...enclosed])] : enclosed;
    updateSelection();
    return;
  }
  if (current.mode === "eraseBrush") {
    const points = current.terrainErasePoints ?? [];
    if (points.length) {
      const layerId = current.layerId ?? currentLayer().id;
      const size = current.brushOnly ? paintSettings.size : eraserSettings.size;
      const eraserStroke = terrainEraseStroke(points, layerId, size,
        current.brushOnly ? paintSettings.opacity : 1,
        current.brushOnly ? paintSettings.softness : 0,
        current.brushOnly ? paintSettings.roughness : 0,
        current.eraseSeed ?? 1, current.brushOnly ? "circle" : current.brushShape);
      if (eraserStroke) {
        terrainOperationInProgress = true;
        try {
          await rasterizeTerrainOperation(project, layerId, [eraserStroke], {
            assets, erase: true, drawStroke: drawTerrainStrokeToContext
          });
        } catch (error) {
          project = current.before;
          invalidateRenderScene(project);
          invalidateTerrainTiles(project.id);
          render();
          throw error;
        } finally {
          terrainOperationInProgress = false;
        }
      }
    }
    pushHistory(current.before, current.brushOnly ? "Terreno apagado" : "Traços e terreno apagados");
    updateSelection();
    return;
  }
  if (current.mode === "eraseObjectPending") {
    const object = project.objects.find(item => item.id === current.id);
    if (!object || object.locked || project.layers.find(layer => layer.id === object.layerId)?.locked) return;
    removeWallRelationships(project, [object.id]);
    detachTerrainAnchorsFromObjects(project, [object.id]);
    project.objects = project.objects.filter(item => item.id !== object.id);
    selectedIds = selectedIds.filter(id => id !== object.id);
    pushHistory(current.before, "Objeto removido");
    updateSelection();
    return;
  }
  if (current.mode === "pathBrush") {
    const distinct = current.points.filter((point, index) =>
      index === 0 || Math.hypot(point.x - current.points[index - 1].x,
        point.y - current.points[index - 1].y) > 1e-4);
    if (distinct.length === 1) distinct.push({ x: distinct[0].x + 0.001, y: distinct[0].y + 0.001 });
    const path = pathObjectFromAnchors(distinct, current.kind);
    pathRasterizationInProgress = true;
    try {
      await rasterizePathObject(path);
      addObject(project, newObject("path", current.layer, path), current.layer.id);
    } catch (error) {
      project = current.before;
      invalidateRenderScene(project);
      render();
      showError(error);
      return;
    } finally {
      pathRasterizationInProgress = false;
    }
    selectedIds = [path.id];
    pushHistory(current.before, current.kind === "river" ? "Rio livre criado" : "Estrada livre criada");
    updateSelection();
    return;
  }
  const { type, object, preview, before, points } = current;
  if (type === "terrain") {
    if (points.length === 1) points.push({ x: points[0].x + 0.001, y: points[0].y + 0.001 });
    Object.assign(object, preview, { id: object.id });
    terrainOperationInProgress = true;
    try {
      await waitForTerrainAssets([object], assets);
      await rasterizeTerrainOperation(project, object.layerId, [object], {
        assets, drawStroke: drawTerrainStrokeToContext
      });
    } finally {
      terrainOperationInProgress = false;
    }
    selectedIds = [];
    pushHistory(before, "Terreno pintado");
    updateSelection();
    return;
  }
  if (type === "draw") {
    if (points.length === 1) points.push({ x: points[0].x + 0.001, y: points[0].y + 0.001 });
    Object.assign(object, preview, { id: object.id });
    addObject(project, object, object.layerId);
    selectedIds = [object.id];
    pushHistory(before, type === "draw" ? "Traço criado" : "Terreno pintado");
    updateSelection();
    return;
  }
  if (["line", "wall", "door", "window"].includes(type)) {
    if (!current.moved || Math.hypot(preview.w, preview.h) < 3) return;
    Object.assign(object, preview, { id: object.id, layerId: object.layerId });
    if (type === "wall") object.wallTopology = createWallTopology(object);
    const snapped = snapOpeningToWall(object);
    addObject(project, object, object.layerId);
    selectedIds = [object.id];
    pushHistory(before, `${({ wall: "Parede", door: "Porta", window: "Janela", line: "Linha" })[type]} criada`);
    if (snapped) announce("Abertura encaixada na parede.");
    updateSelection();
  }
}

function cancelPointerInteraction() {
  if (interaction?.before) project = interaction.before;
  releasePanSnapshot(interaction?.panSnapshot);
  interaction = null;
  if (wallEndpointEdit) {
    wallEndpointEdit = null;
    wallEndpointHover = null;
  }
  scheduleRender();
}

function handleWheel(event) {
  event.preventDefault();
  const screen = pointerPosition(event);
  camera = zoomAt(camera, screen, event.deltaY < 0 ? 1.12 : 1 / 1.12);
  render();
}

function syncDocumentInputs() {
  byId("project-name").value = project.name;
  byId("map-width").value = String(project.width);
  byId("map-height").value = String(project.height);
  byId("background-color").value = project.background.color;
  byId("background-texture").value = project.background.texture ?? "";
  byId("grid-visible").checked = project.grid.visible;
  byId("grid-size").value = String(project.grid.size);
  byId("grid-shape").value = project.grid.shape;
  byId("grid-snap").checked = project.grid.snap;
  byId("grid-align").checked = project.grid.align;
  byId("grid-color").value = project.grid.color;
  byId("grid-opacity").value = String(project.grid.opacity);
  byId("grid-distance").value = String(project.grid.distance);
  byId("ambient-light").value = String(project.lighting.ambient);
  byId("lighting-enabled").checked = project.lighting.enabled;
  const dayNight = project.lighting.dayNight;
  byId("daynight-enabled").checked = dayNight.enabled;
  byId("daynight-period").value = dayNight.period;
  byId("daynight-intensity").value = String(dayNight.intensity);
  byId("daynight-transition").value = String(dayNight.transition);
  byId("daynight-color").value = dayNight.color;
  byId("daynight-night-intensity").value = String(dayNight.nightIntensity);
  byId("daynight-angle").value = String(dayNight.angle);
  byId("daynight-softness").value = String(dayNight.softness);
  byId("daynight-shadow-length").value = String(dayNight.shadowLength);
  renderLayers();
  updateToolSettings();
  renderProperties(selectedIds.map(id => project.objects.find(item => item.id === id)).filter(Boolean));
  render();
}

function saveSnapshot() {
  const before = clone(project);
  const width = Number(byId("map-width").value);
  const height = Number(byId("map-height").value);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 100 || height < 100 ||
      width > MAX_MAP_DIMENSION || height > MAX_MAP_DIMENSION) {
    announce(`As dimensões devem estar entre 100 e ${MAX_MAP_DIMENSION.toLocaleString("pt-BR")} pixels por lado.`);
    syncDocumentInputs();
    return;
  }
  project.width = width;
  project.height = height;
  pushHistory(before, "Dimensões do mapa ajustadas");
  fitMap();
}

async function refreshProjectList() {
  const select = byId("saved-projects");
  const current = select.value;
  const projects = await listProjectSummaries(database);
  homeProjectSummaries = projects;
  select.replaceChildren(new Option("Projetos locais…", ""));
  for (const item of projects) select.add(new Option(item.name, item.id));
  if (projects.some(item => item.id === current)) select.value = current;
  const lastProjectId = localStorage.getItem("atlas-last-project");
  const lastProject = projects.find(item => item.id === lastProjectId);
  const resumeButton = byId("resume-last-project");
  resumeButton.hidden = !lastProject;
  resumeButton.classList.toggle("hidden", !lastProject);
  if (lastProject) {
    resumeButton.dataset.projectId = lastProject.id;
    resumeButton.textContent = `Retomar edição: ${lastProject.name}`;
  }
  renderHomeProjectList();
}

function renderHomeProjectList() {
  const list = byId("home-project-list");
  if (!list) return;
  list.replaceChildren();
  const queryText = byId("home-project-search").value.trim().toLocaleLowerCase("pt-BR");
  const sort = byId("home-project-sort").value;
  const filtered = homeProjectSummaries.filter(item =>
    String(item.name ?? "").toLocaleLowerCase("pt-BR").includes(queryText));
  filtered.sort((a, b) => {
    if (sort === "name-asc") return String(a.name ?? "").localeCompare(String(b.name ?? ""), "pt-BR");
    if (sort === "name-desc") return String(b.name ?? "").localeCompare(String(a.name ?? ""), "pt-BR");
    const byDate = String(a.updatedAt ?? "").localeCompare(String(b.updatedAt ?? ""));
    return sort === "updated-asc" ? byDate : -byDate;
  });
  byId("home-project-status").textContent = filtered.length
    ? `${filtered.length} mapa(s) encontrado(s).`
    : homeProjectSummaries.length ? "Nenhum mapa corresponde à busca." : "Ainda não há mapas salvos neste dispositivo.";
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "home-empty";
    empty.textContent = homeProjectSummaries.length ? "Tente outra busca ou importe um projeto." : "Crie seu primeiro mapa ou importe um projeto existente.";
    list.append(empty);
    return;
  }
  for (const summary of filtered) {
    const card = document.createElement("article");
    card.className = "home-project-card";
    const title = document.createElement("h3");
    title.textContent = summary.name;
    const metadata = document.createElement("p");
    const updated = summary.updatedAt ? new Date(summary.updatedAt).toLocaleString("pt-BR") : "Data indisponível";
    metadata.textContent = `${summary.width} × ${summary.height} px · Atualizado ${updated}`;
    const actions = document.createElement("div");
    const open = document.createElement("button");
    open.className = "button primary";
    open.type = "button";
    open.textContent = "Abrir";
    open.addEventListener("click", () => void openProjectById(summary.id));
    const remove = document.createElement("button");
    remove.className = "button quiet danger-text";
    remove.type = "button";
    remove.textContent = "Excluir";
    remove.addEventListener("click", () => void deleteProjectFromHome(summary));
    actions.append(open, remove);
    card.append(title, metadata, actions);
    list.append(card);
  }
}

function chooseLeaveDecision() {
  if (!projectDirty) return Promise.resolve("save");
  byId("unsaved-project-name").textContent = `O mapa "${project.name}" tem alterações que ainda não foram salvas.`;
  byId("unsaved-dialog").showModal();
  return new Promise(resolve => { pendingLeaveDecision = resolve; });
}

function settleLeaveDecision(choice) {
  byId("unsaved-dialog").close();
  pendingLeaveDecision?.(choice);
  pendingLeaveDecision = null;
}

async function resolvePendingChanges() {
  cancelPrefabPlacement();
  const choice = await chooseLeaveDecision();
  if (choice === "cancel") return false;
  if (activeAssetImport) {
    activeAssetImport.cancelRequested = true;
    byId("cancel-asset-import").disabled = true;
    await activeAssetImportCompletion;
  }
  if (!projectDirty) {
    try {
      await pendingSavePromise;
      return true;
    } catch (error) {
      showError(error);
      return false;
    }
  }
  window.clearTimeout(saveTimer);
  ++saveGeneration;
  try {
    await pendingSavePromise;
    if (choice === "save") {
      const snapshot = clone(project);
      snapshot.updatedAt = new Date().toISOString();
      await saveProjectSnapshot(snapshot);
      lastSavedProject = clone(snapshot);
      projectDirty = false;
      localStorage.setItem("atlas-last-project", snapshot.id);
      byId("save-status").className = "save-status";
      byId("save-status").innerHTML = "<span></span> Salvo neste dispositivo";
      await refreshProjectList();
    } else if (lastSavedProject) {
      const snapshot = clone(lastSavedProject);
      await saveProjectSnapshot(snapshot);
      project = clone(snapshot);
      lastSavedProject = clone(snapshot);
      projectDirty = false;
      byId("save-status").className = "save-status";
      byId("save-status").innerHTML = "<span></span> Alterações descartadas";
    } else {
      await deleteProject(database, project.id);
      projectDirty = false;
      byId("save-status").className = "save-status";
      byId("save-status").innerHTML = "<span></span> Alterações descartadas";
    }
    return true;
  } catch (error) {
    showError(error);
    return false;
  }
}

function resetTransientEditorState() {
  cancelScheduledRender();
  selectedIds = [];
  clipboardObjects = [];
  interaction = null;
  wallEndpointEdit = null;
  wallEndpointHover = null;
  pendingDistribution = null;
  pendingPrefabPlacement = null;
  canvas.style.cursor = "default";
  polygonPoints = [];
  pathPoints = [];
  lastPathClick = null;
  selectedTokenAssetId = "";
  distributionAssetIds = new Set();
  distributionProbabilities = {};
  distributionSettings.layerId = "";
  activeTextureAssetId = "";
  textEditState = null;
  clearHistory();
  clearRendererCache();
  updatePrefabActionState();
}

async function enterEditor() {
  byId("project-home").hidden = true;
  byId("editor-shell").hidden = false;
  resetTransientEditorState();
  reportMissingProjectNoisePatterns(project);
  activeTool = "select";
  activeFloorId = resolveVisibleFloor(project.floors ?? [])?.id ?? null;
  activeLayerId = project.layers.find(layer =>
    layer.type === "drawing" && layer.floorId === activeFloorId)?.id ??
    project.layers.find(layer => layer.floorId === null)?.id ??
    project.layers[0].id;
  initializeCanvasRenderer();
  await initializeExperimentalRenderer();
  if (!brushPresetInitialized) {
    setBrushPreset(paintSettings.preset);
    brushPresetInitialized = true;
  }
  const layerNotice = reconcileActiveToolLayer();
  syncDocumentInputs();
  renderFloors();
  renderLayers();
  renderAssets();
  resizeCanvas();
  fitMap();
  if (layerNotice) announce(layerNotice);
}

async function returnToHome() {
  if (!(await resolvePendingChanges())) return;
  if (activeRenderer !== canvasRenderer) {
    const rendererToRelease = activeRenderer;
    activeRenderer = canvasRenderer;
    canvas.style.opacity = "";
    byId("renderer-notice").hidden = true;
    byId("renderer-status").textContent = "Canvas 2D";
    try { await rendererToRelease.destroy(); }
    catch (error) { announce(`Canvas 2D continua ativo, mas houve falha ao liberar o backend experimental: ${messageForError(error)}`); }
  }
  clearRendererCache();
  resetTransientEditorState();
  project = createProject();
  project.assets = assets;
  lastSavedProject = null;
  projectDirty = false;
  byId("editor-shell").hidden = true;
  byId("project-home").hidden = false;
  await refreshProjectList();
}

async function createProjectFromHome(event) {
  event.preventDefault();
  const name = byId("create-map-name").value.trim().slice(0, 80);
  const width = Number(byId("create-map-width").value);
  const height = Number(byId("create-map-height").value);
  if (!name || !Number.isInteger(width) || !Number.isInteger(height) ||
      width < 100 || height < 100 || width > MAX_MAP_DIMENSION || height > MAX_MAP_DIMENSION) {
    byId("home-project-status").textContent = `Informe um nome e dimensões inteiras entre 100 e ${MAX_MAP_DIMENSION.toLocaleString("pt-BR")} px.`;
    return;
  }
  try {
    project = createProject(name);
    project.width = width;
    project.height = height;
    project.assets = assets;
    project.updatedAt = new Date().toISOString();
    await saveProject(database, project);
    lastSavedProject = clone(project);
    projectDirty = false;
    localStorage.setItem("atlas-last-project", project.id);
    await refreshProjectList();
    await enterEditor();
    announce(`Mapa "${project.name}" criado.`);
  } catch (error) {
    byId("home-project-status").textContent = `Não foi possível criar o mapa: ${messageForError(error)}`;
  }
}

async function openProjectById(id) {
  if (byId("editor-shell").hidden === false && !(await resolvePendingChanges())) return;
  try {
    const stored = await loadProject(database, id);
    if (!stored) throw new Error("O projeto selecionado não foi encontrado no armazenamento local.");
    const originalFormatVersion = stored.formatVersion;
    const migration = textLayerMigrationInfo(stored);
    const openedProject = validateProject(stored, { clone: false });
    const wasLegacyFormat = originalFormatVersion !== openedProject.formatVersion;
    const mergedAssets = new Map(assets.map(asset => [asset.id, asset]));
    for (const asset of openedProject.assets) mergedAssets.set(asset.id, asset);
    openedProject.assets = [...mergedAssets.values()];
    const migratedTerrainCount = await migrateTerrainIfNeeded(openedProject);
    project = openedProject;
    lastSavedProject = clone(project);
    projectDirty = false;
    localStorage.setItem("atlas-last-project", project.id);
    assets = project.assets;
    await enterEditor();
    announce(`Projeto "${project.name}" aberto.`);
    announceTextLayerMigration(migration.movedCount);
    if (migration.required || wasLegacyFormat || migratedTerrainCount) scheduleAutosave();
    if (migratedTerrainCount) {
      announce(`${migratedTerrainCount} pincelada(s) antiga(s) de terreno foram migradas para tiles raster persistentes.`);
    }
  } catch (error) {
    byId("home-project-status").textContent = `Não foi possível abrir o mapa: ${messageForError(error)}`;
    if (!byId("editor-shell").hidden) showError(error);
  }
}

async function deleteProjectFromHome(summary) {
  if (!window.confirm(`Excluir "${summary.name}" deste dispositivo? Esta ação não pode ser desfeita.`)) return;
  try {
    await pendingSavePromise;
    await deleteProject(database, summary.id);
    if (localStorage.getItem("atlas-last-project") === summary.id) localStorage.removeItem("atlas-last-project");
    await refreshProjectList();
    announce(`Mapa "${summary.name}" excluído.`);
  } catch (error) {
    byId("home-project-status").textContent = `Não foi possível excluir o mapa: ${messageForError(error)}`;
  }
}

async function saveManually() {
  try {
    window.clearTimeout(saveTimer);
    ++saveGeneration;
    const snapshot = clone(project);
    snapshot.updatedAt = new Date().toISOString();
    await saveProjectSnapshot(snapshot);
    lastSavedProject = clone(snapshot);
    projectDirty = false;
    localStorage.setItem("atlas-last-project", project.id);
    byId("save-status").className = "save-status";
    byId("save-status").innerHTML = "<span></span> Salvo neste dispositivo";
    await refreshProjectList();
    announce(`Projeto "${project.name}" salvo neste dispositivo.`);
  } catch (error) { showError(error); }
}

async function openSavedProject() {
  const id = byId("saved-projects").value;
  if (!id) { announce("Selecione primeiro um projeto salvo."); return; }
  await openProjectById(id);
}

function connectHomeControls() {
  byId("create-map-form").addEventListener("submit", event => void createProjectFromHome(event));
  byId("home-project-search").addEventListener("input", renderHomeProjectList);
  byId("home-project-sort").addEventListener("change", renderHomeProjectList);
  byId("resume-last-project").addEventListener("click", () =>
    void openProjectById(byId("resume-last-project").dataset.projectId));
  byId("refresh-home-projects").addEventListener("click", () => void refreshProjectList().catch(error => {
    byId("home-project-status").textContent = `Não foi possível atualizar a biblioteca: ${messageForError(error)}`;
  }));
  byId("home-import-button").addEventListener("click", () => byId("home-project-file").click());
  byId("home-project-file").addEventListener("change", async event => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try { await importProjectFile(file); }
    catch (error) { byId("home-project-status").textContent = `Importação recusada: ${messageForError(error)}`; }
  });
  byId("return-home").addEventListener("click", () => void returnToHome());
  byId("unsaved-save").addEventListener("click", () => settleLeaveDecision("save"));
  byId("unsaved-discard").addEventListener("click", () => settleLeaveDecision("discard"));
  byId("unsaved-cancel").addEventListener("click", () => settleLeaveDecision("cancel"));
  byId("unsaved-dialog").addEventListener("cancel", event => {
    event.preventDefault();
    settleLeaveDecision("cancel");
  });
}

async function newBlankProject() {
  if (!(await resolvePendingChanges())) return;
  const previous = project;
  project = createProject();
  activeTextureAssetId = "";
  project.name = "Mapa sem título";
  project.assets = assets;
  lastSavedProject = null;
  projectDirty = false;
  activeLayerId = project.layers.find(layer => layer.type === "drawing").id;
  const layerNotice = reconcileActiveToolLayer();
  selectedIds = [];
  clearHistory();
  clearRendererCache();
  syncDocumentInputs();
  fitMap();
  scheduleAutosave();
  refreshProjectList().catch(showError);
  if (previous.id !== project.id) announce("Novo mapa vazio criado.");
  if (layerNotice) announce(layerNotice);
}

function buildDemo() {
  const demo = createProject("A ruína da mata esquecida");
  const byType = type => demo.layers.find(layer => layer.type === type);
  demo.lighting.enabled = true;
  demo.lighting.ambient = 0.38;
  demo.grid.snap = false;
  const floor = newObject("background", byType("background"), {
    x: 0, y: 0, w: demo.width, h: demo.height, color: "#4d5c41", texture: "grass", opacity: 1
  });
  const room = newObject("polygon", byType("drawing"), {
    x: 220, y: 180, w: 920, h: 610, color: "#70695b", texture: "stone", opacity: 1, outline: true, outlineColor: "#b6ac92",
    points: [{ x: .04, y: .5 }, { x: .17, y: .13 }, { x: .50, y: .02 }, { x: .85, y: .17 }, { x: .97, y: .50 }, { x: .82, y: .86 }, { x: .49, y: .98 }, { x: .15, y: .82 }]
  });
  addObject(demo, floor, floor.layerId);
  addObject(demo, room, room.layerId);
  const wallSegments = [
    [260, 350, 650, 350], [750, 350, 1100, 350], [1100, 350, 1100, 610],
    [1100, 610, 760, 610], [650, 610, 300, 610], [300, 610, 260, 350],
    [470, 350, 470, 470], [470, 470, 650, 470]
  ];
  for (const [x1, y1, x2, y2] of wallSegments) {
    const segment = normalizedStroke("wall", { x: x1, y: y1 }, { x: x2, y: y2 }, "#c7b9a1", 10);
    addObject(demo, newObject("wall", byType("occlusion"), { ...segment, color: "#c7b9a1", thickness: 10, blocksLight: true }), byType("occlusion").id);
  }
  for (const [x1, y1, x2, y2] of [[650, 350, 750, 350], [650, 610, 760, 610]]) {
    const segment = normalizedStroke("door", { x: x1, y: y1 }, { x: x2, y: y2 }, "#d8a56c", 7);
    addObject(demo, newObject("door", byType("occlusion"), { ...segment, color: "#d8a56c", thickness: 7, open: false, blocksLight: true }), byType("occlusion").id);
  }
  for (const [x, y, color, radius] of [[455, 490, "#ffbd64", 225], [855, 475, "#9fcaff", 190]]) {
    addObject(demo, newObject("light", byType("lighting"), {
      x, y, w: 20, h: 20, color, radius, intensity: .86, enabled: true, blocksLight: false
    }), byType("lighting").id);
  }
  const grass = newObject("terrain", byType("drawing"), {
    x: 960, y: 690, w: 80, h: 45, texture: "grass", opacity: .9, brushSize: 38, strokeWidth: 38,
    points: [{ x: 0, y: .5 }, { x: .45, y: .1 }, { x: 1, y: 0 }]
  });
  addObject(demo, grass, grass.layerId);
  return demo;
}

async function loadDemo() {
  if (!(await resolvePendingChanges())) return;
  const demo = buildDemo();
  demo.assets = assets;
  await migrateTerrainIfNeeded(demo);
  project = demo;
  activeTextureAssetId = "";
  project.assets = assets;
  activeLayerId = project.layers.find(layer => layer.type === "drawing").id;
  selectedIds = [];
  clearHistory();
  assets = project.assets;
  lastSavedProject = null;
  projectDirty = false;
  const layerNotice = reconcileActiveToolLayer();
  clearRendererCache();
  syncDocumentInputs();
  fitMap();
  scheduleAutosave();
  announce("Mapa de demonstração carregado: experimente abrir e fechar as portas.");
  if (layerNotice) announce(layerNotice);
}

async function exportProjectFile() {
  const button = byId("export-project");
  button.disabled = true;
  announce("Preparando o arquivo editável do projeto.");
  try {
    const snapshot = { ...project, updatedAt: new Date().toISOString() };
    const data = await serializeProjectFile(snapshot);
    const url = URL.createObjectURL(data);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${project.name.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-|-$/g, "") || "mapa"}.atlas.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    announce("Projeto editável exportado como JSON.");
  } finally {
    button.disabled = false;
  }
}

async function importProjectFile(file) {
  const parsed = await parseProjectFile(file);
  const migration = textLayerMigrationInfo(parsed);
  const imported = validateProject(parsed, { clone: false });
  const migratedTerrainCount = await migrateTerrainIfNeeded(imported);
  const existing = await listProjectSummaries(database);
  if (existing.some(item => item.id === imported.id)) {
    imported.id = crypto.randomUUID();
    announce(`O identificador já existe neste dispositivo; a importação receberá um novo ID (${imported.id.slice(0, 8)}).`);
  }
  if (existing.some(item => item.name.toLocaleLowerCase("pt-BR") === imported.name.toLocaleLowerCase("pt-BR"))) {
    const requestedName = window.prompt(`Já existe um mapa chamado "${imported.name}". Informe outro nome para a importação:`, `${imported.name} (importado)`);
    if (!requestedName?.trim()) {
      announce("Importação cancelada; nenhum projeto foi alterado.");
      return;
    }
    const normalizedName = requestedName.trim().slice(0, 80);
    if (existing.some(item => item.name.toLocaleLowerCase("pt-BR") === normalizedName.toLocaleLowerCase("pt-BR"))) {
      throw new Error("Já existe um projeto com esse nome. Escolha um nome exclusivo e tente importar novamente.");
    }
    imported.name = normalizedName;
  }
  if (!byId("editor-shell").hidden && !(await resolvePendingChanges())) return;
  project = imported;
  mergeProjectAssets();
  activeTextureAssetId = "";
  activeFloorId = resolveVisibleFloor(project.floors ?? [])?.id ?? null;
  activeLayerId = project.layers.find(layer =>
    layer.type === "drawing" && layer.floorId === activeFloorId)?.id ??
    project.layers.find(layer => layer.floorId === null)?.id ??
    project.layers[0].id;
  assets = project.assets;
  const layerNotice = reconcileActiveToolLayer();
  setRenderInvalidator(render);
  selectedIds = [];
  clearHistory();
  clearRendererCache();
  await saveProject(database, project);
  lastSavedProject = clone(project);
  projectDirty = false;
  localStorage.setItem("atlas-last-project", project.id);
  await refreshProjectList();
  if (byId("editor-shell").hidden) await enterEditor();
  else {
    syncDocumentInputs();
    renderFloors();
    renderLayers();
    fitMap();
  }
  announce(`Projeto "${project.name}" importado e salvo neste dispositivo.`);
  if (layerNotice) announce(layerNotice);
  announceTextLayerMigration(migration.movedCount);
  if (migratedTerrainCount) {
    announce(`${migratedTerrainCount} pincelada(s) antiga(s) de terreno foram migradas para tiles raster persistentes.`);
  }
}

function updatePngExportEstimate() {
  const scale = Number(byId("png-resolution").value);
  const estimate = estimatePngExportWorkingSet(project, assets, {
    resolutionScale: scale, tileSize: Number(byId("png-tile-size").value)
  });
  const { outputWidth: width, outputHeight: height, outputPixels: pixels } = estimate;
  byId("png-export-dimensions").textContent =
    `Saída: ${width.toLocaleString("pt-BR")} × ${height.toLocaleString("pt-BR")} px · ${(pixels / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} megapixels.`;
  const estimatedMiB = estimate.estimatedPeakBytes / 1024 / 1024;
  byId("png-export-warning").textContent = estimate.estimatedPeakBytes > estimate.limitBytes
    ? `Estimativa conservadora de pico: ${estimatedMiB.toLocaleString("pt-BR", { maximumFractionDigits: 0 })} MiB, acima do limite operacional. Reduza a resolução ou as dimensões; esta estimativa não mede a memória total disponível.`
    : estimatedMiB > 384
      ? `Estimativa conservadora de pico: ${estimatedMiB.toLocaleString("pt-BR", { maximumFractionDigits: 0 })} MiB; o arquivo final ainda pode exceder a capacidade real do navegador. Reduzir a resolução é mais seguro.`
      : `Estimativa conservadora de pico: ${estimatedMiB.toLocaleString("pt-BR", { maximumFractionDigits: 0 })} MiB, incluindo saída, banda, assets decodificados e caches. Não é uma medição da memória total disponível.`
  byId("png-export-warning").textContent +=
    " A exportação rasteriza o documento, independente da câmera; imagens não ganham detalhes além da origem.";
}

function openPngExportDialog() {
  byId("png-include-grid").checked = project.grid.visible;
  const scale = Number(byId("png-resolution").value);
  byId("png-profile").value = scale === 1 ? "digital" : scale === 2 ? "detail" :
    scale === 4 ? "print" : "custom";
  updatePngExportEstimate();
  byId("png-export-progress").value = 0;
  byId("png-export-status").textContent = "";
  byId("png-export-dialog").showModal();
}

function openPngPrintPreview(printWindow, blob, filename, width, height) {
  const url = URL.createObjectURL(blob);
  const printDocument = printWindow.document;
  const style = printDocument.createElement("style");
  style.textContent = `
    body{margin:20px;background:#20272f;color:#e5e8ea;font:14px sans-serif}
    .toolbar{display:flex;align-items:center;gap:12px;margin-bottom:16px}
    .toolbar button,.toolbar a{padding:8px 12px}
    img{display:block;max-width:100%;height:auto;margin:auto;background:#fff}
    @page{margin:8mm}
    @media print{body{margin:0;background:#fff}.toolbar{display:none!important}img{max-width:100%;max-height:calc(100vh - 16mm);object-fit:contain}}
  `;
  const toolbar = printDocument.createElement("div");
  toolbar.className = "toolbar";
  const status = printDocument.createElement("span");
  status.textContent = `${width.toLocaleString("pt-BR")} × ${height.toLocaleString("pt-BR")} px`;
  const printButton = printDocument.createElement("button");
  printButton.type = "button";
  printButton.textContent = "Imprimir";
  printButton.disabled = true;
  printButton.addEventListener("click", () => printWindow.print());
  const download = printDocument.createElement("a");
  download.href = url;
  download.download = filename;
  download.textContent = "Baixar PNG";
  toolbar.append(status, printButton, download);
  const image = printDocument.createElement("img");
  image.alt = `Mapa ${width} × ${height} pixels`;
  image.src = url;
  printDocument.head.replaceChildren(style);
  printDocument.title = `Imprimir ${filename}`;
  printDocument.body.replaceChildren(toolbar, image);
  printWindow.addEventListener("pagehide", () => URL.revokeObjectURL(url), { once: true });
  return image.decode().then(() => {
    printButton.disabled = false;
    return url;
  });
}

async function exportPng(mode = "download") {
  if (pngExportController) return;
  byId("png-export-progress").value = 0;
  const scale = Number(byId("png-resolution").value);
  const tileSize = Number(byId("png-tile-size").value);
  let estimate;
  try {
    estimate = estimatePngExportWorkingSet(project, assets, {
      resolutionScale: scale, tileSize
    });
  } catch (error) {
    byId("png-export-status").textContent = `Falha ao preparar a exportação: ${messageForError(error)}`;
    showError(error);
    return;
  }
  const { outputWidth, outputHeight } = estimate;
  if (estimate.estimatedPeakBytes > estimate.limitBytes) {
    byId("png-export-status").textContent =
      "Exportação não iniciada: reduza a resolução ou as dimensões do mapa para ficar abaixo do limite estimado.";
    return;
  }
  if (estimate.estimatedPeakBytes > 384 * 1024 * 1024 && !window.confirm(
    `A estimativa conservadora de pico é ${(estimate.estimatedPeakBytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} MiB. O uso real varia por navegador e esta estimativa não garante memória disponível. Continuar?`
  )) {
    byId("png-export-status").textContent = "Exportação não iniciada.";
    return;
  }
  const printWindow = mode === "print" ? window.open("", "_blank") : null;
  if (mode === "print" && !printWindow) {
    byId("png-export-progress").value = 0;
    byId("png-export-status").textContent =
      "A prévia não foi aberta porque o navegador bloqueou a nova janela. Permita pop-ups para este aplicativo e tente novamente.";
    return;
  }
  if (printWindow) {
    printWindow.document.body.textContent = "Preparando a prévia de impressão…";
  }
  const controller = new AbortController();
  pngExportController = controller;
  byId("export-png").disabled = true;
  byId("png-export-start").disabled = true;
  byId("png-export-print").disabled = true;
  byId("png-export-status").textContent = "Preparando a exportação…";
  announce("Renderizando PNG na resolução selecionada.");
  let printPreviewReady = false;
  try {
    const blob = await activeRenderer.exportMap({ project, assets, options: {
      includeGrid: byId("png-include-grid").checked,
      includeLighting: project.lighting.enabled,
      floorId: activeFloorId,
      resolutionScale: scale,
      tileSize,
      signal: controller.signal,
      onStage: stage => {
        byId("png-export-status").textContent = `${stage}…`;
      },
      onProgress: (completed, total) => {
        const progress = total ? completed / total * 100 : 100;
        byId("png-export-progress").value = progress;
        byId("png-export-status").textContent = `Rasterizando e comprimindo: ${Math.floor(progress)}% (${completed}/${total} bandas).`;
      }
    } });
    const inspection = await inspectPngBlob(blob);
    if (!inspection.valid || inspection.width !== outputWidth || inspection.height !== outputHeight) {
      throw new Error(`O PNG gerado não passou na validação de dimensões/estrutura (${inspection.reason ?? `${inspection.width} × ${inspection.height}`}).`);
    }
    if (mode === "print") {
      const filename =
        `${project.name.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-|-$/g, "") || "mapa"}.png`;
      await openPngPrintPreview(printWindow, blob, filename, outputWidth, outputHeight);
      printPreviewReady = true;
      byId("png-export-status").textContent =
        `PNG validado e aberto na prévia de impressão: ${outputWidth.toLocaleString("pt-BR")} × ${outputHeight.toLocaleString("pt-BR")} px.`;
      announce("Prévia de impressão do mapa pronta.");
    } else {
      const destination = byId("png-destination").value;
      if (destination === "package") {
        byId("png-export-progress").value = 95;
        byId("png-export-status").textContent = "Montando pacote portátil Atlas…";
      }
      const prepared = await prepareLocalExport(destination, {
        pngBlob: blob,
        project,
        resolutionScale: scale,
        includeGrid: byId("png-include-grid").checked,
        signal: controller.signal
      });
      const url = URL.createObjectURL(prepared.blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = prepared.filename;
        link.click();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      byId("png-export-progress").value = 100;
      const formatLabel = `${prepared.label} validado`;
      byId("png-export-status").textContent =
        `${formatLabel} ${outputWidth.toLocaleString("pt-BR")} × ${outputHeight.toLocaleString("pt-BR")} px; download solicitado (${(prepared.blob.size / 1024 / 1024).toFixed(1)} MB).`;
      announce(`Download de ${prepared.label} validado solicitado: ${outputWidth.toLocaleString("pt-BR")} × ${outputHeight.toLocaleString("pt-BR")} pixels (${(prepared.blob.size / 1024 / 1024).toFixed(1)} MB).`);
    }
    byId("png-export-progress").value = 100;
  } catch (error) {
    if (printWindow && !printPreviewReady) printWindow.close();
    if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
      byId("png-export-status").textContent = "Exportação cancelada; recursos temporários liberados.";
      announce("Exportação PNG cancelada.");
    } else {
      byId("png-export-status").textContent = `Falha na exportação: ${messageForError(error)}`;
      showError(error);
    }
  } finally {
    pngExportController = null;
    byId("export-png").disabled = false;
    byId("png-export-start").disabled = false;
    byId("png-export-print").disabled = false;
    byId("png-export-cancel").textContent = "Fechar";
  }
}

function updateAssetImportProgress(state, status = "Preparando") {
  const panel = byId("asset-import-progress");
  panel.hidden = false;
  const current = state.currentFile ? ` · ${state.currentFile}` : "";
  byId("asset-import-progress-label").textContent =
    `${status}: ${state.completed}/${state.total} concluídos, ${state.skipped} ignorados, ${state.errors.length} falhas, ${state.warnings.length} avisos${current}`;
  const progress = byId("asset-import-progress-bar");
  progress.max = Math.max(1, state.total);
  progress.value = state.completed;
  byId("cancel-asset-import").disabled = state.finished || state.cancelRequested;
  const errorList = byId("asset-import-errors");
  errorList.replaceChildren();
  for (const error of [...state.errors, ...state.warnings.map(warning => `Aviso: ${warning}`)].slice(0, 8)) {
    const item = document.createElement("li");
    item.textContent = error;
    errorList.append(item);
  }
  errorList.hidden = state.errors.length === 0 && state.warnings.length === 0;
}

async function importAssets(fileList, dropPoint = null, metadata = {}) {
  const rawFiles = [...fileList];
  const inferredFolder = !metadata.source && rawFiles.some(file => file.webkitRelativePath);
  const source = metadata.source ?? (inferredFolder ? "folder" : "upload");
  const root = inferredFolder ? rawFiles.find(file => file.webkitRelativePath)?.webkitRelativePath.split(/[\\/]/)[0] : "";
  const files = rawFiles.map((file, index) => ({
    file,
    path: metadata.paths?.[index] ?? (inferredFolder ? file.webkitRelativePath.split(/[\\/]/).slice(1).join("/") : file.name)
  }));
  if (!files.length) return;
  if (activeAssetImport) {
    announce("Já existe uma importação em andamento. Aguarde ou interrompa-a antes de iniciar outra.");
    return { cancelled: true, busy: true };
  }
  const state = {
    total: files.length,
    completed: 0,
    skipped: 0,
    inserted: 0,
    placementSkipped: 0,
    errors: [],
    warnings: [],
    failuresByStage: {},
    currentFile: "",
    sourceBytes: files.reduce((total, item) => total + item.file.size, 0),
    cancelRequested: false,
    finished: false
  };
  window.clearTimeout(assetImportHideTimer);
  activeAssetImport = state;
  activeAssetImportCompletion = new Promise(resolve => { resolveActiveAssetImport = resolve; });
  Object.assign(assetImportSummary, {
    completed: 0, skipped: 0, failed: 0, warnings: 0, inserted: 0, pending: files.length, files: files.length,
    sourceBytes: state.sourceBytes, failuresByStage: state.failuresByStage
  });
  updateAssetImportProgress(state, `Preparando ${files.length} imagem(ns)`);
  announce(`Preparando ${files.length} imagem(ns) para importação.`);
  try {
    for (const { file, path } of files) {
      if (state.cancelRequested) break;
      state.currentFile = file.name;
      updateAssetImportProgress(state, "Processando");
      let failureStage = "read";
      try {
        const asset = await fileToAsset(file, { path, source, folderId: metadata.folderId ?? root }, {
          onWarning: warning => state.warnings.push(`${warning.fileName}: ${warning.message}`)
        });
        failureStage = "validation";
        const existingIndex = assets.findIndex(item => item.id === asset.id);
        if (existingIndex >= 0 && !metadata.sync) {
          state.skipped++;
        } else {
          const previousAsset = existingIndex >= 0 ? assets[existingIndex] : null;
          const currentAssetCharacters = assets.reduce((total, item) => total + (item.dataUrl?.length ?? 0), 0);
          const nextAssetCharacters = currentAssetCharacters - (previousAsset?.dataUrl.length ?? 0) + asset.dataUrl.length;
          if (projectAssetCharacterCountExceedsLimit(nextAssetCharacters)) {
            throw new Error(`"${file.name}" não foi adicionado: o projeto ultrapassaria o limite atual de 100 MiB para dados embutidos de assets.`);
          }
          failureStage = "storage";
          await saveAsset(database, asset);
          assets = existingIndex >= 0
            ? assets.map((current, index) => index === existingIndex ? asset : current)
            : [...assets, asset];
          project.assets = assets;
          if (previousAsset && previousAsset.dataUrl !== asset.dataUrl) {
            assetThumbnailErrors.delete(asset.id);
            assetThumbnailLoaded.delete(asset.id);
            invalidateAssetCache(asset.id, project);
          }
          if (source !== "folder" && activeTool === "terrain") {
            activeTextureAssetId = asset.id;
          } else if (source !== "folder" && activeTool === "stamp") {
            selectedTokenAssetId = asset.id;
          } else if (source !== "folder") {
            const point = dropPoint ? screenToWorld(dropPoint, camera) :
              { x: project.width / 2 + state.inserted * 28, y: project.height / 2 + state.inserted * 28 };
            failureStage = "insertion";
            if (insertAsset(asset, point)) state.inserted++;
            else state.placementSkipped++;
          }
        }
      } catch (error) {
        const stage = error?.stage ?? failureStage;
        state.failuresByStage[stage] = (state.failuresByStage[stage] ?? 0) + 1;
        state.errors.push(`${file.name}: ${messageForError(error)}`);
      } finally {
        state.completed++;
        state.currentFile = "";
        Object.assign(assetImportSummary, {
          completed: state.completed - state.skipped - state.errors.length,
          skipped: state.skipped,
          failed: state.errors.length,
          warnings: state.warnings.length,
          inserted: state.inserted,
          pending: Math.max(0, state.total - state.completed),
          files: state.total,
          failuresByStage: state.failuresByStage
        });
        updateAssetImportProgress(state, "Importando");
      }
      await new Promise(resolve => window.setTimeout(resolve, 0));
    }
  } finally {
    state.finished = true;
    const cancelled = state.cancelRequested && state.completed < state.total;
    activeAssetImport = null;
    resolveActiveAssetImport?.();
    resolveActiveAssetImport = null;
    activeAssetImportCompletion = Promise.resolve();
    assetImportSummary.pending = 0;
    updateAssetImportProgress(state, cancelled ? "Importação interrompida" : "Importação concluída");
    renderAssets();
    updateToolSettings();
    const successful = state.completed - state.skipped - state.errors.length;
    const summary = `${successful} importado(s), ${state.skipped} ignorado(s), ${state.errors.length} falha(s), ${state.warnings.length} aviso(s).`;
    if (cancelled) announce(`Importação interrompida após o arquivo atual. ${summary}`);
    else if (source === "folder") announce(`${summary} A sincronização completa da pasta é feita pelo botão correspondente.`);
    else announce(`${summary} ${state.inserted} inserido(s) no mapa; ${state.placementSkipped} sem inserção por incompatibilidade de camada.`);
    if (state.errors.length) {
      byId("asset-import-progress-label").textContent += ` · Erros detalhados abaixo (máximo de 8 exibidos).`;
    }
    if (!cancelled && !state.errors.length && !state.warnings.length) {
      assetImportHideTimer = window.setTimeout(() => {
        if (!activeAssetImport) byId("asset-import-progress").hidden = true;
      }, 8000);
    }
  }
  return {
    cancelled: state.cancelRequested && state.completed < state.total,
    completed: state.completed,
    skipped: state.skipped,
    failed: state.errors.length,
    imported: state.completed - state.skipped - state.errors.length
  };
}

async function synchronizeAssetFolder(files, folderId) {
  const paths = files.map(item => item.path);
  const importResult = await importAssets(files.map(item => item.file), null, { source: "folder", paths, folderId, sync: true });
  if (!importResult || importResult.cancelled) {
    announce("Sincronização interrompida; os assets existentes foram preservados.");
    return;
  }
  const discovered = new Set(paths.map(path => path.toLocaleLowerCase("en-US")));
  const referenced = new Set(project.objects.flatMap(object => [object.assetId, object.fillAssetId]).filter(Boolean));
  const found = assets.filter(asset => asset.source === "folder" && asset.folderId === folderId &&
    discovered.has((asset.filePath ?? "").toLocaleLowerCase("en-US")));
  const result = reconcileFolderAssets(assets, found, folderId, referenced);
  assets = result.assets;
  await Promise.all(result.removedIds.map(id => removeAsset(database, id)));
  for (const id of result.removedIds) {
    assetLibraryMetadata.delete(id);
    assetThumbnailErrors.delete(id);
    assetThumbnailLoaded.delete(id);
    if (selectedAssetForManagementId === id) selectedAssetForManagementId = "";
  }
  project.assets = assets;
  await saveProject(database, project);
  renderAssets();
  announce(`${files.length} arquivo(s) encontrados; ${result.removedIds.length} removido(s) ou renomeado(s). Assets em uso foram mantidos para não quebrar referências.`);
}

async function chooseAndSyncAssetFolder() {
  if (typeof window.showDirectoryPicker === "function") {
    try {
      const directory = await window.showDirectoryPicker({ mode: "read" });
      const entries = [];
      for await (const entry of walkAssetDirectory(directory)) entries.push(entry);
      await synchronizeAssetFolder(entries, directory.name);
    } catch (error) {
      if (error?.name !== "AbortError") showError(error);
    }
    return;
  }
  byId("asset-folders").click();
}

async function restoreSavedAssets() {
  try {
    const storedAssets = await listAssets(database);
    const byId = new Map(storedAssets.map(asset => [asset.id, asset]));
    for (const asset of project.assets) byId.set(asset.id, asset);
    assets = [...byId.values()];
    project.assets = assets;
  } catch (error) { announce(`Os assets locais não puderam ser carregados: ${messageForError(error)}`); }
  try {
    const storedMetadata = await listAssetMetadata(database);
    assetLibraryMetadata = new Map(storedMetadata.map(item => {
      const metadata = normalizeAssetMetadata(item);
      return [metadata.assetId, metadata];
    }));
    if (!assets.some(asset => asset.id === selectedAssetForManagementId)) selectedAssetForManagementId = "";
  } catch (error) {
    announce(`Os metadados de organização dos assets não puderam ser carregados: ${messageForError(error)}`);
  }
}

function mergeProjectAssets() {
  const merged = new Map(assets.map(asset => [asset.id, asset]));
  for (const asset of project.assets) merged.set(asset.id, asset);
  assets = [...merged.values()];
  project.assets = assets;
}

function connectControls() {
  document.querySelectorAll(".tool[data-tool]").forEach(button => button.addEventListener("click", () => setActiveTool(button.dataset.tool)));
  byId("undo").addEventListener("click", undo);
  byId("redo").addEventListener("click", redo);
  byId("fit-map").addEventListener("click", fitMap);
  byId("zoom-in").addEventListener("click", () => { const rect = canvas.getBoundingClientRect(); camera = zoomAt(camera, { x: rect.width / 2, y: rect.height / 2 }, 1.2); render(); });
  byId("zoom-out").addEventListener("click", () => { const rect = canvas.getBoundingClientRect(); camera = zoomAt(camera, { x: rect.width / 2, y: rect.height / 2 }, 1 / 1.2); render(); });
  byId("add-layer").addEventListener("click", () => byId("layer-adder").classList.toggle("hidden"));
  byId("confirm-add-layer").addEventListener("click", createNewLayer);
  byId("active-floor").addEventListener("change", event => showSelectedFloor(event.target.value));
  byId("add-floor").addEventListener("click", createFloor);
  byId("rename-floor").addEventListener("click", () => openFloorOperation("rename"));
  byId("toggle-floor-visibility").addEventListener("click", toggleActiveFloorVisibility);
  byId("move-floor-up").addEventListener("click", () => moveActiveFloor(-1));
  byId("move-floor-down").addEventListener("click", () => moveActiveFloor(1));
  byId("duplicate-floor").addEventListener("click", () => openFloorOperation("duplicate"));
  byId("delete-floor").addEventListener("click", () => openFloorOperation("delete"));
  byId("floor-operation-form").addEventListener("submit", confirmFloorOperation);
  byId("floor-dialog-cancel").addEventListener("click", closeFloorOperation);
  byId("floor-dialog-close").addEventListener("click", closeFloorOperation);
  byId("floor-operation-dialog").addEventListener("close", () => {
    floorDialogOperation = null;
    const focusTarget = floorDialogReturnFocus;
    floorDialogReturnFocus = null;
    if (focusTarget instanceof HTMLElement && focusTarget.isConnected) focusTarget.focus();
  });
  byId("floor-operation-dialog").querySelectorAll('input[name="floor-removal-mode"]')
    .forEach(input => input.addEventListener("change", updateFloorRemovalChoice));
  byId("canvas-wrap").addEventListener("dragover", event => { event.preventDefault(); byId("canvas-wrap").classList.add("dragover"); byId("drop-hint").classList.remove("hidden"); });
  byId("canvas-wrap").addEventListener("dragleave", event => { if (!byId("canvas-wrap").contains(event.relatedTarget)) { byId("canvas-wrap").classList.remove("dragover"); byId("drop-hint").classList.add("hidden"); } });
  byId("canvas-wrap").addEventListener("drop", event => {
    event.preventDefault(); byId("canvas-wrap").classList.remove("dragover"); byId("drop-hint").classList.add("hidden");
    const assetId = event.dataTransfer.getData("application/x-atlas-asset");
    const asset = assets.find(item => item.id === assetId);
    if (asset) insertAsset(asset, screenToWorld(pointerPosition(event), camera));
    else void importAssets(event.dataTransfer.files, pointerPosition(event));
  });
  byId("import-assets").addEventListener("click", () => byId("asset-files").click());
  byId("empty-import").addEventListener("click", () => byId("asset-files").click());
  byId("asset-files").addEventListener("change", event => { void importAssets(event.target.files); event.target.value = ""; });
  byId("cancel-asset-import").addEventListener("click", () => {
    if (!activeAssetImport || activeAssetImport.finished) return;
    activeAssetImport.cancelRequested = true;
    byId("cancel-asset-import").disabled = true;
    announce("A importação será interrompida assim que o arquivo atual terminar.");
  });
  byId("asset-folders").addEventListener("change", event => {
    const files = [...event.target.files];
    const paths = files.map(file => file.webkitRelativePath || file.name);
    const root = paths[0]?.split(/[\\/]/)[0] ?? "pasta";
    const entries = files.map((file, index) => ({ file, path: paths[index].split(/[\\/]/).slice(1).join("/") || file.name }));
    event.target.value = "";
    void synchronizeAssetFolder(entries, root).catch(showError);
  });
  byId("sync-assets").addEventListener("click", () => void chooseAndSyncAssetFolder());
  byId("asset-search").addEventListener("input", () => {
    assetDisplayLimit = 120;
    assetAuditDisplayLimit = 120;
    renderAssets();
    renderAssetAuditResults();
  });
  byId("asset-category").addEventListener("change", () => {
    assetDisplayLimit = 120;
    assetAuditDisplayLimit = 120;
    renderAssets();
    renderAssetAuditResults();
  });
  byId("asset-collection-filter").addEventListener("change", () => {
    assetDisplayLimit = 120;
    assetAuditDisplayLimit = 120;
    renderAssets();
    renderAssetAuditResults();
  });
  byId("asset-favorites-only").addEventListener("change", () => {
    assetDisplayLimit = 120;
    assetAuditDisplayLimit = 120;
    renderAssets();
    renderAssetAuditResults();
  });
  byId("asset-kind").addEventListener("change", () => {
    assetDisplayLimit = 120;
    assetAuditDisplayLimit = 120;
    renderAssets();
    renderAssetAuditResults();
  });
  byId("audit-assets").addEventListener("click", () => void runAssetLibraryAudit().catch(showError));
  byId("close-asset-audit").addEventListener("click", () => {
    byId("asset-audit-dialog").classList.add("hidden");
    byId("audit-assets").setAttribute("aria-expanded", "false");
  });
  byId("asset-audit-results").addEventListener("click", event => {
    const replace = event.target.closest("[data-replace-asset]");
    if (replace) {
      try { openAssetPicker("replace", replace.dataset.replaceAsset); }
      catch (error) { showError(error); }
      return;
    }
    const locate = event.target.closest("[data-locate-asset]");
    if (locate) locateAuditedAsset(locate.dataset.locateAsset);
  });
  byId("organize-selected-asset").addEventListener("click", () => {
    const asset = assets.find(item => item.id === selectedAssetForManagementId);
    if (asset) openAssetMetadataEditor(asset);
  });
  byId("toggle-selected-asset-favorite").addEventListener("click", () =>
    void toggleSelectedAssetFavorite().catch(showError));
  byId("cancel-asset-organization").addEventListener("click", () => byId("asset-organization-dialog").close());
  byId("save-asset-organization").addEventListener("click", () => void saveAssetOrganization().catch(showError));
  byId("cancel-asset-replacement").addEventListener("click", () =>
    byId("asset-replacement-dialog").close());
  byId("confirm-asset-replacement").addEventListener("click", () =>
    void Promise.resolve().then(confirmAssetReferenceReplacement).catch(showError));
  byId("asset-replacement-dialog").addEventListener("close", () => {
    assetReplacementPreview = null;
  });
  for (const [id, key, minimum, maximum] of [
    ["paint-size", "size", 2, 500], ["paint-opacity", "opacity", 0.05, 1],
    ["paint-softness", "softness", 0, 100], ["paint-roughness", "roughness", 0, 1],
    ["paint-texture-scale", "textureScale", 0.1, 5],
    ["paint-texture-rotation", "textureRotation", -360, 360],
    ["paint-texture-offset-x", "textureOffsetX", -MAX_MAP_DIMENSION, MAX_MAP_DIMENSION],
    ["paint-texture-offset-y", "textureOffsetY", -MAX_MAP_DIMENSION, MAX_MAP_DIMENSION]
  ]) {
    byId(id).addEventListener("input", () => updatePaintSetting(id, key, minimum, maximum));
  }
  byId("paint-noise-pattern").addEventListener("change", async event => {
    const pattern = noisePatterns.find(item => item.id === event.target.value) ?? null;
    try {
      if (pattern) await loadNoisePattern(pattern.id);
      applyNoisePatternSelection(pattern, "terrain");
      announce(pattern ? `Noise pattern "${pattern.name}" aplicado às próximas pinturas de terreno.` :
        "Noise pattern removido da configuração do pincel.");
    } catch (error) {
      event.target.value = paintSettings.noisePatternId ?? "";
      showError(error);
    }
  });
  byId("paint-color").addEventListener("input", event => {
    paintSettings.color = event.target.value;
    paintSettings.colorEnabled = true;
    persistToolSettings("terrain");
    scheduleRender();
  });
  byId("paint-noise-scale").addEventListener("input", event => {
    paintSettings.noisePatternScale = Number(event.target.value);
    scheduleRender();
  });
  byId("paint-noise-rotation").addEventListener("input", event => {
    paintSettings.noisePatternRotation = Number(event.target.value);
    scheduleRender();
  });
  byId("paint-noise-offset-x").addEventListener("input", event => {
    paintSettings.noisePatternOffsetX = Number(event.target.value);
    scheduleRender();
  });
  byId("paint-noise-offset-y").addEventListener("input", event => {
    paintSettings.noisePatternOffsetY = Number(event.target.value);
    scheduleRender();
  });
  byId("paint-noise-intensity").addEventListener("input", event => {
    paintSettings.noiseIntensity = Number(event.target.value);
    scheduleRender();
  });
  byId("paint-noise-color").addEventListener("input", event => {
    paintSettings.noiseColor = event.target.value;
    persistToolSettings("terrain");
    scheduleRender();
  });
  byId("path-noise-pattern").addEventListener("change", async event => {
    const pattern = noisePatterns.find(item => item.id === event.target.value) ?? null;
    const kind = activeTool === "river" ? "river" : "road";
    try {
      if (pattern) await loadNoisePattern(pattern.id);
      applyNoisePatternSelection(pattern, kind);
      announce(pattern ? `Noise pattern "${pattern.name}" aplicado aos próximos ${kind === "river" ? "rios" : "caminhos"}.` :
        "Noise pattern removido da configuração cartográfica.");
    } catch (error) {
      event.target.value = pathSettings[`${kind}NoisePatternId`] ?? "";
      showError(error);
    }
  });
  byId("path-noise-scale").addEventListener("input", event => {
    pathSettings.noisePatternScale = Number(event.target.value);
    scheduleRender();
  });
  byId("path-noise-rotation").addEventListener("input", event => {
    pathSettings.noisePatternRotation = Number(event.target.value);
    scheduleRender();
  });
  byId("path-noise-offset-x").addEventListener("input", event => {
    pathSettings.noisePatternOffsetX = Number(event.target.value);
    scheduleRender();
  });
  byId("path-noise-offset-y").addEventListener("input", event => {
    pathSettings.noisePatternOffsetY = Number(event.target.value);
    scheduleRender();
  });
  byId("path-noise-intensity").addEventListener("input", event => {
    pathSettings.noiseIntensity = Number(event.target.value);
    scheduleRender();
  });
  byId("path-noise-color").addEventListener("input", event => {
    pathSettings.noiseColor = event.target.value;
    persistToolSettings(activeTool === "river" ? "river" : "road");
    scheduleRender();
  });
  for (const buttonId of ["open-noise-library-paint", "open-noise-library-path"]) {
    byId(buttonId).addEventListener("click", () => {
      const library = window.open("noise-patterns.html", "atlas-noise-patterns");
      if (!library) announce("O navegador bloqueou a janela do visualizador. Permita pop-ups locais do Atlas para usar a seleção direta.");
    });
  }
  window.addEventListener("message", event => {
    if (event.origin !== location.origin || event.data?.type !== "atlas-noise-pattern-selected" ||
        typeof event.data.patternId !== "string") return;
    void applyNoisePatternPayload(event.data).catch(showError);
  });
  window.addEventListener("atlas-noise-pattern-error", event => {
    const patternId = event.detail?.patternId;
    announce(`Noise pattern "${patternId}" indisponível. Foi usado o acabamento procedural de fallback; abra o visualizador para diagnosticar o arquivo local.`);
  });
  byId("paint-mode").addEventListener("change", event => {
    paintSettings.mode = event.target.value;
    scheduleRender();
  });
  byId("paint-blend-mode").addEventListener("change", event => {
    paintSettings.blendMode = event.target.value === "blend" ? "blend" : "paint";
    byId("paint-blend-controls").classList.toggle("hidden", paintSettings.blendMode !== "blend");
    persistToolSettings("terrain");
    scheduleRender();
    announce(paintSettings.blendMode === "blend"
      ? "Mistura inteligente ativa. Pinte sobre uma borda de terreno existente."
      : "Pintura normal ativa.");
  });
  byId("paint-blend-width").addEventListener("input", event => {
    const value = Number(event.target.value);
    if (!Number.isFinite(value)) return;
    paintSettings.blendWidth = Math.max(2, Math.min(120, value));
    event.target.value = String(paintSettings.blendWidth);
    persistToolSettings("terrain");
    scheduleRender();
  });
  byId("paint-blend-intensity").addEventListener("input", event => {
    paintSettings.blendIntensity = Number(event.target.value);
    persistToolSettings("terrain");
    scheduleRender();
  });
  byId("brush-presets").addEventListener("click", event => {
    const button = event.target.closest("[data-brush-preset]");
    if (!button) return;
    setBrushPreset(button.dataset.brushPreset);
    announce(`Pincel "${BRUSH_PRESETS.find(preset => preset.id === button.dataset.brushPreset).name}" selecionado. Ajuste os parâmetros abaixo se desejar.`);
  });
  byId("path-width").addEventListener("change", event => {
    const value = Number(event.target.value);
    if (!Number.isFinite(value) || value < 2 || value > 1000) {
      event.target.value = String(pathSettings.width);
      announce("A largura do caminho deve estar entre 2 e 1.000 pixels.");
      return;
    }
    pathSettings.width = value;
    render();
  });
  byId("path-creation-mode").addEventListener("change", event => {
    if (pathPoints.length || interaction?.mode === "pathBrush") {
      announce("Conclua ou cancele o caminho atual antes de trocar o modo.");
      event.target.value = pathCreationMode;
      return;
    }
    pathCreationMode = event.target.value === "brush" ? "brush" : "bezier";
    byId("path-mode-help").textContent = pathModeInstructions();
    updateToolSettings();
    render();
  });
  byId("path-opacity").addEventListener("input", event => {
    pathSettings.opacity = Number(event.target.value);
    scheduleRender();
  });
  byId("path-color").addEventListener("input", event => {
    if (activeTool === "river") pathSettings.riverColor = event.target.value;
    else pathSettings.roadColor = event.target.value;
    scheduleRender();
  });
  byId("path-texture").addEventListener("change", event => {
    if (activeTool === "river") {
      pathSettings.riverTexture = event.target.value;
      pathSettings.riverAssetId = null;
    } else {
      pathSettings.roadTexture = event.target.value;
      pathSettings.roadAssetId = null;
    }
    activeTextureAssetId = "";
    byId("path-texture-asset-status").textContent = "Usando padrão procedural selecionado.";
    render();
  });
  byId("path-texture-asset").addEventListener("click", () => {
    const kind = activeTool === "river" ? "river" : "road";
    pathTextureTarget = { kind, previousTextureAssetId: activeTextureAssetId };
    activeTextureAssetId = pathSettings[`${kind}AssetId`] ?? "";
    openAssetPicker("path-texture");
  });
  byId("path-texture-scale").addEventListener("input", event => {
    pathSettings.textureScale = Number(event.target.value);
    scheduleRender();
  });
  byId("path-texture-rotation").addEventListener("change", event => {
    const value = Number(event.target.value);
    if (!Number.isFinite(value) || value < -360 || value > 360) {
      event.target.value = String(pathSettings.textureRotation);
      announce("A rotação da textura deve ficar entre -360° e 360°.");
      return;
    }
    pathSettings.textureRotation = value;
    render();
  });
  byId("path-edge-style").addEventListener("change", event => {
    pathSettings.edgeStyle = event.target.value;
    render();
  });
  for (const [id, key] of [
    ["path-edge-intensity", "edgeIntensity"],
    ["path-edge-width", "edgeWidth"],
    ["path-edge-opacity", "edgeOpacity"],
    ["path-edge-noise", "edgeNoise"]
  ]) {
    byId(id).addEventListener("input", event => {
      pathSettings[key] = Number(event.target.value);
      persistToolSettings(activeTool);
      scheduleRender();
    });
  }
  byId("path-edge-softness").addEventListener("change", event => {
    const value = Number(event.target.value);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      event.target.value = String(pathSettings.edgeSoftness);
      announce("A suavidade da borda deve estar entre 0 e 100 pixels do mapa.");
      return;
    }
    pathSettings.edgeSoftness = value;
    persistToolSettings(activeTool);
    render();
  });
  byId("paint-erase").addEventListener("change", event => {
    paintSettings.erase = event.target.checked;
    scheduleRender();
  });
  byId("clear-paint-texture").addEventListener("click", () => {
    activeTextureAssetId = "";
    paintSettings.colorEnabled = false;
    persistToolSettings("terrain");
    paintTextureCustomized = true;
    renderAssets();
    render();
    announce("Pincel configurado para usar o padrão procedural selecionado.");
  });
  byId("open-token-picker").addEventListener("click", () => openAssetPicker("token"));
  byId("open-texture-picker").addEventListener("click", () => openAssetPicker("texture"));
  byId("open-full-asset-library").addEventListener("click", () =>
    openAssetPicker(activeTool === "terrain" ? "texture" : "token"));
  byId("tool-help-button").addEventListener("click", openToolHelp);
  byId("paint-help-button").addEventListener("click", openToolHelp);
  byId("assets-help-button").addEventListener("click", openToolHelp);
  byId("tool-help-close").addEventListener("click", () => byId("tool-help-dialog").close());
  byId("tool-help-dialog").addEventListener("click", event => {
    if (event.target === byId("tool-help-dialog")) byId("tool-help-dialog").close();
  });
  byId("tool-help-dialog").addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      byId("tool-help-dialog").close();
    }
  });
  byId("tool-help-dialog").addEventListener("cancel", event => {
    event.preventDefault();
    byId("tool-help-dialog").close();
  });
  byId("asset-picker-search").addEventListener("input", () => { assetDisplayLimit = 120; renderAssetPicker(); });
  byId("asset-picker-category").addEventListener("change", () => { assetDisplayLimit = 120; renderAssetPicker(); });
  byId("confirm-texture-selection").addEventListener("click", () => {
    if (assetPickerMode === "replace") {
      const sourceId = assetPickerReplacementSourceId;
      const targetId = assetPickerReplacementTargetId;
      if (!targetId) {
        announce("Escolha um asset de destino antes de revisar a substituição.");
        return;
      }
      byId("asset-picker").close();
      try { openAssetReplacementPreview(sourceId, targetId); }
      catch (error) { showError(error); }
      return;
    }
    if (assetPickerMode === "wall-texture") {
      const asset = assets.find(item => item.id === wallTextureDraftAssetId);
      if (!asset) return;
      applyWallMaterial(null, asset.id);
      byId("asset-picker").close();
      announce(`"${asset.name}" será repetido como material da parede. Use apenas texturas preparadas para repetição.`);
      return;
    }
    const asset = assets.find(item => item.id === activeTextureAssetId);
    if (!asset) return;
    if (assetPickerMode === "path-texture") {
      if (pathTextureTarget?.objectId) {
        updateObject(pathTextureTarget.objectId, { fillAssetId: asset.id }, "Textura do caminho alterada");
      } else if (pathTextureTarget?.kind) {
        pathSettings[`${pathTextureTarget.kind}AssetId`] = asset.id;
        if (activeTool === pathTextureTarget.kind) {
          byId("path-texture-asset-status").textContent = `Usando textura: ${asset.name}`;
        }
      }
      byId("asset-picker").close();
      render();
      announce(`Textura "${asset.name}" selecionada para o caminho.`);
      pathTextureTarget = null;
      return;
    }
    paintTextureCustomized = true;
    byId("asset-picker").close();
    renderAssets();
    updateToolSettings();
    render();
    announce(`Textura "${asset.name}" selecionada para terrenos e preenchimentos.`);
  });
  byId("clear-token-selection").addEventListener("click", () => {
    selectedTokenAssetId = "";
    byId("asset-picker").close();
    if (activeTool === "stamp") setActiveTool("select");
    announce("Seleção de token limpa; modo de inserção normal.");
  });
  byId("open-prefabs").addEventListener("click", () => void openPrefabLibrary());
  byId("prefab-save-selection").addEventListener("click", () => void saveSelectionAsPrefab());
  byId("prefab-search").addEventListener("input", renderPrefabLibrary);
  byId("prefab-asset-mappings").addEventListener("change", () => {
    updatePrefabInsertButton();
    try { renderPrefabPreview(selectedPrefab()); }
    catch (error) { showError(error); }
  });
  byId("prefab-scale").addEventListener("input", updatePrefabInsertButton);
  byId("prefab-rotation").addEventListener("input", updatePrefabInsertButton);
  byId("prefab-insert").addEventListener("click", beginPrefabPlacement);
  byId("prefab-delete").addEventListener("click", async () => {
    const prefab = selectedPrefab();
    if (!prefab || !window.confirm(`Excluir o prefab "${prefab.name}" da biblioteca local?`)) return;
    try {
      await deletePrefab(database, prefab.id);
      prefabs = prefabs.filter(item => item.id !== prefab.id);
      selectedPrefabId = "";
      renderPrefabLibrary();
      announce(`Prefab "${prefab.name}" excluído.`);
    } catch (error) {
      showError(error);
    }
  });
  byId("asset-picker").addEventListener("close", () => {
    if (assetPickerMode === "path-texture") {
      activeTextureAssetId = pathTextureTarget?.previousTextureAssetId ?? "";
      pathTextureTarget = null;
    }
    wallTextureTargetId = null;
    wallTextureDraftAssetId = "";
    assetPickerReplacementSourceId = "";
    assetPickerReplacementTargetId = "";
    assetPickerMode = "";
  });
  byId("text-editor-confirm").addEventListener("click", confirmTextEditor);
  byId("text-editor-cancel").addEventListener("click", () => {
    textEditState = null;
    byId("text-editor-dialog").close();
  });
  byId("text-editor-dialog").addEventListener("close", () => { textEditState = null; });
  byId("text-editor-content").addEventListener("keydown", event => {
    if (event.ctrlKey && event.key === "Enter") confirmTextEditor();
  });
  canvas.addEventListener("pointerdown", handlePointerDown);
  canvas.addEventListener("dblclick", () => {
    if (pathDrawingActive()) finishPath();
    else if (wallDrawingActive()) finishPolygon();
  });
  canvas.addEventListener("pointermove", handlePointerMove);
  canvas.addEventListener("pointerenter", () => { pointerInsideCanvas = true; render(); });
  canvas.addEventListener("pointerleave", () => { pointerInsideCanvas = false; render(); });
  canvas.addEventListener("pointerup", () => { void handlePointerUp().catch(showError); });
  canvas.addEventListener("pointercancel", cancelPointerInteraction);
  canvas.addEventListener("wheel", handleWheel, { passive: false });
  byId("new-project").addEventListener("click", () => void newBlankProject());
  byId("demo-project").addEventListener("click", () => void loadDemo());
  byId("empty-demo").addEventListener("click", () => void loadDemo());
  byId("save-project").addEventListener("click", () => void saveManually());
  byId("open-project").addEventListener("click", () => void openSavedProject());
  byId("export-project").addEventListener("click", () => {
    void exportProjectFile().catch(showError);
  });
  byId("import-project").addEventListener("click", () => byId("project-file").click());
  byId("project-file").addEventListener("change", async event => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try { await importProjectFile(file); }
    catch (error) { showError(error); }
  });
  byId("export-png").addEventListener("click", openPngExportDialog);
  byId("png-profile").addEventListener("change", () => {
    const scale = { digital: 1, detail: 2, print: 4 }[byId("png-profile").value];
    if (scale) byId("png-resolution").value = String(scale);
    updatePngExportEstimate();
  });
  byId("png-resolution").addEventListener("change", () => {
    const profile = { 1: "digital", 2: "detail", 4: "print" }[byId("png-resolution").value];
    byId("png-profile").value = profile ?? "custom";
    updatePngExportEstimate();
  });
  byId("png-tile-size").addEventListener("change", updatePngExportEstimate);
  byId("png-destination").addEventListener("change", () => {
    byId("png-export-start").textContent = byId("png-destination").value === "package"
      ? "Baixar pacote" : "Exportar PNG";
  });
  byId("png-export-start").addEventListener("click", () => void exportPng());
  byId("png-export-print").addEventListener("click", () => void exportPng("print"));
  byId("png-export-cancel").addEventListener("click", () => {
    if (pngExportController) {
      byId("png-export-cancel").textContent = "Cancelando…";
      pngExportController.abort();
    } else byId("png-export-dialog").close();
  });
  byId("png-export-dialog").addEventListener("cancel", event => {
    if (!pngExportController) return;
    event.preventDefault();
    byId("png-export-cancel").textContent = "Cancelando…";
    pngExportController.abort();
  });
  byId("saved-projects").addEventListener("change", () => {});
  byId("delete-selection").addEventListener("click", deleteSelection);
  byId("delete-project").addEventListener("click", async () => {
    if (!window.confirm(`Excluir "${project.name}" do armazenamento local?`)) return;
    if (!(await resolvePendingChanges())) return;
    try {
      await deleteProject(database, project.id);
      if (localStorage.getItem("atlas-last-project") === project.id) localStorage.removeItem("atlas-last-project");
      lastSavedProject = null;
      projectDirty = false;
      await refreshProjectList();
      await returnToHome();
    } catch (error) { showError(error); }
  });
  byId("rename-project").addEventListener("click", () => {
    const name = window.prompt("Nome do projeto:", project.name);
    if (name?.trim()) {
      const before = clone(project);
      project.name = name.trim().slice(0, 80);
      byId("project-name").value = project.name;
      pushHistory(before, "Projeto renomeado");
    }
  });
  byId("project-name").addEventListener("change", event => {
    const value = event.target.value.trim().slice(0, 80);
    if (value && value !== project.name) {
      const before = clone(project);
      project.name = value;
      pushHistory(before, "Projeto renomeado");
    } else event.target.value = project.name;
  });
  byId("map-width").addEventListener("change", saveSnapshot);
  byId("map-height").addEventListener("change", saveSnapshot);
  byId("grid-visible").addEventListener("change", event => { const before = clone(project); project.grid.visible = event.target.checked; pushHistory(before, "Grade atualizada"); });
  byId("grid-size").addEventListener("change", event => { const value = Number(event.target.value); if (value < 8 || value > 256) return; const before = clone(project); project.grid.size = value; pushHistory(before, "Tamanho da grade alterado"); });
  byId("grid-shape").addEventListener("change", event => { const before = clone(project); project.grid.shape = event.target.value; pushHistory(before, "Formato da grade alterado"); });
  byId("grid-snap").addEventListener("change", event => { const before = clone(project); project.grid.snap = event.target.checked; pushHistory(before, "Encaixe na grade atualizado"); });
  byId("grid-align").addEventListener("change", event => { const before = clone(project); project.grid.align = event.target.checked; pushHistory(before, "Alinhamento de objetos atualizado"); });
  byId("grid-distance").addEventListener("change", event => { const before = clone(project); project.grid.distance = Number(event.target.value); pushHistory(before, "Escala do mapa alterada"); });
  byId("grid-color").addEventListener("change", event => { const before = clone(project); project.grid.color = event.target.value; pushHistory(before, "Cor da grade alterada"); });
  byId("grid-opacity").addEventListener("change", event => { const before = clone(project); project.grid.opacity = Number(event.target.value); pushHistory(before, "Opacidade da grade alterada"); });
  byId("background-color").addEventListener("change", event => { const before = clone(project); project.background.color = event.target.value; pushHistory(before, "Cor de fundo alterada"); });
  byId("background-texture").addEventListener("change", event => { const before = clone(project); project.background.texture = event.target.value || null; pushHistory(before, "Textura de fundo alterada"); });
  byId("layer-opacity").addEventListener("change", event => {
    const before = clone(project);
    const layer = currentLayer();
    layer.opacity = Number(event.target.value);
    pushHistory(before, "Opacidade da camada alterada");
    renderLayers();
  });
  byId("ambient-light").addEventListener("input", event => { project.lighting.ambient = Number(event.target.value); scheduleRender(); scheduleAutosave(); });
  byId("ambient-light").addEventListener("change", () => {
    if (recordHistorySnapshot(historySnapshotForLighting, project)) {
      updateCommandButtons();
      scheduleAutosave();
      render();
    }
  });
  byId("lighting-enabled").addEventListener("change", event => setLightingEnabled(event.target.checked));
  byId("enable-lighting").addEventListener("click", () => setLightingEnabled(true));
  byId("ambient-light").addEventListener("focus", () => { historySnapshotForLighting = clone(project); });
  const dayNightInputs = [
    "daynight-enabled", "daynight-period", "daynight-intensity", "daynight-transition", "daynight-color",
    "daynight-night-intensity", "daynight-angle", "daynight-softness", "daynight-shadow-length"
  ].map(byId);
  const updateDayNight = event => {
    const dayNight = project.lighting.dayNight;
    dayNight.enabled = byId("daynight-enabled").checked;
    dayNight.period = byId("daynight-period").value;
    if (event.target.id === "daynight-period" && !dayNight.colorOverride) {
      dayNight.color = dayNightColors[dayNight.period];
      byId("daynight-color").value = dayNight.color;
    }
    if (event.target.id === "daynight-color") dayNight.colorOverride = true;
    dayNight.intensity = Number(byId("daynight-intensity").value);
    dayNight.transition = Number(byId("daynight-transition").value);
    dayNight.color = byId("daynight-color").value;
    dayNight.nightIntensity = Number(byId("daynight-night-intensity").value);
    dayNight.angle = Number(byId("daynight-angle").value);
    dayNight.softness = Number(byId("daynight-softness").value);
    dayNight.shadowLength = Number(byId("daynight-shadow-length").value);
    scheduleRender();
    scheduleAutosave();
  };
  for (const input of dayNightInputs) {
    input.addEventListener("input", updateDayNight);
    input.addEventListener("change", () => {
      const before = historySnapshotForDayNight;
      if (recordHistorySnapshot(before, project)) {
        announce("Atmosfera de dia e noite atualizada.");
        updateCommandButtons();
        scheduleAutosave();
      }
      historySnapshotForDayNight = clone(project);
    });
    input.addEventListener("focus", () => { historySnapshotForDayNight = clone(project); });
  }
  byId("daynight-reset").addEventListener("click", () => {
    const before = clone(project);
    project.lighting.dayNight = {
      enabled: false, period: "day", intensity: 0.45, nightIntensity: 0.45, transition: 0,
      color: "#fff4d6", colorOverride: false, angle: 135, softness: 18, shadowLength: 500
    };
    syncDocumentInputs();
    pushHistory(before, "Atmosfera restaurada ao padrão");
  });
  byId("draw-color").addEventListener("change", event => { announce(`Cor de desenho: ${event.target.value}`); });
  byId("terrain-texture").addEventListener("change", event => {
    paintTextureCustomized = true;
    activeTextureAssetId = "";
    renderAssets();
    announce(`Textura de terreno: ${event.target.options[event.target.selectedIndex].text}`);
  });
  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("keydown", handleKeyDown);
  window.addEventListener("keyup", event => { if (event.code === "Space" && !event.repeat && activeTool !== "pan") canvas.style.cursor = "default"; });
  window.addEventListener("keyup", event => { if (event.code === "Space") spacePressed = false; });
  window.addEventListener("blur", cancelPointerInteraction);
  byId("canvas-wrap").addEventListener("dragover", event => event.dataTransfer.dropEffect = "copy");
  canvas.addEventListener("dragover", event => event.preventDefault());
  canvas.addEventListener("drop", event => {
    event.preventDefault();
    const assetId = event.dataTransfer.getData("application/x-atlas-asset");
    const asset = assets.find(item => item.id === assetId);
    if (asset) insertAsset(asset, screenToWorld(pointerPosition(event), camera));
  });
  window.addEventListener("beforeunload", event => {
    if (byId("save-status").classList.contains("saving")) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
}

function handleKeyDown(event) {
  if (byId("tool-help-dialog").open) {
    if (event.key === "Escape") {
      event.preventDefault();
      byId("tool-help-dialog").close();
    }
    return;
  }
  if (byId("asset-picker").open || byId("text-editor-dialog").open || byId("prefab-dialog").open) return;
  const target = event.target;
  const typing = target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
  const removePathAnchor = event.key === "Backspace" && pathDrawingActive() &&
    pathCreationMode === "bezier" && pathPoints.length > 0 && target instanceof HTMLSelectElement;
  const removeWallAnchor = event.key === "Backspace" && wallDrawingActive() &&
    polygonPoints.length > 0 && target instanceof HTMLSelectElement;
  if (typing && event.key !== "Escape" &&
      !(event.key === "Enter" && (polygonDrawingActive() || pathDrawingActive())) &&
      !removePathAnchor && !removeWallAnchor) return;
  if (pendingPrefabPlacement && event.key === "Escape") {
    event.preventDefault();
    cancelPrefabPlacement();
    return;
  }
  if (!typing && pendingPrefabPlacement && adjustPendingPrefab(event.key.toLowerCase(), event.shiftKey)) {
    event.preventDefault();
    return;
  }
  const modifier = event.ctrlKey || event.metaKey;
  if (modifier && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); return; }
  if (modifier && event.key.toLowerCase() === "y") { event.preventDefault(); redo(); return; }
  if (modifier && event.key.toLowerCase() === "s") { event.preventDefault(); void saveManually(); return; }
  if (modifier && event.key.toLowerCase() === "d") { event.preventDefault(); duplicateSelection(); return; }
  if (modifier && event.key.toLowerCase() === "c") { event.preventDefault(); copySelection(); return; }
  if (modifier && event.key.toLowerCase() === "v") { event.preventDefault(); pasteSelection(); return; }
  if (event.key === "Backspace" && pathDrawingActive() && pathCreationMode === "bezier" && pathPoints.length) {
    event.preventDefault();
    pathPoints.pop();
    lastPathClick = null;
    render();
    announce("Último ponto removido do caminho.");
    return;
  }
  if (event.key === "Backspace" && wallDrawingActive() && polygonPoints.length) {
    event.preventDefault();
    polygonPoints.pop();
    lastPolygonClick = null;
    render();
    announce("Último ponto removido da parede.");
    return;
  }
  if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); deleteSelection(); return; }
  if (event.key === "Escape") {
    if (cancelPrefabPlacement()) return;
    if (wallEndpointEdit) {
      if (interaction?.before) project = interaction.before;
      interaction = null;
      cancelWallEndpointEdit();
      return;
    }
    if (pendingDistribution) {
      discardObjectDistribution();
      return;
    }
    if (activeTool === "stamp" && stampMode === "distribute") {
      interaction = null;
      render();
      announce("Gesto de distribuição cancelado; nenhuma instância foi inserida.");
      return;
    }
    if (activeTool === "stamp") {
      selectedTokenAssetId = "";
      setActiveTool("select");
      announce("Modo de carimbo cancelado.");
      return;
    }
    polygonPoints = [];
    pathPoints = [];
    lastPathClick = null;
    if (interaction?.before) project = interaction.before;
    interaction = null;
    updateSelection();
    announce("Operação cancelada.");
    return;
  }
  if (event.key === "Enter" && polygonDrawingActive()) { finishPolygon(); return; }
  if (event.key === "Enter" && pathDrawingActive()) { finishPath(); return; }
  if (event.code === "Space" && !event.repeat) { spacePressed = true; canvas.style.cursor = "grab"; return; }
  if (modifier || event.altKey) return;
  const shortcut = { v: "select", h: "pan", b: "draw", l: "line", p: "polygon", t: "terrain", e: "erase", w: "wall", d: "door", j: "window", i: "light" }[event.key.toLowerCase()];
  if (shortcut) setActiveTool(shortcut);
  if (event.key === "0") fitMap();
}

let clipboardObjects = [];

function copySelection() {
  const selected = selectedIds.map(id => project.objects.find(object => object.id === id)).filter(Boolean);
  if (!selected.length) return;
  clipboardObjects = clone(selected);
  announce(`${selected.length} objeto(s) copiado(s).`);
}

function pasteSelection() {
  if (!clipboardObjects.length) return;
  const before = clone(project);
  const ids = [];
  for (const object of clipboardObjects) {
    const layer = project.layers.find(item => item.id === object.layerId);
    if (!layer || !layer.visible || layer.locked || !layerAllows(layer, object.type)) continue;
    const copy = clone(object);
    copy.id = crypto.randomUUID();
    copy.x += 28;
    copy.y += 28;
    project.objects.push(copy);
    ids.push(copy.id);
  }
  if (!ids.length) {
    announce("Nenhum objeto foi colado: as camadas de origem estão ocultas, bloqueadas ou incompatíveis.");
    return;
  }
  selectedIds = ids;
  pushHistory(before, "Objetos colados");
  updateSelection();
}

async function initialize() {
  setRenderInvalidator(render);
  try {
    noisePatterns = await listNoisePatterns();
  } catch (error) {
    announce(`Biblioteca local de noise patterns indisponível: ${messageForError(error)}`);
  }
  configureNoisePatternSelect(byId("paint-noise-pattern"), paintSettings.noisePatternId, "terrain");
  configureNoisePatternSelect(byId("path-noise-pattern"), null, "road");
  try {
    database = await openDatabase();
    await restoreSavedAssets();
    await refreshProjectList();
  } catch (error) {
    byId("home-project-status").textContent = `Armazenamento local indisponível: ${messageForError(error)}`;
  }
  connectControls();
  connectHomeControls();
  try {
    const pendingNoiseSelection = localStorage.getItem("atlas-noise-selection");
    if (pendingNoiseSelection) {
      localStorage.removeItem("atlas-noise-selection");
      await applyNoisePatternPayload(JSON.parse(pendingNoiseSelection));
    }
  } catch (error) {
    showError(error);
  }
  window.addEventListener("pagehide", () => {
    try {
      const cleanup = activeRenderer?.destroy();
      if (cleanup && typeof cleanup.then === "function") {
        cleanup.catch(error => announce(`Falha ao liberar o renderizador: ${messageForError(error)}`));
      }
    } catch (error) {
      announce(`Falha ao liberar o renderizador: ${messageForError(error)}`);
    }
  }, { once: true });
}

initialize().catch(showError);
