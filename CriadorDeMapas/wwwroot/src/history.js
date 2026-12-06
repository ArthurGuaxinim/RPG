export class DocumentHistory {
  #past = [];
  #future = [];
  #limit;

  constructor(limit = 100) {
    this.#limit = limit;
  }

  get canUndo() { return this.#past.length > 0; }
  get canRedo() { return this.#future.length > 0; }
  get isAtLimit() { return this.#past.length >= this.#limit; }

  #snapshot(value) {
    if (!Array.isArray(value?.assets) || !Array.isArray(value?.objects)) return structuredClone(value);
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

  #equal(before, after) {
    if (!Array.isArray(before?.assets) || !Array.isArray(after?.assets) ||
        !Array.isArray(before?.objects) || !Array.isArray(after?.objects)) {
      return JSON.stringify(before) === JSON.stringify(after);
    }
    if (before.assets.length !== after.assets.length ||
        before.assets.some((asset, index) => asset !== after.assets[index])) return false;
    const omitRasterTiles = value => ({
      ...value,
      assets: [],
      terrainSurfaces: [],
      objects: value.objects.map(({ pathRaster, ...object }) => object)
    });
    if (JSON.stringify(omitRasterTiles(before)) !== JSON.stringify(omitRasterTiles(after))) return false;
    if (before.objects.length !== after.objects.length ||
        before.objects.some((object, index) => {
          const previousTiles = object.pathRaster?.tiles ?? [];
          const nextTiles = after.objects[index].pathRaster?.tiles ?? [];
          return previousTiles.length !== nextTiles.length ||
            previousTiles.some((tile, tileIndex) => tile !== nextTiles[tileIndex]);
        })) return false;
    const beforeSurfaces = before.terrainSurfaces ?? [];
    const afterSurfaces = after.terrainSurfaces ?? [];
    return beforeSurfaces.length === afterSurfaces.length &&
      beforeSurfaces.every((surface, index) => {
        const next = afterSurfaces[index];
        return surface.id === next.id && surface.layerId === next.layerId &&
          surface.beforeObjectId === next.beforeObjectId &&
          surface.terrainMaterial === next.terrainMaterial &&
          surface.tiles.length === next.tiles.length &&
          surface.tiles.every((tile, tileIndex) => tile === next.tiles[tileIndex]);
      });
  }

  record(before, after) {
    if (this.#equal(before, after)) return false;
    this.#past.push({ before: this.#snapshot(before), after: this.#snapshot(after) });
    if (this.#past.length > this.#limit) this.#past.shift();
    this.#future.length = 0;
    return true;
  }

  undo() {
    const entry = this.#past.pop();
    if (!entry) return null;
    this.#future.push(entry);
    return this.#snapshot(entry.before);
  }

  redo() {
    const entry = this.#future.pop();
    if (!entry) return null;
    this.#past.push(entry);
    return this.#snapshot(entry.after);
  }

  getDiagnostics() {
    const entries = [...this.#past, ...this.#future];
    const uniqueAssets = new Set(entries.flatMap(entry =>
      [...(entry.before.assets ?? []), ...(entry.after.assets ?? [])]));
    return {
      undoEntries: this.#past.length,
      redoEntries: this.#future.length,
      retainedAssetReferences: entries.reduce((count, entry) =>
        count + (entry.before.assets?.length ?? 0) + (entry.after.assets?.length ?? 0), 0),
      uniqueAssetPayloads: uniqueAssets.size,
      uniqueAssetDataUrlCharacters: [...uniqueAssets].reduce((count, asset) => count + (asset.dataUrl?.length ?? 0), 0)
    };
  }

  clear() {
    this.#past.length = 0;
    this.#future.length = 0;
  }
}
