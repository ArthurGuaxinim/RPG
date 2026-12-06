import { addObject, createProject, newObject } from "./model.js";
import {
  clearRendererCache, getRendererDiagnostics, renderMap, resetRendererDiagnostics,
  setRendererDiagnosticsEnabled, blockingSegments
} from "./renderer.js";
import {
  connectWallEndpoints, connectWallOpening, createWallTopology
} from "./wall-topology.js";

const button = document.getElementById("run-benchmark");
const status = document.getElementById("status");
const results = document.getElementById("results");
const viewport = { width: 960, height: 640 };
const warmupFrames = 3;
const measuredFrames = 10;
const repeats = 20;

function percentile(values, fraction) {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] ?? 0;
}

function summarize(values) {
  return {
    samples: values.length,
    medianMs: Number(percentile(values, 0.5).toFixed(3)),
    p95Ms: Number(percentile(values, 0.95).toFixed(3))
  };
}

function createWall(project, layer, id, x, y, w, h, points, thickness = 8) {
  const wall = newObject("wall", layer, {
    id, x, y, w, h, points, thickness, blocksLight: true, color: "#bfc3bb"
  });
  wall.wallTopology = createWallTopology(wall);
  addObject(project, wall, layer.id);
  return wall;
}

function createScenario(wallCount) {
  const project = createProject(`Wall benchmark ${wallCount}`);
  project.width = 4096;
  project.height = 3072;
  project.background = { color: "#263544", texture: null };
  project.grid.visible = false;
  project.lighting.enabled = true;
  project.lighting.ambient = 0.4;
  const wallLayer = project.layers.find(layer => layer.type === "occlusion");
  const drawingLayer = project.layers.find(layer => layer.type === "drawing");
  const lightLayer = project.layers.find(layer => layer.type === "lighting");
  const junctionCount = Math.floor((wallCount - 2) / 4);
  const walls = [];

  for (let group = 0; group < junctionCount; group++) {
    const column = group % 30;
    const row = Math.floor(group / 30);
    const centerX = 80 + column * 130;
    const centerY = 80 + row * 130;
    const sharedNodeId = crypto.randomUUID();
    const branches = [
      { x: centerX - 50, y: centerY - 3, w: 50, h: 6,
        points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }], sharedIndex: 1 },
      { x: centerX, y: centerY - 3, w: 50, h: 6,
        points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }], sharedIndex: 0 },
      { x: centerX - 3, y: centerY - 50, w: 6, h: 50,
        points: [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }], sharedIndex: 1 },
      { x: centerX - 3, y: centerY, w: 6, h: 50,
        points: [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }], sharedIndex: 0 }
    ];
    for (let branch = 0; branch < branches.length; branch++) {
      const spec = branches[branch];
      const wall = createWall(project, wallLayer, `bench-wall-${group}-${branch}`,
        spec.x, spec.y, spec.w, spec.h, spec.points, 5 + (group + branch) % 8);
      wall.wallTopology.nodeIds[spec.sharedIndex] = sharedNodeId;
      walls.push(wall);
    }
  }

  const remaining = wallCount - walls.length;
  const connectionPair = [];
  if (remaining >= 2) {
    connectionPair.push(createWall(project, wallLayer, "bench-connection-first",
      3800, 2800, 40, 6, [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]));
  }
  if (remaining >= 2) {
    connectionPair.push(createWall(project, wallLayer, "bench-connection-second",
      3844, 2800, 40, 6, [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]));
  }
  for (let index = 0; index < Math.max(0, remaining - 2); index++) {
    walls.push(createWall(project, wallLayer, `bench-wall-extra-${index}`,
      3500 + index * 60, 2920, 40, 6,
      [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]));
  }

  const openingCount = Math.floor(wallCount / 10);
  for (let index = 0; index < openingCount; index++) {
    const wall = walls[(index * 7) % walls.length];
    const opening = newObject(index % 2 ? "window" : "door", wallLayer, {
      id: `bench-opening-${index}`,
      x: 0, y: 0, w: 18, h: 8, thickness: 5, blocksLight: true,
      lightPasses: index % 2 === 1,
      points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
    });
    addObject(project, opening, wallLayer.id);
    const linked = connectWallOpening(project, opening.id, wall.id,
      wall.wallTopology.segmentIds[0], 0.25, 0.5);
    project.objects = linked.objects;
  }

  const otherBlockerCount = Math.floor(wallCount / 8);
  for (let index = 0; index < otherBlockerCount; index++) {
    const blocker = newObject("draw", drawingLayer, {
      id: `bench-draw-blocker-${index}`,
      x: 100 + index % 20 * 90,
      y: 1000 + Math.floor(index / 20) * 80,
      w: 32, h: 1, blocksLight: true, strokeWidth: 6,
      points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
    });
    addObject(project, blocker, drawingLayer.id);
  }

  for (let index = 0; index < 4; index++) {
    addObject(project, newObject("light", lightLayer, {
      id: `bench-light-${index}`,
      x: 170 + index * 350, y: 170, w: 16, h: 16,
      radius: 210, intensity: 0.8, enabled: true
    }), lightLayer.id);
  }

  const allWalls = [...walls, ...connectionPair].map(wall =>
    project.objects.find(object => object.id === wall.id));
  const currentConnectionPair = connectionPair.map(wall =>
    project.objects.find(object => object.id === wall.id));
  return {
    project, walls: allWalls, connectionPair: currentConnectionPair,
    openingCount, otherBlockerCount
  };
}

