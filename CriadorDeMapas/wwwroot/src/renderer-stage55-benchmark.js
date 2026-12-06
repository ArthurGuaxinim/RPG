import { addObject, createProject, newObject } from "./model.js";
import {
  clearRendererCache, getRendererDiagnostics, renderMap, resetRendererDiagnostics,
  setRendererDiagnosticsEnabled
} from "./renderer.js";

const button = document.getElementById("run-benchmark");
const status = document.getElementById("status");
const results = document.getElementById("results");
const viewport = { width: 960, height: 640 };
const repeats = 3;
const warmupFrames = 5;
const measuredFrames = 20;
function seed(index) {
  let value = (index + 0x9e3779b9) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d);
  value ^= value >>> 15;
  value = Math.imul(value, 0x846ca68b);
  value ^= value >>> 16;
  return value / 4294967296;
}

function makeAssetDataUrl(size, seedOffset) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  context.fillStyle = `hsl(${(seedOffset * 47) % 360} 45% 45%)`;
  context.fillRect(0, 0, size, size);
  context.fillStyle = "#e5d3ad";
  context.fillRect(size * .2, size * .2, size * .6, size * .6);
  return canvas.toDataURL("image/png");
}

function addObjects(project, type, count, layer, seedOffset = 0) {
  for (let index = 0; index < count; index++) {
    const x = 40 + seed(index + seedOffset + 1) * 2200;
    const y = 30 + seed(index + seedOffset + 251) * 1650;
    const width = 45 + seed(index + seedOffset + 451) * 140;
    const height = 32 + seed(index + seedOffset + 651) * 100;
    const points = [{ x: 0, y: .5 }, { x: 1, y: .5 }];
    const values = type === "wall" ? {
      x, y, w: width, h: 1, points, thickness: 5 + index % 5,
      blocksLight: true
    } : {
      x, y, w: width, h: height, points,
      color: index % 2 ? "#789d68" : "#c39a68", strokeWidth: 3
    };
    addObject(project, newObject(type, layer, {
      id: `stage55-${type}-${seedOffset}-${index}`, ...values
    }), layer.id);
  }
}

function addImageFixture(project, { assetCount, imageCount, dimension }) {
  const layer = project.layers.find(item => item.type === "assets");
  const dataUrls = Array.from({ length: assetCount }, (_, index) => makeAssetDataUrl(dimension, index + 1));
  project.assets = dataUrls.map((dataUrl, index) => ({
    id: `stage55-asset-${index}`,
    name: `Asset ${index + 1}`,
    type: "image/png",
    width: dimension,
    height: dimension,
    dataUrl
  }));
  for (let index = 0; index < imageCount; index++) {
    const asset = project.assets[index % project.assets.length];
    addObject(project, newObject("image", layer, {
      id: `stage55-image-${index}`,
      x: 70 + seed(index + 9001) * 2100,
      y: 60 + seed(index + 9201) * 1600,
      w: dimension > 512 ? 340 : 54,
      h: dimension > 512 ? 340 : 54,
      assetId: asset.id,
      blocksLight: false,
      occlusionMode: "rectangle"
    }), layer.id);
  }
}

function addLights(project, count) {
  const layer = project.layers.find(item => item.type === "lighting");
  for (let index = 0; index < count; index++) {
    addObject(project, newObject("light", layer, {
      id: `stage55-light-${index}`,
      x: 120 + index % 8 * 280,
      y: 100 + Math.floor(index / 8) * 420,
      w: 16, h: 16, radius: 190 + index % 4 * 35,
      intensity: .8, color: "#ffc26c", enabled: true
    }), layer.id);
  }
}

function createScenario(definition) {
  const project = createProject(`Etapa 5.5 · ${definition.name}`);
  project.width = 2400;
  project.height = 1800;
  project.background = { color: "#46533d", texture: null };
  project.grid.visible = false;
  project.lighting.enabled = definition.lights > 0;
  project.lighting.ambient = .4;
  addObjects(project, "draw", definition.drawings, project.layers.find(layer => layer.type === "drawing"));
  addObjects(project, "wall", definition.walls, project.layers.find(layer => layer.type === "occlusion"), 4001);
  if (definition.assets) addImageFixture(project, definition.assets);
  if (definition.lights) addLights(project, definition.lights);
  return project;
}

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] ?? 0;
}

function summarize(values) {
  return {
    samples: values.length,
    medianMs: Number(percentile(values, .5).toFixed(2)),
    p95Ms: Number(percentile(values, .95).toFixed(2)),
    p99Ms: Number(percentile(values, .99).toFixed(2)),
    meanMs: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2))
  };
}

function emptyCanvas(project, assets) {
  const target = document.createElement("canvas");
  target.width = viewport.width;
  target.height = viewport.height;
  return { target, context: target.getContext("2d"), project, assets };
}

function sampleMemory() {
  return performance.memory?.usedJSHeapSize ?? null;
}

