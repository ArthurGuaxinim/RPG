const thumbnailCache = new Map();
const thumbnailCacheMaxEntries = 120;
const thumbnailCacheMaxCharacters = 4 * 1024 * 1024;
let thumbnailCacheCharacters = 0;

function normalizeLabels(values, label, maximumCount, maximumLength) {
  if (!Array.isArray(values)) throw new Error(`${label} deve ser uma lista.`);
  const normalized = [];
  const seen = new Set();
  for (const value of values) {
    if (typeof value !== "string") throw new Error(`${label} deve conter apenas texto.`);
    const item = value.trim();
    if (!item) continue;
    if (item.length > maximumLength) throw new Error(`Cada item de ${label.toLocaleLowerCase("pt-BR")} deve ter até ${maximumLength} caracteres.`);
    const key = item.toLocaleLowerCase("pt-BR");
    if (seen.has(key)) continue;
    if (normalized.length >= maximumCount) throw new Error(`${label} aceita até ${maximumCount} itens por asset.`);
    seen.add(key);
    normalized.push(item);
  }
  return normalized;
}

export function normalizeAssetMetadata(metadata) {
  if (!metadata || typeof metadata.assetId !== "string" || !metadata.assetId.trim() || metadata.assetId.length > 200) {
    throw new Error("O asset precisa de um identificador para salvar seus metadados.");
  }
  if (typeof metadata.favorite !== "boolean") throw new Error("O estado de favorito do asset é inválido.");
  if (typeof metadata.category !== "string") throw new Error("A categoria do asset deve ser texto.");
  const category = metadata.category.trim();
  if (category.length > 100) throw new Error("A categoria do asset deve ter até 100 caracteres.");
  return {
    assetId: metadata.assetId.trim(),
    category,
    tags: normalizeLabels(metadata.tags, "Tags", 50, 50),
    favorite: metadata.favorite,
    collections: normalizeLabels(metadata.collections, "Coleções", 50, 60)
  };
}

export function getAssetLibraryFacets(assets, metadataByAssetId) {
  const categories = new Set();
  const collections = new Set();
  for (const asset of assets) {
    const metadata = metadataByAssetId.get(asset.id);
    for (const path of [asset.category, metadata?.category]) {
      if (!path) continue;
      const parts = path.split("/").filter(Boolean);
      parts.forEach((_, index) => categories.add(parts.slice(0, index + 1).join("/")));
    }
    for (const collection of metadata?.collections ?? []) collections.add(collection);
  }
  return {
    categories: [...categories].sort((a, b) => a.localeCompare(b, "pt-BR")),
    collections: [...collections].sort((a, b) => a.localeCompare(b, "pt-BR"))
  };
}

export function filterAndPageAssets(assets, metadataByAssetId, filters = {}, limit = 120) {
  const terms = String(filters.search ?? "").trim().toLocaleLowerCase("pt-BR").split(/\s+/).filter(Boolean);
  const category = String(filters.category ?? "");
  const collection = String(filters.collection ?? "");
  const format = String(filters.format ?? "").toUpperCase();
  const maximum = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  const matched = assets.filter(asset => {
    const metadata = metadataByAssetId.get(asset.id);
    const searchable = [
      asset.name, asset.filePath, asset.category, metadata?.category,
      ...(metadata?.tags ?? []), ...(metadata?.collections ?? [])
    ].filter(Boolean).join(" ").toLocaleLowerCase("pt-BR");
    const matchesSearch = terms.every(term => searchable.includes(term));
    const matchesCategory = !category || [asset.category, metadata?.category]
      .some(path => path === category || path?.startsWith(`${category}/`));
    const assetFormat = asset.type?.split("/").at(-1)?.replace("svg+xml", "SVG").toUpperCase() ?? "";
    return matchesSearch && matchesCategory &&
      (!format || assetFormat === format) &&
      (!filters.favoritesOnly || metadata?.favorite === true) &&
      (!collection || metadata?.collections?.includes(collection) === true);
  });
  return { matched, page: matched.slice(0, maximum) };
}

