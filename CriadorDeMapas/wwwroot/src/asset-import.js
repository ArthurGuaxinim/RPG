import {
  MAX_ASSET_EMBEDDED_CHARS, MAX_ASSET_PIXELS, MAX_ASSET_SIDE, MAX_FILE_BYTES
} from "./model.js";
import { assetPathDetails, setAssetThumbnail } from "./asset-library.js";

const IMPORT_HEADER_BYTES = 512 * 1024;
const importDiagnostics = {
  enabled: false,
  filesRead: 0,
  decodeStarted: 0,
  decodeInProgress: 0,
  decodeCompleted: 0,
  decodeFailed: 0,
  thumbnailFailures: 0,
  inFlightDecodedImages: 0,
  inFlightDecodedPixels: 0,
  filesRasterized: 0,
  temporaryCanvasesCreated: 0,
  temporaryCanvasesReleased: 0,
  activeTemporaryCanvasBytes: 0,
  peakTemporaryCanvasBytes: 0,
  estimatedDecodedPixels: 0
};

export class AssetImportError extends Error {
  constructor(stage, message, cause) {
    super(message, cause ? { cause } : undefined);
    this.name = "AssetImportError";
    this.stage = stage;
  }
}

function count(name, amount = 1) {
  if (importDiagnostics.enabled) importDiagnostics[name] += amount;
}

function reportStage(options, file, stage, image = null) {
  options.onStage?.({
    stage,
    fileName: file.name,
    sourceBytes: file.size,
    width: image?.width ?? 0,
    height: image?.height ?? 0,
    estimatedDecodedPixelBytes: image ? image.width * image.height * 4 : 0,
    temporaryCanvasBytes: importDiagnostics.enabled ? importDiagnostics.activeTemporaryCanvasBytes : 0
  });
}

export function setAssetImportDiagnosticsEnabled(enabled) {
  importDiagnostics.enabled = Boolean(enabled);
}

export function resetAssetImportDiagnostics() {
  for (const key of Object.keys(importDiagnostics)) {
    if (key !== "enabled") importDiagnostics[key] = 0;
  }
}

export function getAssetImportDiagnostics() {
  return { ...importDiagnostics };
}

function ascii(bytes, start, length) {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

export function detectImageType(bytes, text = "") {
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
  if (bytes.length >= 6 && ["GIF87a", "GIF89a"].includes(ascii(bytes, 0, 6))) return "image/gif";
  if (/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) return "image/svg+xml";
  throw new Error("O conteúdo do arquivo não corresponde a um PNG, JPEG, WebP, GIF ou SVG.");
}

function readUint24LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function jpegDimensions(bytes) {
  let offset = 2;
  const frameMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) { offset++; continue; }
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) return null;
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) return null;
    if (frameMarkers.has(marker)) {
      if (length < 7) return null;
      return { width: (bytes[offset + 5] << 8) | bytes[offset + 6], height: (bytes[offset + 3] << 8) | bytes[offset + 4] };
    }
    offset += length;
  }
  return null;
}

export function probeImageDimensions(type, bytes) {
  if (type === "image/png" && bytes.length >= 24) {
    return {
      width: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(16),
      height: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(20)
    };
  }
  if (type === "image/gif" && bytes.length >= 10) {
    return { width: bytes[6] | (bytes[7] << 8), height: bytes[8] | (bytes[9] << 8) };
  }
  if (type === "image/jpeg" && bytes.length >= 4) return jpegDimensions(bytes);
  if (type !== "image/webp" || bytes.length < 25) return null;
  const chunk = ascii(bytes, 12, 4);
  if (chunk === "VP8X" && bytes.length >= 30) {
    return { width: readUint24LE(bytes, 24) + 1, height: readUint24LE(bytes, 27) + 1 };
  }
  if (chunk === "VP8 " && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return {
      width: ((bytes[27] << 8) | bytes[26]) & 0x3fff,
      height: ((bytes[29] << 8) | bytes[28]) & 0x3fff
    };
  }
  if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
    const b1 = bytes[21], b2 = bytes[22], b3 = bytes[23], b4 = bytes[24];
    return {
      width: 1 + (((b2 & 0x3f) << 8) | b1),
      height: 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6))
    };
  }
  return null;
}

