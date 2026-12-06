import { inspectPngBlob } from "./png-validation.js";

const ZIP_LIMIT = 0xffffffff;
const packageFiles = [
  { name: "manifest.json" },
  { name: "map.png" }
];
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});

function updateCrc32(crc, bytes) {
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return crc >>> 0;
}

async function crc32Blob(blob, signal) {
  let crc = 0xffffffff;
  const reader = blob.stream().getReader();
  try {
    while (true) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      crc = updateCrc32(crc, value);
    }
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  signal?.throwIfAborted();
  return (crc ^ 0xffffffff) >>> 0;
}

function zipHeader(signature, size) {
  const bytes = new Uint8Array(size);
  new DataView(bytes.buffer).setUint32(0, signature, true);
  return bytes;
}

function makeLocalHeader(nameBytes, crc, size) {
  const header = zipHeader(0x04034b50, 30 + nameBytes.length);
  const view = new DataView(header.buffer);
  view.setUint16(4, 20, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, 0, true);
  view.setUint16(10, 0, true);
  view.setUint16(12, 0x21, true);
  view.setUint32(14, crc, true);
  view.setUint32(18, size, true);
  view.setUint32(22, size, true);
  view.setUint16(26, nameBytes.length, true);
  view.setUint16(28, 0, true);
  header.set(nameBytes, 30);
  return header;
}

function makeCentralHeader(nameBytes, crc, size, localOffset) {
  const header = zipHeader(0x02014b50, 46 + nameBytes.length);
  const view = new DataView(header.buffer);
  view.setUint16(4, 20, true);
  view.setUint16(6, 20, true);
  view.setUint16(8, 0, true);
  view.setUint16(10, 0, true);
  view.setUint16(12, 0, true);
  view.setUint16(14, 0x21, true);
  view.setUint32(16, crc, true);
  view.setUint32(20, size, true);
  view.setUint32(24, size, true);
  view.setUint16(28, nameBytes.length, true);
  view.setUint16(30, 0, true);
  view.setUint16(32, 0, true);
  view.setUint16(34, 0, true);
  view.setUint16(36, 0, true);
  view.setUint32(38, 0, true);
  view.setUint32(42, localOffset, true);
  header.set(nameBytes, 46);
  return header;
}

function makeEndRecord(entryCount, centralSize, centralOffset) {
  const record = zipHeader(0x06054b50, 22);
  const view = new DataView(record.buffer);
  view.setUint16(4, 0, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, entryCount, true);
  view.setUint16(10, entryCount, true);
  view.setUint32(12, centralSize, true);
  view.setUint32(16, centralOffset, true);
  view.setUint16(20, 0, true);
  return record;
}

export async function createAtlasMapPackage(pngBlob, project, {
  resolutionScale = 1,
  includeGrid = project?.grid?.visible ?? false,
  signal
} = {}) {
  if (!(pngBlob instanceof Blob) || pngBlob.type !== "image/png" ||
      pngBlob.size <= 0 || pngBlob.size > ZIP_LIMIT) {
    throw new Error("O pacote Atlas precisa de um PNG não vazio dentro do limite do ZIP.");
  }
  if (!project || !Number.isSafeInteger(project.width) || project.width <= 0 ||
      !Number.isSafeInteger(project.height) || project.height <= 0 ||
      !Number.isInteger(resolutionScale) || resolutionScale < 1 || resolutionScale > 4 ||
      typeof includeGrid !== "boolean" ||
      !project.grid || !Number.isFinite(project.grid.size) ||
      !["square", "hex"].includes(project.grid.shape)) {
    throw new Error("Os metadados do mapa ou da exportação são inválidos.");
  }
  signal?.throwIfAborted();
  const inspection = await inspectPngBlob(pngBlob);
  const expectedWidth = project.width * resolutionScale;
  const expectedHeight = project.height * resolutionScale;
  if (!inspection.valid || inspection.width !== expectedWidth || inspection.height !== expectedHeight) {
    throw new Error(`O PNG do pacote não corresponde às dimensões esperadas (${expectedWidth} × ${expectedHeight} px).`);
  }

  const manifest = {
    contract: "atlas.map-export",
    contractVersion: 1,
    exportId: crypto.randomUUID(),
    exportedAt: new Date().toISOString(),
    map: {
      width: project.width,
      height: project.height,
      coordinates: {
        unit: "map-pixel",
        origin: "top-left",
        xAxis: "right",
        yAxis: "down"
      }
    },
    image: {
      path: "map.png",
      mediaType: "image/png",
      width: inspection.width,
      height: inspection.height,
      pixelsPerMapPixel: resolutionScale,
      byteLength: pngBlob.size
    },
    grid: {
      includedInImage: includeGrid,
      sourceVisible: project.grid.visible,
      shape: project.grid.shape,
      orientation: project.grid.shape === "hex" ? "pointy-top" : "axis-aligned",
      cellSize: project.grid.size,
      origin: { x: 0, y: 0 }
    },
    content: {
      representation: "flattened-raster",
      structuralElementsIncluded: false,
      dependencies: []
    },
    warnings: [
      "A imagem é uma composição rasterizada; objetos editáveis, iluminação dinâmica e dependências de assets não são incluídos separadamente.",
      "Nenhuma compatibilidade VTT ou estrutura de campanha é declarada."
    ]
  };
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
  if (manifestBytes.byteLength > ZIP_LIMIT) {
    throw new Error("O manifesto excede o limite suportado pelo pacote ZIP.");
  }
  signal?.throwIfAborted();

  const entries = [
    {
      ...packageFiles[0], data: manifestBytes, size: manifestBytes.byteLength,
      crc: (updateCrc32(0xffffffff, manifestBytes) ^ 0xffffffff) >>> 0
    },
    { ...packageFiles[1], data: pngBlob, size: pngBlob.size, crc: await crc32Blob(pngBlob, signal) }
  ];
  let offset = 0;
  const localParts = [];
  const centralParts = [];
  const encoder = new TextEncoder();
  for (const entry of entries) {
    signal?.throwIfAborted();
    const nameBytes = encoder.encode(entry.name);
    const localHeader = makeLocalHeader(nameBytes, entry.crc, entry.size);
    const centralHeader = makeCentralHeader(nameBytes, entry.crc, entry.size, offset);
    localParts.push(localHeader, entry.data);
    centralParts.push(centralHeader);
    offset += localHeader.byteLength + entry.size;
    if (offset > ZIP_LIMIT) throw new Error("O pacote Atlas excede o limite de 4 GiB do ZIP clássico.");
  }
  const centralOffset = offset;
  const centralSize = centralParts.reduce((total, part) => total + part.byteLength, 0);
  if (centralOffset + centralSize + 22 > ZIP_LIMIT) {
    throw new Error("O pacote Atlas excede o limite de 4 GiB do ZIP clássico.");
  }
  const archive = new Blob([
    ...localParts,
    ...centralParts,
    makeEndRecord(entries.length, centralSize, centralOffset)
  ], { type: "application/zip" });
  if (!archive.size) throw new Error("Não foi possível montar o pacote Atlas.");
  return { blob: archive, manifest };
}