export function getAssetPayloadState(asset) {
  if (typeof asset?.dataUrl !== "string" || !asset.dataUrl) return "missing";
  if (!asset.dataUrl.startsWith("data:image/png;base64,") &&
      !asset.dataUrl.startsWith("data:application/octet-stream;base64,")) return "invalid";
  return "present";
}

export function prepareProjectAssetReplacement(project, sourceAssetId, targetAsset) {
  if (!project || !Array.isArray(project.objects) || !Array.isArray(project.assets) ||
      typeof sourceAssetId !== "string" || !sourceAssetId ||
      !targetAsset || typeof targetAsset.id !== "string" || !targetAsset.id ||
      targetAsset.id === sourceAssetId || getAssetPayloadState(targetAsset) !== "present") {
    throw new Error("Os assets ou o projeto não permitem preparar a substituição.");
  }
  const imageReferences = project.objects.filter(object => object.assetId === sourceAssetId).length;
  const textureReferences = project.objects.filter(object => object.fillAssetId === sourceAssetId).length;
  if (!imageReferences && !textureReferences) {
    throw new Error("O asset de origem não possui referências no projeto aberto.");
  }

  const objects = project.objects.map(object => ({
    ...object,
    ...(object.assetId === sourceAssetId ? { assetId: targetAsset.id } : {}),
    ...(object.fillAssetId === sourceAssetId ? { fillAssetId: targetAsset.id } : {})
  }));
  const assets = project.assets.some(asset => asset.id === targetAsset.id)
    ? project.assets.slice() : [...project.assets, targetAsset];
  return { objects, assets, imageReferences, textureReferences };
}

