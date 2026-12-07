import { normalizeSegments, validatePoint } from "./geometry.js";

export function createAngularSegmentQuery(segments, origin, binCount = 2048) {
  const normalizedSegments = normalizeSegments(segments);
  origin = validatePoint(origin);
  if (!Number.isInteger(binCount) || binCount < 16 || binCount > 65536) {
    throw new RangeError("binCount deve estar entre 16 e 65536.");
  }
  if (!origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.y)) {
    throw new TypeError("Origem do índice inválida.");
  }
  const tau = Math.PI * 2;
  const bins = Array.from({ length: binCount }, () => []);
  const global = [];
  const maxEntries = Math.max(65_536, normalizedSegments.length * 64);
  let entryCount = 0;
  const normalize = angle => (angle + tau) % tau;

  for (const segment of normalizedSegments) {
    const ax = segment.a.x - origin.x;
    const ay = segment.a.y - origin.y;
    const bx = segment.b.x - origin.x;
    const by = segment.b.y - origin.y;
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const projection = lengthSquared
      ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared))
      : 0;
    if (Math.hypot(ax + projection * dx, ay + projection * dy) <= 1e-7) {
      global.push(segment);
      if (global.length > normalizedSegments.length / 4) return null;
      continue;
    }
    const start = normalize(Math.atan2(ay, ax));
    const end = normalize(Math.atan2(by, bx));
    const delta = ((end - start + Math.PI * 3) % tau) - Math.PI;
    const unwrappedEnd = start + delta;
    const firstBin = Math.floor(Math.min(start, unwrappedEnd) / tau * binCount) - 1;
    const lastBin = Math.floor(Math.max(start, unwrappedEnd) / tau * binCount) + 1;
    const entries = lastBin - firstBin + 1;
    if (entryCount + entries > maxEntries) return null;
    for (let bin = firstBin; bin <= lastBin; bin++) {
      bins[(bin % binCount + binCount) % binCount].push(segment);
    }
    entryCount += entries;
  }

  return {
    entryCount,
    globalCount: global.length,
    visit(angle, visitSegment) {
      const bin = Math.floor(normalize(angle) / tau * binCount) % binCount;
      const candidates = bins[bin];
      for (const segment of candidates) visitSegment(segment);
      for (const segment of global) visitSegment(segment);
      return candidates.length + global.length;
    }
  };
}
