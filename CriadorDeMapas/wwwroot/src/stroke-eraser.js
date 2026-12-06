import { objectBounds, objectLocalPoint, objectWorldPoints } from "./geometry.js";

function carvePathAt(points, center, radius) {
  if (points.length < 2) return points.length && Math.hypot(points[0].x - center.x, points[0].y - center.y) > radius ? [points] : [];
  const fragments = [];
  let fragment = [];
  const flush = () => {
    if (fragment.length > 1) fragments.push(fragment);
    fragment = [];
  };
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1];
    const end = points[index];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const fx = start.x - center.x;
    const fy = start.y - center.y;
    const aa = dx * dx + dy * dy;
    const bb = 2 * (fx * dx + fy * dy);
    const cc = fx * fx + fy * fy - radius * radius;
    const cuts = [0, 1];
    const discriminant = bb * bb - 4 * aa * cc;
    if (aa > 1e-12 && discriminant > 0) {
      const root = Math.sqrt(discriminant);
      const first = (-bb - root) / (2 * aa);
      const second = (-bb + root) / (2 * aa);
      if (first > 0 && first < 1) cuts.push(first);
      if (second > 0 && second < 1) cuts.push(second);
    }
    cuts.sort((a, b) => a - b);
    for (let cut = 1; cut < cuts.length; cut++) {
      const from = cuts[cut - 1];
      const to = cuts[cut];
      const middle = (from + to) / 2;
      const mx = start.x + dx * middle - center.x;
      const my = start.y + dy * middle - center.y;
      if (mx * mx + my * my <= radius * radius) {
        flush();
        continue;
      }
      const fromPoint = { x: start.x + dx * from, y: start.y + dy * from };
      const toPoint = { x: start.x + dx * to, y: start.y + dy * to };
      if (!fragment.length || Math.hypot(fragment.at(-1).x - fromPoint.x, fragment.at(-1).y - fromPoint.y) > 1e-5) {
        flush();
        fragment.push(fromPoint);
      }
      fragment.push(toPoint);
    }
  }
  flush();
  return fragments;
}

function carvePathByPolygon(points, polygon) {
  const contains = point => {
    let inside = false;
    for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
      const a = polygon[index];
      const b = polygon[previous];
      if ((a.y > point.y) !== (b.y > point.y) &&
          point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  };
  if (points.length < 2) return points.length && !contains(points[0]) ? [points] : [];
  const fragments = [];
  let fragment = [];
  const flush = () => {
    if (fragment.length > 1) fragments.push(fragment);
    fragment = [];
  };
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1];
    const end = points[index];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const cuts = [0, 1];
    for (let edge = 0; edge < polygon.length; edge++) {
      const a = polygon[edge];
      const b = polygon[(edge + 1) % polygon.length];
      const sx = b.x - a.x;
      const sy = b.y - a.y;
      const denominator = dx * sy - dy * sx;
      if (Math.abs(denominator) < 1e-10) continue;
      const ax = a.x - start.x;
      const ay = a.y - start.y;
      const alongPath = (ax * sy - ay * sx) / denominator;
      const alongEdge = (ax * dy - ay * dx) / denominator;
      if (alongPath > 0 && alongPath < 1 && alongEdge >= 0 && alongEdge <= 1) cuts.push(alongPath);
    }
    cuts.sort((a, b) => a - b);
    for (let cut = 1; cut < cuts.length; cut++) {
      const from = cuts[cut - 1];
      const to = cuts[cut];
      const middle = (from + to) / 2;
      if (contains({ x: start.x + dx * middle, y: start.y + dy * middle })) {
        flush();
        continue;
      }
      const fromPoint = { x: start.x + dx * from, y: start.y + dy * from };
      const toPoint = { x: start.x + dx * to, y: start.y + dy * to };
      if (!fragment.length || Math.hypot(fragment.at(-1).x - fromPoint.x, fragment.at(-1).y - fromPoint.y) > 1e-5) {
        flush();
        fragment.push(fromPoint);
      }
      fragment.push(toPoint);
    }
  }
  flush();
  return fragments;
}

function fragmentObject(object, worldPoints, id = object.id) {
  const copy = structuredClone(object);
  copy.id = id;
  copy.points = worldPoints.map(point => {
    const local = objectLocalPoint(object, point);
    return { x: (local.x - object.x) / object.w, y: (local.y - object.y) / object.h };
  });
  return copy;
}

export function eraseVectorStrokesAt(project, center, {
  size,
  shape = "circle",
  brushOnly = false,
  layerId = null,
  seed = 1,
  brushMode = "soft",
  roughness = 0
} = {}) {
  const radius = Math.max(1, size / 2);
  const retained = [];
  let changed = false;
  for (const object of project.objects) {
    const layer = project.layers.find(item => item.id === object.layerId);
    const eligibleType = brushOnly
      ? object.type === "terrain"
      : object.type === "draw" || object.type === "terrain";
    if (!eligibleType || (brushOnly && layerId && object.layerId !== layerId) ||
        object.locked || !layer?.visible || layer.locked) {
      retained.push(object);
      continue;
    }
    const bounds = objectBounds(object);
    const strokeWidth = object.brushSize ?? object.strokeWidth ?? 0;
    const padding = radius + strokeWidth + (object.softness ?? 0);
    if (bounds.x - padding > center.x || bounds.x + bounds.w + padding < center.x ||
        bounds.y - padding > center.y || bounds.y + bounds.h + padding < center.y) {
      retained.push(object);
      continue;
    }
    const points = objectWorldPoints(object);
    const strokeRadius = (object.type === "terrain" ? object.brushSize ?? object.strokeWidth ?? 8 :
      object.strokeWidth ?? 0) / 2;
    const effectiveRadius = radius + strokeRadius + (object.softness ?? 0);
    let fragments;
    if (brushOnly && brushMode === "organic" && roughness > 0) {
      const phase = seed / 0xffffffff * Math.PI * 2;
      const mask = Array.from({ length: 32 }, (_, index) => {
        const angle = index * Math.PI * 2 / 32;
        const variation = 1 + roughness *
          (0.14 * Math.sin(angle * 3 + phase) + 0.06 * Math.sin(angle * 7 - phase * 1.7));
        return {
          x: center.x + Math.cos(angle) * effectiveRadius * variation,
          y: center.y + Math.sin(angle) * effectiveRadius * variation
        };
      });
      fragments = carvePathByPolygon(points, mask);
    } else if (!brushOnly && shape === "square") {
      const mask = [
        { x: center.x - effectiveRadius, y: center.y - effectiveRadius },
        { x: center.x + effectiveRadius, y: center.y - effectiveRadius },
        { x: center.x + effectiveRadius, y: center.y + effectiveRadius },
        { x: center.x - effectiveRadius, y: center.y + effectiveRadius }
      ];
      fragments = carvePathByPolygon(points, mask);
    } else fragments = carvePathAt(points, center, effectiveRadius);
    if (fragments.length === 1 && fragments[0].length === points.length &&
        fragments[0].every((current, index) =>
          Math.hypot(current.x - points[index].x, current.y - points[index].y) < 1e-5)) {
      retained.push(object);
    } else {
      changed = true;
      fragments.forEach((fragment, index) =>
        retained.push(fragmentObject(object, fragment, index === 0 ? object.id : crypto.randomUUID())));
    }
  }
  if (changed) project.objects = retained;
  return changed;
}
