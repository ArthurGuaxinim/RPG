import { objectWorldPoints, smoothCurveSegments } from "./geometry.js";

export const WALL_TOPOLOGY_VERSION = 1;
export const WALL_ENDPOINT_SNAP_TOLERANCE = 14;

function segmentCount(wall) {
  return wall.points.length - 1 + (wall.wallClosed ? 1 : 0);
}

export function createWallTopology(wall) {
  if (!wall || wall.type !== "wall" || !Array.isArray(wall.points) || wall.points.length < 2) {
    throw new Error("A topologia exige uma parede com pelo menos dois pontos.");
  }
  return {
    version: WALL_TOPOLOGY_VERSION,
    nodeIds: wall.points.map(() => crypto.randomUUID()),
    segmentIds: Array.from({ length: segmentCount(wall) }, () => crypto.randomUUID())
  };
}

function ensureWallTopology(wall) {
  wall.wallTopology ??= createWallTopology(wall);
  return wall.wallTopology;
}

function endpointIndex(wall, index) {
  if (wall.wallClosed || !Number.isInteger(index) ||
      (index !== 0 && index !== wall.points.length - 1)) {
    throw new Error("A conexão deve usar uma extremidade aberta e válida da parede.");
  }
  return index;
}

function moveAnchorToWorldPoint(wall, index, target) {
  if (!wall.w || !wall.h) throw new Error("Uma parede sem dimensões não pode ser encaixada.");
  const point = wall.points[index];
  const centerX = wall.x + wall.w / 2;
  const centerY = wall.y + wall.h / 2;
  const radians = wall.rotation * Math.PI / 180;
  const dx = target.x - centerX;
  const dy = target.y - centerY;
  const localX = (dx * Math.cos(radians) + dy * Math.sin(radians)) / wall.w + 0.5;
  const localY = (-dx * Math.sin(radians) + dy * Math.cos(radians)) / wall.h + 0.5;
  const offsetX = localX - point.x;
  const offsetY = localY - point.y;
  const updatedPoint = {
    ...point,
    x: localX,
    y: localY,
    ...(point.controlIn ? {
      controlIn: { ...point.controlIn, x: point.controlIn.x + offsetX, y: point.controlIn.y + offsetY }
    } : {}),
    ...(point.controlOut ? {
      controlOut: { ...point.controlOut, x: point.controlOut.x + offsetX, y: point.controlOut.y + offsetY }
    } : {})
  };
  if ([updatedPoint.x, updatedPoint.y, updatedPoint.controlIn?.x, updatedPoint.controlIn?.y,
    updatedPoint.controlOut?.x, updatedPoint.controlOut?.y].some(value =>
    value !== undefined && (!Number.isFinite(value) || Math.abs(value) > 1000))) {
    throw new Error("A nova posição excede os limites de geometria permitidos para paredes.");
  }
  wall.points[index] = updatedPoint;
}

function segmentIndicesForAnchor(wall, index) {
  const count = segmentCount(wall);
  const adjacent = [index - 1, index];
  if (wall.wallClosed && index === 0) adjacent.push(count - 1);
  return adjacent.filter(segmentIndex => segmentIndex >= 0 && segmentIndex < count);
}

function wallSegmentCurve(wall, segmentIndex) {
  const points = objectWorldPoints(wall);
  if (wall.wallMode !== "bezier") {
    const start = points[segmentIndex];
    const end = points[(segmentIndex + 1) % points.length];
    return {
      start,
      control1: { x: start.x + (end.x - start.x) / 3, y: start.y + (end.y - start.y) / 3 },
      control2: { x: end.x - (end.x - start.x) / 3, y: end.y - (end.y - start.y) / 3 },
      end
    };
  }
  const curves = smoothCurveSegments(points);
  if (curves[segmentIndex]) return curves[segmentIndex];
  if (!wall.wallClosed || segmentIndex !== points.length - 1 || points.length < 3) return null;
  const start = points.at(-1);
  const end = points[0];
  const previous = points.at(-2);
  const next = points[1];
  const startTangent = { x: (end.x - previous.x) / 6, y: (end.y - previous.y) / 6 };
  const endTangent = { x: (next.x - start.x) / 6, y: (next.y - start.y) / 6 };
  return {
    start,
    control1: start.controlOut ?? { x: start.x + startTangent.x, y: start.y + startTangent.y },
    control2: end.controlIn ?? { x: end.x - endTangent.x, y: end.y - endTangent.y },
    end
  };
}