async function measureScenario(definition) {
  const project = createScenario(definition);
  const canvas = emptyCanvas(project, project.assets);
  const samples = [];
  if (project.assets.length) {
    await Promise.all(project.assets.map(asset => {
      const image = new Image();
      image.src = asset.dataUrl;
      return image.decode();
    }));
  }
  setRendererDiagnosticsEnabled(true);
  resetRendererDiagnostics();
  renderMap(canvas.context, project, project.assets, {
    camera: { x: -14, y: -8, zoom: .55 }, width: viewport.width, height: viewport.height,
    grid: false, includeLighting: project.lighting.enabled, editor: true
  });
  await new Promise(resolve => setTimeout(resolve, 50));
  const heapBeforeBytes = sampleMemory();
  const started = performance.now();
  let measuredAt = started;
  for (let repeat = 0; repeat < repeats; repeat++) {
    for (let frame = 0; frame < warmupFrames + measuredFrames; frame++) {
      const camera = { x: -14 + (frame % 7) * 4, y: -8 + (frame % 5) * 3, zoom: .55 };
      const beforeFrame = performance.now();
      renderMap(canvas.context, project, project.assets, {
        camera, width: viewport.width, height: viewport.height,
        grid: false, includeLighting: project.lighting.enabled, editor: true
      });
      const elapsed = performance.now() - beforeFrame;
      if (frame === warmupFrames - 1 && repeat === 0) measuredAt = performance.now();
      if (frame >= warmupFrames) samples.push(elapsed);
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  const elapsedMs = performance.now() - measuredAt;
  const diagnostics = getRendererDiagnostics();
  const result = {
    elements: {
      totalObjects: project.objects.length,
      drawings: definition.drawings,
      images: definition.assets?.imageCount ?? 0,
      assets: definition.assets?.assetCount ?? 0,
      assetDimensions: definition.assets ? `${definition.assets.dimension}×${definition.assets.dimension}` : null,
      lights: definition.lights,
      walls: definition.walls
    },
    render: summarize(samples),
    measuredDurationMs: Number(elapsedMs.toFixed(1)),
    memory: {
      heapBeforeBytes,
      heapAfterBytes: sampleMemory(),
      estimatedRendererCacheBytes: diagnostics.estimatedCacheBytes,
      decodedImages: diagnostics.cacheEntries.decodedImages
    },
    counters: diagnostics.counters,
    phases: diagnostics.phases
  };
  project.objects = [];
  project.assets = [];
  canvas.target.width = 1;
  canvas.target.height = 1;
  clearRendererCache();
  setRendererDiagnosticsEnabled(false);
  return result;
}

const scenarios = [
  { name: "simple", drawings: 60, walls: 0, lights: 0 },
  { name: "assets-25", drawings: 60, walls: 0, lights: 0, assets: { assetCount: 25, imageCount: 25, dimension: 64 } },
  { name: "assets-100", drawings: 60, walls: 0, lights: 0, assets: { assetCount: 100, imageCount: 100, dimension: 64 } },
  { name: "assets-250-small", drawings: 60, walls: 0, lights: 0, assets: { assetCount: 250, imageCount: 250, dimension: 64 } },
  { name: "assets-4-large", drawings: 20, walls: 0, lights: 0, assets: { assetCount: 4, imageCount: 8, dimension: 2048 } },
  { name: "lighting-24", drawings: 60, walls: 0, lights: 24 },
  { name: "lighting-24-walls-180", drawings: 80, walls: 180, lights: 24 },
  { name: "assets-100-lighting-24-walls-100", drawings: 80, walls: 100, lights: 24, assets: { assetCount: 100, imageCount: 100, dimension: 128 } },
  { name: "assets-lighting-walls", drawings: 120, walls: 180, lights: 24, assets: { assetCount: 100, imageCount: 100, dimension: 128 } },
  { name: "dense-assets-lights-walls", drawings: 220, walls: 260, lights: 48, assets: { assetCount: 250, imageCount: 250, dimension: 128 } }
];

button.addEventListener("click", async () => {
  button.disabled = true;
  status.textContent = "Executando aquecimentos e amostras repetidas…";
  const report = {
    environment: {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      viewport,
      world: { width: 2400, height: 1800 },
      zoom: .55,
      repeatCount: repeats,
      warmupFramesPerRepeat: warmupFrames,
      measuredFramesPerRepeat: measuredFrames,
      interaction: "Camera position changes each frame to simulate continuous pan.",
      timing: "Synchronous Canvas renderMap submission; GPU completion and physical interaction latency are not measured."
    },
    scenarios: {}
  };
  try {
    for (const scenario of scenarios) {
      status.textContent = `Medindo ${scenario.name}…`;
      report.scenarios[scenario.name] = await measureScenario(scenario);
      results.textContent = JSON.stringify(report, null, 2);
    }
    window.AtlasStage55Benchmark = report;
    status.textContent = "Matriz concluída; relatório em window.AtlasStage55Benchmark.";
  } catch (error) {
    status.textContent = `Benchmark falhou: ${error instanceof Error ? error.message : String(error)}`;
    throw error;
  } finally {
    button.disabled = false;
  }
});
