export function screenToWorld(point, camera) {
  return { x: (point.x - camera.x) / camera.zoom, y: (point.y - camera.y) / camera.zoom };
}

export function normalizePointsToBounds(points) {
  if (!points.length) throw new RangeError("A normalização exige ao menos um ponto.");
  let minX = points[0].x;
  let maxX = minX;
  let minY = points[0].y;
  let maxY = minY;
  for (let index = 1; index < points.length; index++) {
    const point = points[index];
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  return {
    x: minX,
    y: minY,
    w: width,
    h: height,
    points: points.map(point => ({
      x: (point.x - minX) / width,
      y: (point.y - minY) / height
    }))
  };
}

export function worldToScreen(point, camera) {
  return { x: point.x * camera.zoom + camera.x, y: point.y * camera.zoom + camera.y };
}

export function zoomAt(camera, screenPoint, factor, minZoom = 0.08, maxZoom = 5) {
  const worldBefore = screenToWorld(screenPoint, camera);
  const zoom = Math.max(minZoom, Math.min(maxZoom, camera.zoom * factor));
  return { zoom, x: screenPoint.x - worldBefore.x * zoom, y: screenPoint.y - worldBefore.y * zoom };
}

export function snapPoint(point, size) {
  return { x: Math.round(point.x / size) * size, y: Math.round(point.y / size) * size };
}

export function hexCellCenter(column, row, size) {
  if (!Number.isInteger(column) || !Number.isInteger(row) || !Number.isFinite(size) || size <= 0) {
    throw new RangeError("A célula hexagonal exige índices inteiros e tamanho positivo.");
  }
  const columnSpacing = Math.sqrt(3) * size;
  const rowOffset = Math.abs(row % 2) * columnSpacing / 2;
  return { x: column * columnSpacing + rowOffset, y: row * size * 1.5 };
}

export function hexCellVertices(column, row, size) {
  const center = hexCellCenter(column, row, size);
  const halfWidth = Math.sqrt(3) * size / 2;
  return [
    { x: center.x, y: center.y - size },
    { x: center.x + halfWidth, y: center.y - size / 2 },
    { x: center.x + halfWidth, y: center.y + size / 2 },
    { x: center.x, y: center.y + size },
    { x: center.x - halfWidth, y: center.y + size / 2 },
    { x: center.x - halfWidth, y: center.y - size / 2 }
  ];
}

export function nearestHexCell(point, size) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
      !Number.isFinite(size) || size <= 0) {
    throw new RangeError("A posição da célula hexagonal exige coordenadas finitas e tamanho positivo.");
  }
  const columnSpacing = Math.sqrt(3) * size;
  const rowSpacing = size * 1.5;
  const baseRow = Math.floor(point.y / rowSpacing);
  let nearest = null;
  for (let row = baseRow - 1; row <= baseRow + 1; row++) {
    const rowOffset = Math.abs(row % 2) * columnSpacing / 2;
    const column = Math.round((point.x - rowOffset) / columnSpacing);
    const center = hexCellCenter(column, row, size);
    const distance = Math.hypot(point.x - center.x, point.y - center.y);
    if (!nearest || distance < nearest.distance) nearest = { column, row, center, distance };
  }
  return nearest;
}

export function snapHexPoint(point, size) {
  return nearestHexCell(point, size).center;
}

export function snapGridPoint(point, grid) {
  if (!grid?.snap) return point;
  return grid.shape === "hex" ? snapHexPoint(point, grid.size) : snapPoint(point, grid.size);
}

function clipSegmentToBounds(a, b, bounds) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let start = 0;
  let end = 1;
  for (const [direction, distance] of [
    [-dx, a.x - bounds.left],
    [dx, bounds.right - a.x],
    [-dy, a.y - bounds.top],
    [dy, bounds.bottom - a.y]
  ]) {
    if (direction === 0) {
      if (distance < 0) return null;
      continue;
    }
    const ratio = distance / direction;
    if (direction < 0) start = Math.max(start, ratio);
    else end = Math.min(end, ratio);
    if (start > end) return null;
  }
  return {
    a: { x: a.x + start * dx, y: a.y + start * dy },
    b: { x: a.x + end * dx, y: a.y + end * dy }
  };
}

