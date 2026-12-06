import { addObject, createProject, newObject } from "./model.js";
import {
  clearRendererCache, getRendererDiagnostics, renderMap, resetRendererDiagnostics,
  setRendererDiagnosticsEnabled, setViewportTileCacheEnabled, setViewportTileCacheTileSize
} from "./renderer.js";

const status = document.getElementById("status");
const results = document.getElementById("results");
const viewport = { width: 960, height: 640 };
const repeats = 3;
const warmupFrames = 5;
const samplesPerRun = 20;

function seeded(index) {
  return ((index * 1664525 + 1013904223) >>> 0) / 4294967296;
}

function layersByType(project) {
  return Object.fromEntries(project.layers.map(layer => [layer.type, layer]));
}

function createCanvasContext() {
  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  return canvas.getContext("2d");
}

function createRendererOptions(camera, project) {
  return {
    camera,
    width: viewport.width,
    height: viewport.height,
    grid: false,
    selectedIds: [],
    includeLighting: project.lighting.enabled,
    editor: true
  };
}

function addDeterministicStrokes(project, drawingLayer, count) {
  for (let index = 0; index < count; index++) {
    const x = 70 + seeded(index + 1) * 2240;
    const y = 40 + seeded(index + 251) * 1710;
    const width = 65 + seeded(index + 451) * 180;
    const height = 18 + seeded(index + 651) * 95;
    addObject(project, newObject("draw", drawingLayer, {
      id: `benchmark-stroke-${index}`,
      x, y, w: width, h: height,
      strokeWidth: 2 + seeded(index + 851) * 12,
      opacity: .55 + seeded(index + 1001) * .45,
      color: index % 2 ? "#c58b54" : "#7f9b68",
      points: [{ x: 0, y: .5 }, { x: .35, y: .1 }, { x: .7, y: .9 }, { x: 1, y: .4 }]
    }), drawingLayer.id);
  }
}

function createSimpleScene() {
  const project = createProject("Regional cache static fixture");
  project.width = 2400;
  project.height = 1800;
  project.background = { color: "#263544", texture: null };
  project.grid.visible = false;
  const drawing = project.layers.find(layer => layer.type === "drawing");
  addDeterministicStrokes(project, drawing, 210);
  return {
    project,
    assets: [],
    counts: { objects: project.objects.length, strokes: project.objects.length, layers: project.layers.length, assets: 0 }
  };
}

function createDenseScene() {
  const project = createProject("Regional cache dense fixture");
  project.width = 1200;
  project.height = 800;
  project.background = { color: "#263544", texture: null };
  project.grid.visible = false;
  const drawing = project.layers.find(layer => layer.type === "drawing");
  for (let index = 0; index < 1500; index++) {
    const width = 14 + seeded(index + 1301) * 90;
    const height = 8 + seeded(index + 1501) * 62;
    const points = Array.from({ length: 12 }, (_, point) => ({
      x: point / 11,
      y: .5 + (seeded(index * 13 + point + 1701) - .5) * .9
    }));
    addObject(project, newObject("draw", drawing, {
      id: `dense-stroke-${index}`,
      x: seeded(index + 1901) * (project.width - width),
      y: seeded(index + 2101) * (project.height - height),
      w: width,
      h: height,
      strokeWidth: 1 + seeded(index + 2301) * 4,
      opacity: .45 + seeded(index + 2501) * .55,
      color: index % 2 ? "#c58b54" : "#7f9b68",
      points
    }), drawing.id);
  }
  return {
    project,
    assets: [],
    counts: { objects: project.objects.length, strokes: project.objects.length, layers: project.layers.length, assets: 0 }
  };
}

function createComplexScene() {
  const project = createProject("Regional cache full fixture");
  project.width = 2400;
  project.height = 1800;
  project.background = { color: "#263544", texture: null };
  project.grid.visible = false;
  project.lighting.enabled = true;
  project.lighting.ambient = .38;
  const layers = layersByType(project);
  const source = document.createElement("canvas");
  source.width = source.height = 24;
  const sourceContext = source.getContext("2d");
  sourceContext.fillStyle = "#e8d2ae";
  sourceContext.fillRect(0, 0, 24, 24);
  sourceContext.fillStyle = "#644a34";
  sourceContext.fillRect(5, 5, 14, 14);
  const asset = {
    id: "regional-cache-benchmark-asset",
    name: "benchmark.png",
    dataUrl: source.toDataURL("image/png"),
    width: 24,
    height: 24
  };
  project.assets.push(asset);
  addDeterministicStrokes(project, layers.drawing, 210);
  for (let index = 0; index < 180; index++) {
    const x = 40 + seeded(index + 1201) * 2290;
    const y = 30 + seeded(index + 1401) * 1730;
    const width = 30 + seeded(index + 1601) * 200;
    addObject(project, newObject("wall", layers.occlusion, {
      id: `benchmark-wall-${index}`,
      x, y, w: width, h: 1,
      thickness: 3 + index % 4,
      blocksLight: true,
      points: [{ x: 0, y: .5 }, { x: 1, y: .5 }]
    }), layers.occlusion.id);
  }
  for (let index = 0; index < 24; index++) {
    addObject(project, newObject("light", layers.lighting, {
      id: `benchmark-light-${index}`,
      x: 150 + index % 6 * 360,
      y: 120 + Math.floor(index / 6) * 390,
      w: 12,
      h: 12,
      radius: 160 + index % 3 * 35,
      intensity: .7,
      color: "#f6b952",
      enabled: true
    }), layers.lighting.id);
  }
  for (let index = 0; index < 12; index++) {
    addObject(project, newObject("image", layers.assets, {
      id: `benchmark-image-${index}`,
      assetId: asset.id,
      x: 160 + index % 4 * 520,
      y: 100 + Math.floor(index / 4) * 600,
      w: 40,
      h: 40,
      rotation: index * 9,
      opacity: .8,
      blocksLight: index % 2 === 0,
    }), layers.assets.id);
  }
  return {
    project,
    assets: project.assets,
    counts: {
      objects: project.objects.length,
      strokes: 210,
      walls: 180,
      lights: 24,
      assetInstances: 12,
      layers: project.layers.length,
      assets: project.assets.length
    }
  };
}