function cubicPoint(curve, amount) {
  const inverse = 1 - amount;
  return {
    x: inverse ** 3 * curve.start.x + 3 * inverse ** 2 * amount * curve.control1.x +
      3 * inverse * amount ** 2 * curve.control2.x + amount ** 3 * curve.end.x,
    y: inverse ** 3 * curve.start.y + 3 * inverse ** 2 * amount * curve.control1.y +
      3 * inverse * amount ** 2 * curve.control2.y + amount ** 3 * curve.end.y
  };
}

function positionOpeningOnWallSegment(opening, wall, connection) {
  const curve = wallSegmentCurve(wall, wall.wallTopology.segmentIds.indexOf(connection.segmentId));
  if (!curve) throw new Error("O segmento vinculado à abertura não existe.");
  const start = cubicPoint(curve, connection.startT);
  const end = cubicPoint(curve, connection.endT);
  const minX = Math.min(start.x, end.x);
  const minY = Math.min(start.y, end.y);
  opening.x = minX;
  opening.y = minY;
  opening.w = Math.max(1, Math.abs(end.x - start.x));
  opening.h = Math.max(1, Math.abs(end.y - start.y));
  opening.rotation = 0;
  opening.points = [start, end].map(point => ({
    x: (point.x - minX) / opening.w,
    y: (point.y - minY) / opening.h
  }));
}

function refreshWallOpenings(project, wall, segmentIds) {
  const changedSegments = new Set(segmentIds);
  for (const opening of project.objects) {
    if ((opening.type !== "door" && opening.type !== "window") ||
        opening.wallConnection?.wallId !== wall.id ||
        !changedSegments.has(opening.wallConnection.segmentId)) continue;
    positionOpeningOnWallSegment(opening, wall, opening.wallConnection);
  }
}

function topologyNodeReachable(project, startNodeId, targetNodeId) {
  const adjacency = new Map();
  const addEdge = (first, second) => {
    if (!adjacency.has(first)) adjacency.set(first, new Set());
    if (!adjacency.has(second)) adjacency.set(second, new Set());
    adjacency.get(first).add(second);
    adjacency.get(second).add(first);
  };
  for (const wall of project.objects) {
    if (wall.type !== "wall" || !wall.wallTopology) continue;
    for (let index = 0; index < wall.wallTopology.nodeIds.length - 1; index++) {
      addEdge(wall.wallTopology.nodeIds[index], wall.wallTopology.nodeIds[index + 1]);
    }
    if (wall.wallClosed) {
      addEdge(wall.wallTopology.nodeIds[0], wall.wallTopology.nodeIds.at(-1));
    }
  }
  const visited = new Set([startNodeId]);
  const pending = [startNodeId];
  while (pending.length) {
    const nodeId = pending.pop();
    for (const neighbor of adjacency.get(nodeId) ?? []) {
      if (neighbor === targetNodeId) return true;
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        pending.push(neighbor);
      }
    }
  }
  return false;
}