export function hexGridSegments(size, bounds) {
  if (!Number.isFinite(size) || size <= 0 ||
      !bounds || !["left", "top", "right", "bottom"].every(key => Number.isFinite(bounds[key])) ||
      bounds.right < bounds.left || bounds.bottom < bounds.top) {
    throw new RangeError("A grade hexagonal exige tamanho positivo e limites válidos.");
  }
  const columnSpacing = Math.sqrt(3) * size;
  const halfWidth = columnSpacing / 2;
  const rowSpacing = size * 1.5;
  const firstRow = Math.floor((bounds.top - size) / rowSpacing);
  const lastRow = Math.ceil((bounds.bottom + size) / rowSpacing);
  const segments = [];
  for (let row = firstRow; row <= lastRow; row++) {
    const offset = Math.abs(row % 2) * halfWidth;
    const firstColumn = Math.floor((bounds.left - halfWidth - offset) / columnSpacing);
    const lastColumn = Math.ceil((bounds.right + halfWidth - offset) / columnSpacing);
    for (let column = firstColumn; column <= lastColumn; column++) {
      const vertices = hexCellVertices(column, row, size);
      for (let edge = 0; edge < 3; edge++) {
        const clipped = clipSegmentToBounds(vertices[edge], vertices[edge + 1], bounds);
        if (clipped) segments.push(clipped);
      }
    }
  }
  return segments;
}

