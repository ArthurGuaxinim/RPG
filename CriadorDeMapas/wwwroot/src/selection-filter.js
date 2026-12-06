export const SELECTABLE_OBJECT_TYPES = Object.freeze([
  "image", "text", "draw", "polygon", "terrain", "path",
  "wall", "door", "window", "light", "lightRegion"
]);

export const SELECTION_TYPE_LABELS = Object.freeze({
  image: "Imagens e tokens",
  text: "Textos",
  draw: "Desenhos",
  polygon: "Formas",
  terrain: "Terrenos",
  path: "Estradas e rios",
  wall: "Paredes",
  door: "Portas",
  window: "Janelas",
  light: "Fontes de luz",
  lightRegion: "Áreas de luz"
});

export function normalizeSelectionFilter(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return Object.fromEntries(SELECTABLE_OBJECT_TYPES.map(type => [
    type, typeof source[type] === "boolean" ? source[type] : true
  ]));
}

export function selectionFilterForTypes(types) {
  const selected = new Set(Array.isArray(types) ? types : []);
  return Object.fromEntries(SELECTABLE_OBJECT_TYPES.map(type => [type, selected.has(type)]));
}

export function isSelectableObject(object, filter, project, activeFloorId) {
  if (!object || !SELECTABLE_OBJECT_TYPES.includes(object.type)) return false;
  if (!normalizeSelectionFilter(filter)[object.type]) return false;
  if (!project?.layers || !Array.isArray(project.objects)) return false;
  const layer = project.layers.find(item => item.id === object.layerId);
  if (!layer?.visible || layer.locked || object.locked) return false;
  if (layer.floorId !== null && layer.floorId !== activeFloorId) return false;
  return true;
}

export function filterSelectableObjects(objects, filter, project, activeFloorId) {
  if (!Array.isArray(objects)) return [];
  return objects.filter(object => isSelectableObject(object, filter, project, activeFloorId));
}
