const lightOcclusionTypes = new Set([
  "wall", "door", "window", "image", "polygon", "line", "draw", "terrain"
]);

export function supportsLightOcclusion(object) {
  return Boolean(object && lightOcclusionTypes.has(object.type));
}

export function effectiveBlocksLight(object) {
  return object.blocksLight ?? ["wall", "door", "window"].includes(object.type);
}

export function withLightBlockingState(object, blocksLight) {
  if (typeof blocksLight !== "boolean") {
    throw new TypeError("O estado de bloqueio de luz deve ser booleano.");
  }
  return supportsLightOcclusion(object) ? { ...object, blocksLight } : object;
}

export function summarizeLightBlockingSelection(objects, selectedIds, layers) {
  const ids = new Set(selectedIds);
  const objectsById = new Map(objects.map(object => [object.id, object]));
  const layersById = new Map(layers.map(layer => [layer.id, layer]));
  const selected = [...ids].map(id => objectsById.get(id)).filter(Boolean);
  const supported = selected.filter(supportsLightOcclusion);
  const editableCount = supported.filter(object => {
    const layer = layersById.get(object.layerId);
    return !object.locked && layer?.visible && !layer.locked;
  }).length;
  const states = new Set(supported.map(effectiveBlocksLight));
  return {
    state: states.size === 0 ? "unsupported" : states.size > 1 ? "mixed" : String(states.values().next().value),
    supportedCount: supported.length,
    editableCount,
    ignoredCount: ids.size - editableCount
  };
}

export function planLightBlockingSelection(objects, selectedIds, layers, blocksLight) {
  if (typeof blocksLight !== "boolean") {
    throw new TypeError("O estado de bloqueio de luz deve ser booleano.");
  }
  const ids = new Set(selectedIds);
  const layersById = new Map(layers.map(layer => [layer.id, layer]));
  const selectedIdsFound = new Set();
  let changedCount = 0;
  let ignoredCount = 0;
  const nextObjects = objects.map(object => {
    if (!ids.has(object.id)) return object;
    selectedIdsFound.add(object.id);
    const layer = layersById.get(object.layerId);
    if (!supportsLightOcclusion(object) || object.locked || !layer?.visible || layer.locked) {
      ignoredCount++;
      return object;
    }
    if (effectiveBlocksLight(object) === blocksLight) return object;
    changedCount++;
    return withLightBlockingState(object, blocksLight);
  });
  ignoredCount += [...ids].filter(id => !selectedIdsFound.has(id)).length;
  return {
    objects: changedCount ? nextObjects : objects,
    changedCount,
    ignoredCount
  };
}
