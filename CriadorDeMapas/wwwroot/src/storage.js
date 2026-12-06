import { validatePrefab } from "./prefabs.js";
import { getAssetPayloadState } from "./asset-library.js";

const DATABASE = "atlas-rpg-map-studio";
const DATABASE_VERSION = 3;
const PROJECT_STORE = "projects";
const ASSET_STORE = "assets";
const ASSET_METADATA_STORE = "assetMetadata";
const PREFAB_STORE = "prefabs";

export function openDatabase(databaseName = DATABASE) {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in globalThis)) {
      reject(new Error("Este navegador não oferece IndexedDB; o armazenamento local não está disponível."));
      return;
    }
    const request = indexedDB.open(databaseName, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(PROJECT_STORE)) database.createObjectStore(PROJECT_STORE, { keyPath: "id" });
      if (!database.objectStoreNames.contains(ASSET_STORE)) database.createObjectStore(ASSET_STORE, { keyPath: "id" });
      if (!database.objectStoreNames.contains(ASSET_METADATA_STORE)) {
        database.createObjectStore(ASSET_METADATA_STORE, { keyPath: "assetId" });
      }
      if (!database.objectStoreNames.contains(PREFAB_STORE)) database.createObjectStore(PREFAB_STORE, { keyPath: "id" });
    };
    request.onerror = () => reject(request.error ?? new Error("Falha ao abrir o armazenamento local."));
    request.onblocked = () => reject(new Error("Feche outras abas do Atlas para atualizar o armazenamento local."));
    request.onsuccess = () => resolve(request.result);
  });
}

function transactionRequest(database, storeName, mode, operation) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    let request;
    let result;
    try {
      request = operation(transaction.objectStore(storeName));
    } catch (error) {
      reject(error);
      return;
    }
    request.onsuccess = () => { result = request.result; };
    request.onerror = () => reject(request.error ?? new Error("Falha na operação de armazenamento local."));
    transaction.onabort = () => reject(transaction.error ?? new Error("A gravação local foi cancelada."));
    transaction.oncomplete = () => resolve(result);
  });
}

export function saveProject(database, project) {
  const snapshot = { ...project, updatedAt: new Date().toISOString() };
  return transactionRequest(database, PROJECT_STORE, "readwrite", store => store.put(snapshot));
}

export function listProjects(database) {
  return transactionRequest(database, PROJECT_STORE, "readonly", store => store.getAll()).then(projects =>
    projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  );
}

export function listProjectSummaries(database) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(PROJECT_STORE, "readonly");
    const request = transaction.objectStore(PROJECT_STORE).openCursor();
    const summaries = [];
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const project = cursor.value;
      summaries.push({
        id: project.id,
        name: project.name,
        updatedAt: project.updatedAt,
        width: project.width,
        height: project.height
      });
      cursor.continue();
    };
    request.onerror = () => reject(request.error ?? new Error("Falha ao listar os projetos locais."));
    transaction.onabort = () => reject(transaction.error ?? new Error("A leitura dos projetos locais foi cancelada."));
    transaction.oncomplete = () => resolve(summaries.sort((a, b) =>
      String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? ""))));
  });
}

export function loadProject(database, id) {
  return transactionRequest(database, PROJECT_STORE, "readonly", store => store.get(id));
}

export function deleteProject(database, id) {
  return transactionRequest(database, PROJECT_STORE, "readwrite", store => store.delete(id));
}

export function saveAsset(database, asset) {
  return transactionRequest(database, ASSET_STORE, "readwrite", store => store.put(asset));
}

export function removeAsset(database, id) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction([ASSET_STORE, ASSET_METADATA_STORE], "readwrite");
    transaction.objectStore(ASSET_STORE).delete(id);
    transaction.objectStore(ASSET_METADATA_STORE).delete(id);
    transaction.onerror = () => reject(transaction.error ?? new Error("Falha ao remover o asset local."));
    transaction.onabort = () => reject(transaction.error ?? new Error("A remoção do asset foi cancelada."));
    transaction.oncomplete = () => resolve();
  });
}

export function listAssets(database) {
  return transactionRequest(database, ASSET_STORE, "readonly", store => store.getAll());
}

function assetInventoryEntry(asset) {
  return {
    id: asset?.id,
    name: asset?.name ?? asset?.id,
    type: asset?.type ?? "",
    source: asset?.source ?? "upload",
    folderId: asset?.folderId ?? "",
    filePath: asset?.filePath ?? "",
    payloadState: getAssetPayloadState(asset)
  };
}

function projectInventoryEntry(project, snapshot) {
  const references = [];
  let incompleteRecords = 0;
  if (typeof project?.id !== "string" || !project.id) incompleteRecords++;
  if (!Array.isArray(project?.objects) || !Array.isArray(project?.assets)) incompleteRecords++;
  for (const object of Array.isArray(project?.objects) ? project.objects : []) {
    if (!object || typeof object !== "object") {
      incompleteRecords++;
      continue;
    }
    if (typeof object.assetId === "string" && object.assetId) {
      references.push({ assetId: object.assetId, kind: "image" });
    } else if (object.type === "image") incompleteRecords++;
    if (typeof object.fillAssetId === "string" && object.fillAssetId) {
      references.push({ assetId: object.fillAssetId, kind: "texture" });
    }
  }
  const assetPayloads = (Array.isArray(project?.assets) ? project.assets : [])
    .filter(asset => typeof asset?.id === "string" && asset.id)
    .map(asset => ({
      id: asset.id, name: asset.name ?? asset.id, payloadState: getAssetPayloadState(asset)
    }));
  if (Array.isArray(project?.assets) && assetPayloads.length !== project.assets.length) incompleteRecords++;
  return {
    id: project?.id ?? "",
    name: project?.name ?? project?.id ?? "Projeto sem nome",
    references,
    assetPayloads,
    incompleteRecords,
    source: snapshot ? "open-project" : "indexeddb"
  };
}