function percentileSummary(samples) {
  const sorted = [...samples].sort((left, right) => left - right);
  return {
    medianMs: Number(sorted[Math.floor((sorted.length - 1) * .5)].toFixed(3)),
    p95Ms: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * .95))].toFixed(3)),
    meanMs: Number((samples.reduce((sum, value) => sum + value, 0) / samples.length).toFixed(3))
  };
}

function resetScenario(scene, options) {
  options.camera = { x: 0, y: 0, zoom: scene.name === "complex" ? .55 : 1 };
  scene.project.layers.find(layer => layer.type === "drawing").visible = true;
  if (scene.name !== "complex") scene.project.objects[0].color = "#7f9b68";
}

function updateScenario(scene, options, scenario, index) {
  if (scenario === "pan") {
    options.camera = { x: -(index % 24) * 13, y: -(index % 11) * 7, zoom: 1 };
  } else if (scenario === "zoom") {
    options.camera = { x: 0, y: 0, zoom: [.45, .55, .7, .85][index % 4] };
  } else if (scenario === "localized") {
    const stroke = scene.project.objects[0];
    stroke.color = index % 2 ? "#de7467" : "#7f9b68";
  } else if (scenario === "global") {
    scene.project.layers.find(layer => layer.type === "drawing").visible = index % 2 === 0;
  }
}

async function runScenario(scene, scenario) {
  const context = createCanvasContext();
  const options = createRendererOptions(
    { x: 0, y: 0, zoom: scene.name === "complex" ? .55 : 1 },
    scene.project
  );
  const samples = [];
  for (let repeat = 0; repeat < repeats; repeat++) {
    clearRendererCache();
    resetScenario(scene, options);
    for (let index = 0; index < warmupFrames; index++) {
      updateScenario(scene, options, scenario, index);
      renderMap(context, scene.project, scene.assets, options);
      if (index === 0 && scene.assets.length) {
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    }
    for (let index = 0; index < samplesPerRun; index++) {
      updateScenario(scene, options, scenario, index);
      const startedAt = performance.now();
      renderMap(context, scene.project, scene.assets, options);
      samples.push(performance.now() - startedAt);
    }
  }
  return percentileSummary(samples);
}

async function runBenchmark() {
  const button = document.getElementById("run-benchmark");
  button.disabled = true;
  status.textContent = "Preparando fixtures e executando o benchmark A/B…";
  setRendererDiagnosticsEnabled(true);
  const report = {
    environment: {
      userAgent: navigator.userAgent,
      viewport,
      repeats,
      warmupFramesPerRun: warmupFrames,
      measuredFramesPerRun: samplesPerRun,
      tileSizes: [128, 256, 512],
      timing: "Synchronous Canvas submission only; GPU completion is not measured."
    },
    scenarios: ["static", "pan", "zoom", "localized", "global"],
    scenes: {}
  };
  try {
    for (const [name, scene] of [
      ["simple", createSimpleScene()],
      ["dense", createDenseScene()],
      ["complex", createComplexScene()]
    ]) {
      scene.name = name;
      const tileSizes = {};
      for (const tileSize of report.environment.tileSizes) {
        setViewportTileCacheTileSize(tileSize);
        const ab = {};
        for (const [label, enabled] of [["reference", false], ["cached", true]]) {
          setViewportTileCacheEnabled(enabled);
          resetRendererDiagnostics();
          const scenarios = {};
          for (const scenario of report.scenarios) {
            scenarios[scenario] = await runScenario(scene, scenario);
          }
          ab[label] = {
            scenarios,
            diagnostics: getRendererDiagnostics()
          };
        }
        tileSizes[tileSize] = { ab };
      }
      report.scenes[name] = { counts: scene.counts, tileSizes };
    }
    window.AtlasViewportTileBenchmark = report;
    results.textContent = JSON.stringify(report, null, 2);
    status.textContent = "Benchmark concluído. O relatório também está em window.AtlasViewportTileBenchmark.";
  } catch (error) {
    status.textContent = `Benchmark falhou: ${error instanceof Error ? error.message : String(error)}`;
    throw error;
  } finally {
    setViewportTileCacheTileSize(256);
    setViewportTileCacheEnabled(true);
    setRendererDiagnosticsEnabled(false);
    button.disabled = false;
  }
}

document.getElementById("run-benchmark").addEventListener("click", () => {
  void runBenchmark();
});
