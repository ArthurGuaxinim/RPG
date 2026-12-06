const manifestUrl = new URL("../assets/noise/manifest.json", import.meta.url);
const maximumPatternBytes = 32 * 1024 * 1024;
const maximumPatternFileBytes = 4 * 1024 * 1024;
const maximumPatternSide = 1024;
const imageCache = new Map();
const pendingLoads = new Map();
const failedLoads = new Map();
let manifestPromise;
let cachedBytes = 0;

function validateManifest(value) {
  if (!value || value.version !== 1 || !Array.isArray(value.patterns) || value.patterns.length > 128) {
    throw new Error("O manifesto de noise patterns tem uma versão ou estrutura inválida.");
  }
  const ids = new Set();
  for (const pattern of value.patterns) {
    if (!pattern || typeof pattern.id !== "string" || !/^[a-z0-9][a-z0-9-]{1,63}$/.test(pattern.id) ||
        ids.has(pattern.id) || typeof pattern.name !== "string" || typeof pattern.description !== "string" ||
        !["terrain", "water", "paths", "transitions", "general"].includes(pattern.category) ||
        typeof pattern.path !== "string" || pattern.path.includes("..") || pattern.path.startsWith("\\") ||
        pattern.path.startsWith("/") || !/^[a-zA-Z0-9_./\\-]+\.png$/.test(pattern.path) ||
        pattern.format !== "image/png" || !["grayscale", "rgb", "rgba"].includes(pattern.channels) ||
        !Number.isInteger(pattern.width) || !Number.isInteger(pattern.height) ||
        pattern.width < 1 || pattern.height < 1 ||
        pattern.width > maximumPatternSide || pattern.height > maximumPatternSide ||
        typeof pattern.repeatable !== "boolean" || !Array.isArray(pattern.compatibleTools) ||
        !pattern.compatibleTools.every(tool => ["terrain", "river", "road"].includes(tool)) ||
        !pattern.parameters || !Number.isFinite(pattern.parameters.scale) ||
        !Number.isFinite(pattern.parameters.rotation) || !Number.isFinite(pattern.parameters.intensity) ||
        (pattern.parameters.offsetX !== undefined && (!Number.isFinite(pattern.parameters.offsetX) ||
          Math.abs(pattern.parameters.offsetX) > 100_000)) ||
        (pattern.parameters.offsetY !== undefined && (!Number.isFinite(pattern.parameters.offsetY) ||
          Math.abs(pattern.parameters.offsetY) > 100_000)) ||
        pattern.parameters.scale < 0.05 || pattern.parameters.scale > 20 ||
        Math.abs(pattern.parameters.rotation) > 360 || pattern.parameters.intensity < 0 || pattern.parameters.intensity > 1) {
      throw new Error("O manifesto contém um noise pattern com metadados inválidos.");
    }
    ids.add(pattern.id);
  }
  return value.patterns.map(pattern => Object.freeze({
    ...pattern,
    parameters: Object.freeze({ ...pattern.parameters }),
    compatibleTools: Object.freeze([...pattern.compatibleTools])
  }));
}

export async function loadNoiseManifest() {
  manifestPromise ??= fetch(manifestUrl, { cache: "no-store" }).then(async response => {
    if (!response.ok) throw new Error(`Falha ao ler o manifesto offline de noise patterns (${response.status}).`);
    let parsed;
    try { parsed = await response.json(); }
    catch (error) {
      throw new Error(`O manifesto offline de noise patterns não contém JSON válido: ${error instanceof Error ? error.message : String(error)}`);
    }
    return validateManifest(parsed);
  }).catch(error => {
    manifestPromise = null;
    throw error;
  });
  return manifestPromise;
}

export async function listNoisePatterns() {
  return loadNoiseManifest();
}

function patternById(patterns, id) {
  const pattern = patterns.find(item => item.id === id);
  if (!pattern) throw new Error(`O noise pattern "${id}" não existe no manifesto local.`);
  return pattern;
}

