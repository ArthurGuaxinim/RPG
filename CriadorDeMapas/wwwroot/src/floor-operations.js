import { removeWallRelationships } from "./wall-topology.js";
import { validateProject } from "./model.js";

function cloneForFloorOperation(project) {
  const candidate = {
    ...structuredClone({
      ...project,
      assets: [],
      objects: [],
      terrainSurfaces: []
    }),
    assets: project.assets.slice(),
    objects: project.objects.map(object => {
      if (!object || typeof object !== "object") return structuredClone(object);
      const { pathRaster, ...metadata } = object;
      const copy = structuredClone(metadata);
      if (pathRaster) copy.pathRaster = pathRaster;
      return copy;
    }),
    terrainSurfaces: project.terrainSurfaces.map(surface => ({
      ...structuredClone({ ...surface, tiles: undefined }),
      tiles: surface.tiles.slice()
    }))
  };
  return candidate;
}

function floorById(project, floorId) {
  const floor = project.floors?.find(item => item.id === floorId);
  if (!floor) throw new Error("O andar selecionado não existe.");
  return floor;
}

export function resolveVisibleFloor(floors, referenceOrder = null) {
  const visible = floors.filter(floor => floor.visible).sort((a, b) => a.order - b.order);
  if (!visible.length) return null;
  if (Number.isFinite(referenceOrder)) {
    return visible.find(floor => floor.order > referenceOrder) ?? visible.at(-1);
  }
  return visible.at(-1);
}

function uniqueFloorName(project, base) {
  const names = new Set(project.floors.map(floor => floor.name.toLowerCase()));
  let name = `${base} (cópia)`;
  let suffix = 2;
  while (names.has(name.toLowerCase())) name = `${base} (cópia ${suffix++})`;
  return name;
}

export function floorDuplicationImpact(project, floorId) {
  const floor = floorById(project, floorId);
  const layerIds = new Set(project.layers.filter(layer => layer.floorId === floor.id)
    .map(layer => layer.id));
  return {
    floor,
    layers: [...layerIds],
    objects: project.objects.filter(object => layerIds.has(object.layerId)),
    surfaces: project.terrainSurfaces.filter(surface => layerIds.has(surface.layerId))
  };
}

export function prepareFloorDuplication(project, floorId) {
  const impact = floorDuplicationImpact(project, floorId);
  if (project.layers.length + impact.layers.length > 100) {
    throw new Error("A duplicação excederia o limite atual de 100 camadas.");
  }
  const candidate = cloneForFloorOperation(project);
  const floor = {
    ...structuredClone(impact.floor),
    id: crypto.randomUUID(),
    name: uniqueFloorName(candidate, impact.floor.name),
    order: Math.max(-1, ...candidate.floors.map(item => item.order)) + 1,
    visible: true
  };
  candidate.floors.push(floor);
  const sourceLayerIds = new Set(impact.layers);
  const layerIds = new Map();
  const orderedLayers = [...candidate.layers].sort((a, b) => a.order - b.order);
  const copiesBySource = new Map();
  for (const source of orderedLayers.filter(layer => sourceLayerIds.has(layer.id))) {
    const copy = {
      ...source,
      id: crypto.randomUUID(),
      name: `${source.name} (cópia)`,
      floorId: floor.id
    };
    layerIds.set(source.id, copy.id);
    copiesBySource.set(source.id, copy);
  }
  candidate.layers = orderedLayers.flatMap(layer =>
    copiesBySource.has(layer.id) ? [layer, copiesBySource.get(layer.id)] : [layer])
    .map((layer, order) => ({ ...layer, order }));

  const objectIds = new Map(impact.objects.map(object => [object.id, crypto.randomUUID()]));
  const nodeIds = new Map();
  const segmentIds = new Map();
  for (const object of impact.objects) {
    for (const id of object.wallTopology?.nodeIds ?? []) {
      if (!nodeIds.has(id)) nodeIds.set(id, crypto.randomUUID());
    }
    for (const id of object.wallTopology?.segmentIds ?? []) {
      if (!segmentIds.has(id)) segmentIds.set(id, crypto.randomUUID());
    }
  }
  const copies = impact.objects.map(source => {
    const { pathRaster, ...metadata } = source;
    const copy = structuredClone(metadata);
    copy.id = objectIds.get(source.id);
    copy.layerId = layerIds.get(source.layerId);
    if (pathRaster) copy.pathRaster = pathRaster;
    if (copy.wallTopology) {
      copy.wallTopology.nodeIds = copy.wallTopology.nodeIds.map(id => nodeIds.get(id));
      copy.wallTopology.segmentIds = copy.wallTopology.segmentIds.map(id => segmentIds.get(id));
    }
    if (copy.wallConnection) {
      const wallId = objectIds.get(copy.wallConnection.wallId);
      const segmentId = segmentIds.get(copy.wallConnection.segmentId);
      if (!wallId || !segmentId) {
        throw new Error("A cópia do andar encontrou uma abertura ligada a uma parede de outro escopo.");
      }
      copy.wallConnection.wallId = wallId;
      copy.wallConnection.segmentId = segmentId;
    }
    return copy;
  });
  candidate.objects.push(...copies);

  for (const surface of impact.surfaces) {
    const copy = {
      ...structuredClone({ ...surface, tiles: undefined }),
      id: crypto.randomUUID(),
      layerId: layerIds.get(surface.layerId),
      tiles: surface.tiles.slice()
    };
    if (surface.beforeObjectId) {
      const anchorId = objectIds.get(surface.beforeObjectId);
      if (!anchorId) throw new Error("A cópia do andar encontrou uma âncora externa não remapeável.");
      copy.beforeObjectId = anchorId;
    }
    candidate.terrainSurfaces.push(copy);
  }

  const validated = validateProject(candidate);
  return { project: validated, floor: validated.floors.find(item => item.id === floor.id) };
}

