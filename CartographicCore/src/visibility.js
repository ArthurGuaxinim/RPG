import { normalizeSegments, segmentIntersection } from "./geometry.js";

export function visibilityPolygon(origin, radius, segments, options = {}) {
  if (!origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.y)) {
    throw new TypeError("Origem de visibilidade inválida.");
  }
  if (!Number.isFinite(radius) || radius <= 0) return [];
  if (options.visitSegmentsForRay != null && typeof options.visitSegmentsForRay !== "function") {
    throw new TypeError("visitSegmentsForRay deve ser uma função.");
  }
  const samplesPerCircle = Number.isInteger(options.samplesPerCircle)
    ? options.samplesPerCircle
    : 60;
  if (samplesPerCircle < 3 || samplesPerCircle > 4096) {
    throw new RangeError("samplesPerCircle deve estar entre 3 e 4096.");
  }
  const epsilon = Math.min(0.005, Math.max(0.0001, 0.35 / radius));
  const normalizedSegments = normalizeSegments(segments);
  const angleSet = new Set();
  for (let i = 0; i < samplesPerCircle; i++) {
    angleSet.add(i * Math.PI * 2 / samplesPerCircle);
  }
  for (const segment of normalizedSegments) {
    for (const point of [segment.a, segment.b]) {
      const angle = Math.atan2(point.y - origin.y, point.x - origin.x);
      for (const offset of [-epsilon, 0, epsilon]) {
        const normalized = (angle + offset + Math.PI * 2) % (Math.PI * 2);
        angleSet.add(Math.round(normalized * 1e9) / 1e9);
      }
    }
  }
  const points = [];
  for (const angle of [...angleSet]) {
    const direction = { x: Math.cos(angle), y: Math.sin(angle) };
    let nearest = {
      x: origin.x + direction.x * radius,
      y: origin.y + direction.y * radius,
      distance: radius
    };
    const visitSegment = options.visitSegmentsForRay
      ? null
      : segment => {
          const intersection = segmentIntersection(origin, direction, segment.a, segment.b);
          if (intersection && intersection.distance < nearest.distance) nearest = intersection;
        };
    if (options.visitSegmentsForRay) {
      options.visitSegmentsForRay(direction, segment => {
        const intersection = segmentIntersection(origin, direction, segment.a, segment.b);
        if (intersection && intersection.distance < nearest.distance) nearest = intersection;
      }, angle);
    } else {
      for (const segment of normalizedSegments) visitSegment(segment);
    }
    points.push({ x: nearest.x, y: nearest.y, angle });
  }
  return points.sort((a, b) => a.angle - b.angle);
}