export function summarizeAssetLibrary(snapshot, thumbnailErrorIds = []) {
  const assetsById = new Map();
  for (const asset of snapshot.assets ?? []) {
    if (!asset || typeof asset.id !== "string" || !asset.id) continue;
    assetsById.set(asset.id, { ...asset });
  }
  for (const project of snapshot.projects ?? []) {
    for (const embedded of project.assetPayloads ?? []) {
      if (!embedded || typeof embedded.id !== "string" || !embedded.id) continue;
      const current = assetsById.get(embedded.id);
      if (!current || current.payloadState === "missing" && embedded.payloadState === "present") {
        assetsById.set(embedded.id, {
          id: embedded.id, name: embedded.name ?? embedded.id, source: "project",
          payloadState: embedded.payloadState
        });
      } else if (embedded.payloadState === "present") {
        current.projectPayloadAvailable = true;
      }
    }
  }

  const projectUsage = new Map();
  const prefabUsage = new Map();
  const projectNames = new Map();
  const prefabNames = new Map();
  const referenceIds = new Set();
  for (const project of snapshot.projects ?? []) {
    const projectName = String(project.name ?? project.id ?? "Projeto sem nome");
    for (const reference of project.references ?? []) {
      if (typeof reference.assetId !== "string" || !reference.assetId) continue;
      referenceIds.add(reference.assetId);
      let usage = projectUsage.get(reference.assetId);
      if (!usage) projectUsage.set(reference.assetId, usage = {
        projectIds: new Set(), objectReferences: 0, imageReferences: 0, textureReferences: 0
      });
      usage.projectIds.add(project.id ?? projectName);
      usage.objectReferences++;
      if (reference.kind === "image") usage.imageReferences++;
      if (reference.kind === "texture") usage.textureReferences++;
      let names = projectNames.get(reference.assetId);
      if (!names) projectNames.set(reference.assetId, names = new Map());
      names.set(project.id ?? projectName, projectName);
    }
  }
  for (const prefab of snapshot.prefabs ?? []) {
    const prefabName = String(prefab.name ?? prefab.id ?? "Prefab sem nome");
    const prefabIds = new Set(prefab.declaredAssetIds ?? []);
    for (const reference of prefab.references ?? []) {
      if (typeof reference.assetId !== "string" || !reference.assetId) continue;
      referenceIds.add(reference.assetId);
      prefabIds.add(reference.assetId);
      let usage = prefabUsage.get(reference.assetId);
      if (!usage) prefabUsage.set(reference.assetId, usage = {
        prefabIds: new Set(), objectReferences: 0, declaredReferences: 0
      });
      usage.objectReferences++;
    }
    for (const assetId of prefab.declaredAssetIds ?? []) {
      if (typeof assetId !== "string" || !assetId) continue;
      referenceIds.add(assetId);
      let usage = prefabUsage.get(assetId);
      if (!usage) prefabUsage.set(assetId, usage = {
        prefabIds: new Set(), objectReferences: 0, declaredReferences: 0
      });
      usage.declaredReferences++;
    }
    for (const assetId of prefabIds) {
      const usage = prefabUsage.get(assetId);
      usage?.prefabIds.add(prefab.id ?? prefabName);
      let names = prefabNames.get(assetId);
      if (!names) prefabNames.set(assetId, names = new Map());
      names.set(prefab.id ?? prefabName, prefabName);
    }
  }

  const errors = new Set(thumbnailErrorIds);
  const usageCountCertain = (snapshot.incompleteRecords ?? 0) === 0;
  const assets = [...assetsById.values()].map(asset => {
    const project = projectUsage.get(asset.id);
    const prefab = prefabUsage.get(asset.id);
    const payloadState = asset.payloadState ?? getAssetPayloadState(asset);
    const originUnavailable = asset.source === "missing";
    return {
      ...asset,
      payloadState,
      projectCount: project?.projectIds.size ?? 0,
      projectIds: [...(project?.projectIds ?? [])],
      objectReferences: project?.objectReferences ?? 0,
      imageReferences: project?.imageReferences ?? 0,
      textureReferences: project?.textureReferences ?? 0,
      prefabCount: prefab?.prefabIds.size ?? 0,
      prefabObjectReferences: prefab?.objectReferences ?? 0,
      declaredPrefabReferences: prefab?.declaredReferences ?? 0,
      usageCountCertain,
      projectNames: [...(projectNames.get(asset.id)?.values() ?? [])],
      prefabNames: [...(prefabNames.get(asset.id)?.values() ?? [])],
      unusedInScannedRecords: !project && !prefab,
      originUnavailable,
      thumbnailErrorObserved: errors.has(asset.id)
    };
  }).sort((a, b) => String(a.name ?? a.id).localeCompare(String(b.name ?? b.id), "pt-BR"));

  const missingReferences = [...referenceIds]
    .filter(id => {
      const asset = assetsById.get(id);
      return !asset || ((asset.payloadState ?? getAssetPayloadState(asset)) !== "present" &&
        !asset.projectPayloadAvailable);
    })
    .map(id => ({
      id,
      asset: assetsById.get(id) ?? null,
      projectNames: [...(projectNames.get(id)?.values() ?? [])],
      prefabNames: [...(prefabNames.get(id)?.values() ?? [])]
    }));
  const contentAddressed = assets.filter(asset =>
    !asset.folderId && /^[a-f\d]{64}$/i.test(asset.id));
  const pathAddressed = assets.filter(asset => asset.folderId || asset.source === "folder" || asset.source === "missing");
  const sharedContentIdentities = contentAddressed.filter(asset =>
    asset.projectCount + asset.prefabCount > 1);
  const duplicateIdentityGroups = sharedContentIdentities.map(asset => ({
    id: asset.id,
    name: asset.name ?? asset.id,
    projectNames: asset.projectNames,
    prefabNames: asset.prefabNames,
    objectReferences: asset.objectReferences + asset.prefabObjectReferences
  }));
  return {
    coverage: {
      projectsScanned: (snapshot.projects ?? []).length,
      prefabsScanned: (snapshot.prefabs ?? []).length,
      incompleteRecords: snapshot.incompleteRecords ?? 0,
      complete: usageCountCertain,
      scope: "Projetos e prefabs locais no IndexedDB; o projeto aberto usa seu estado atual em memória."
    },
    identity: {
      contentAddressedCount: contentAddressed.length,
      pathAddressedCount: pathAddressed.length,
      duplicateGroups: [],
      sharedContentIdentities: duplicateIdentityGroups,
      explanation: "Uploads idênticos usam SHA-256 dos bytes e convergem para um único assetId. Assets de pasta usam pasta/caminho; cópias em caminhos diferentes não são comparadas por conteúdo. Pastas de upload não são re-hashadas nesta auditoria."
    },
    assets,
    unusedAssets: assets.filter(asset => asset.unusedInScannedRecords),
    missingReferences,
    unavailableOrigins: assets.filter(asset => asset.originUnavailable),
    invalidPayloads: assets.filter(asset => asset.payloadState === "invalid"),
    observedThumbnailErrors: assets.filter(asset => asset.thumbnailErrorObserved),
    unverifiedFolderOrigins: assets.filter(asset => asset.source === "folder"),
    unverifiedPayloads: assets.filter(asset =>
      asset.payloadState === "present" && !asset.thumbnailErrorObserved)
  };
}

