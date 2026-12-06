import { flattenSmoothCurve } from "./geometry.js";

function distance(first, second) {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

export function flattenWallPath(points, mode = "line", closed = false, tolerance = 1) {
  const anchors = [];
  for (const point of points ?? []) {
    if (!anchors.length || distance(anchors.at(-1), point) > 1e-6) anchors.push({ ...point });
  }
  if (anchors.length < 2) return anchors;

  if (mode === "bezier" && closed && anchors.length > 2) {
    const result = [];
    for (let index = 0; index < anchors.length; index++) {
      const previous = anchors[(index - 1 + anchors.length) % anchors.length];
      const start = anchors[index];
      const end = anchors[(index + 1) % anchors.length];
      const next = anchors[(index + 2) % anchors.length];
      const startTangent = { x: (end.x - previous.x) / 6, y: (end.y - previous.y) / 6 };
      const endTangent = { x: (next.x - start.x) / 6, y: (next.y - start.y) / 6 };
      const segment = flattenSmoothCurve([
        {
          ...start,
          controlOut: start.controlOut ?? { x: start.x + startTangent.x, y: start.y + startTangent.y }
        },
        {
          ...end,
          controlIn: end.controlIn ?? { x: end.x - endTangent.x, y: end.y - endTangent.y }
        }
      ], tolerance);
      result.push(...(index === 0 ? segment : segment.slice(1)));
    }
    return result;
  }

  const flattened = mode === "bezier" ? flattenSmoothCurve(anchors, tolerance) : anchors;
  if (closed && distance(flattened[0], flattened.at(-1)) > 1e-6) flattened.push({ ...flattened[0] });
  return flattened;
}

function unitDirection(start, end) {
  const length = distance(start, end);
  return length > 1e-6 ? { x: (end.x - start.x) / length, y: (end.y - start.y) / length } : null;
}

export function wallTextureQuads(points, width, closed = false, capExtension = 0, miterLimit = 2.5) {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(capExtension) || capExtension < 0 ||
      !Number.isFinite(miterLimit) || miterLimit < 1) {
    throw new RangeError("A malha de textura exige largura, extensão de ponta e limite de junção válidos.");
  }
  const centerline = [];
  for (const point of points ?? []) {
    if (!centerline.length || distance(centerline.at(-1), point) > 1e-6) centerline.push({ ...point });
  }
  if (closed && centerline.length > 2 && distance(centerline[0], centerline.at(-1)) <= 1e-6) {
    centerline.pop();
  }
  if (centerline.length < 2) return { quads: [], totalLength: 0 };

  const directions = [];
  const lengths = [];
  const segmentCount = closed ? centerline.length : centerline.length - 1;
  let totalLength = 0;
  for (let index = 0; index < segmentCount; index++) {
    const length = distance(centerline[index], centerline[(index + 1) % centerline.length]);
    const direction = unitDirection(centerline[index], centerline[(index + 1) % centerline.length]);
    if (!direction) continue;
    directions.push(direction);
    lengths.push(length);
    totalLength += length;
  }
  if (directions.length !== segmentCount) return { quads: [], totalLength: 0 };

  const halfWidth = width / 2;
  const sections = [];
  let traveled = 0;
  for (let index = 0; index < centerline.length; index++) {
    const point = centerline[index];
    const previousDirection = index > 0 ? directions[index - 1] : closed ? directions.at(-1) : null;
    const nextDirection = index < segmentCount ? directions[index] : closed ? directions[index] : null;
    const previousNormal = previousDirection && { x: -previousDirection.y, y: previousDirection.x };
    const nextNormal = nextDirection && { x: -nextDirection.y, y: nextDirection.x };
    let normal = nextNormal ?? previousNormal;
    let offsetLength = halfWidth;
    if (previousNormal && nextNormal) {
      const sum = { x: previousNormal.x + nextNormal.x, y: previousNormal.y + nextNormal.y };
      const sumLength = Math.hypot(sum.x, sum.y);
      if (sumLength > 1e-6) {
        normal = { x: sum.x / sumLength, y: sum.y / sumLength };
        const denominator = normal.x * nextNormal.x + normal.y * nextNormal.y;
        offsetLength = denominator > 1e-6
          ? Math.min(halfWidth / denominator, halfWidth * miterLimit)
          : halfWidth;
      }
    }
    const center = { ...point };
    if (!closed && index === 0) {
      center.x -= directions[0].x * capExtension;
      center.y -= directions[0].y * capExtension;
      traveled = -capExtension;
    } else if (!closed && index === centerline.length - 1) {
      center.x += directions.at(-1).x * capExtension;
      center.y += directions.at(-1).y * capExtension;
    }
    sections.push({
      center,
      left: { x: center.x + normal.x * offsetLength, y: center.y + normal.y * offsetLength },
      right: { x: center.x - normal.x * offsetLength, y: center.y - normal.y * offsetLength },
      leftOffset: offsetLength,
      rightOffset: -offsetLength,
      distance: traveled
    });
    if (index < segmentCount) traveled += lengths[index];
  }

  const quads = [];
  for (let index = 0; index < segmentCount; index++) {
    const nextIndex = (index + 1) % sections.length;
    const first = sections[index];
    const second = sections[nextIndex];
    const direction = directions[index];
    const endDistance = first.distance + lengths[index];
    quads.push({
      points: [first.left, second.left, second.right, first.right],
      textureCoordinates: [
        { distance: first.distance, lateral: first.leftOffset },
        { distance: endDistance, lateral: second.leftOffset },
        { distance: endDistance, lateral: second.rightOffset },
        { distance: first.distance, lateral: first.rightOffset }
      ],
      origin: first.center,
      angle: Math.atan2(direction.y, direction.x) * 180 / Math.PI,
      startDistance: first.distance,
      length: lengths[index]
    });
  }
  return { quads, totalLength };
}