export function distanceToSegment(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (!lengthSquared) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

export function polylineSegments(points, closed = false) {
  if (!Array.isArray(points) || points.length < 2) return [];
  const segments = points.slice(1).map((point, index) => [points[index], point]);
  if (closed && points.length > 2) segments.push([points.at(-1), points[0]]);
  return segments;
}

export function smoothCurveSegments(points) {
  const anchors = [];
  for (const [sourceIndex, point] of (points ?? []).entries()) {
    if (!anchors.length || Math.hypot(point.x - anchors.at(-1).x, point.y - anchors.at(-1).y) > 1e-6) {
      anchors.push({
        x: point.x,
        y: point.y,
        controlIn: point.controlIn ? { ...point.controlIn } : null,
        controlOut: point.controlOut ? { ...point.controlOut } : null,
        sourceIndex
      });
    }
  }
  if (anchors.length < 2) return [];
  const tangents = anchors.map((anchor, index) => {
    if (index === 0) {
      return { x: (anchors[1].x - anchor.x) / 3, y: (anchors[1].y - anchor.y) / 3 };
    }
    if (index === anchors.length - 1) {
      return { x: (anchor.x - anchors[index - 1].x) / 3, y: (anchor.y - anchors[index - 1].y) / 3 };
    }
    return {
      x: (anchors[index + 1].x - anchors[index - 1].x) / 6,
      y: (anchors[index + 1].y - anchors[index - 1].y) / 6
    };
  });
  const tangentScales = tangents.map((tangent, index) => {
    if (index === 0 || index === anchors.length - 1) return 1;
    const previousDistance = Math.hypot(anchors[index].x - anchors[index - 1].x, anchors[index].y - anchors[index - 1].y);
    const nextDistance = Math.hypot(anchors[index + 1].x - anchors[index].x, anchors[index + 1].y - anchors[index].y);
    const tangentLength = Math.hypot(tangent.x, tangent.y);
    return tangentLength > 0 ? Math.min(1, Math.min(previousDistance, nextDistance) / 3 / tangentLength) : 1;
  });
  return anchors.slice(1).map((end, index) => {
    const start = anchors[index];
    const startTangent = tangents[index];
    const endTangent = tangents[index + 1];
    const startScale = tangentScales[index];
    const endScale = tangentScales[index + 1];
    return {
      start,
      control1: start.controlOut ?? {
        x: start.x + startTangent.x * startScale,
        y: start.y + startTangent.y * startScale
      },
      control2: end.controlIn ?? {
        x: end.x - endTangent.x * endScale,
        y: end.y - endTangent.y * endScale
      },
      end,
      startIndex: start.sourceIndex,
      endIndex: end.sourceIndex
    };
  });
}

export function flattenSmoothCurve(points, tolerance = 1) {
  if (!Number.isFinite(tolerance) || tolerance <= 0) {
    throw new RangeError("A tolerância da curva deve ser positiva.");
  }
  const curves = smoothCurveSegments(points);
  if (!curves.length) return points?.length ? [{ ...points[0] }] : [];
  const flattened = [{ ...curves[0].start }];
  const distanceFromLine = (point, start, end) => distanceToSegment(point, start, end);
  const subdivide = (curve, depth) => {
    const deviation = Math.max(
      distanceFromLine(curve.control1, curve.start, curve.end),
      distanceFromLine(curve.control2, curve.start, curve.end)
    );
    if (deviation <= tolerance || depth >= 12) {
      flattened.push(curve.end);
      return;
    }
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const a = mid(curve.start, curve.control1);
    const b = mid(curve.control1, curve.control2);
    const c = mid(curve.control2, curve.end);
    const d = mid(a, b);
    const e = mid(b, c);
    const center = mid(d, e);
    subdivide({ start: curve.start, control1: a, control2: d, end: center }, depth + 1);
    subdivide({ start: center, control1: e, control2: c, end: curve.end }, depth + 1);
  };
  for (const curve of curves) subdivide(curve, 0);
  return flattened;
}

export function segmentIntersection(origin, direction, a, b) {
  const sx = b.x - a.x;
  const sy = b.y - a.y;
  const denominator = direction.x * sy - direction.y * sx;
  if (Math.abs(denominator) < 1e-10) return null;
  const ax = a.x - origin.x;
  const ay = a.y - origin.y;
  const rayDistance = (ax * sy - ay * sx) / denominator;
  const segmentPosition = (ax * direction.y - ay * direction.x) / denominator;
  if (rayDistance < 0 || segmentPosition < 0 || segmentPosition > 1) return null;
  return { x: origin.x + direction.x * rayDistance, y: origin.y + direction.y * rayDistance, distance: rayDistance };
}

export function createSegmentSpatialIndex(segments, cellSize = 16) {
  const cells = new Map();
  const global = [];
  let entryCount = 0;
  segments.forEach((segment, segmentIndex) => {
    const minX = Math.floor(Math.min(segment.a.x, segment.b.x) / cellSize);
    const maxX = Math.floor(Math.max(segment.a.x, segment.b.x) / cellSize);
    const minY = Math.floor(Math.min(segment.a.y, segment.b.y) / cellSize);
    const maxY = Math.floor(Math.max(segment.a.y, segment.b.y) / cellSize);
    if ((maxX - minX + 1) * (maxY - minY + 1) > 64) {
      global.push(segmentIndex);
      return;
    }
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        const key = `${x},${y}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(segmentIndex);
        entryCount++;
      }
    }
  });
  return { cellSize, cells, entryCount, global, segments };
}

export function createAngularSegmentQuery(segments, origin, binCount = 2048) {
  const tau = Math.PI * 2;
  const bins = Array.from({ length: binCount }, () => []);
  const global = [];
  const maxEntries = Math.max(65_536, segments.length * 64);
  let entryCount = 0;
  const normalize = angle => (angle + tau) % tau;

  for (const segment of segments) {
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
      if (global.length > segments.length / 4) return null;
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

export function visibilityPolygon(origin, radius, segments, samplesPerCircle = 60, visitSegmentsForRay = null) {
  if (!Number.isFinite(radius) || radius <= 0) return [];
  const epsilon = Math.min(0.005, Math.max(0.0001, 0.35 / radius));
  const angleSet = new Set();
  for (let i = 0; i < samplesPerCircle; i++) angleSet.add(i * Math.PI * 2 / samplesPerCircle);
  for (const segment of segments) {
    for (const point of [segment.a, segment.b]) {
      const angle = Math.atan2(point.y - origin.y, point.x - origin.x);
      for (const offset of [-epsilon, 0, epsilon]) {
        const normalized = (angle + offset + Math.PI * 2) % (Math.PI * 2);
        angleSet.add(Math.round(normalized * 1e9) / 1e9);
      }
    }
  }
  const angles = [...angleSet];
  const points = [];
  let direction;
  let nearest;
  const visitSegment = segment => {
    const intersection = segmentIntersection(origin, direction, segment.a, segment.b);
    if (intersection && intersection.distance < nearest.distance) nearest = intersection;
  };
  for (const angle of angles) {
    direction = { x: Math.cos(angle), y: Math.sin(angle) };
    nearest = { x: origin.x + direction.x * radius, y: origin.y + direction.y * radius, distance: radius };
    if (visitSegmentsForRay) {
      visitSegmentsForRay(direction, visitSegment, angle);
    } else {
      for (const segment of segments) {
        const intersection = segmentIntersection(origin, direction, segment.a, segment.b);
        if (intersection && intersection.distance < nearest.distance) nearest = intersection;
      }
    }
    points.push({ x: nearest.x, y: nearest.y, angle });
  }
  return points.sort((a, b) => a.angle - b.angle);
}

export function polygonArea(points) {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let index = 0; index < points.length; index++) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    sum += current.x * next.y - next.x * current.y;
  }
  return Math.abs(sum) / 2;
}

function orientation(a, b, c) {
  const value = (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y);
  if (Math.abs(value) < 1e-8) return 0;
  return value > 0 ? 1 : 2;
}

function onSegment(a, b, c) {
  return Math.min(a.x, c.x) <= b.x && b.x <= Math.max(a.x, c.x) &&
    Math.min(a.y, c.y) <= b.y && b.y <= Math.max(a.y, c.y);
}

export function segmentsIntersect(a, b, c, d) {
  const first = orientation(a, b, c);
  const second = orientation(a, b, d);
  const third = orientation(c, d, a);
  const fourth = orientation(c, d, b);
  if (first !== second && third !== fourth) return true;
  return (!first && onSegment(a, c, b)) || (!second && onSegment(a, d, b)) ||
    (!third && onSegment(c, a, d)) || (!fourth && onSegment(c, b, d));
}

export function isSimplePolygon(points) {
  if (points.length < 3 || polygonArea(points) < 1) return false;
  for (let i = 0; i < points.length; i++) {
    const nextI = (i + 1) % points.length;
    if (Math.hypot(points[i].x - points[nextI].x, points[i].y - points[nextI].y) < 1e-4) return false;
    for (let j = i + 1; j < points.length; j++) {
      const nextJ = (j + 1) % points.length;
      if (i === j || nextI === j || nextJ === i) continue;
      if (segmentsIntersect(points[i], points[nextI], points[j], points[nextJ])) return false;
    }
  }
  return true;
}

export function objectWorldPoints(object) {
  const center = { x: object.x + object.w / 2, y: object.y + object.h / 2 };
  const angle = object.rotation * Math.PI / 180;
  const transform = point => {
    const x = point.x * object.w - object.w / 2;
    const y = point.y * object.h - object.h / 2;
    return {
      x: center.x + x * Math.cos(angle) - y * Math.sin(angle),
      y: center.y + x * Math.sin(angle) + y * Math.cos(angle)
    };
  };
  return object.points.map(point => {
    return {
      ...transform(point),
      ...(point.controlIn ? { controlIn: transform(point.controlIn) } : {}),
      ...(point.controlOut ? { controlOut: transform(point.controlOut) } : {})
    };
  });
}

export function objectLocalPoint(object, worldPoint) {
  const centerX = object.x + object.w / 2;
  const centerY = object.y + object.h / 2;
  const angle = -object.rotation * Math.PI / 180;
  const dx = worldPoint.x - centerX;
  const dy = worldPoint.y - centerY;
  return {
    x: centerX + dx * Math.cos(angle) - dy * Math.sin(angle),
    y: centerY + dx * Math.sin(angle) + dy * Math.cos(angle)
  };
}

export function objectCorners(object) {
  const width = Math.abs(object.w);
  const height = Math.abs(object.h);
  const center = { x: object.x + object.w / 2, y: object.y + object.h / 2 };
  return [
    { x: -width / 2, y: -height / 2 }, { x: width / 2, y: -height / 2 },
    { x: width / 2, y: height / 2 }, { x: -width / 2, y: height / 2 }
  ].map(point => {
    const angle = object.rotation * Math.PI / 180;
    return {
      x: center.x + point.x * Math.cos(angle) - point.y * Math.sin(angle),
      y: center.y + point.x * Math.sin(angle) + point.y * Math.cos(angle)
    };
  });
}

export function objectBounds(object) {
  const corners = objectCorners(object);
  const curved = (object.type === "wall" && object.wallMode === "bezier") ||
    (object.type === "path" && object.creationMode === "bezier");
  if (curved) {
    for (const curve of smoothCurveSegments(objectWorldPoints(object))) {
      corners.push(curve.start, curve.control1, curve.control2, curve.end);
    }
  }
  const xs = corners.map(point => point.x);
  const ys = corners.map(point => point.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

export function objectIntersectsRectangle(object, rectangle) {
  const left = Math.min(rectangle.left, rectangle.right);
  const right = Math.max(rectangle.left, rectangle.right);
  const top = Math.min(rectangle.top, rectangle.bottom);
  const bottom = Math.max(rectangle.top, rectangle.bottom);
  const corners = objectCorners(object);
  const axes = [
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: Math.cos(object.rotation * Math.PI / 180), y: Math.sin(object.rotation * Math.PI / 180) },
    { x: -Math.sin(object.rotation * Math.PI / 180), y: Math.cos(object.rotation * Math.PI / 180) }
  ];
  const selection = [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
  return axes.every(axis => {
    const objectProjection = corners.map(point => point.x * axis.x + point.y * axis.y);
    const selectionProjection = selection.map(point => point.x * axis.x + point.y * axis.y);
    return Math.max(...objectProjection) >= Math.min(...selectionProjection) &&
      Math.max(...selectionProjection) >= Math.min(...objectProjection);
  });
}
