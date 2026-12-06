import { objectBounds } from "./geometry.js";
import { LAYER_TYPES, layerAllows } from "./model.js";
import { createWallTopology, validateWallTopology } from "./wall-topology.js";

export const PREFAB_FORMAT_VERSION = 1;
export const MAX_PREFAB_OBJECTS = 10_000;

function mirrorPoints(points) {
  return points.map(point => ({
    ...point,
    x: 1 - point.x,
    ...(point.controlIn ? { controlIn: { ...point.controlIn, x: 1 - point.controlIn.x } } : {}),
    ...(point.controlOut ? { controlOut: { ...point.controlOut, x: 1 - point.controlOut.x } } : {})
  }));
}

export function validatePrefab(prefab) {
  if (!prefab || prefab.formatVersion !== PREFAB_FORMAT_VERSION ||
      typeof prefab.id !== "string" || !prefab.id ||
      typeof prefab.name !== "string" || !prefab.name.trim() || prefab.name.length > 80 ||
      typeof prefab.category !== "string" || prefab.category.length > 60 ||
      !Number.isFinite(prefab.width) || prefab.width <= 0 ||
      !Number.isFinite(prefab.height) || prefab.height <= 0 ||
      !Array.isArray(prefab.layers) || !Array.isArray(prefab.objects) ||
      prefab.objects.length === 0 || prefab.objects.length > MAX_PREFAB_OBJECTS ||
      !Array.isArray(prefab.assetReferences)) {
    throw new Error("O prefab contém metadados inválidos ou uma versão incompatível.");
  }
  const layers = new Map();
  const sourceObjectIds = new Set();
  for (const layer of prefab.layers) {
    if (!layer || typeof layer.id !== "string" || !layer.id ||
        typeof layer.name !== "string" || !Object.hasOwn(LAYER_TYPES, layer.type) ||
        !Number.isFinite(layer.order)) {
      throw new Error("O prefab contém uma camada de origem inválida.");
    }
    if (layers.has(layer.id)) throw new Error("O prefab contém camadas de origem duplicadas.");
    layers.set(layer.id, layer);
  }
  for (const object of prefab.objects) {
    const sourceLayer = layers.get(object?.sourceLayerId);
    if (!sourceLayer || typeof object.type !== "string" ||
        !layerAllows({ type: sourceLayer.type }, object.type) ||
        ![object.x, object.y, object.w, object.h, object.rotation].every(Number.isFinite) ||
        object.w < 0 || object.h < 0 || !Array.isArray(object.points) ||
        (object.mirrorX !== undefined && typeof object.mirrorX !== "boolean")) {
      throw new Error("O prefab contém um objeto inválido ou incompatível com sua camada.");
    }
    if (object.sourceObjectId !== undefined &&
        (typeof object.sourceObjectId !== "string" || !object.sourceObjectId ||
          object.sourceObjectId.length > 100 || sourceObjectIds.has(object.sourceObjectId))) {
      throw new Error("O prefab contém identificadores de origem inválidos ou duplicados.");
    }
    if (object.sourceObjectId !== undefined) sourceObjectIds.add(object.sourceObjectId);
  }
  const references = new Set();
  for (const reference of prefab.assetReferences) {
    if (!reference || typeof reference.id !== "string" || !reference.id ||
        typeof reference.name !== "string" || references.has(reference.id)) {
      throw new Error("O prefab contém referências de asset inválidas ou duplicadas.");
    }
    references.add(reference.id);
  }
  for (const object of prefab.objects) {
    for (const id of [object.assetId, object.fillAssetId]) {
      if (typeof id === "string" && id && !references.has(id)) {
        throw new Error("O prefab não declarou uma referência de asset usada por seus objetos.");
      }
    }
  }
  validateWallTopology({
    objects: prefab.objects.map((object, index) => ({
      ...object,
      id: object.sourceObjectId ?? `prefab-object-${index}`
    }))
  });
  return prefab;
}