function readPngHeader(bytes, pattern) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 26 || !signature.every((value, index) => bytes[index] === value) ||
      String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") {
    throw new Error(`O arquivo de noise pattern "${pattern.name}" não contém um cabeçalho PNG válido.`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const colorType = bytes[25];
  const channels = ({ 0: "grayscale", 2: "rgb", 4: "rgba", 6: "rgba" })[colorType];
  if (width !== pattern.width || height !== pattern.height || channels !== pattern.channels) {
    throw new Error(`O PNG de "${pattern.name}" diverge das dimensões ou dos canais declarados no manifesto.`);
  }
  return { width, height };
}

function evictNoiseImages() {
  while (cachedBytes > maximumPatternBytes && imageCache.size > 1) {
    const [id, entry] = imageCache.entries().next().value;
    imageCache.delete(id);
    cachedBytes -= entry.bytes;
    entry.image.close?.();
    if (entry.image instanceof HTMLImageElement) entry.image.removeAttribute("src");
  }
}

export async function loadNoisePattern(id) {
  if (failedLoads.has(id)) throw failedLoads.get(id);
  const existing = imageCache.get(id);
  if (existing) {
    existing.lastUsed = performance.now();
    imageCache.delete(id);
    imageCache.set(id, existing);
    return existing.image;
  }
  if (pendingLoads.has(id)) return pendingLoads.get(id);

  const loading = (async () => {
    const patterns = await loadNoiseManifest();
    const pattern = patternById(patterns, id);
    const sourceUrl = new URL(pattern.path.replace(/\\/g, "/"), manifestUrl);
    if (sourceUrl.origin !== manifestUrl.origin || !sourceUrl.pathname.startsWith(
      manifestUrl.pathname.slice(0, manifestUrl.pathname.lastIndexOf("/") + 1))) {
      throw new Error(`O caminho do noise pattern "${pattern.name}" precisa permanecer dentro da biblioteca local.`);
    }
    const response = await fetch(sourceUrl, { cache: "no-store" });
    if (!response.ok) throw new Error(`O arquivo de noise pattern "${pattern.name}" está ausente (${response.status}).`);
    const blob = await response.blob();
    if (blob.type !== "image/png" || blob.size <= 0 || blob.size > maximumPatternFileBytes) {
      throw new Error(`O arquivo de noise pattern "${pattern.name}" não é um PNG válido ou excede 4 MiB.`);
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    readPngHeader(bytes, pattern);
    let image;
    if (typeof createImageBitmap === "function") {
      try { image = await createImageBitmap(new Blob([bytes], { type: "image/png" })); }
      catch (error) {
        throw new Error(`Falha ao decodificar o noise pattern "${pattern.name}": ${error instanceof Error ? error.message : String(error)}`);
      }
    } else {
      const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
      try {
        image = new Image();
        image.src = url;
        await image.decode();
      } catch (error) {
        image?.removeAttribute("src");
        throw new Error(`Falha ao decodificar o noise pattern "${pattern.name}": ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (image.width !== pattern.width || image.height !== pattern.height) {
      image.close?.();
      throw new Error(`O noise pattern "${pattern.name}" foi decodificado com dimensões inesperadas.`);
    }
    const entry = { image, bytes: image.width * image.height * 4, lastUsed: performance.now() };
    imageCache.set(id, entry);
    cachedBytes += entry.bytes;
    evictNoiseImages();
    return image;
  })().catch(error => {
    const reported = error instanceof Error ? error : new Error(String(error));
    failedLoads.set(id, reported);
    throw reported;
  }).finally(() => pendingLoads.delete(id));
  pendingLoads.set(id, loading);
  return loading;
}

export function getCachedNoisePattern(id) {
  const entry = imageCache.get(id);
  if (!entry) return null;
  entry.lastUsed = performance.now();
  imageCache.delete(id);
  imageCache.set(id, entry);
  return entry.image;
}

export async function retryNoisePattern(id) {
  failedLoads.delete(id);
  return loadNoisePattern(id);
}

export function getNoisePatternDiagnostics() {
  return {
    entries: imageCache.size,
    estimatedDecodedBytes: cachedBytes,
    maximumDecodedBytes: maximumPatternBytes,
    pending: pendingLoads.size,
    failedIds: [...failedLoads.keys()]
  };
}

export function clearNoisePatternCache() {
  for (const { image } of imageCache.values()) {
    image.close?.();
    if (image instanceof HTMLImageElement) image.removeAttribute("src");
  }
  imageCache.clear();
  cachedBytes = 0;
}