export function checkWallEndpointConnection(project, firstWallId, firstIndex,
  secondWallId, secondIndex, tolerance = WALL_ENDPOINT_SNAP_TOLERANCE) {
  const reject = reason => ({ accepted: false, reason, distance: null });
  if (!Number.isFinite(tolerance) || tolerance <= 0 ||
      tolerance > WALL_ENDPOINT_SNAP_TOLERANCE) {
    return reject(`A tolerância máxima é ${WALL_ENDPOINT_SNAP_TOLERANCE} px.`);
  }
  if (firstWallId === secondWallId) return reject("Conecte extremidades de paredes diferentes.");
  const firstWall = project.objects.find(object => object.id === firstWallId && object.type === "wall");
  const secondWall = project.objects.find(object => object.id === secondWallId && object.type === "wall");
  if (!firstWall || !secondWall) return reject("Uma das paredes não existe.");
  try {
    endpointIndex(firstWall, firstIndex);
    endpointIndex(secondWall, secondIndex);
  } catch (error) {
    return reject(error.message);
  }
  const firstNodeId = firstWall.wallTopology?.nodeIds?.[firstIndex];
  const secondNodeId = secondWall.wallTopology?.nodeIds?.[secondIndex];
  if (firstNodeId && firstNodeId === secondNodeId) {
    return reject("Estas extremidades já pertencem à mesma conexão.");
  }
  if (firstNodeId && secondNodeId && topologyNodeReachable(project, firstNodeId, secondNodeId)) {
    return reject("A conexão formaria um ciclo na topologia de paredes.");
  }
  const firstPoint = objectWorldPoints(firstWall)[firstIndex];
  const secondPoint = objectWorldPoints(secondWall)[secondIndex];
  const distance = Math.hypot(firstPoint.x - secondPoint.x, firstPoint.y - secondPoint.y);
  if (distance > tolerance) {
    return { accepted: false, reason: `Extremidades a ${distance.toFixed(1)} px; limite ${tolerance} px.`, distance };
  }
  return { accepted: true, reason: `Conexão válida (${distance.toFixed(1)} px de ${tolerance} px).`, distance };
}

function nodeReferences(project, nodeId) {
  return project.objects.flatMap(wall => wall.type === "wall" && wall.wallTopology
    ? wall.wallTopology.nodeIds.flatMap((id, pointIndex) =>
      id === nodeId ? [{ wall, pointIndex }] : [])
    : []);
}

export function connectWallEndpoints(project, firstWallId, firstIndex, secondWallId, secondIndex,
  tolerance = WALL_ENDPOINT_SNAP_TOLERANCE) {
  const check = checkWallEndpointConnection(project, firstWallId, firstIndex,
    secondWallId, secondIndex, tolerance);
  if (!check.accepted) throw new Error(check.reason);
  const candidate = structuredClone(project);
  const firstWall = candidate.objects.find(object => object.id === firstWallId && object.type === "wall");
  const secondWall = candidate.objects.find(object => object.id === secondWallId && object.type === "wall");
  const firstTopology = ensureWallTopology(firstWall);
  const secondTopology = ensureWallTopology(secondWall);
  const firstNodeId = firstTopology.nodeIds[firstIndex];
  const secondNodeId = secondTopology.nodeIds[secondIndex];
  const firstPoint = objectWorldPoints(firstWall)[firstIndex];
  const connectedReferences = nodeReferences(candidate, secondNodeId);
  const changedSegmentIds = new Map();
  for (const reference of connectedReferences) moveAnchorToWorldPoint(reference.wall, reference.pointIndex, firstPoint);
  for (const reference of connectedReferences) {
    changedSegmentIds.set(reference.wall.id, segmentIndicesForAnchor(reference.wall, reference.pointIndex)
      .map(index => reference.wall.wallTopology.segmentIds[index]));
  }
  for (const wall of candidate.objects) {
    if (wall.type === "wall" && wall.wallTopology) {
      wall.wallTopology.nodeIds = wall.wallTopology.nodeIds.map(id =>
        id === secondNodeId ? firstNodeId : id);
    }
  }
  for (const [wallId, segmentIds] of changedSegmentIds) {
    const wall = candidate.objects.find(object => object.id === wallId);
    refreshWallOpenings(candidate, wall, segmentIds);
  }
  validateWallTopology(candidate);
  return candidate;
}