export function createPrefab({ name, category = "", objects, layers, assets }) {
  const normalizedName = String(name ?? "").trim();
  const normalizedCategory = String(category ?? "").trim();
  if (!normalizedName || normalizedName.length > 80 || normalizedCategory.length > 60) {
    throw new Error("Informe um nome de até 80 caracteres e uma categoria de até 60 caracteres.");
  }
  if (!Array.isArray(objects) || !objects.length || objects.length > MAX_PREFAB_OBJECTS) {
    throw new Error(`Selecione entre 1 e ${MAX_PREFAB_OBJECTS} objetos para criar um prefab.`);
  }
  const selectedIds = new Set(objects.map(object => object.layerId));
  const sourceLayers = layers.filter(layer => selectedIds.has(layer.id)).map(layer => ({
    id: layer.id, name: layer.name, type: layer.type, order: layer.order
  }));
  const layerIds = new Set(sourceLayers.map(layer => layer.id));
  const bounds = objects.map(objectBounds).reduce((combined, current) => ({
    x: Math.min(combined.x, current.x),
    y: Math.min(combined.y, current.y),
    right: Math.max(combined.right, current.x + current.w),
    bottom: Math.max(combined.bottom, current.y + current.h)
  }), { x: Infinity, y: Infinity, right: -Infinity, bottom: -Infinity });
  const width = Math.max(bounds.right - bounds.x, 1);
  const height = Math.max(bounds.bottom - bounds.y, 1);
  const prefabObjectIds = new Map(objects.map(object => [object.id, crypto.randomUUID()]));
  const objectSnapshots = objects.map(object => {
    if (!layerIds.has(object.layerId)) throw new Error("Um objeto selecionado não pertence a uma camada válida.");
    const { id, layerId, ...snapshot } = structuredClone(object);
    delete snapshot.pathRaster;
    return {
      ...snapshot, x: object.x - bounds.x, y: object.y - bounds.y,
      sourceLayerId: layerId, sourceObjectId: prefabObjectIds.get(id)
    };
  });
  for (const snapshot of objectSnapshots) {
    if (snapshot.wallConnection) {
      const prefabWallId = prefabObjectIds.get(snapshot.wallConnection.wallId);
      if (!prefabWallId) delete snapshot.wallConnection;
      else snapshot.wallConnection = { ...snapshot.wallConnection, wallId: prefabWallId };
    }
  }
  const referencedIds = [...new Set(objectSnapshots.flatMap(object =>
    [object.assetId, object.fillAssetId].filter(id => typeof id === "string" && id)))];
  const assetById = new Map(assets.map(asset => [asset.id, asset]));
  const assetReferences = referencedIds.map(id => ({
    id,
    name: assetById.get(id)?.name ?? id
  }));
  return validatePrefab({
    id: crypto.randomUUID(),
    formatVersion: PREFAB_FORMAT_VERSION,
    name: normalizedName,
    category: normalizedCategory,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    width,
    height,
    layers: sourceLayers,
    objects: objectSnapshots,
    assetReferences
  });
}

