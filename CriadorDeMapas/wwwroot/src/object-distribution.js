import { addObject, MAX_PROJECT_OBJECTS } from "./model.js";

export const MAX_DISTRIBUTION_OBJECTS = 500;
export const MAX_DISTRIBUTION_ROUTE_POINTS = 20_000;
export const MAX_DISTRIBUTION_ASSETS = 64;

export function createSeededRandom(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error("A semente deve ser um inteiro entre 0 e 4.294.967.295.");
  }
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

function routeSamples(points, spacing) {
  if (!Array.isArray(points) || points.length === 0 || points.length > MAX_DISTRIBUTION_ROUTE_POINTS ||
      points.some(point => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    throw new Error("O trajeto do pincel é inválido ou excedeu o limite de pontos.");
  }
  const distinct = points.filter((point, index) =>
    index === 0 || Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) > 1e-6);
  const samples = [{ ...distinct[0] }];
  let remaining = spacing;
  let previous = distinct[0];
  for (const point of distinct.slice(1)) {
    let dx = point.x - previous.x;
    let dy = point.y - previous.y;
    let distance = Math.hypot(dx, dy);
    if (distance < 1e-6) continue;
    while (distance >= remaining) {
      const ratio = remaining / distance;
      previous = { x: previous.x + dx * ratio, y: previous.y + dy * ratio };
      samples.push(previous);
      if (samples.length > MAX_DISTRIBUTION_OBJECTS) {
        throw new Error("O gesto é longo demais para pré-visualizar com segurança. Divida-o em gestos menores.");
      }
      dx = point.x - previous.x;
      dy = point.y - previous.y;
      distance = Math.hypot(dx, dy);
      remaining = spacing;
    }
    remaining -= distance;
    previous = point;
  }
  if (samples.length > 1) {
    const last = distinct.at(-1);
    const final = samples.at(-1);
    if (Math.hypot(last.x - final.x, last.y - final.y) > 1e-6) samples.push({ ...last });
  }
  return samples;
}

function spatialKey(x, y, cellSize) {
  return `${Math.floor(x / cellSize)},${Math.floor(y / cellSize)}`;
}

function validateDistributionOptions({
  brushSize, density, minSpacing, scaleMin, scaleMax, rotationMin, rotationMax,
  opacityMin, opacityMax, mapWidth, mapHeight, assets, restrictToMap
}) {
  const validNumber = value => Number.isFinite(value);
  if (!validNumber(brushSize) || brushSize < 20 || brushSize > 1000 ||
      !Number.isInteger(density) || density < 1 || density > 30 ||
      !validNumber(minSpacing) || minSpacing < 1 || minSpacing > 500 ||
      !validNumber(scaleMin) || !validNumber(scaleMax) || scaleMin < 0.1 ||
      scaleMax > 4 || scaleMin > scaleMax ||
      !validNumber(rotationMin) || !validNumber(rotationMax) ||
      rotationMin < -360 || rotationMax > 360 || rotationMin > rotationMax ||
      !validNumber(opacityMin) || !validNumber(opacityMax) ||
      opacityMin < 0 || opacityMax > 1 || opacityMin > opacityMax ||
      !Number.isFinite(mapWidth) || !Number.isFinite(mapHeight) || mapWidth <= 0 || mapHeight <= 0 ||
      typeof restrictToMap !== "boolean" ||
      !Array.isArray(assets) || !assets.length || assets.length > MAX_DISTRIBUTION_ASSETS ||
      assets.some(asset => !asset || typeof asset.id !== "string" ||
        !validNumber(asset.width) || asset.width <= 0 || !validNumber(asset.height) || asset.height <= 0 ||
        !validNumber(asset.probability) || asset.probability < 0 || asset.probability > 100)) {
    throw new Error("Os parâmetros ou assets do pincel de distribuição são inválidos.");
  }
}

