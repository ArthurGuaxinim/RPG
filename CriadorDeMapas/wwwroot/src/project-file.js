import {
  MAX_PROJECT_FILE_BYTES, projectAssetCharacterCountExceedsLimit, projectFileSizeExceedsLimit
} from "./model.js";

const JSON_CHUNK_CHARACTERS = 64 * 1024;
const fileSizeError = () =>
  new Error(`O projeto ultrapassa o limite configurado de ${MAX_PROJECT_FILE_BYTES / (1024 * 1024)} MiB para arquivos portáteis.`);

function* jsonChunks(value) {
  let chunk = "";
  const ancestors = new Set();
  function* append(text) {
    let offset = 0;
    while (offset < text.length) {
      const available = JSON_CHUNK_CHARACTERS - chunk.length;
      let end = Math.min(text.length, offset + available);
      if (end < text.length && end > offset &&
          text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff &&
          text.charCodeAt(end) >= 0xdc00 && text.charCodeAt(end) <= 0xdfff) {
        end--;
      }
      if (end === offset) {
        yield chunk;
        chunk = "";
        continue;
      }
      chunk += text.slice(offset, end);
      offset = end;
      if (chunk.length === JSON_CHUNK_CHARACTERS) {
        yield chunk;
        chunk = "";
      }
    }
  }

  function* quoted(text) {
    yield* append('"');
    let segmentStart = 0;
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      let escaped = null;
      if (code === 0x22) escaped = '\\"';
      else if (code === 0x5c) escaped = "\\\\";
      else if (code === 0x08) escaped = "\\b";
      else if (code === 0x0c) escaped = "\\f";
      else if (code === 0x0a) escaped = "\\n";
      else if (code === 0x0d) escaped = "\\r";
      else if (code === 0x09) escaped = "\\t";
      else if (code < 0x20) escaped = `\\u${code.toString(16).padStart(4, "0")}`;
      else if (code >= 0xd800 && code <= 0xdbff) {
        const next = text.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          index++;
        } else escaped = `\\u${code.toString(16)}`;
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        escaped = `\\u${code.toString(16)}`;
      }
      if (escaped === null) continue;
      if (index > segmentStart) yield* append(text.slice(segmentStart, index));
      yield* append(escaped);
      segmentStart = index + 1;
    }
    if (segmentStart < text.length) yield* append(text.slice(segmentStart));
    yield* append('"');
  }

  function* serialize(item, inArray = false) {
    if (item === null) {
      yield* append("null");
    } else if (typeof item === "string") {
      yield* quoted(item);
    } else if (typeof item === "number") {
      yield* append(Number.isFinite(item) ? JSON.stringify(item) : "null");
    } else if (typeof item === "boolean") {
      yield* append(item ? "true" : "false");
    } else if (typeof item === "bigint") {
      throw new TypeError("BigInt não pode ser serializado em JSON.");
    } else if (Array.isArray(item)) {
      if (ancestors.has(item)) throw new TypeError("Estrutura circular não pode ser serializada em JSON.");
      ancestors.add(item);
      yield* append("[");
      for (let index = 0; index < item.length; index++) {
        if (index) yield* append(",");
        const value = item[index];
        if (value === undefined || typeof value === "function" || typeof value === "symbol") {
          yield* append("null");
        } else yield* serialize(value, true);
      }
      yield* append("]");
      ancestors.delete(item);
    } else if (typeof item === "object") {
      if (ancestors.has(item)) throw new TypeError("Estrutura circular não pode ser serializada em JSON.");
      ancestors.add(item);
      yield* append("{");
      let first = true;
      for (const key of Object.keys(item)) {
        const value = item[key];
        if (value === undefined || typeof value === "function" || typeof value === "symbol") continue;
        if (!first) yield* append(",");
        first = false;
        yield* quoted(key);
        yield* append(":");
        yield* serialize(value);
      }
      yield* append("}");
      ancestors.delete(item);
    } else if (inArray) {
      yield* append("null");
    } else {
      throw new TypeError("O projeto não pode ser serializado como JSON.");
    }
  }

  yield* serialize(value);
  if (chunk) yield chunk;
}

export async function serializeProjectFile(project) {
  let totalAssetCharacters = 0;
  for (const asset of project.assets ?? []) {
    if (typeof asset?.dataUrl === "string") totalAssetCharacters += asset.dataUrl.length;
    if (projectAssetCharacterCountExceedsLimit(totalAssetCharacters)) {
      throw new Error("O tamanho total dos assets ultrapassa 100 MiB.");
    }
  }
  const chunks = jsonChunks(project);
  const encoder = new TextEncoder();
  let byteLength = 0;
  const stream = new ReadableStream({
    pull(controller) {
      try {
        const next = chunks.next();
        if (next.done) {
          controller.close();
          return;
        }
        const bytes = encoder.encode(next.value);
        byteLength += bytes.byteLength;
        if (projectFileSizeExceedsLimit(byteLength)) {
          chunks.return();
          controller.error(fileSizeError());
          return;
        }
        controller.enqueue(bytes);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel() {
      chunks.return();
    }
  });
  return new Response(stream, { headers: { "Content-Type": "application/json;charset=utf-8" } }).blob();
}

export async function parseProjectFile(file) {
  if (projectFileSizeExceedsLimit(file.size)) throw fileSizeError();
  const text = await file.text();
  return JSON.parse(text);
}
