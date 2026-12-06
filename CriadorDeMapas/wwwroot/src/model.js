import { inspectEmbeddedPng, normalizeLegacyPngDataUrl } from "./png-validation.js";
import { validateWallTopology } from "./wall-topology.js";

export const FORMAT_VERSION = 4;
const LEGACY_FORMAT_VERSIONS = [1, 2, 3];
export const MAX_MAP_DIMENSION = 100_000;
export const MAX_MAP_PIXELS = Number.MAX_SAFE_INTEGER;
export const MAX_PROJECT_OBJECTS = 10_000;
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_ASSET_SIDE = 8192;
export const MAX_ASSET_PIXELS = 32_000_000;
export const MAX_ASSET_EMBEDDED_CHARS = 35 * 1024 * 1024;
export const MAX_PROJECT_ASSET_CHARS = 100 * 1024 * 1024;
export const MAX_PROJECT_FILE_BYTES = 320 * 1024 * 1024;
export const MAX_PROJECT_TERRAIN_SURFACES = 10_000;
export const MAX_PROJECT_TERRAIN_TILES = 40_000;
export const MAX_PROJECT_TERRAIN_CHARS = 100 * 1024 * 1024;

export function projectFileSizeExceedsLimit(byteLength) {
  return !Number.isSafeInteger(byteLength) || byteLength < 0 ||
    byteLength > MAX_PROJECT_FILE_BYTES;
}

export function projectAssetCharacterCountExceedsLimit(characterCount) {
  return !Number.isSafeInteger(characterCount) || characterCount < 0 ||
    characterCount > MAX_PROJECT_ASSET_CHARS;
}

export function exceedsTerrainSurfaceLimits({ surfaceCount, tileCount, encodedCharacters }) {
  return surfaceCount > MAX_PROJECT_TERRAIN_SURFACES ||
    tileCount > MAX_PROJECT_TERRAIN_TILES ||
    encodedCharacters > MAX_PROJECT_TERRAIN_CHARS;
}

export const LAYER_TYPES = {
  background: { label: "Plano de fundo", icon: "▧", accepted: ["background", "terrain"] },
  drawing: { label: "Desenho livre", icon: "✎", accepted: ["draw", "line", "polygon", "terrain", "path"] },
  text: { label: "Texto", icon: "T", accepted: ["text"] },
  assets: { label: "Imagens e tokens", icon: "▣", accepted: ["image"] },
  occlusion: { label: "Paredes e oclusão", icon: "━", accepted: ["wall", "door", "window"] },
  lighting: { label: "Iluminação dinâmica", icon: "☼", accepted: ["light", "lightRegion"] }
};

const initialLayerTypes = ["background", "drawing", "text", "assets", "occlusion", "lighting"];

export function createLayer(type, index = 0, name = "") {
  if (!Object.hasOwn(LAYER_TYPES, type)) throw new Error(`Tipo de camada inválido: ${type}`);
  const label = LAYER_TYPES[type].label;
  return {
    id: crypto.randomUUID(),
    name: name || label,
    type,
    order: index,
    visible: true,
    locked: false,
    opacity: 1,
    floorId: null,
    backgroundFill: false
  };
}

export function createProject(name = "Mapa sem título") {
  const floorId = crypto.randomUUID();
  const layers = initialLayerTypes.map((type, index) => {
    const layer = createLayer(type, index);
    layer.floorId = floorId;
    layer.backgroundFill = type === "background";
    return layer;
  });
  return {
    formatVersion: FORMAT_VERSION,
    id: crypto.randomUUID(),
    name,
    updatedAt: new Date().toISOString(),
    floors: [{ id: floorId, name: "Andar 1", order: 0, visible: true }],
    width: 1400,
    height: 1000,
    background: { color: "#4d5c41", texture: "grass" },
    grid: { visible: true, size: 50, shape: "square", snap: false, align: false, selectionMode: "intersect", color: "#c4cbd0", opacity: 0.18, distance: 5 },
    lighting: {
      enabled: false, ambient: 0.32, opacity: 0.82,
      dayNight: { enabled: false, period: "day", intensity: 0.45, nightIntensity: 0.45, transition: 0, color: "#fff4d6", colorOverride: false, angle: 135, softness: 18, shadowLength: 500 }
    },
    toolSettings: {
      terrainColor: "#62764e",
      terrainColorEnabled: false,
      terrainNoiseColor: "#ffffff",
      terrainBlend: { mode: "paint", width: 32, intensity: 0.8 },
      eraser: { size: 32, shape: "circle" },
      riverEdge: { intensity: 1, width: 1, opacity: 1, noise: 0, softness: 0, noiseColor: "#ffffff" },
      roadEdge: { intensity: 1, width: 1, opacity: 1, noise: 0, softness: 0, noiseColor: "#ffffff" }
    },
    layers,
    objects: [],
    terrainSurfaces: [],
    assets: []
  };
}

export function layerForType(project, type) {
  const layerType = Object.entries(LAYER_TYPES).find(([, value]) => value.accepted.includes(type))?.[0];
  if (!layerType) throw new Error(`Não existe uma camada compatível com o objeto "${type}".`);
  return project.layers.find(layer => layer.type === layerType);
}

export function layerAllows(layer, objectType) {
  return Boolean(layer && LAYER_TYPES[layer.type]?.accepted.includes(objectType));
}