function offsetBoundary(points, halfWidth, side, closed, miterLimit) {
  const vertices = points.slice();
  if (closed && vertices.length > 2 && distance(vertices[0], vertices.at(-1)) < 1e-6) vertices.pop();
  if (vertices.length < 2) return [];
  const directions = vertices.map((point, index) => {
    const next = vertices[(index + 1) % vertices.length];
    return unitDirection(point, next);
  });
  const segmentCount = closed ? vertices.length : vertices.length - 1;
  const boundary = [];
  for (let index = 0; index < vertices.length; index++) {
    const point = vertices[index];
    const previousDirection = index > 0 ? directions[index - 1] : closed ? directions.at(-1) : null;
    const nextDirection = index < segmentCount ? directions[index] : closed ? directions[index] : null;
    const previousNormal = previousDirection && {
      x: -previousDirection.y * side,
      y: previousDirection.x * side
    };
    const nextNormal = nextDirection && {
      x: -nextDirection.y * side,
      y: nextDirection.x * side
    };
    if (!previousNormal) {
      boundary.push({ x: point.x + nextNormal.x * halfWidth, y: point.y + nextNormal.y * halfWidth });
      continue;
    }
    if (!nextNormal) {
      boundary.push({ x: point.x + previousNormal.x * halfWidth, y: point.y + previousNormal.y * halfWidth });
      continue;
    }
    const sum = { x: previousNormal.x + nextNormal.x, y: previousNormal.y + nextNormal.y };
    const sumLength = Math.hypot(sum.x, sum.y);
    if (sumLength < 1e-6) {
      boundary.push({ x: point.x + previousNormal.x * halfWidth, y: point.y + previousNormal.y * halfWidth });
      boundary.push({ x: point.x + nextNormal.x * halfWidth, y: point.y + nextNormal.y * halfWidth });
      continue;
    }
    const miter = { x: sum.x / sumLength, y: sum.y / sumLength };
    const denominator = miter.x * nextNormal.x + miter.y * nextNormal.y;
    const length = denominator > 1e-6 ? halfWidth / denominator : Infinity;
    if (length > halfWidth * miterLimit) {
      boundary.push({ x: point.x + previousNormal.x * halfWidth, y: point.y + previousNormal.y * halfWidth });
      boundary.push({ x: point.x + nextNormal.x * halfWidth, y: point.y + nextNormal.y * halfWidth });
    } else boundary.push({ x: point.x + miter.x * length, y: point.y + miter.y * length });
  }
  return boundary;
}

export function wallSurfaceGeometry(points, width, closed = false, miterLimit = 2.5) {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(miterLimit) || miterLimit < 1) {
    throw new RangeError("A superfície da parede exige largura e limite de junção positivos.");
  }
  const centerline = points ?? [];
  if (centerline.length < 2) return { left: [], right: [], polygon: [] };
  const left = offsetBoundary(centerline, width / 2, 1, closed, miterLimit);
  const right = offsetBoundary(centerline, width / 2, -1, closed, miterLimit);
  return {
    left,
    right,
    polygon: closed ? [...left, ...right.slice().reverse()] : [...left, ...right.slice().reverse()]
  };
}

export function wallJunctionGeometry(point, branches) {
  if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y) || !Array.isArray(branches)) {
    throw new RangeError("A junção exige uma posição e uma lista de segmentos válidas.");
  }
  const points = [{ x: point.x, y: point.y }];
  for (const { direction, width } of branches) {
    if (!Number.isFinite(direction?.x) || !Number.isFinite(direction?.y) ||
        !Number.isFinite(width) || width <= 0) {
      throw new RangeError("Cada segmento da junção exige direção e espessura válidas.");
    }
    const length = Math.hypot(direction.x, direction.y);
    if (length < 1e-6) continue;
    const normal = { x: -direction.y / length * width / 2, y: direction.x / length * width / 2 };
    points.push(
      { x: point.x + normal.x, y: point.y + normal.y },
      { x: point.x - normal.x, y: point.y - normal.y }
    );
  }

  const sorted = [...new Map(points.map(vertex => [`${vertex.x},${vertex.y}`, vertex])).values()]
    .sort((first, second) => first.x - second.x || first.y - second.y);
  if (sorted.length < 3) return [];
  const cross = (origin, first, second) =>
    (first.x - origin.x) * (second.y - origin.y) -
    (first.y - origin.y) * (second.x - origin.x);
  const lower = [];
  for (const vertex of sorted) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), vertex) <= 1e-9) lower.pop();
    lower.push(vertex);
  }
  const upper = [];
  for (const vertex of sorted.slice().reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), vertex) <= 1e-9) upper.pop();
    upper.push(vertex);
  }
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  return hull.length >= 3 ? hull : [];
}
