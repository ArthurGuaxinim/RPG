export function createGeometryCache({ maxEntries = 128, maxBytes = 8 * 1024 * 1024 } = {}) {
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new RangeError("maxEntries inválido.");
  }
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError("maxBytes inválido.");
  }
  const entries = new Map();
  let bytes = 0;

  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    set(key, value, estimatedBytes = 0) {
      if (!Number.isFinite(estimatedBytes) || estimatedBytes < 0) {
        throw new RangeError("estimatedBytes inválido.");
      }
      const previous = entries.get(key);
      if (previous) {
        entries.delete(key);
        bytes -= previous.estimatedBytes;
      }
      if (estimatedBytes > maxBytes) return false;
      entries.set(key, { value, estimatedBytes });
      bytes += estimatedBytes;
      while (entries.size > maxEntries || bytes > maxBytes) {
        const oldest = entries.entries().next().value;
        if (!oldest) break;
        entries.delete(oldest[0]);
        bytes -= oldest[1].estimatedBytes;
      }
      return true;
    },
    has(key) {
      return entries.has(key);
    },
    delete(key) {
      const entry = entries.get(key);
      if (!entry) return false;
      entries.delete(key);
      bytes -= entry.estimatedBytes;
      return true;
    },
    clear() {
      entries.clear();
      bytes = 0;
    },
    stats() {
      return { entries: entries.size, bytes };
    }
  };
}