export function createObjectDistributionPlanner(options) {
  const {
    brushSize, density, minSpacing, scaleMin, scaleMax, rotationMin, rotationMax,
    opacityMin = 1, opacityMax = 1, seed, mapWidth, mapHeight, assets, existingObjects = [],
    avoidOverlap = true, restrictToMap = true
  } = options;
  validateDistributionOptions({
    brushSize, density, minSpacing, scaleMin, scaleMax, rotationMin, rotationMax,
    opacityMin, opacityMax, mapWidth, mapHeight, assets, restrictToMap
  });
  const random = createSeededRandom(seed);
  const maxNewRadius = assets.reduce((maximum, asset) => Math.max(maximum,
    Math.hypot(asset.width * scaleMax, asset.height * scaleMax) / 2), 0);
  const cellSize = Math.max(1, minSpacing, avoidOverlap ? maxNewRadius * 2 + minSpacing : minSpacing);
  const cells = new Map();
  const oversized = [];
  let largestIndexedRadius = 0;
  const insert = entry => {
    const key = spatialKey(entry.x, entry.y, cellSize);
    const cell = cells.get(key) ?? [];
    cell.push(entry);
    cells.set(key, cell);
  };
  for (const object of existingObjects) {
    if (!object || !Number.isFinite(object.x) || !Number.isFinite(object.y) ||
        !Number.isFinite(object.w) || !Number.isFinite(object.h)) continue;
    const entry = {
      x: object.x + object.w / 2, y: object.y + object.h / 2,
      radius: Math.hypot(object.w, object.h) / 2
    };
    if (avoidOverlap && entry.radius > cellSize * 2) oversized.push(entry);
    else {
      largestIndexedRadius = Math.max(largestIndexedRadius, entry.radius);
      insert(entry);
    }
  }
  const placements = [];
  const brushRadius = brushSize / 2;
  let centerCount = 0;
  let lastCenter = null;
  let routePointCount = 0;
  let lastRoutePoint = null;
  let remaining = Math.max(8, brushSize * 0.45);
  let finished = false;
  const processCenter = center => {
    centerCount++;
    lastCenter = center;
    if (centerCount > MAX_DISTRIBUTION_OBJECTS ||
        centerCount * density > MAX_DISTRIBUTION_OBJECTS) {
      throw new Error(`O gesto excederia o limite de ${MAX_DISTRIBUTION_OBJECTS} tentativas. Divida-o em gestos menores.`);
    }
    for (let index = 0; index < density; index++) {
      const angle = random() * Math.PI * 2;
      const distance = Math.sqrt(random()) * brushRadius;
      const x = center.x + Math.cos(angle) * distance;
      const y = center.y + Math.sin(angle) * distance;
      const eligibleAssets = assets.filter(asset => random() * 100 < asset.probability);
      if (!eligibleAssets.length) continue;
      if (restrictToMap && (x < 0 || y < 0 || x > mapWidth || y > mapHeight)) continue;
      const asset = eligibleAssets[Math.floor(random() * eligibleAssets.length)];
      const scale = scaleMin + random() * (scaleMax - scaleMin);
      const width = asset.width * scale;
      const height = asset.height * scale;
      const radius = Math.hypot(width, height) / 2;
      const searchDistance = avoidOverlap
        ? Math.max(minSpacing, radius + largestIndexedRadius)
        : minSpacing;
      const range = Math.ceil(searchDistance / cellSize);
      let collision = oversized.some(other => Math.hypot(other.x - x, other.y - y) <
        Math.max(minSpacing, avoidOverlap ? radius + other.radius : 0));
      for (let cellX = Math.floor(x / cellSize) - range;
        !collision && cellX <= Math.floor(x / cellSize) + range; cellX++) {
        for (let cellY = Math.floor(y / cellSize) - range;
          !collision && cellY <= Math.floor(y / cellSize) + range; cellY++) {
          for (const other of cells.get(`${cellX},${cellY}`) ?? []) {
            const threshold = Math.max(minSpacing, avoidOverlap ? radius + other.radius : 0);
            if (Math.hypot(other.x - x, other.y - y) < threshold) {
              collision = true;
              break;
            }
          }
        }
      }
      if (collision) continue;
      const placement = {
        assetId: asset.id,
        x: x - width / 2,
        y: y - height / 2,
        w: width,
        h: height,
        rotation: rotationMin + random() * (rotationMax - rotationMin),
        opacity: opacityMin + random() * (opacityMax - opacityMin),
        centerX: x,
        centerY: y,
        radius
      };
      placements.push(placement);
      insert(placement);
    }
  };
  const appendRoutePoint = point => {
    if (finished) throw new Error("O planejador de distribuição já foi finalizado.");
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new Error("O trajeto do pincel é inválido.");
    }
    if (++routePointCount > MAX_DISTRIBUTION_ROUTE_POINTS) {
      throw new Error("O trajeto do pincel excedeu o limite de pontos.");
    }
    const previousCount = placements.length;
    if (!lastRoutePoint) {
      lastRoutePoint = { ...point };
      processCenter(lastRoutePoint);
    } else if (Math.hypot(point.x - lastRoutePoint.x, point.y - lastRoutePoint.y) > 1e-6) {
      let start = lastRoutePoint;
      let dx = point.x - start.x;
      let dy = point.y - start.y;
      let distance = Math.hypot(dx, dy);
      while (distance >= remaining) {
        const ratio = remaining / distance;
        start = { x: start.x + dx * ratio, y: start.y + dy * ratio };
        processCenter(start);
        dx = point.x - start.x;
        dy = point.y - start.y;
        distance = Math.hypot(dx, dy);
        remaining = Math.max(8, brushSize * 0.45);
      }
      remaining -= distance;
      lastRoutePoint = { ...point };
    }
    return placements.slice(previousCount);
  };
  const appendSampleCenter = center => {
    if (finished) throw new Error("O planejador de distribuição já foi finalizado.");
    processCenter(center);
  };
  const finish = () => {
    if (finished) return [];
    finished = true;
    if (centerCount > 1 && lastRoutePoint &&
        Math.hypot(lastRoutePoint.x - lastCenter.x, lastRoutePoint.y - lastCenter.y) > 1e-6) {
      // The final endpoint is a route sample too, even when it is between spacing marks.
      processCenter(lastRoutePoint);
    }
    return placements;
  };
  return {
    appendRoutePoint,
    appendSampleCenter,
    finish,
    get placements() { return placements; }
  };
}