export function moveWallAnchor(project, wallId, pointIndex, target) {
  if (!Number.isInteger(pointIndex) || !Number.isFinite(target?.x) || !Number.isFinite(target?.y)) {
    throw new Error("O vértice e a posição de destino precisam ser válidos.");
  }
  const wall = project.objects.find(object => object.id === wallId && object.type === "wall");
  if (!wall || pointIndex < 0 || pointIndex >= wall.points.length) {
    throw new Error("O vértice da parede não existe.");
  }
  if (!wall.w || !wall.h) throw new Error("Uma parede sem dimensões não pode ser editada.");
  const originalTopology = wall.wallTopology === undefined ? undefined : structuredClone(wall.wallTopology);
  const topology = ensureWallTopology(wall);
  const nodeId = topology.nodeIds[pointIndex];
  const references = pointIndex === 0 || pointIndex === wall.points.length - 1
    ? nodeReferences(project, nodeId) : [{ wall, pointIndex }];
  const affectedWalls = new Map(references.map(reference => [reference.wall.id, reference.wall]));
  const affectedSegmentIds = new Map(references.map(reference => [
    reference.wall.id,
    segmentIndicesForAnchor(reference.wall, reference.pointIndex)
      .map(index => reference.wall.wallTopology.segmentIds[index])
  ]));
  const affectedOpenings = project.objects.filter(object =>
    object.wallConnection && affectedWalls.has(object.wallConnection.wallId) &&
    affectedSegmentIds.get(object.wallConnection.wallId).includes(object.wallConnection.segmentId));
  const backups = [...affectedWalls.values(), ...affectedOpenings]
    .map(object => [object, structuredClone(object)]);
  try {
    for (const reference of references) moveAnchorToWorldPoint(reference.wall, reference.pointIndex, target);
    for (const [changedWallId, segmentIds] of affectedSegmentIds) {
      refreshWallOpenings(project, affectedWalls.get(changedWallId), segmentIds);
    }
    validateWallTopology(project);
  } catch (error) {
    for (const [object, backup] of backups) {
      for (const key of Object.keys(object)) delete object[key];
      Object.assign(object, backup);
    }
    if (originalTopology === undefined) delete wall.wallTopology;
    else wall.wallTopology = originalTopology;
    throw error;
  }
  return project;
}

export function connectedWallMovementIds(project, objectIds) {
  const wallIds = new Set(objectIds.filter(id =>
    project.objects.some(object => object.id === id && object.type === "wall")));
  const nodeIds = new Set();
  for (const wallId of wallIds) {
    const wall = project.objects.find(object => object.id === wallId);
    for (const nodeId of wall.wallTopology?.nodeIds ?? []) nodeIds.add(nodeId);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const wall of project.objects) {
      if (wall.type !== "wall" || wallIds.has(wall.id) ||
          !(wall.wallTopology?.nodeIds ?? []).some(id => nodeIds.has(id))) continue;
      wallIds.add(wall.id);
      for (const id of wall.wallTopology.nodeIds) nodeIds.add(id);
      changed = true;
    }
  }
  const ids = new Set(objectIds);
  for (const wallId of wallIds) ids.add(wallId);
  for (const object of project.objects) {
    if ((object.type === "door" || object.type === "window") &&
        wallIds.has(object.wallConnection?.wallId)) ids.add(object.id);
  }
  return [...ids];
}

