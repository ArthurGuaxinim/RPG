import { LAYER_TYPES, layerAllows, sortLayers } from "./model.js";

const preferredLayerTypes = {
  draw: "drawing",
  line: "drawing",
  polygon: "drawing",
  road: "drawing",
  river: "drawing",
  terrain: "background",
  image: "assets",
  text: "text",
  wall: "occlusion",
  door: "occlusion",
  window: "occlusion",
  light: "lighting",
  lightRegion: "lighting"
};

export function objectTypeForTool(tool, modes = {}) {
  if (tool === "road" || tool === "river") return "path";
  if (tool === "line") return modes.line === "wall" ? "wall" : "line";
  if (tool === "polygon") return modes.polygon === "walls" ? "wall" : "polygon";
  if (tool === "terrain") return modes.terrain === "polygon" ? "polygon" : "terrain";
  if (tool === "stamp") return "image";
  if (Object.hasOwn(preferredLayerTypes, tool)) return tool;
  return null;
}

export function layerTypeForObjectType(objectType) {
  return Object.entries(LAYER_TYPES).find(([, definition]) =>
    definition.accepted.includes(objectType))?.[0] ?? null;
}

export function resolveToolLayer(project, tool, activeLayerId, modes = {}, floorId = null) {
  const objectType = objectTypeForTool(tool, modes);
  if (!objectType) return { status: "unrestricted", objectType: null, layer: null, activeLayer: null };

  const requestedLayer = project.layers.find(layer => layer.id === activeLayerId) ?? null;
  const activeLayer = !floorId || requestedLayer?.floorId === floorId || requestedLayer?.floorId === null
    ? requestedLayer : null;
  const compatible = sortLayers(project).filter(layer =>
    (!floorId || layer.floorId === floorId) && layerAllows(layer, objectType));
  const canEdit = layer => layer.visible && !layer.locked;
  const preferredType = tool === "terrain" && modes.terrain === "polygon"
    ? "drawing"
    : preferredLayerTypes[tool] ??
    layerTypeForObjectType(objectType);
  if (activeLayer && layerAllows(activeLayer, objectType) && canEdit(activeLayer) &&
      (tool !== "terrain" || activeLayer.type === preferredType)) {
    return { status: "ready", objectType, layer: activeLayer, activeLayer };
  }

  const destination = compatible.find(layer => layer.type === preferredType && canEdit(layer)) ??
    compatible.find(canEdit);
  if (destination) {
    return { status: "redirect", objectType, layer: destination, activeLayer };
  }

  const layerType = layerTypeForObjectType(objectType);
  const canCreate = project.layers.length < 100;
  const unavailableReason = compatible.some(layer => !layer.visible)
    ? "hidden"
    : compatible.length ? "locked" : "missing";
  return {
    status: compatible.length ? "unavailable" : "missing",
    objectType,
    layer: compatible[0] ?? null,
    activeLayer,
    layerType,
    canCreate,
    unavailableReason
  };
}