export function floorRemovalImpact(project, floorId) {
  const floor = floorById(project, floorId);
  const layerIds = new Set(project.layers.filter(layer => layer.floorId === floor.id)
    .map(layer => layer.id));
  const objects = project.objects.filter(object => layerIds.has(object.layerId));
  const objectIds = new Set(objects.map(object => object.id));
  const removedWalls = objects.filter(object => object.type === "wall");
  const removedSegments = new Set(removedWalls.flatMap(wall =>
    wall.wallTopology?.segmentIds ?? []));
  return {
    floor,
    layers: [...layerIds],
    objects,
    surfaces: project.terrainSurfaces.filter(surface => layerIds.has(surface.layerId)),
    externalConnections: project.objects.filter(object => !objectIds.has(object.id) &&
      object.wallConnection &&
      (objectIds.has(object.wallConnection.wallId) || removedSegments.has(object.wallConnection.segmentId))),
    externalAnchors: project.terrainSurfaces.filter(surface =>
      !layerIds.has(surface.layerId) && objectIds.has(surface.beforeObjectId))
  };
}

export function prepareFloorRemoval(project, floorId, { moveToFloorId = null } = {}) {
  if (project.floors.length <= 1) throw new Error("O projeto precisa manter pelo menos um andar.");
  const impact = floorRemovalImpact(project, floorId);
  const candidate = cloneForFloorOperation(project);
  if (moveToFloorId !== null) {
    if (moveToFloorId === floorId) throw new Error("Escolha outro andar como destino.");
    floorById(candidate, moveToFloorId);
    const removedLayerIds = new Set(impact.layers);
    candidate.layers = candidate.layers.map(layer => removedLayerIds.has(layer.id)
      ? { ...layer, floorId: moveToFloorId }
      : layer);
  } else {
    const removedObjectIds = new Set(impact.objects.map(object => object.id));
    removeWallRelationships(candidate, removedObjectIds);
    const removedLayerIds = new Set(impact.layers);
    candidate.objects = candidate.objects.filter(object => !removedObjectIds.has(object.id));
    candidate.layers = candidate.layers.filter(layer => !removedLayerIds.has(layer.id));
    candidate.terrainSurfaces = candidate.terrainSurfaces
      .filter(surface => !removedLayerIds.has(surface.layerId))
      .map(surface => removedObjectIds.has(surface.beforeObjectId)
        ? { ...surface, beforeObjectId: null }
        : surface);
  }
  candidate.floors = candidate.floors
    .filter(floor => floor.id !== impact.floor.id)
    .sort((a, b) => a.order - b.order)
    .map((floor, order) => ({ ...floor, order }));
  const validated = validateProject(candidate);
  return { project: validated, impact, movedToFloorId: moveToFloorId };
}
