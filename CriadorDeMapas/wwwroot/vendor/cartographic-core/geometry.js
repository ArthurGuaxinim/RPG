export const DEFAULT_TOLERANCE = 1e-10;

export function validatePoint(point, tolerance = DEFAULT_TOLERANCE) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new TypeError("Ponto geométrico inválido.");
  }
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new RangeError("Tolerância geométrica inválida.");
  }
  return { x: point.x, y: point.y };
}

export function validateSegment(segment) {
  if (!segment) throw new TypeError("Segmento inválido.");
  return { a: validatePoint(segment.a), b: validatePoint(segment.b) };
}

export function normalizeSegments(segments) {
  if (!Array.isArray(segments)) throw new TypeError("Segmentos devem ser uma coleção.");
  return segments.map(validateSegment);
}

export function pointDistance(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function normalizeAngle(angle) {
  if (!Number.isFinite(angle)) throw new TypeError("Ângulo geométrico inválido.");
  const tau = Math.PI * 2;
  return ((angle % tau) + tau) % tau;
}

export function segmentIntersection(origin, direction, a, b, tolerance = DEFAULT_TOLERANCE) {
  origin = validatePoint(origin, tolerance);
  direction = validatePoint(direction, tolerance);
  a = validatePoint(a, tolerance);
  b = validatePoint(b, tolerance);
  const sx = b.x - a.x;
  const sy = b.y - a.y;
  const denominator = direction.x * sy - direction.y * sx;
  if (Math.abs(denominator) <= tolerance) return null;
  const ax = a.x - origin.x;
  const ay = a.y - origin.y;
  const rayDistance = (ax * sy - ay * sx) / denominator;
  const segmentPosition = (ax * direction.y - ay * direction.x) / denominator;
  if (rayDistance < -tolerance || segmentPosition < -tolerance || segmentPosition > 1 + tolerance) return null;
  return {
    x: origin.x + direction.x * rayDistance,
    y: origin.y + direction.y * rayDistance,
    distance: rayDistance
  };
}

export function nearestRayIntersection(origin, direction, segments, maxDistance = Infinity, tolerance = DEFAULT_TOLERANCE) {
  origin = validatePoint(origin, tolerance);
  direction = validatePoint(direction, tolerance);
  const length = Math.hypot(direction.x, direction.y);
  if (length <= tolerance) throw new RangeError("A direção do raio não pode ser degenerada.");
  if (maxDistance !== Infinity &&
      (!Number.isFinite(maxDistance) || maxDistance <= 0)) {
    throw new RangeError("A distância máxima deve ser positiva.");
  }
  const unit = { x: direction.x / length, y: direction.y / length };
  let nearest = null;
  for (const segment of normalizeSegments(segments)) {
    const intersection = segmentIntersection(origin, unit, segment.a, segment.b, tolerance);
    if (!intersection || intersection.distance > maxDistance) continue;
    if (!nearest || intersection.distance < nearest.distance) nearest = intersection;
  }
  return nearest;
}