export function remapWallRelationships(sourceObjects, copiedObjects) {
  if (!Array.isArray(sourceObjects) || !Array.isArray(copiedObjects) ||
      sourceObjects.length !== copiedObjects.length) {
    throw new Error("Os objetos originais e as cópias precisam corresponder.");
  }
  const copiedWallBySourceId = new Map();
  const sourceSegmentToCopy = new Map();
  const nodeIds = new Map();
  sourceObjects.forEach((source, index) => {
    if (source.type === "wall") copiedWallBySourceId.set(source.id, copiedObjects[index]);
  });
  sourceObjects.forEach((source, index) => {
    const copy = copiedObjects[index];
    if (copy.type !== "wall") return;
    if (!source.wallTopology) {
      delete copy.wallTopology;
      return;
    }
    const topology = createWallTopology(copy);
    topology.nodeIds = source.wallTopology.nodeIds.map(id => {
      if (!nodeIds.has(id)) nodeIds.set(id, crypto.randomUUID());
      return nodeIds.get(id);
    });
    source.wallTopology.segmentIds.forEach((id, segmentIndex) =>
      sourceSegmentToCopy.set(`${source.id}:${id}`, topology.segmentIds[segmentIndex]));
    copy.wallTopology = topology;
  });
  sourceObjects.forEach((source, index) => {
    const copy = copiedObjects[index];
    if (!source.wallConnection) return;
    const wall = copiedWallBySourceId.get(source.wallConnection.wallId);
    const segmentId = sourceSegmentToCopy.get(
      `${source.wallConnection.wallId}:${source.wallConnection.segmentId}`);
    if (!wall || !segmentId) {
      delete copy.wallConnection;
      return;
    }
    copy.wallConnection = { ...source.wallConnection, wallId: wall.id, segmentId };
  });
  return copiedObjects;
}

export function removeWallRelationships(project, removedObjectIds) {
  const removedIds = new Set(removedObjectIds);
  const removedWalls = project.objects.filter(object =>
    removedIds.has(object.id) && object.type === "wall");
  const removedNodeIds = new Set(removedWalls
    .flatMap(wall => wall.wallTopology?.nodeIds ?? []));
  const removedSegmentIds = new Set(removedWalls
    .flatMap(wall => wall.wallTopology?.segmentIds ?? []));
  for (const object of project.objects) {
    if (object.wallConnection &&
        (removedIds.has(object.wallConnection.wallId) ||
          removedSegmentIds.has(object.wallConnection.segmentId))) {
      delete object.wallConnection;
    }
  }
  for (const nodeId of removedNodeIds) {
    const remaining = project.objects
      .filter(object => object.type === "wall" && !removedIds.has(object.id) &&
        object.wallTopology?.nodeIds.includes(nodeId));
    if (remaining.length !== 1) continue;
    const topology = remaining[0].wallTopology;
    topology.nodeIds = topology.nodeIds.map(id => id === nodeId ? crypto.randomUUID() : id);
  }
}

export function unlinkWallOpening(project, openingId) {
  const candidate = structuredClone(project);
  const opening = candidate.objects.find(object =>
    object.id === openingId && (object.type === "door" || object.type === "window"));
  if (!opening || !opening.wallConnection) throw new Error("A abertura não possui vínculo topológico.");
  delete opening.wallConnection;
  return candidate;
}

export function disconnectWallEndpoint(project, wallId, pointIndex) {
  const candidate = structuredClone(project);
  const wall = candidate.objects.find(object => object.id === wallId && object.type === "wall");
  if (!wall) throw new Error("A parede a desconectar não existe.");
  endpointIndex(wall, pointIndex);
  const topology = ensureWallTopology(wall);
  const nodeId = topology.nodeIds[pointIndex];
  if (nodeReferences(candidate, nodeId).length < 2) {
    throw new Error("A extremidade não está conectada a outra parede.");
  }
  topology.nodeIds[pointIndex] = crypto.randomUUID();
  validateWallTopology(candidate);
  return candidate;
}

export function connectWallOpening(project, openingId, wallId, segmentId, startT, endT) {
  const candidate = structuredClone(project);
  const opening = candidate.objects.find(object =>
    object.id === openingId && (object.type === "door" || object.type === "window"));
  const wall = candidate.objects.find(object => object.id === wallId && object.type === "wall");
  if (!opening || !wall) throw new Error("A abertura e a parede precisam existir para criar a conexão.");
  const topology = ensureWallTopology(wall);
  if (!topology.segmentIds.includes(segmentId) || !Number.isFinite(startT) ||
      !Number.isFinite(endT) || startT < 0 || endT > 1 || startT >= endT) {
    throw new Error("A referência da abertura não corresponde a um segmento válido.");
  }
  opening.wallConnection = {
    version: WALL_TOPOLOGY_VERSION, wallId, segmentId, startT, endT
  };
  validateWallTopology(candidate);
  return candidate;
}