export function appendDistributionRoutePoint(planner, point) {
  if (!planner || typeof planner.appendRoutePoint !== "function") {
    throw new Error("O planejador de distribuição é inválido.");
  }
  return planner.appendRoutePoint(point);
}

export function finishObjectDistribution(planner) {
  if (!planner || typeof planner.finish !== "function") {
    throw new Error("O planejador de distribuição é inválido.");
  }
  return planner.finish();
}

export function planObjectDistribution(options) {
  const samples = routeSamples(options.points, Math.max(8, options.brushSize * 0.45));
  const planner = createObjectDistributionPlanner(options);
  for (const sample of samples) planner.appendSampleCenter(sample);
  return planner.finish();
}

export function appendDistributedObjects(project, objects, layerId) {
  if (!Array.isArray(objects) || !objects.length) {
    throw new Error("A distribuição não contém objetos para inserir.");
  }
  if (objects.some(object => !object || object.layerId !== layerId)) {
    throw new Error("Todos os objetos distribuídos devem pertencer à camada de destino.");
  }
  if (!Array.isArray(project?.objects) ||
      project.objects.length + objects.length > MAX_PROJECT_OBJECTS) {
    throw new Error(`O projeto excederia o limite de ${MAX_PROJECT_OBJECTS.toLocaleString("pt-BR")} objetos.`);
  }
  const originalLength = project.objects.length;
  try {
    for (const object of objects) addObject(project, object, layerId);
  } catch (error) {
    project.objects.length = originalLength;
    throw error;
  }
  return objects.length;
}
