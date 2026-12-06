import {
  createLayer, MAX_PROJECT_OBJECTS, MAX_PROJECT_TERRAIN_SURFACES, sortLayers, validateProject
} from "./model.js";
import { removeWallRelationships, remapWallRelationships } from "./wall-topology.js";

function cloneObjectMetadata(object) {
  const { pathRaster, ...metadata } = object;
  const copy = structuredClone(metadata);
  if (pathRaster) copy.pathRaster = pathRaster;
  return copy;
}

function cloneProjectForOperation(project) {
  const candidate = structuredClone({
    ...project,
    assets: [],
    objects: [],
    terrainSurfaces: []
  });
  candidate.assets = project.assets.slice();
  candidate.objects = project.objects.map(cloneObjectMetadata);
  candidate.terrainSurfaces = project.terrainSurfaces.map(surface => ({
    ...structuredClone({ ...surface, tiles: [] }),
    tiles: surface.tiles.slice()
  }));
  return candidate;
}

export function detachTerrainAnchorsFromObjects(project, objectIds) {
  const removedIds = new Set(objectIds);
  for (const surface of project.terrainSurfaces) {
    if (removedIds.has(surface.beforeObjectId)) surface.beforeObjectId = null;
  }
}

export function layerDuplicationImpact(project, layerId) {
  const layer = project.layers.find(item => item.id === layerId);
  if (!layer) throw new Error("A camada a duplicar não existe.");
  const objects = project.objects.filter(object => object.layerId === layerId);
  const objectIds = new Set(objects.map(object => object.id));
  const wallIds = new Set(objects.filter(object => object.type === "wall").map(object => object.id));
  const externalConnections = objects.filter(object =>
    (object.type === "door" || object.type === "window") &&
    object.wallConnection && !wallIds.has(object.wallConnection.wallId));
  const externalAnchors = project.terrainSurfaces.filter(surface =>
    surface.layerId === layerId && surface.beforeObjectId &&
    !objectIds.has(surface.beforeObjectId));
  return {
    layer,
    objects,
    surfaces: project.terrainSurfaces.filter(surface => surface.layerId === layerId),
    externalConnections,
    externalAnchors
  };
}

export function prepareLayerDuplication(project, layerId, {
  unlinkExternalConnections = false,
  detachExternalAnchors = false
} = {}) {
  const impact = layerDuplicationImpact(project, layerId);
  if (project.layers.length >= 100) throw new Error("O projeto atingiria o limite local de 100 camadas.");
  if (project.objects.length + impact.objects.length > MAX_PROJECT_OBJECTS) {
    throw new Error("A duplicação excederia o limite local de objetos.");
  }
  if (project.terrainSurfaces.length + impact.surfaces.length > MAX_PROJECT_TERRAIN_SURFACES) {
    throw new Error("A duplicação excederia o limite local de superfícies raster de terreno.");
  }
  if (impact.externalConnections.length && !unlinkExternalConnections) {
    throw new Error("A camada contém portas ou janelas vinculadas a paredes externas; confirme explicitamente a cópia sem esses vínculos.");
  }
  if (impact.externalAnchors.length && !detachExternalAnchors) {
    throw new Error("A camada contém superfícies ancoradas a objetos externos; confirme explicitamente que elas passarão ao fim da camada duplicada.");
  }

  const candidate = cloneProjectForOperation(project);
  const sourceLayer = candidate.layers.find(layer => layer.id === layerId);
  const copy = {
    ...sourceLayer,
    id: crypto.randomUUID(),
    name: `${sourceLayer.name.slice(0, 90)} (cópia)`,
    order: 0,
    visible: true,
    locked: false
  };
  const orderedLayers = sortLayers(candidate);
  orderedLayers.splice(orderedLayers.findIndex(layer => layer.id === layerId) + 1, 0, copy);
  orderedLayers.forEach((layer, order) => { layer.order = order; });
  candidate.layers.push(copy);

  const sourceObjects = candidate.objects.filter(object => object.layerId === layerId);
  const copiedObjects = sourceObjects.map(source => ({
    ...cloneObjectMetadata(source),
    id: crypto.randomUUID(),
    layerId: copy.id,
    locked: false
  }));
  remapWallRelationships(sourceObjects, copiedObjects);
  candidate.objects.push(...copiedObjects);

  const objectIds = new Map(sourceObjects.map((source, index) => [source.id, copiedObjects[index].id]));
  const copiedSurfaces = candidate.terrainSurfaces
    .filter(surface => surface.layerId === layerId)
    .map(surface => {
      const copied = {
        ...surface,
        id: crypto.randomUUID(),
        layerId: copy.id,
        tiles: surface.tiles.slice()
      };
      if (copied.beforeObjectId) {
        const remappedAnchor = objectIds.get(copied.beforeObjectId);
        copied.beforeObjectId = remappedAnchor ??
          (detachExternalAnchors ? null : copied.beforeObjectId);
      }
      return copied;
    });
  candidate.terrainSurfaces.push(...copiedSurfaces);

  validateProject(candidate, { clone: false });
  return {
    project: candidate,
    layer: copy,
    objectIds: copiedObjects.map(object => object.id),
    surfaceIds: copiedSurfaces.map(surface => surface.id),
    impact
  };
}

export function layerRemovalImpact(project, layerId) {
  const layer = project.layers.find(item => item.id === layerId);
  if (!layer) throw new Error("A camada a excluir não existe.");
  const objects = project.objects.filter(object => object.layerId === layerId);
  const objectIds = new Set(objects.map(object => object.id));
  const wallIds = new Set(objects.filter(object => object.type === "wall").map(object => object.id));
  const removedSegmentIds = new Set(objects
    .filter(object => object.type === "wall")
    .flatMap(wall => wall.wallTopology?.segmentIds ?? []));
  const externalConnections = project.objects.filter(object =>
    !objectIds.has(object.id) && object.wallConnection &&
    (wallIds.has(object.wallConnection.wallId) || removedSegmentIds.has(object.wallConnection.segmentId)));
  const externalAnchors = project.terrainSurfaces.filter(surface =>
    surface.layerId !== layerId && surface.beforeObjectId && objectIds.has(surface.beforeObjectId));
  return {
    layer,
    objects,
    surfaces: project.terrainSurfaces.filter(surface => surface.layerId === layerId),
    externalConnections,
    externalAnchors
  };
}

export function prepareLayerRemoval(project, layerId, {
  detachExternalAnchors = false
} = {}) {
  const impact = layerRemovalImpact(project, layerId);
  if (project.layers.filter(layer => layer.type === impact.layer.type).length <= 1) {
    throw new Error("A última camada de cada sistema não pode ser excluída.");
  }
  if (impact.externalAnchors.length && !detachExternalAnchors) {
    throw new Error("Há superfícies em outras camadas ancoradas a objetos desta camada; confirme explicitamente que elas passarão ao fim da camada.");
  }

  const candidate = cloneProjectForOperation(project);
  const removedObjectIds = new Set(impact.objects.map(object => object.id));
  removeWallRelationships(candidate, removedObjectIds);
  detachTerrainAnchorsFromObjects(candidate, removedObjectIds);
  candidate.objects = candidate.objects.filter(object => object.layerId !== layerId);
  candidate.terrainSurfaces = candidate.terrainSurfaces
    .filter(surface => surface.layerId !== layerId);
  candidate.layers = candidate.layers.filter(layer => layer.id !== layerId);
  sortLayers(candidate).forEach((layer, order) => { layer.order = order; });

  validateProject(candidate, { clone: false });
  return { project: candidate, impact };
}