export function validateWallTopology(project) {
  const nodePositions = new Map();
  const nodeReferencesById = new Map();
  const segmentIds = new Set();
  const wallsById = new Map();
  const layerById = new Map((project.layers ?? []).map(layer => [layer.id, layer]));
  for (const object of project.objects) {
    if (object.type !== "wall") {
      if (object.wallTopology !== undefined) throw new Error("Somente paredes podem declarar topologia.");
      continue;
    }
    wallsById.set(object.id, object);
    const topology = object.wallTopology;
    if (topology === undefined) continue;
    const expectedSegments = segmentCount(object);
    if (!topology || topology.version !== WALL_TOPOLOGY_VERSION ||
        !Array.isArray(topology.nodeIds) || topology.nodeIds.length !== object.points.length ||
        !Array.isArray(topology.segmentIds) || topology.segmentIds.length !== expectedSegments ||
        topology.nodeIds.some(id => typeof id !== "string" || !id || id.length > 100) ||
        topology.segmentIds.some(id => typeof id !== "string" || !id || id.length > 100) ||
        new Set(topology.nodeIds).size !== topology.nodeIds.length) {
      throw new Error("A topologia da parede contém nós ou segmentos inválidos.");
    }
    for (const id of topology.segmentIds) {
      if (segmentIds.has(id)) throw new Error("O projeto contém identificadores de segmento duplicados.");
      segmentIds.add(id);
    }
    const worldPoints = objectWorldPoints(object);
    for (const [pointIndex, nodeId] of topology.nodeIds.entries()) {
      const position = worldPoints[pointIndex];
      const previous = nodePositions.get(nodeId);
      if (previous && Math.hypot(previous.x - position.x, previous.y - position.y) > 0.01) {
        throw new Error("As paredes conectadas não compartilham a mesma posição de nó.");
      }
      nodePositions.set(nodeId, position);
      if (!nodeReferencesById.has(nodeId)) nodeReferencesById.set(nodeId, []);
      nodeReferencesById.get(nodeId).push({ wall: object, pointIndex });
    }
  }
  for (const references of nodeReferencesById.values()) {
    if (layerById.size && new Set(references.map(({ wall }) =>
      layerById.get(wall.layerId)?.floorId ?? null)).size > 1) {
      throw new Error("Conexões topológicas de parede não podem atravessar andares.");
    }
    if (references.length > 1 && references.some(({ wall, pointIndex }) =>
      wall.wallClosed || (pointIndex !== 0 && pointIndex !== wall.points.length - 1))) {
      throw new Error("Uma conexão de parede precisa usar extremidades abertas.");
    }
  }
  for (const object of project.objects) {
    const connection = object.wallConnection;
    if (connection === undefined) continue;
    if ((object.type !== "door" && object.type !== "window") ||
        !connection || connection.version !== WALL_TOPOLOGY_VERSION ||
        typeof connection.wallId !== "string" || typeof connection.segmentId !== "string" ||
        !Number.isFinite(connection.startT) || !Number.isFinite(connection.endT) ||
        connection.startT < 0 || connection.endT > 1 || connection.startT >= connection.endT ||
        !segmentIds.has(connection.segmentId) ||
        !wallsById.get(connection.wallId)?.wallTopology?.segmentIds.includes(connection.segmentId)) {
      throw new Error("A conexão da abertura aponta para uma parede ou segmento inválido.");
    }
    const wall = wallsById.get(connection.wallId);
    if (layerById.size &&
        (layerById.get(object.layerId)?.floorId ?? null) !==
        (layerById.get(wall.layerId)?.floorId ?? null)) {
      throw new Error("Portas e janelas não podem se conectar a paredes de outro andar.");
    }
  }
  return project;
}