function uniqueNodeCount(walls) {
  return new Set(walls.flatMap(wall => wall.wallTopology.nodeIds)).size;
}

function measureBlockingUpdates(project, walls, connectionPair) {
  clearRendererCache();
  blockingSegments(project);
  const localWall = connectionPair[0];
  const originalX = localWall.x;
  const localSamples = [];
  resetRendererDiagnostics();
  for (let index = 0; index < repeats; index++) {
    localWall.x = originalX + (index % 2 ? 0 : 1);
    const started = performance.now();
    blockingSegments(project);
    localSamples.push(performance.now() - started);
  }
  const localDiagnostics = getRendererDiagnostics();
  localWall.x = originalX;
  blockingSegments(project);

  const globalSamples = [];
  resetRendererDiagnostics();
  for (let index = 0; index < repeats; index++) {
    const offset = index % 2;
    const delta = offset ? 1 : -1;
    for (const wall of walls) wall.x += delta;
    for (const opening of project.objects) {
      if (opening.wallConnection) opening.x += delta;
    }
    const started = performance.now();
    blockingSegments(project);
    globalSamples.push(performance.now() - started);
  }
  const globalDiagnostics = getRendererDiagnostics();

  return {
    localWallMove: {
      timing: summarize(localSamples),
      rebuiltObjects: localDiagnostics.counters.blockingObjectsRebuilt ?? 0,
      rebuiltSegments: localDiagnostics.counters.blockingSegmentsBuilt ?? 0
    },
    globalWallMove: {
      timing: summarize(globalSamples),
      rebuiltObjects: globalDiagnostics.counters.blockingObjectsRebuilt ?? 0,
      rebuiltSegments: globalDiagnostics.counters.blockingSegmentsBuilt ?? 0
    }
  };
}

function measureTopologyUpdate(project, connectionPair) {
  const samples = [];
  for (let index = 0; index < repeats; index++) {
    const candidate = structuredClone(project);
    const started = performance.now();
    connectWallEndpoints(candidate, connectionPair[0].id, 1, connectionPair[1].id, 0);
    samples.push(performance.now() - started);
  }
  return summarize(samples);
}

