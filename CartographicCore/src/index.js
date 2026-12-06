export {
  DEFAULT_TOLERANCE,
  validatePoint,
  validateSegment,
  normalizeSegments,
  pointDistance,
  normalizeAngle,
  segmentIntersection,
  nearestRayIntersection
} from "./geometry.js";

export { createAngularSegmentQuery } from "./angular-index.js";
export { visibilityPolygon } from "./visibility.js";
export { createGeometryCache } from "./cache.js";