export function addObject(project, object, layerId) {
  const layer = project.layers.find(item => item.id === layerId);
  if (!layer) throw new Error("A camada escolhida não existe.");
  if (!layer.visible) throw new Error(`A camada "${layer.name}" está oculta.`);
  if (layer.locked) throw new Error(`A camada "${layer.name}" está bloqueada.`);
  if (!layerAllows(layer, object.type)) throw new Error(`A camada "${layer.name}" não aceita o tipo "${object.type}".`);
  project.objects.push(object);
}

export function moveObjectsToLayer(project, objectIds, targetLayerId) {
  const target = project.layers.find(layer => layer.id === targetLayerId);
  if (!target || !target.visible || target.locked) throw new Error("A camada de destino não existe, está oculta ou bloqueada.");
  const moving = objectIds.map(id => project.objects.find(object => object.id === id));
  if (!moving.length || moving.some(object => !object)) throw new Error("Um ou mais objetos selecionados não existem.");
  const incompatible = moving.find(object => !layerAllows(target, object.type));
  if (incompatible) throw new Error(`A camada "${target.name}" não aceita o tipo "${incompatible.type}".`);
  const unavailableSource = moving.find(object => {
    const layer = project.layers.find(item => item.id === object.layerId);
    return object.locked || !layer?.visible || layer.locked;
  });
  if (unavailableSource) throw new Error("Desbloqueie objetos e camadas de origem visíveis antes de transferir objetos.");
  const sourceLayers = moving.map(object => project.layers.find(layer => layer.id === object.layerId));
  if (sourceLayers.some(layer => !layer || layer.floorId !== target.floorId)) {
    throw new Error("Objetos não podem ser transferidos entre andares.");
  }
  const movingIds = new Set(moving.map(object => object.id));
  if (project.terrainSurfaces?.some(surface =>
    movingIds.has(surface.beforeObjectId) && surface.layerId !== target.id)) {
    throw new Error("Desvincule a âncora raster antes de mover o objeto para outra camada.");
  }
  const previousLayerIds = moving.map(object => object.layerId);
  for (const object of moving) object.layerId = target.id;
  try {
    validateProject(project);
  } catch (error) {
    moving.forEach((object, index) => { object.layerId = previousLayerIds[index]; });
    throw error;
  }
  return moving;
}