function prefabInventoryEntry(prefab) {
  const references = [];
  let incompleteRecords = 0;
  if (typeof prefab?.id !== "string" || !prefab.id) incompleteRecords++;
  if (!Array.isArray(prefab?.objects) || !Array.isArray(prefab?.assetReferences)) incompleteRecords++;
  for (const object of Array.isArray(prefab?.objects) ? prefab.objects : []) {
    if (!object || typeof object !== "object") {
      incompleteRecords++;
      continue;
    }
    if (typeof object.assetId === "string" && object.assetId) {
      references.push({ assetId: object.assetId, kind: "image" });
    }
    if (typeof object.fillAssetId === "string" && object.fillAssetId) {
      references.push({ assetId: object.fillAssetId, kind: "texture" });
    }
  }
  const declaredAssetIds = (Array.isArray(prefab?.assetReferences) ? prefab.assetReferences : [])
    .filter(reference => typeof reference?.id === "string" && reference.id)
    .map(reference => reference.id);
  if (Array.isArray(prefab?.assetReferences) && declaredAssetIds.length !== prefab.assetReferences.length) incompleteRecords++;
  return {
    id: prefab?.id ?? "",
    name: prefab?.name ?? prefab?.id ?? "Prefab sem nome",
    references,
    declaredAssetIds,
    incompleteRecords
  };
}

export function scanAssetLibrarySnapshot(database, { currentProject = null, currentAssets = [] } = {}) {
  return new Promise((resolve, reject) => {
    let snapshot;
    let settled = false;
    const fail = error => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    let transaction;
    try {
      transaction = database.transaction([PROJECT_STORE, ASSET_STORE, PREFAB_STORE], "readonly");
    } catch (error) {
      fail(error);
      return;
    }
    snapshot = { assets: [], projects: [], prefabs: [], incompleteRecords: 0 };
    const scan = (storeName, visit) => {
      const request = transaction.objectStore(storeName).openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || settled) return;
        try {
          visit(cursor.value);
          cursor.continue();
        } catch (error) {
          fail(error);
          transaction.abort();
        }
      };
      request.onerror = () => fail(request.error ?? new Error(`Falha ao ler o catálogo local de ${storeName}.`));
    };
    scan(ASSET_STORE, asset => {
      const entry = assetInventoryEntry(asset);
      if (typeof entry.id !== "string" || !entry.id) snapshot.incompleteRecords++;
      else snapshot.assets.push(entry);
    });
    scan(PROJECT_STORE, project => {
      if (currentProject?.id && project?.id === currentProject.id) return;
      const entry = projectInventoryEntry(project, false);
      snapshot.incompleteRecords += entry.incompleteRecords;
      snapshot.projects.push(entry);
    });
    scan(PREFAB_STORE, prefab => {
      const entry = prefabInventoryEntry(prefab);
      snapshot.incompleteRecords += entry.incompleteRecords;
      snapshot.prefabs.push(entry);
    });
    transaction.onerror = () => fail(transaction.error ?? new Error("Falha ao auditar a biblioteca local."));
    transaction.onabort = () => fail(transaction.error ?? new Error("A auditoria da biblioteca foi cancelada."));
    transaction.oncomplete = () => {
      if (settled) return;
      if (currentProject) {
        const entry = projectInventoryEntry(currentProject, true);
        snapshot.incompleteRecords += entry.incompleteRecords;
        snapshot.projects.push(entry);
      }
      const assetIndex = new Map(snapshot.assets.map((asset, index) => [asset.id, index]));
      for (const asset of currentAssets) {
        if (!asset || typeof asset.id !== "string") continue;
        const existingIndex = assetIndex.get(asset.id);
        const entry = assetInventoryEntry(asset);
        if (existingIndex === undefined) {
          assetIndex.set(asset.id, snapshot.assets.length);
          snapshot.assets.push(entry);
        } else if (snapshot.assets[existingIndex].payloadState === "missing" &&
            entry.payloadState === "present") {
          snapshot.assets[existingIndex] = entry;
        }
      }
      settled = true;
      resolve(snapshot);
    };
  });
}

export function saveAssetMetadata(database, metadata) {
  return transactionRequest(database, ASSET_METADATA_STORE, "readwrite", store => store.put(metadata));
}

export function loadAssetMetadata(database, assetId) {
  return transactionRequest(database, ASSET_METADATA_STORE, "readonly", store => store.get(assetId));
}

export function listAssetMetadata(database) {
  return transactionRequest(database, ASSET_METADATA_STORE, "readonly", store => store.getAll());
}

export function savePrefab(database, prefab) {
  return transactionRequest(database, PREFAB_STORE, "readwrite", store => store.put(validatePrefab(prefab)));
}

export function listPrefabs(database) {
  return transactionRequest(database, PREFAB_STORE, "readonly", store => store.getAll()).then(prefabs =>
    prefabs.map(validatePrefab).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
  );
}

export function deletePrefab(database, id) {
  return transactionRequest(database, PREFAB_STORE, "readwrite", store => store.delete(id));
}
