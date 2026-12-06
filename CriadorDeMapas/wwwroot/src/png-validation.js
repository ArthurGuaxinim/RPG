const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
const acceptedPrefixes = [
  "data:image/png;base64,",
  "data:application/octet-stream;base64,"
];
const knownCriticalChunks = new Set(["IHDR", "PLTE", "IDAT", "IEND"]);
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});

function failure(reason) {
  return { valid: false, reason };
}

function crc32(bytes, start, end) {
  let crc = 0xffffffff;
  for (let index = start; index < end; index++) {
    crc = crcTable[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function validBitDepth(colorType, bitDepth) {
  const depths = {
    0: [1, 2, 4, 8, 16],
    2: [8, 16],
    3: [1, 2, 4, 8],
    4: [8, 16],
    6: [8, 16]
  };
  return depths[colorType]?.includes(bitDepth) ?? false;
}

function validBase64(value) {
  if (!value || value.length % 4 !== 0) return false;
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const contentLength = value.length - padding;
  if (padding && contentLength % 4 !== 4 - padding) return false;
  for (let index = 0; index < contentLength; index++) {
    const code = value.charCodeAt(index);
    if (!((code >= 65 && code <= 90) || (code >= 97 && code <= 122) ||
        (code >= 48 && code <= 57) || code === 43 || code === 47)) {
      return false;
    }
  }
  for (let index = contentLength; index < value.length; index++) {
    if (value.charCodeAt(index) !== 61) return false;
  }
  return true;
}

function inspectBytes(bytes) {
  if (bytes.length < 45 || !pngSignature.every((value, index) => bytes[index] === value)) {
    return failure("assinatura ou comprimento do PNG inválido");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = -1;
  let bitDepth = 0;
  let paletteSeen = false;
  let imageDataSeen = false;
  let imageDataEnded = false;
  let imageDataBytes = 0;
  let ended = false;

  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) return failure("chunk PNG incompleto");
    const length = view.getUint32(offset);
    const chunkStart = offset + 4;
    const chunkType = String.fromCharCode(...bytes.subarray(chunkStart, chunkStart + 4));
    const dataStart = offset + 8;
    const crcOffset = dataStart + length;
    if (!/^[A-Za-z]{4}$/.test(chunkType) || crcOffset + 4 > bytes.length) {
      return failure("tamanho ou tipo de chunk PNG inválido");
    }
    if (crc32(bytes, chunkStart, crcOffset) !== view.getUint32(crcOffset)) {
      return failure(`CRC inválido no chunk ${chunkType}`);
    }
    if (offset === 8 && (chunkType !== "IHDR" || length !== 13)) {
      return failure("IHDR precisa ser o primeiro chunk e conter 13 bytes");
    }
    if (chunkType === "IHDR") {
      if (offset !== 8 || width !== 0) return failure("chunk IHDR duplicado ou fora de ordem");
      width = view.getUint32(dataStart);
      height = view.getUint32(dataStart + 4);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      if (!width || !height || !validBitDepth(colorType, bitDepth) ||
          bytes[dataStart + 10] !== 0 || bytes[dataStart + 11] !== 0 ||
          bytes[dataStart + 12] > 1) {
        return failure("metadados IHDR inválidos ou não suportados");
      }
    } else if (chunkType === "PLTE") {
      if (paletteSeen || imageDataSeen || length < 3 || length > 768 || length % 3 !== 0 ||
          colorType === 0 || colorType === 4 ||
          (colorType === 3 && length / 3 > 2 ** bitDepth)) {
        return failure("chunk PLTE inválido");
      }
      paletteSeen = true;
    } else if (chunkType === "IDAT") {
      if (imageDataEnded) return failure("chunks IDAT precisam ser contíguos");
      imageDataSeen = true;
      imageDataBytes += length;
    } else if (chunkType === "IEND") {
      if (length !== 0 || !imageDataSeen || imageDataBytes === 0 ||
          (colorType === 3 && !paletteSeen) || crcOffset + 4 !== bytes.length) {
        return failure("chunk IEND ou sequência de imagem inválidos");
      }
      ended = true;
    } else {
      if (imageDataSeen) imageDataEnded = true;
      if (chunkType.charCodeAt(0) >= 65 && chunkType.charCodeAt(0) <= 90 &&
          !knownCriticalChunks.has(chunkType)) {
        return failure(`chunk crítico desconhecido: ${chunkType}`);
      }
      if (chunkType.charCodeAt(2) >= 97 && chunkType.charCodeAt(2) <= 122) {
        return failure(`bit reservado inválido no chunk ${chunkType}`);
      }
    }
    offset = crcOffset + 4;
    if (ended) break;
  }

  if (!ended || offset !== bytes.length) return failure("PNG sem IEND final ou com dados extras");
  return { valid: true, width, height, colorType, bitDepth };
}

export async function inspectPngBlob(blob) {
  if (!(blob instanceof Blob) || blob.type !== "image/png" || blob.size < 58) {
    return failure("Blob PNG ausente, vazio ou com MIME inválido");
  }
  const header = new Uint8Array(await blob.slice(0, 41).arrayBuffer());
  const footer = new Uint8Array(await blob.slice(-12).arrayBuffer());
  if (!pngSignature.every((value, index) => header[index] === value)) {
    return failure("assinatura PNG inválida");
  }
  const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (headerView.getUint32(8) !== 13 ||
      String.fromCharCode(...header.subarray(12, 16)) !== "IHDR" ||
      crc32(header, 12, 29) !== headerView.getUint32(29)) {
    return failure("chunk IHDR inválido");
  }
  const firstIdatLength = headerView.getUint32(33);
  if (firstIdatLength === 0 || String.fromCharCode(...header.subarray(37, 41)) !== "IDAT" ||
      firstIdatLength > blob.size - 57) {
    return failure("primeiro chunk IDAT inválido ou incompleto");
  }
  const width = headerView.getUint32(16);
  const height = headerView.getUint32(20);
  if (!width || !height || header[24] !== 8 || header[25] !== 6 ||
      header[26] !== 0 || header[27] !== 0 || header[28] > 1) {
    return failure("dimensões ou formato de imagem PNG inválidos");
  }
  const footerView = new DataView(footer.buffer, footer.byteOffset, footer.byteLength);
  if (footerView.getUint32(0) !== 0 ||
      String.fromCharCode(...footer.subarray(4, 8)) !== "IEND" ||
      crc32(footer, 4, 8) !== footerView.getUint32(8)) {
    return failure("chunk IEND inválido ou ausente");
  }
  return { valid: true, width, height, colorType: 6, bitDepth: 8 };
}

export function inspectEmbeddedPng(dataUrl) {
  if (typeof dataUrl !== "string") return failure("conteúdo embutido ausente");
  const prefix = acceptedPrefixes.find(candidate => dataUrl.startsWith(candidate));
  if (!prefix) return failure("MIME embutido não é PNG nem um PNG legado sem MIME");
  const base64 = dataUrl.slice(prefix.length);
  if (!validBase64(base64)) {
    return failure("codificação Base64 inválida");
  }
  try {
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    return inspectBytes(bytes);
  } catch {
    return failure("payload Base64 não pôde ser decodificado");
  }
}

export function normalizeLegacyPngDataUrl(dataUrl, inspection = inspectEmbeddedPng(dataUrl)) {
  const legacyPrefix = acceptedPrefixes[1];
  if (dataUrl.startsWith(legacyPrefix) && inspection.valid) {
    return `${acceptedPrefixes[0]}${dataUrl.slice(legacyPrefix.length)}`;
  }
  return dataUrl;
}