function measureViewport(project, includeLighting) {
  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const context = canvas.getContext("2d");
  const samples = [];
  setRendererDiagnosticsEnabled(true);
  resetRendererDiagnostics();
  for (let frame = 0; frame < warmupFrames + measuredFrames; frame++) {
    const camera = { x: frame % 2 ? -4 : 0, y: frame % 3 ? -3 : 0, zoom: 0.6 };
    const started = performance.now();
    renderMap(context, project, [], {
      camera, width: viewport.width, height: viewport.height,
      grid: false, includeLighting, editor: false
    });
    if (frame >= warmupFrames) samples.push(performance.now() - started);
  }
  const diagnostics = getRendererDiagnostics();
  const frameCount = warmupFrames + measuredFrames;
  canvas.width = 1;
  canvas.height = 1;
  return {
    timing: summarize(samples),
    wallGeometry: {
      buildsPerFrame: Number(((diagnostics.counters.wallGeometryBuilds ?? 0) / frameCount).toFixed(1)),
      curveFlattenMsPerFrame: Number(((diagnostics.phases.wallCurveFlatten?.totalMs ?? 0) /
        frameCount).toFixed(3)),
      openingGeometryMsPerFrame: Number(((diagnostics.phases.wallOpeningGeometry?.totalMs ?? 0) /
        frameCount).toFixed(3)),
      junctionIndexMsPerFrame: Number(((diagnostics.phases.wallJunctionIndex?.totalMs ?? 0) /
        frameCount).toFixed(3)),
      junctionGeometryMsPerFrame: Number(((diagnostics.phases.wallJunctionGeometry?.totalMs ?? 0) /
        frameCount).toFixed(3))
    },
    lightingMsPerFrame: Number(((diagnostics.phases.drawLighting?.totalMs ?? 0) /
      frameCount).toFixed(3))
  };
}

async function runBenchmark() {
  button.disabled = true;
  const report = {
    environment: {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      viewport,
      wallCounts: [50, 200, 600],
      repeats,
      warmupFrames,
      measuredFrames,
      wallConstruction: "Cross-shaped topological junctions with mixed thicknesses; linked openings and line blockers are deterministic.",
      timing: "performance.now() synchronous JavaScript duration; no GPU completion or pointer latency is measured."
    },
    scenarios: {}
  };
  setRendererDiagnosticsEnabled(true);
  try {
    for (const wallCount of report.environment.wallCounts) {
      status.textContent = `Medindo ${wallCount} paredes…`;
      const fixture = createScenario(wallCount);
      const { project, walls, connectionPair, openingCount, otherBlockerCount } = fixture;
      const nodeCount = uniqueNodeCount(walls);
      const localAndGlobalOcclusion = measureBlockingUpdates(project, walls, connectionPair);
      clearRendererCache();
      const topologyUpdate = measureTopologyUpdate(project, connectionPair);
      clearRendererCache();
      const viewportWithoutLighting = measureViewport(project, false);
      clearRendererCache();
      const viewportWithLighting = measureViewport(project, true);
      report.scenarios[wallCount] = {
        elements: {
          walls: walls.length,
          topologicalNodes: nodeCount,
          openings: openingCount,
          otherBlockers: otherBlockerCount,
          lights: 4
        },
        topologyUpdate,
        occlusionUpdate: localAndGlobalOcclusion,
        viewportWithoutLighting,
        viewportWithLighting
      };
      results.textContent = JSON.stringify(report, null, 2);
      clearRendererCache();
      project.objects = [];
      project.assets = [];
    }
    window.AtlasWallTopologyBenchmark = report;
    status.textContent = "Matriz concluída; relatório em window.AtlasWallTopologyBenchmark.";
  } catch (error) {
    status.textContent = `Benchmark falhou: ${error instanceof Error ? error.message : String(error)}`;
    throw error;
  } finally {
    clearRendererCache();
    setRendererDiagnosticsEnabled(false);
    button.disabled = false;
  }
}

button.addEventListener("click", () => void runBenchmark());