export function assetPathDetails(path) {
  const parts = String(path).replaceAll("\\", "/").split("/").filter(part => part && part !== "." && part !== "..");
  const name = parts.at(-1) ?? "";
  return { name, category: parts.slice(0, -1).join("/"), path: parts.join("/") };
}

export function getAssetThumbnail(asset) {
  const entry = thumbnailCache.get(asset.id);
  if (!entry) return null;
  if (entry.sourceDataUrl !== asset.dataUrl) {
    thumbnailCacheCharacters -= entry.dataUrl.length;
    thumbnailCache.delete(asset.id);
    return null;
  }
  thumbnailCache.delete(asset.id);
  thumbnailCache.set(asset.id, entry);
  return entry.dataUrl;
}

export function setAssetThumbnail(asset, dataUrl) {
  const previous = thumbnailCache.get(asset.id);
  if (previous) {
    thumbnailCacheCharacters -= previous.dataUrl.length;
    thumbnailCache.delete(asset.id);
  }
  if (!dataUrl || dataUrl.length > thumbnailCacheMaxCharacters) return false;
  while (thumbnailCache.size >= thumbnailCacheMaxEntries ||
      thumbnailCacheCharacters + dataUrl.length > thumbnailCacheMaxCharacters) {
    const oldest = thumbnailCache.entries().next().value;
    if (!oldest) break;
    thumbnailCacheCharacters -= oldest[1].dataUrl.length;
    thumbnailCache.delete(oldest[0]);
  }
  thumbnailCache.set(asset.id, { sourceDataUrl: asset.dataUrl, dataUrl });
  thumbnailCacheCharacters += dataUrl.length;
  return true;
}

export function getAssetThumbnailDiagnostics() {
  return {
    entries: thumbnailCache.size,
    dataUrlCharacters: thumbnailCacheCharacters,
    maxEntries: thumbnailCacheMaxEntries,
    maxCharacters: thumbnailCacheMaxCharacters
  };
}

export async function* walkAssetDirectory(directory, prefix = "") {
  for await (const [name, entry] of directory.entries()) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (entry.kind === "directory") yield* walkAssetDirectory(entry, path);
    else if (entry.kind === "file") yield { file: await entry.getFile(), path };
  }
}

export function reconcileFolderAssets(current, discovered, folderId, referencedIds) {
  const updates = new Map(discovered.map(asset => [asset.id, asset]));
  const retained = [];
  const removedIds = [];
  for (const asset of current) {
    if (asset.source !== "folder" && asset.source !== "missing" || asset.folderId !== folderId) {
      retained.push(asset);
      continue;
    }
    const replacement = updates.get(asset.id);
    if (replacement) {
      retained.push(replacement);
      updates.delete(asset.id);
      continue;
    }
    if (referencedIds.has(asset.id)) retained.push({ ...asset, source: "missing" });
    else removedIds.push(asset.id);
  }
  return { assets: [...retained, ...updates.values()], removedIds };
}