export function preparePrefabInsertion(prefab, {
  project, position, scale = 1, rotation = 0, mirrorX = false, assetMap = {},
  activeFloorId = null, activeLayerId = null, layerMap = {}
}) {
  validatePrefab(prefab);
  if (!project || !Array.isArray(project.layers) || !Array.isArray(project.assets) ||
      !Number.isFinite(position?.x) || !Number.isFinite(position?.y) ||
      !Number.isFinite(scale) || scale < 0.05 || scale > 20 ||
      !Number.isFinite(rotation) || Math.abs(rotation) > 360_000 ||
      typeof mirrorX !== "boolean") {
    throw new Error("As configurações de inserção do prefab são inválidas.");
  }
  const projectAssets = new Map(project.assets.map(asset => [asset.id, asset]));
  const resolvedAssets = new Map();
  for (const reference of prefab.assetReferences) {
    const mappedId = projectAssets.has(reference.id)
      ? reference.id
      : Object.hasOwn(assetMap, reference.id) ? assetMap[reference.id] : undefined;
    if (!mappedId || !projectAssets.has(mappedId)) {
      throw new Error(`O asset "${reference.name}" não está no projeto. Escolha explicitamente um asset substituto.`);
    }
    resolvedAssets.set(reference.id, mappedId);
  }
  const targetLayers = new Map();
  const usedTargets = new Set();
  for (const sourceLayer of [...prefab.layers].sort((a, b) => a.order - b.order)) {
    const candidates = project.layers
      .filter(layer => layer.type === sourceLayer.type && layer.visible && !layer.locked &&
        (!activeFloorId ? true :
          layer.floorId === activeFloorId || (layer.floorId === null && layer.id === activeLayerId)))
      .sort((a, b) => (a.id === activeLayerId ? -1 : 0) - (b.id === activeLayerId ? -1 : 0) ||
        a.order - b.order);
    const mappedId = layerMap[sourceLayer.id];
    const mapped = mappedId ? candidates.find(layer => layer.id === mappedId) : null;
    if (mappedId && (!mapped || usedTargets.has(mapped.id))) {
      throw new Error(`O mapeamento da camada "${sourceLayer.name}" é inválido ou já está em uso.`);
    }
    const available = candidates.filter(layer => !usedTargets.has(layer.id));
    const activeTarget = available.find(layer => layer.id === activeLayerId);
    const target = mapped ?? activeTarget ?? (available.length === 1 ? available[0] : null);
    if (!target && available.length > 1) {
      throw new Error(`O prefab tem várias camadas compatíveis com "${sourceLayer.name}". Escolha explicitamente o destino.`);
    }
    if (!target) {
      throw new Error(`Não há camada visível e desbloqueada do tipo "${LAYER_TYPES[sourceLayer.type].label}" no andar ativo para inserir este prefab.`);
    }
    targetLayers.set(sourceLayer.id, target);
    usedTargets.add(target.id);
  }
  const radians = rotation * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const inserted = prefab.objects.map(snapshot => {
    const object = structuredClone(snapshot);
    const sourceLayerId = object.sourceLayerId;
    delete object.sourceLayerId;
    delete object.sourceObjectId;
    object.id = crypto.randomUUID();
    object.layerId = targetLayers.get(sourceLayerId).id;
    for (const key of ["assetId", "fillAssetId"]) {
      if (typeof object[key] === "string") object[key] = resolvedAssets.get(object[key]);
    }
    const width = object.w * scale;
    const height = object.h * scale;
    const centerX = object.x + object.w / 2 - prefab.width / 2;
    const centerY = object.y + object.h / 2 - prefab.height / 2;
    const localX = (mirrorX ? -centerX : centerX) * scale;
    const localY = centerY * scale;
    const worldX = position.x + localX * cos - localY * sin;
    const worldY = position.y + localX * sin + localY * cos;
    object.x = worldX - width / 2;
    object.y = worldY - height / 2;
    object.w = width;
    object.h = height;
    object.rotation = rotation + (mirrorX ? -object.rotation : object.rotation);
    if (mirrorX) {
      object.points = mirrorPoints(object.points);
      if (Array.isArray(object.occlusionPoints)) object.occlusionPoints = mirrorPoints(object.occlusionPoints);
      if (object.type === "image" || object.type === "text") object.mirrorX = !object.mirrorX;
    }
    return object;
  });
  const insertedBySourceId = new Map();
  const nodeIds = new Map();
  const segmentIds = new Map();
  for (let index = 0; index < prefab.objects.length; index++) {
    const source = prefab.objects[index];
    const object = inserted[index];
    if (source.sourceObjectId) insertedBySourceId.set(source.sourceObjectId, object);
    if (object.type !== "wall") continue;
    const freshTopology = createWallTopology(object);
    const sourceTopology = source.wallTopology;
    if (sourceTopology) {
      freshTopology.nodeIds = sourceTopology.nodeIds.map(sourceNodeId => {
        if (!nodeIds.has(sourceNodeId)) nodeIds.set(sourceNodeId, crypto.randomUUID());
        return nodeIds.get(sourceNodeId);
      });
      if (source.sourceObjectId) {
        sourceTopology.segmentIds.forEach((sourceSegmentId, segmentIndex) => {
          segmentIds.set(`${source.sourceObjectId}:${sourceSegmentId}`,
            freshTopology.segmentIds[segmentIndex]);
        });
      }
    }
    object.wallTopology = freshTopology;
  }
  for (let index = 0; index < prefab.objects.length; index++) {
    const source = prefab.objects[index];
    const object = inserted[index];
    const connection = source.wallConnection;
    if (!connection) continue;
    const targetWall = insertedBySourceId.get(connection.wallId);
    const segmentId = segmentIds.get(`${connection.wallId}:${connection.segmentId}`);
    if (!targetWall || !segmentId) {
      delete object.wallConnection;
      continue;
    }
    object.wallConnection = {
      ...connection, wallId: targetWall.id, segmentId
    };
  }
  return inserted;
}