export function sortLayers(project) {
  return [...project.layers].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

function cloneProjectForValidation(value) {
  const project = structuredClone({
    ...value,
    assets: [],
    objects: [],
    terrainSurfaces: []
  });
  project.assets = Array.isArray(value.assets)
    ? value.assets.map(asset => asset && typeof asset === "object" ? { ...asset } : asset)
    : value.assets;
  project.objects = Array.isArray(value.objects)
    ? value.objects.map(object => {
      if (!object || typeof object !== "object") return structuredClone(object);
      const { pathRaster, ...metadata } = object;
      const copy = structuredClone(metadata);
      if (pathRaster) copy.pathRaster = pathRaster;
      return copy;
    })
    : value.objects;
  project.terrainSurfaces = Array.isArray(value.terrainSurfaces)
    ? value.terrainSurfaces.map(surface => {
      if (!surface || typeof surface !== "object") return structuredClone(surface);
      const { tiles, ...metadata } = surface;
      const copy = structuredClone(metadata);
      if (Array.isArray(tiles)) copy.tiles = tiles.slice();
      else if (tiles !== undefined) copy.tiles = structuredClone(tiles);
      return copy;
    })
    : value.terrainSurfaces;
  return project;
}

function normalizeTerrainAnchors(project, originalFormatVersion) {
  if (originalFormatVersion >= 4 || !Array.isArray(project.terrainSurfaces) ||
      !Array.isArray(project.objects)) return;
  const objectsById = new Map(project.objects
    .filter(object => object && typeof object.id === "string")
    .map(object => [object.id, object]));
  for (const surface of project.terrainSurfaces) {
    if (!surface?.beforeObjectId) continue;
    const anchor = objectsById.get(surface.beforeObjectId);
    if (!anchor || anchor.layerId !== surface.layerId) surface.beforeObjectId = null;
  }
}

function deterministicLegacyFloorId(projectId) {
  const source = `${String(projectId)}:atlas-floor-v4`;
  const seeds = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  const words = seeds.map(seed => {
    let hash = seed >>> 0;
    for (let index = 0; index < source.length; index++) {
      hash ^= source.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  });
  const hex = words.join("").split("");
  hex[12] = "5";
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const value = hex.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20, 32)}`;
}

function migrateProjectV3ToV4(project, originalFormatVersion) {
  if (originalFormatVersion >= 4) return;
  const floor = {
    id: deterministicLegacyFloorId(project.id),
    name: "Andar 1",
    order: 0,
    visible: true
  };
  project.floors = [floor];
  for (const layer of project.layers) {
    layer.floorId = floor.id;
    layer.backgroundFill = layer.type === "background";
  }
}

function migrateTextLayers(project) {
  const textObjects = project.objects.filter(object => object?.type === "text");
  const textLayers = project.layers.filter(layer => layer?.type === "text");
  if (textLayers.length) {
    const target = sortLayers(project).find(layer => layer.type === "text");
    for (const object of textObjects) {
      if (project.layers.find(layer => layer.id === object.layerId)?.type !== "text") object.layerId = target.id;
    }
    return;
  }

  const sourceIds = new Set(textObjects.map(object => object.layerId));
  const sources = sortLayers(project).filter(layer => sourceIds.has(layer.id));
  if (!sources.length) {
    const drawing = sortLayers(project).find(layer => layer.type === "drawing");
    if (drawing) sources.push(drawing);
  }
  const textLayerBySource = new Map();
  const orderedLayers = [];
  for (const layer of sortLayers(project)) {
    orderedLayers.push(layer);
    if (!sources.includes(layer)) continue;
    const textLayer = createLayer("text", 0,
      sources.length > 1 ? `Texto — ${layer.name}` : "Texto");
    textLayer.visible = layer.visible;
    textLayer.locked = layer.locked;
    textLayer.opacity = layer.opacity;
    textLayerBySource.set(layer.id, textLayer);
    orderedLayers.push(textLayer);
  }
  for (const [index, layer] of orderedLayers.entries()) layer.order = index;
  project.layers = orderedLayers;
  for (const object of textObjects) {
    const target = textLayerBySource.get(object.layerId);
    if (target) object.layerId = target.id;
  }
}

function migrateLegacyVisibility(project) {
  if (project.formatVersion >= FORMAT_VERSION) return;
  if (Array.isArray(project.objects)) {
    project.objects = project.objects.filter(object =>
      object?.type !== "fog" && object?.type !== "viewpoint");
    for (const object of project.objects) delete object.blocksVision;
  }
  if (Array.isArray(project.layers)) {
    project.layers = project.layers.filter(layer => layer?.type !== "fog");
  }
  delete project.fog;
}

export function newObject(type, layer, values = {}) {
  if (!LAYER_TYPES[layer?.type]?.accepted.includes(type)) {
    throw new Error(`Camada incompatível com objeto "${type}".`);
  }
  return {
    id: crypto.randomUUID(),
    type,
    layerId: layer.id,
    x: 0, y: 0, w: 40, h: 40,
    rotation: 0,
    opacity: 1,
    locked: false,
    color: "#dcaa70",
    points: [],
    ...(type === "wall" ? { wallMode: "line", wallClosed: false, thickness: 8 } : {}),
    ...values
  };
}

function embeddedPngDimensions(dataUrl) {
  const prefix = "data:image/png;base64,";
  if (!dataUrl.startsWith(prefix)) return null;
  try {
    const header = atob(dataUrl.slice(prefix.length, prefix.length + 32));
    if (header.length < 24 || header.slice(0, 8) !== "\x89PNG\r\n\x1a\n" || header.slice(12, 16) !== "IHDR") return null;
    const bytes = Uint8Array.from(header, character => character.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  } catch {
    return null;
  }
}

export function validateProject(value, { clone: shouldClone = true } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("O arquivo não contém um projeto válido.");
  const originalFormatVersion = value.formatVersion;
  if (![...LEGACY_FORMAT_VERSIONS, FORMAT_VERSION].includes(originalFormatVersion)) {
    throw new Error(`Versão de projeto não suportada: ${String(originalFormatVersion)}.`);
  }
  const project = validateProjectCandidate(
    cloneProjectForValidation(value), originalFormatVersion);
  if (shouldClone) return project;
  for (const key of Object.keys(value)) delete value[key];
  Object.assign(value, project);
  return value;
}

function validateProjectCandidate(project, originalFormatVersion) {
  migrateLegacyVisibility(project);
  project.terrainSurfaces ??= [];
  normalizeTerrainAnchors(project, originalFormatVersion);
  if (project.background === undefined) project.background = { color: "#4d5c41", texture: "grass" };
  if (project.grid) {
    project.grid.selectionMode ??= "intersect";
    project.grid.align ??= false;
  }
  project.lighting ??= {};
  if (typeof project.lighting !== "object" || Array.isArray(project.lighting)) {
    throw new Error("As configurações de iluminação do projeto são inválidas.");
  }
  project.lighting.enabled ??= false;
  project.lighting.ambient ??= 0.32;
  project.lighting.opacity ??= 0.82;
  const dayNightDefaults = {
    enabled: false, period: "day", intensity: 0.45, nightIntensity: 0.45, transition: 0,
    color: "#fff4d6", colorOverride: false, angle: 135, softness: 18, shadowLength: 500
  };
  project.lighting.dayNight ??= {};
  for (const [key, value] of Object.entries(dayNightDefaults)) project.lighting.dayNight[key] ??= value;
  project.toolSettings ??= {};
  if (typeof project.toolSettings !== "object" || Array.isArray(project.toolSettings)) {
    throw new Error("As configurações das ferramentas do projeto são inválidas.");
  }
  project.toolSettings.terrainColor ??= "#62764e";
  project.toolSettings.terrainColorEnabled ??= false;
  project.toolSettings.terrainNoiseColor ??= "#ffffff";
  project.toolSettings.terrainBlend ??= { mode: "paint", width: 32, intensity: 0.8 };
  if (!project.toolSettings.terrainBlend || typeof project.toolSettings.terrainBlend !== "object" ||
      !["paint", "blend"].includes(project.toolSettings.terrainBlend.mode) ||
      !Number.isFinite(project.toolSettings.terrainBlend.width) ||
      project.toolSettings.terrainBlend.width < 2 || project.toolSettings.terrainBlend.width > 120 ||
      !Number.isFinite(project.toolSettings.terrainBlend.intensity) ||
      project.toolSettings.terrainBlend.intensity < 0 || project.toolSettings.terrainBlend.intensity > 1) {
    throw new Error("As configurações de mistura do terreno são inválidas.");
  }
  project.toolSettings.eraser ??= {};
  if (typeof project.toolSettings.eraser !== "object" || Array.isArray(project.toolSettings.eraser)) {
    throw new Error("As configurações da borracha são inválidas.");
  }
  project.toolSettings.eraser.size ??= 32;
  project.toolSettings.eraser.shape ??= "circle";
  for (const kind of ["riverEdge", "roadEdge"]) {
    project.toolSettings[kind] ??= {};
    if (typeof project.toolSettings[kind] !== "object" || Array.isArray(project.toolSettings[kind])) {
      throw new Error("As configurações de borda dos caminhos são inválidas.");
    }
    project.toolSettings[kind].intensity ??= 1;
    project.toolSettings[kind].width ??= 1;
    project.toolSettings[kind].opacity ??= 1;
    project.toolSettings[kind].noise ??= 0;
    project.toolSettings[kind].softness ??= 0;
    project.toolSettings[kind].noiseColor ??= "#ffffff";
  }
  if (Array.isArray(project.objects)) {
    for (const object of project.objects) {
      if (object?.type === "light") {
        object.radius ??= 220;
        object.intensity ??= 0.85;
        object.enabled ??= true;
        object.color ??= "#ffc26c";
        object.blocksLight ??= false;
      }
      if (object?.type === "wall") {
        object.wallMode ??= object.points?.length > 2 ? "polyline" : "line";
        object.wallClosed ??= false;
        object.thickness ??= 8;
      }
    }
  }
  if (typeof project.id !== "string" || typeof project.name !== "string" || project.name.length > 80) throw new Error("O projeto não contém identificador e nome válidos.");
  if (!Number.isInteger(project.width) || !Number.isInteger(project.height) ||
      project.width < 100 || project.height < 100 ||
      project.width > MAX_MAP_DIMENSION || project.height > MAX_MAP_DIMENSION ||
      project.width * project.height > MAX_MAP_PIXELS) {
    throw new Error(`As dimensões precisam estar entre 100 e ${MAX_MAP_DIMENSION.toLocaleString("pt-BR")} pixels por lado.`);
  }
  if (!Array.isArray(project.layers) || !Array.isArray(project.objects) ||
      !Array.isArray(project.terrainSurfaces) || !Array.isArray(project.assets)) {
    throw new Error("O projeto deve incluir camadas, objetos, superfícies de terreno e assets em formato de lista.");
  }
  if (project.terrainSurfaces.length > MAX_PROJECT_TERRAIN_SURFACES) {
    throw new Error("O projeto excede o limite local de superfícies raster de terreno.");
  }
  if (new Set(project.layers.map(layer => layer?.order)).size !== project.layers.length) {
    project.layers = [...project.layers].sort((a, b) => {
      const legacyOrder = ["background", "drawing", "text", "assets", "occlusion", "lighting"];
      return legacyOrder.indexOf(a?.type) - legacyOrder.indexOf(b?.type) ||
        (a?.order ?? 0) - (b?.order ?? 0);
    }).map((layer, order) => ({ ...layer, order }));
  }
  migrateTextLayers(project);
  migrateProjectV3ToV4(project, originalFormatVersion);
  if (project.layers.length > 100 || Object.keys(LAYER_TYPES).some(type =>
    !project.layers.some(layer => layer?.type === type))) {
    throw new Error("O projeto deve preservar as seis camadas lógicas obrigatórias e respeitar o limite local de camadas.");
  }
  if (project.objects.length > MAX_PROJECT_OBJECTS) throw new Error("O projeto excede o limite local de objetos.");
  const layerIds = new Set();
  for (const layer of project.layers) {
    if (!layer || typeof layer.id !== "string" || !Object.hasOwn(LAYER_TYPES, layer.type) ||
        typeof layer.name !== "string" || layer.name.length > 100 || typeof layer.visible !== "boolean" ||
        typeof layer.locked !== "boolean" || !Number.isFinite(layer.order) ||
        !Number.isFinite(layer.opacity) || layer.opacity < 0 || layer.opacity > 1 ||
        (layer.floorId !== null && typeof layer.floorId !== "string") ||
        typeof layer.backgroundFill !== "boolean" ||
        (layer.backgroundFill && layer.type !== "background")) {
      throw new Error("Uma camada do projeto contém dados inválidos.");
    }
    if (layerIds.has(layer.id)) throw new Error("O projeto contém identificadores de camada duplicados.");
    layerIds.add(layer.id);
  }
  if (!Array.isArray(project.floors) || project.floors.length < 1) {
    throw new Error("O projeto deve incluir pelo menos um andar.");
  }
  const floorIds = new Set();
  const floorOrders = new Set();
  const floorNames = new Set();
  let visibleFloorCount = 0;
  for (const floor of project.floors) {
    if (!floor || typeof floor.id !== "string" || !floor.id || floor.id.length > 100 ||
        typeof floor.name !== "string" || !floor.name.trim() || floor.name.trim().length > 80 ||
        !Number.isInteger(floor.order) || typeof floor.visible !== "boolean") {
      throw new Error("Um andar contém identificador, nome, ordem ou visibilidade inválidos.");
    }
    floor.name = floor.name.trim();
    const normalizedName = floor.name.toLowerCase();
    if (floorIds.has(floor.id) || floorOrders.has(floor.order) || floorNames.has(normalizedName)) {
      throw new Error("Os IDs, nomes e ordens dos andares precisam ser únicos.");
    }
    floorIds.add(floor.id);
    floorOrders.add(floor.order);
    floorNames.add(normalizedName);
    if (floor.visible) visibleFloorCount++;
  }
  if (!visibleFloorCount) throw new Error("Pelo menos um andar precisa permanecer visível.");
  for (const layer of project.layers) {
    if (layer.floorId !== null && !floorIds.has(layer.floorId)) {
      throw new Error("Uma camada referencia um andar inexistente.");
    }
  }
  for (const floor of project.floors) {
    if (Object.keys(LAYER_TYPES).some(type =>
      !project.layers.some(layer => layer.floorId === floor.id && layer.type === type))) {
      throw new Error(`O andar "${floor.name}" precisa manter uma camada própria de cada tipo lógico.`);
    }
  }
  let terrainTileCount = 0;
  let terrainDataUrlCharacters = 0;
  const surfaceIds = new Set();
  for (const surface of project.terrainSurfaces) {
    if (!surface || typeof surface.id !== "string" || surfaceIds.has(surface.id) ||
        !layerIds.has(surface.layerId) || !Array.isArray(surface.tiles) ||
        surface.tiles.length > 40_000 ||
        (surface.terrainMaterial !== undefined &&
          (typeof surface.terrainMaterial !== "string" ||
            !/^[a-z0-9][a-z0-9-]{0,63}$/.test(surface.terrainMaterial))) ||
        (surface.beforeObjectId !== null && surface.beforeObjectId !== undefined &&
          typeof surface.beforeObjectId !== "string")) {
      throw new Error("Uma superfície de terreno contém metadados inválidos.");
    }
    surfaceIds.add(surface.id);
    const tileCoordinates = new Set();
    for (const tile of surface.tiles) {
      terrainTileCount++;
      if (!tile || !Number.isInteger(tile.x) || !Number.isInteger(tile.y) ||
          Math.abs(tile.x) > MAX_MAP_DIMENSION / 512 + 1 ||
          Math.abs(tile.y) > MAX_MAP_DIMENSION / 512 + 1 ||
          typeof tile.dataUrl !== "string" || !tile.dataUrl.startsWith("data:image/png;base64,")) {
        throw new Error("Uma região raster de terreno não contém coordenadas ou PNG embutido válidos.");
      }
      const coordinate = `${tile.x},${tile.y}`;
      if (tileCoordinates.has(coordinate)) throw new Error("Uma superfície de terreno contém tiles duplicados.");
      tileCoordinates.add(coordinate);
      const dimensions = embeddedPngDimensions(tile.dataUrl);
      if (!dimensions || dimensions.width !== 512 || dimensions.height !== 512) {
        throw new Error("Os tiles persistidos de terreno devem ser PNGs íntegros de 512 × 512 px.");
      }
      terrainDataUrlCharacters += tile.dataUrl.length;
      if (exceedsTerrainSurfaceLimits({
        surfaceCount: project.terrainSurfaces.length,
        tileCount: terrainTileCount,
        encodedCharacters: terrainDataUrlCharacters
      })) {
        throw new Error("Os dados rasterizados do terreno excedem o limite local de 100 MB.");
      }
    }
  }
  if (exceedsTerrainSurfaceLimits({
    surfaceCount: project.terrainSurfaces.length,
    tileCount: terrainTileCount,
    encodedCharacters: terrainDataUrlCharacters
  })) {
    throw new Error("O projeto excede os limites locais de superfícies e tiles rasterizados de terreno.");
  }
  const objectIds = new Set();
  let pathRasterTileCount = 0;
  let pathRasterCharacters = 0;
  for (const object of project.objects) {
    if (!object || typeof object.id !== "string" || typeof object.type !== "string" ||
        !layerIds.has(object.layerId) || !layerAllows(project.layers.find(layer => layer.id === object.layerId), object.type) ||
        ![object.x, object.y, object.w, object.h, object.rotation, object.opacity].every(Number.isFinite) ||
        Math.abs(object.x) > MAX_MAP_DIMENSION * 2 || Math.abs(object.y) > MAX_MAP_DIMENSION * 2 ||
        object.w < 0 || object.h < 0 || object.w > MAX_MAP_DIMENSION * 2 || object.h > MAX_MAP_DIMENSION * 2 ||
        Math.abs(object.rotation) > 360_000 || object.opacity < 0 || object.opacity > 1 ||
        (object.color !== undefined && !/^#[0-9a-f]{6}$/i.test(object.color)) ||
        (object.outlineColor !== undefined && !/^#[0-9a-f]{6}$/i.test(object.outlineColor)) ||
        (object.texture !== undefined && object.texture !== null && !["grass", "dirt", "sand", "stone", "snow"].includes(object.texture)) ||
        (object.textureScale !== undefined && (!Number.isFinite(object.textureScale) || object.textureScale < 0.05 || object.textureScale > 20)) ||
        (object.textureRotation !== undefined && (!Number.isFinite(object.textureRotation) || Math.abs(object.textureRotation) > 360)) ||
        (object.textureOffsetX !== undefined && (!Number.isFinite(object.textureOffsetX) || Math.abs(object.textureOffsetX) > MAX_MAP_DIMENSION)) ||
        (object.textureOffsetY !== undefined && (!Number.isFinite(object.textureOffsetY) || Math.abs(object.textureOffsetY) > MAX_MAP_DIMENSION)) ||
        (object.open !== undefined && typeof object.open !== "boolean") ||
        (object.wallClosed !== undefined && typeof object.wallClosed !== "boolean") ||
        (object.wallMode !== undefined && !["line", "bezier", "polyline"].includes(object.wallMode)) ||
        (object.thickness !== undefined && (!Number.isFinite(object.thickness) || object.thickness < 1 || object.thickness > 5000)) ||
        (object.enabled !== undefined && typeof object.enabled !== "boolean") ||
        (object.isTerrain !== undefined && typeof object.isTerrain !== "boolean") ||
        (object.brushSize !== undefined && (!Number.isFinite(object.brushSize) || object.brushSize < 1 || object.brushSize > 5000)) ||
        (object.strokeWidth !== undefined && (!Number.isFinite(object.strokeWidth) || object.strokeWidth < 0 || object.strokeWidth > 5000)) ||
        (object.brushMode !== undefined && !["soft", "organic"].includes(object.brushMode)) ||
        (object.brushPreset !== undefined && !["hard-round", "soft", "organic", "rough-chalk", "granular", "scattered", "textured", "broken-edge"].includes(object.brushPreset)) ||
        (object.softness !== undefined && (!Number.isFinite(object.softness) || object.softness < 0 || object.softness > 100)) ||
        (object.roughness !== undefined && (!Number.isFinite(object.roughness) || object.roughness < 0 || object.roughness > 1)) ||
        (object.seed !== undefined && (!Number.isInteger(object.seed) || object.seed < 0 || object.seed > 0xffffffff)) ||
        (object.noisePatternId !== undefined && object.noisePatternId !== null &&
          (typeof object.noisePatternId !== "string" || !/^[a-z0-9][a-z0-9-]{1,63}$/.test(object.noisePatternId))) ||
        (object.noiseColor !== undefined && !/^#[0-9a-f]{6}$/i.test(object.noiseColor)) ||
        (object.noisePatternScale !== undefined && (!Number.isFinite(object.noisePatternScale) ||
          object.noisePatternScale < 0.05 || object.noisePatternScale > 20)) ||
        (object.noisePatternRotation !== undefined && (!Number.isFinite(object.noisePatternRotation) ||
          Math.abs(object.noisePatternRotation) > 360)) ||
        (object.noisePatternOffsetX !== undefined && (!Number.isFinite(object.noisePatternOffsetX) ||
          Math.abs(object.noisePatternOffsetX) > MAX_MAP_DIMENSION)) ||
        (object.noisePatternOffsetY !== undefined && (!Number.isFinite(object.noisePatternOffsetY) ||
          Math.abs(object.noisePatternOffsetY) > MAX_MAP_DIMENSION)) ||
        (object.noiseIntensity !== undefined && (!Number.isFinite(object.noiseIntensity) ||
          object.noiseIntensity < 0 || object.noiseIntensity > 1)) ||
        (object.intensity !== undefined && (!Number.isFinite(object.intensity) || object.intensity < 0 || object.intensity > 1)) ||
        (object.darkness !== undefined && (!Number.isFinite(object.darkness) || object.darkness < 0 || object.darkness > 1)) ||
        (object.feather !== undefined && (!Number.isFinite(object.feather) || object.feather < 0 || object.feather > 200)) ||
        (object.active !== undefined && typeof object.active !== "boolean") ||
        (object.blocksLight !== undefined && typeof object.blocksLight !== "boolean") ||
        (object.blocksWalls !== undefined && typeof object.blocksWalls !== "boolean") ||
        (object.occlusionMode !== undefined && !["bounds", "polygon", "alpha"].includes(object.occlusionMode)) ||
        (object.occlusionPoints !== undefined && (!Array.isArray(object.occlusionPoints) ||
          object.occlusionPoints.length < 3 || object.occlusionPoints.length > 1000 ||
          object.occlusionPoints.some(point => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
            point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1))) ||
        (object.lightPasses !== undefined && typeof object.lightPasses !== "boolean") ||
        (object.mirrorX !== undefined && typeof object.mirrorX !== "boolean") ||
        (object.radius !== undefined && (!Number.isFinite(object.radius) || object.radius < 1 || object.radius > MAX_MAP_DIMENSION)) ||
        !Array.isArray(object.points) || object.points.length > 20000) {
      throw new Error("Um objeto do projeto contém dados inválidos ou aponta para uma camada incompatível.");
    }
    if (objectIds.has(object.id)) throw new Error("O projeto contém identificadores de objeto duplicados.");
    objectIds.add(object.id);
    if (object.pathRaster !== undefined) {
      if (object.type !== "path" || object.creationMode !== "freehand" ||
          object.pathRaster?.version !== 1 ||
          object.pathRaster.tileSize !== 512 || !Array.isArray(object.pathRaster.tiles) ||
          object.pathRaster.tiles.length < 1 || object.pathRaster.tiles.length > 40_000) {
        throw new Error("Um caminho contém uma superfície raster incompatível ou inválida.");
      }
      const coordinates = new Set();
      for (const tile of object.pathRaster.tiles) {
        pathRasterTileCount++;
        if (!tile || !Number.isInteger(tile.x) || !Number.isInteger(tile.y) ||
            tile.x % 512 !== 0 || tile.y % 512 !== 0 ||
            Math.abs(tile.x) > MAX_MAP_DIMENSION * 2 ||
            Math.abs(tile.y) > MAX_MAP_DIMENSION * 2 ||
            typeof tile.dataUrl !== "string" || !tile.dataUrl.startsWith("data:image/png;base64,")) {
          throw new Error("Um tile raster de caminho contém coordenadas ou PNG inválidos.");
        }
        const coordinate = `${tile.x},${tile.y}`;
        if (coordinates.has(coordinate)) throw new Error("Um caminho raster contém tiles duplicados.");
        coordinates.add(coordinate);
        const dimensions = embeddedPngDimensions(tile.dataUrl);
        if (!dimensions || dimensions.width !== 512 || dimensions.height !== 512) {
          throw new Error("Os tiles raster de caminhos devem ser PNGs íntegros de 512 × 512 px.");
        }
        pathRasterCharacters += tile.dataUrl.length;
        if (pathRasterCharacters > 100 * 1024 * 1024) {
          throw new Error("Os caminhos rasterizados excedem o limite local de 100 MB.");
        }
      }
    }
    if ((object.terrainColor !== undefined && !/^#[0-9a-f]{6}$/i.test(object.terrainColor)) ||
        (object.brushShape !== undefined && !["circle", "square"].includes(object.brushShape))) {
      throw new Error("Uma pincelada de terreno contém cor ou formato de apagamento inválido.");
    }
    if (object.type === "path" && object.creationMode !== undefined &&
        !["bezier", "freehand"].includes(object.creationMode)) {
      throw new Error("O modo de criação do caminho é inválido.");
    }
    if (object.type === "wall" && (object.points.length < 2 ||
        (object.wallClosed && object.points.length < 3))) {
      throw new Error("Uma parede precisa de pelo menos dois pontos distintos.");
    }
    for (const point of object.points) {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || Math.abs(point.x) > 1_000 || Math.abs(point.y) > 1_000) {
        throw new Error("O projeto contém coordenadas inválidas.");
      }
      for (const handle of ["controlIn", "controlOut"]) {
        if (point[handle] !== undefined &&
            (!((object.type === "path" && object.creationMode === "bezier") ||
              (object.type === "wall" && object.wallMode === "bezier")) ||
              !point[handle] || !Number.isFinite(point[handle].x) || !Number.isFinite(point[handle].y) ||
              Math.abs(point[handle].x) > 1_000 || Math.abs(point[handle].y) > 1_000)) {
          throw new Error("O projeto contém alças Bézier inválidas.");
        }
      }
    }
    if (object.type === "image" && typeof object.assetId !== "string") throw new Error("Uma imagem do projeto não possui asset válido.");
    if (object.type === "lightRegion" && object.points.length < 3) {
      throw new Error("Uma área de iluminação precisa de pelo menos três vértices.");
    }
    if (object.type === "path" && (object.points.length < 2 ||
        !["road", "river"].includes(object.pathKind) ||
        !Number.isFinite(object.pathWidth) || object.pathWidth < 2 || object.pathWidth > 1000 ||
        (object.edgeStyle !== undefined && !["classic", "soft", "outlined", "blended", "worn"].includes(object.edgeStyle)) ||
        ["edgeIntensity", "edgeWidth", "edgeOpacity", "edgeNoise", "edgeSoftness"].some(key =>
          object[key] !== undefined && !Number.isFinite(object[key])) ||
        (object.edgeIntensity !== undefined && (object.edgeIntensity < 0 || object.edgeIntensity > 1)) ||
        (object.edgeWidth !== undefined && (object.edgeWidth < 0 || object.edgeWidth > 2)) ||
        (object.edgeOpacity !== undefined && (object.edgeOpacity < 0 || object.edgeOpacity > 1)) ||
        (object.edgeNoise !== undefined && (object.edgeNoise < 0 || object.edgeNoise > 1)) ||
        (object.edgeSoftness !== undefined && (object.edgeSoftness < 0 || object.edgeSoftness > 100)) ||
        (object.texture !== undefined && object.texture !== null &&
          !["grass", "dirt", "sand", "stone", "snow"].includes(object.texture)))) {
      throw new Error("Um caminho cartográfico contém geometria ou propriedades inválidas.");
    }
    if (object.type === "text" && (typeof object.text !== "string" || object.text.length > 10000 ||
        !Number.isFinite(object.fontSize) || object.fontSize < 4 || object.fontSize > 512 ||
        typeof object.fontFamily !== "string" || object.fontFamily.length > 100 ||
        typeof object.bold !== "boolean" || typeof object.italic !== "boolean" ||
        !["left", "center", "right"].includes(object.textAlign) ||
        (object.wrap !== undefined && typeof object.wrap !== "boolean") ||
        (object.textBaseline !== undefined && !["top", "middle", "bottom"].includes(object.textBaseline)))) {
      throw new Error("Um objeto de texto contém propriedades inválidas.");
    }
  }
  if (pathRasterTileCount > 40_000) {
    throw new Error("O projeto excede o limite local de 40.000 tiles raster de caminhos.");
  }
  const objectsById = new Map(project.objects.map(object => [object.id, object]));
  for (const surface of project.terrainSurfaces) {
    if (!surface.beforeObjectId) continue;
    const anchor = objectsById.get(surface.beforeObjectId);
    if (!anchor || anchor.layerId !== surface.layerId) {
      throw new Error("Uma superfície de terreno está ancorada a um objeto inexistente ou de outra camada.");
    }
  }
  validateWallTopology(project);
  const assetIds = new Set();
  let totalAssetCharacters = 0;
  for (const asset of project.assets) {
    if (asset && typeof asset.dataUrl === "string" &&
        asset.dataUrl.startsWith("data:application/octet-stream;base64,")) {
      const inspection = inspectEmbeddedPng(asset.dataUrl);
      if (inspection.valid) asset.dataUrl = normalizeLegacyPngDataUrl(asset.dataUrl, inspection);
    }
    if (!asset || typeof asset.id !== "string" || typeof asset.name !== "string" ||
        typeof asset.dataUrl !== "string" || !asset.dataUrl.startsWith("data:image/png;base64,") ||
        asset.dataUrl.length > MAX_ASSET_EMBEDDED_CHARS ||
        !Number.isInteger(asset.width) || !Number.isInteger(asset.height) ||
        asset.width < 1 || asset.height < 1 || asset.width > MAX_ASSET_SIDE || asset.height > MAX_ASSET_SIDE ||
        asset.width * asset.height > MAX_ASSET_PIXELS) {
      throw new Error(`O asset "${asset?.name ?? "sem nome"}" tem conteúdo PNG inválido ou excede os limites de segurança.`);
    }
    const png = inspectEmbeddedPng(asset.dataUrl);
    if (!png.valid) {
      throw new Error(`O asset "${asset.name}" não é um PNG íntegro: ${png.reason}.`);
    }
    if (png.width > MAX_ASSET_SIDE || png.height > MAX_ASSET_SIDE ||
        png.width * png.height > MAX_ASSET_PIXELS ||
        png.width !== asset.width || png.height !== asset.height) {
      throw new Error(`O asset "${asset.name}" contém dimensões PNG incompatíveis ou excede o limite seguro de ${MAX_ASSET_SIDE} px por lado e ${MAX_ASSET_PIXELS / 1_000_000} megapixels.`);
    }
    totalAssetCharacters += asset.dataUrl.length;
    if (projectAssetCharacterCountExceedsLimit(totalAssetCharacters)) {
      throw new Error("O tamanho total dos assets ultrapassa 100 MiB.");
    }
    if (assetIds.has(asset.id)) throw new Error("O projeto contém assets com identificadores repetidos.");
    assetIds.add(asset.id);
  }
  for (const object of project.objects) {
    if (object.type === "image" && !assetIds.has(object.assetId)) throw new Error("Uma imagem do mapa referencia um asset ausente.");
    if (object.fillAssetId !== undefined && object.fillAssetId !== null && !assetIds.has(object.fillAssetId)) {
      throw new Error("Um preenchimento de textura referencia um asset ausente.");
    }
  }
  if (!project.background || !/^#[0-9a-f]{6}$/i.test(project.background.color) ||
      (project.background.texture !== null && !["grass", "dirt", "sand", "stone", "snow"].includes(project.background.texture)) ||
      !project.grid || !Number.isFinite(project.grid.size) || project.grid.size < 8 || project.grid.size > 256 ||
      !["square", "hex"].includes(project.grid.shape) || typeof project.grid.visible !== "boolean" ||
      typeof project.grid.snap !== "boolean" || typeof project.grid.align !== "boolean" ||
      !["intersect", "contained"].includes(project.grid.selectionMode) || !Number.isFinite(project.grid.opacity) ||
      project.grid.opacity < 0 || project.grid.opacity > 1 ||
      !Number.isFinite(project.grid.distance) || project.grid.distance < 1 || project.grid.distance > 1000 ||
      (project.grid.color !== undefined && !/^#[0-9a-f]{6}$/i.test(project.grid.color)) ||
      !project.lighting || !Number.isFinite(project.lighting.ambient) || project.lighting.ambient < 0 || project.lighting.ambient > 1 ||
      typeof project.lighting.enabled !== "boolean" ||
      !project.lighting.dayNight || typeof project.lighting.dayNight.enabled !== "boolean" ||
      !["day", "dawn", "dusk", "night"].includes(project.lighting.dayNight.period) ||
      !/^#[0-9a-f]{6}$/i.test(project.lighting.dayNight.color) ||
      typeof project.lighting.dayNight.colorOverride !== "boolean" ||
      !["intensity", "nightIntensity", "transition", "angle", "softness", "shadowLength"].every(key => Number.isFinite(project.lighting.dayNight[key])) ||
      project.lighting.dayNight.intensity < 0 || project.lighting.dayNight.intensity > 1 ||
      project.lighting.dayNight.nightIntensity < 0 || project.lighting.dayNight.nightIntensity > 1 ||
      project.lighting.dayNight.transition < 0 || project.lighting.dayNight.transition > 1 ||
      project.lighting.dayNight.angle < 0 || project.lighting.dayNight.angle > 360 ||
      project.lighting.dayNight.softness < 0 || project.lighting.dayNight.softness > 100 ||
      project.lighting.dayNight.shadowLength < 0 || project.lighting.dayNight.shadowLength > 5000) {
    throw new Error("As configurações de grade ou iluminação são inválidas.");
  }
  if (!/^#[0-9a-f]{6}$/i.test(project.toolSettings.terrainColor) ||
      !/^#[0-9a-f]{6}$/i.test(project.toolSettings.terrainNoiseColor) ||
      typeof project.toolSettings.terrainColorEnabled !== "boolean" ||
      !Number.isFinite(project.toolSettings.eraser.size) || project.toolSettings.eraser.size < 2 ||
      project.toolSettings.eraser.size > 500 ||
      !["circle", "square"].includes(project.toolSettings.eraser.shape) ||
      ["riverEdge", "roadEdge"].some(kind => {
        const edge = project.toolSettings[kind];
        return !Number.isFinite(edge.intensity) || edge.intensity < 0 || edge.intensity > 1 ||
          !/^#[0-9a-f]{6}$/i.test(edge.noiseColor) ||
          !Number.isFinite(edge.width) || edge.width < 0 || edge.width > 2 ||
          !Number.isFinite(edge.opacity) || edge.opacity < 0 || edge.opacity > 1 ||
          !Number.isFinite(edge.noise) || edge.noise < 0 || edge.noise > 1 ||
          !Number.isFinite(edge.softness) || edge.softness < 0 || edge.softness > 100;
      })) {
    throw new Error("As configurações de cor, borracha ou borda são inválidas.");
  }
  project.formatVersion = FORMAT_VERSION;
  return project;
}