function assertSafeDimensions(fileName, dimensions) {
  if (!dimensions || !Number.isFinite(dimensions.width) || !Number.isFinite(dimensions.height) ||
      dimensions.width < 1 || dimensions.height < 1) {
    throw new Error(`"${fileName}" não possui dimensões válidas.`);
  }
  const pixels = dimensions.width * dimensions.height;
  if (dimensions.width > MAX_ASSET_SIDE || dimensions.height > MAX_ASSET_SIDE || pixels > MAX_ASSET_PIXELS) {
    const rgbaBytes = pixels * 4;
    const estimate = rgbaBytes >= 1024 * 1024
      ? `aprox. ${(rgbaBytes / 1024 / 1024).toFixed(1)} MiB`
      : `aprox. ${Math.ceil(rgbaBytes / 1024)} KiB`;
    throw new Error(`"${fileName}" possui ${dimensions.width.toLocaleString("pt-BR")} × ${dimensions.height.toLocaleString("pt-BR")} px (${estimate} para um buffer RGBA). O limite atual é ${MAX_ASSET_SIDE.toLocaleString("pt-BR")} px por lado e ${MAX_ASSET_PIXELS / 1_000_000} megapixels.`);
  }
}

async function safeSvgBlob(text) {
  const document = new DOMParser().parseFromString(text, "image/svg+xml");
  if (document.querySelector("parsererror") || document.documentElement.localName !== "svg") throw new Error("O arquivo SVG está malformado.");
  if (document.querySelector("script,foreignObject,iframe,object,embed")) throw new Error("SVGs com scripts ou conteúdo incorporado ativo não são aceitos.");
  for (const style of document.querySelectorAll("style")) {
    if (/@import|url\s*\(\s*(?!['"]?#|['"]?data:image\/(?:png|jpeg|webp|gif);base64,)/i.test(style.textContent ?? "")) {
      throw new Error("SVGs com referências externas em CSS não são aceitos.");
    }
  }
  for (const element of document.querySelectorAll("*")) {
    for (const attribute of [...element.attributes]) {
      if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name);
      else if (attribute.name === "style" && /@import|url\s*\(\s*(?!['"]?#|['"]?data:image\/(?:png|jpeg|webp|gif);base64,)/i.test(attribute.value)) element.removeAttribute(attribute.name);
      else if (["href", "xlink:href"].includes(attribute.name) && !attribute.value.startsWith("#") && !/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(attribute.value)) {
        element.removeAttribute(attribute.name);
      }
    }
  }
  const width = document.documentElement.getAttribute("width");
  const height = document.documentElement.getAttribute("height");
  const viewBox = document.documentElement.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  const viewBoxWidth = viewBox?.length === 4 && viewBox.every(Number.isFinite) ? viewBox[2] : 0;
  const viewBoxHeight = viewBox?.length === 4 && viewBox.every(Number.isFinite) ? viewBox[3] : 0;
  if (!document.documentElement.getAttribute("viewBox") && (!width || !height)) {
    document.documentElement.setAttribute("width", "512");
    document.documentElement.setAttribute("height", "512");
  }
  const parseLength = value => {
    const match = /^([0-9]+(?:\.[0-9]+)?)(px|pt|pc|mm|cm|in)?$/i.exec(value ?? "");
    if (!match) return null;
    const factors = { px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
    return Number(match[1]) * factors[(match[2] ?? "px").toLowerCase()];
  };
  const explicitWidth = parseLength(width);
  const explicitHeight = parseLength(height);
  const widthPx = explicitWidth ?? (viewBoxWidth > 0 ? Math.min(300, viewBoxWidth) : 512);
  const heightPx = explicitHeight ?? (viewBoxHeight > 0 ? Math.min(150, viewBoxHeight) : 512);
  return {
    blob: new Blob([new XMLSerializer().serializeToString(document.documentElement)], { type: "image/svg+xml" }),
    dimensions: { width: Math.max(1, Math.ceil(widthPx)), height: Math.max(1, Math.ceil(heightPx)) }
  };
}

async function decodeImageBlob(blob) {
  count("decodeStarted");
  if (importDiagnostics.enabled) importDiagnostics.decodeInProgress++;
  try {
    let image;
    if (typeof createImageBitmap === "function") {
      try {
        image = await createImageBitmap(blob);
      } catch (error) {
        if (blob.type !== "image/svg+xml") throw error;
        image = await decodeWithImageElement(blob, error);
      }
    } else {
      image = await decodeWithImageElement(blob);
    }
    count("decodeCompleted");
    count("estimatedDecodedPixels", image.width * image.height);
    if (importDiagnostics.enabled) {
      importDiagnostics.inFlightDecodedImages++;
      importDiagnostics.inFlightDecodedPixels += image.width * image.height;
    }
    return image;
  } catch (error) {
    count("decodeFailed");
    throw error;
  } finally {
    if (importDiagnostics.enabled) importDiagnostics.decodeInProgress--;
  }
}

async function decodeWithImageElement(blob, bitmapError) {
  const url = URL.createObjectURL(blob);
  let image;
  try {
    image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } catch (error) {
    image?.removeAttribute("src");
    const reason = error instanceof Error ? error.message : "erro de formato";
    const fallback = bitmapError instanceof Error ? ` (${bitmapError.message})` : "";
    throw new Error(`A imagem não pôde ser decodificada (${reason}${fallback}).`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Não foi possível codificar a imagem importada."));
    reader.onerror = () => reject(reader.error ?? new Error("Falha ao ler a imagem codificada."));
    reader.onabort = () => reject(new Error("A leitura da imagem codificada foi interrompida."));
    reader.readAsDataURL(blob);
  });
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("O navegador não conseguiu codificar a imagem como PNG.")), "image/png");
  });
}

async function thumbnailDataUrl(image) {
  const scale = Math.min(1, 128 / image.width, 128 / image.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const bytes = canvas.width * canvas.height * 4;
  count("temporaryCanvasesCreated");
  if (importDiagnostics.enabled) {
    importDiagnostics.activeTemporaryCanvasBytes += bytes;
    importDiagnostics.peakTemporaryCanvasBytes = Math.max(importDiagnostics.peakTemporaryCanvasBytes, importDiagnostics.activeTemporaryCanvasBytes);
  }
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Não foi possível preparar a miniatura do asset.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await canvasToPngBlob(canvas);
    return await blobToDataUrl(blob);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    count("temporaryCanvasesReleased");
    if (importDiagnostics.enabled) importDiagnostics.activeTemporaryCanvasBytes -= bytes;
  }
}

export function createAssetThumbnail(image) {
  return thumbnailDataUrl(image);
}

async function assetIdForFile(file, metadata) {
  const digestSource = metadata.source === "folder"
    ? `atlas-folder:${metadata.folderId}/${metadata.path.toLocaleLowerCase("en-US")}`
    : await file.arrayBuffer();
  const digestBuffer = await crypto.subtle.digest("SHA-256",
    typeof digestSource === "string" ? new TextEncoder().encode(digestSource) : digestSource);
  return [...new Uint8Array(digestBuffer)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function fileToAsset(file, metadata = {}, options = {}) {
  if (!file.size || file.size > MAX_FILE_BYTES) {
    throw new AssetImportError("validation", `"${file.name}" está vazio ou excede o limite de ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
  }
  let image = null;
  let decodedPixels = 0;
  let raster = null;
  let rasterBytes = 0;
  let stage = "read";
  let thumbnail = "";
  const releaseImage = () => {
    if (!image) return;
    if (typeof image.close === "function") image.close();
    else image.removeAttribute?.("src");
    if (importDiagnostics.enabled) {
      importDiagnostics.inFlightDecodedImages--;
      importDiagnostics.inFlightDecodedPixels -= decodedPixels;
    }
    image = null;
    decodedPixels = 0;
  };
  try {
    reportStage(options, file, "before-read");
    const header = new Uint8Array(await file.slice(0, IMPORT_HEADER_BYTES).arrayBuffer());
    count("filesRead");
    let type;
    try { type = detectImageType(header); }
    catch { type = detectImageType(header, await file.slice(0, IMPORT_HEADER_BYTES).text()); }
    let imageBlob = file;
    let svgDimensions = null;
    if (type === "image/svg+xml") {
      const svgText = await file.text();
      const sanitized = await safeSvgBlob(svgText);
      imageBlob = sanitized.blob;
      svgDimensions = sanitized.dimensions;
    }
    reportStage(options, file, "after-read");
    stage = "digest";
    const id = await assetIdForFile(file, metadata);
    stage = "validation";
    const dimensions = svgDimensions ?? probeImageDimensions(type, header);
    if (dimensions) assertSafeDimensions(file.name, dimensions);
    stage = "decode";
    image = await decodeImageBlob(imageBlob);
    const actualDimensions = { width: image.width, height: image.height };
    decodedPixels = image.width * image.height;
    reportStage(options, file, "after-decode", image);
    assertSafeDimensions(file.name, actualDimensions);
    stage = "thumbnail";
    try {
      thumbnail = await thumbnailDataUrl(image);
      reportStage(options, file, "after-thumbnail", image);
    } catch (error) {
      count("thumbnailFailures");
      options.onWarning?.({
        stage: "thumbnail",
        fileName: file.name,
        message: error instanceof Error ? error.message : "A miniatura não pôde ser preparada."
      });
    }
    let dataUrl;
    if (type === "image/png") {
      stage = "encode";
      releaseImage();
      dataUrl = await blobToDataUrl(file.slice(0, file.size, "image/png"));
    } else {
      stage = "rasterize";
      raster = document.createElement("canvas");
      raster.width = image.width;
      raster.height = image.height;
      rasterBytes = raster.width * raster.height * 4;
      count("temporaryCanvasesCreated");
      if (importDiagnostics.enabled) {
        importDiagnostics.activeTemporaryCanvasBytes += rasterBytes;
        importDiagnostics.peakTemporaryCanvasBytes = Math.max(importDiagnostics.peakTemporaryCanvasBytes, importDiagnostics.activeTemporaryCanvasBytes);
      }
      const context = raster.getContext("2d");
      if (!context) throw new Error("Não foi possível rasterizar a imagem importada.");
      context.drawImage(image, 0, 0);
      reportStage(options, file, "after-rasterize", image);
      releaseImage();
      count("filesRasterized");
      stage = "encode";
      const png = await canvasToPngBlob(raster);
      raster.width = 0;
      raster.height = 0;
      count("temporaryCanvasesReleased");
      if (importDiagnostics.enabled) importDiagnostics.activeTemporaryCanvasBytes -= rasterBytes;
      raster = null;
      dataUrl = await blobToDataUrl(png);
    }
    if (dataUrl.length > MAX_ASSET_EMBEDDED_CHARS) {
      throw new Error(`"${file.name}" codificado excede o limite de ${Math.floor(MAX_ASSET_EMBEDDED_CHARS / 1024 / 1024)} MiB de dados embutidos por asset.`);
    }
    reportStage(options, file, "after-encode");
    const details = assetPathDetails(metadata.path ?? file.name);
    const asset = {
      id, name: file.name.slice(0, 120), type, dataUrl,
      width: actualDimensions.width, height: actualDimensions.height,
      source: metadata.source ?? "upload", folderId: metadata.folderId ?? "",
      filePath: details.path, category: metadata.source === "folder" ? details.category : ""
    };
    setAssetThumbnail(asset, thumbnail);
    return asset;
  } catch (error) {
    if (error instanceof AssetImportError) throw error;
    throw new AssetImportError(stage, error instanceof Error ? error.message : "Ocorreu um erro inesperado.", error);
  } finally {
    releaseImage();
    if (raster) {
      raster.width = 0;
      raster.height = 0;
      count("temporaryCanvasesReleased");
      if (importDiagnostics.enabled) importDiagnostics.activeTemporaryCanvasBytes -= rasterBytes;
    }
  }
}
