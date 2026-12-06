import { createProject, newObject } from "./model.js";
import {
  clearRendererCache, drawPanPreviewFrame, drawTerrainStrokeToContext,
  getRendererDiagnostics, renderMap, resetRendererDiagnostics, waitForTerrainSurfaceTiles,
  setRendererDiagnosticsEnabled
} from "./renderer.js";
import { listNoisePatterns, loadNoisePattern } from "./noise-patterns.js";
import { rasterizeTerrainOperation } from "./terrain-surface.js";

const canvasWidth = 960;
const canvasHeight = 640;
const quickRun = new URLSearchParams(location.search).has("quick");
const sampleCount = quickRun ? 8 : 12;
const warmupCount = quickRun ? 2 : 4;
const panFramesPerSample = 300;
const zoomLevels = [0.5, 1, 2];
const noisePattern = (await listNoisePatterns()).find(pattern =>
  pattern.compatibleTools.includes("road") && pattern.compatibleTools.includes("terrain"));
if (!noisePattern) throw new Error("Nenhum padrão local compatível com terreno e estrada foi encontrado.");
await loadNoisePattern(noisePattern.id);
const importedTextureCanvas = document.createElement("canvas");
importedTextureCanvas.width = importedTextureCanvas.height = 32;
const importedTextureContext = importedTextureCanvas.getContext("2d");
importedTextureContext.fillStyle = "#8b704f";
importedTextureContext.fillRect(0, 0, 32, 32);
importedTextureContext.fillStyle = "#b69b6b";
importedTextureContext.fillRect(2, 2, 7, 7);
importedTextureContext.fillRect(20, 17, 9, 8);
const importedTexture = {
  id: "benchmark-imported-texture", name: "benchmark-texture.png",
  dataUrl: importedTextureCanvas.toDataURL("image/png"), width: 32, height: 32
};
importedTextureCanvas.width = importedTextureCanvas.height = 1;

function makeProject(name, terrainCount = 0, roadCount = 0, riverCount = 0, options = {}) {
  const project = createProject(name);
  project.width = 1800;
  project.height = 1200;
  project.background = { color: "#b9a17c", texture: null };
  project.grid.visible = false;
  if (options.imported) project.assets = [importedTexture];
  const terrainLayer = project.layers.find(layer => layer.type === "background");
  const drawingLayer = project.layers.find(layer => layer.type === "drawing");
  if (options.hidden) drawingLayer.visible = false;
  if (options.lighting) {
    project.lighting.enabled = true;
    const wallLayer = project.layers.find(layer => layer.type === "occlusion");
    const lightLayer = project.layers.find(layer => layer.type === "lighting");
    project.objects.push(newObject("wall", wallLayer, {
      id: `${name}-wall`, x: 360, y: 120, w: 140, h: 12, thickness: 16,
      points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
    }));
    project.objects.push(newObject("light", lightLayer, {
      id: `${name}-light`, x: 420, y: 90, w: 20, h: 20,
      radius: 220, intensity: 0.85, enabled: true
    }));
  }

  const terrainPoints = [
    { x: 0.05, y: 0.55 }, { x: 0.24, y: 0.25 }, { x: 0.53, y: 0.72 },
    { x: 0.78, y: 0.3 }, { x: 0.95, y: 0.58 }
  ];
  for (let index = 0; index < terrainCount; index++) {
    project.objects.push(newObject("terrain", terrainLayer, {
      id: `${name}-terrain-${index}`,
      x: options.outside ? 1400 : 80 + index * 190,
      y: 80 + index * 160, w: 340, h: 150,
      brushSize: 64, strokeWidth: 64, opacity: 0.84,
      brushPreset: "organic", roughness: 0.35, softness: 2,
      texture: "grass", terrainColor: "#688847", seed: index + 47,
      noisePatternId: options.noise ? noisePattern.id : null,
      noiseIntensity: options.noise ? 0.28 : 0,
      noisePatternScale: 0.75, points: terrainPoints
    }));
  }
  const addPaths = (count, kind, noise) => {
    for (let index = 0; index < count; index++) {
      const x = options.outside ? 1400 : 90 + index * 240;
      project.objects.push(newObject("path", drawingLayer, {
        id: `${name}-${kind}-${index}`,
        x, y: 150 + index * 170, w: 420, h: 150,
        points: [
          { x: 0.03, y: 0.65 }, { x: 0.33, y: 0.2 },
          { x: 0.68, y: 0.82 }, { x: 0.97, y: 0.35 }
        ],
        creationMode: index % 2 ? "freehand" : "bezier",
        pathKind: kind, pathWidth: kind === "river" ? 48 : 36,
        color: kind === "river" ? "#4f91a8" : "#8a6847",
        texture: kind === "river" ? "stone" : "dirt",
        fillAssetId: options.imported && kind === "road" ? importedTexture.id : null,
        edgeStyle: "blended", seed: index + 91,
        noisePatternId: noise ? noisePattern.id : null,
        noiseIntensity: noise ? 0.3 : 0,
        noisePatternScale: 0.8, noisePatternRotation: 17
      }));
    }
  };
  addPaths(roadCount, "road", options.noise);
  addPaths(riverCount, "river", options.noise);
  return project;
}

const fixtures = [
  ["empty", () => makeProject("empty")],
  ["terrain-1", () => makeProject("terrain-1", 1, 0, 0, { noise: true })],
  ["terrain-3", () => makeProject("terrain-3", 3, 0, 0, { noise: true })],
  ["terrain-preview", () => {
    const project = makeProject("terrain-preview", 3, 0, 0, { noise: true });
    const layer = project.layers.find(item => item.type === "background");
    return {
      project,
      preview: newObject("terrain", layer, {
        id: "terrain-preview-noise", x: 80, y: 130, w: 360, h: 150,
        brushSize: 64, strokeWidth: 64, opacity: 0.84,
        brushPreset: "organic", roughness: 0.35, softness: 2,
        texture: "grass", terrainColor: "#688847", seed: 47,
        noisePatternId: noisePattern.id, noiseIntensity: 0.28,
        noisePatternScale: 0.75,
        points: [
          { x: 0.05, y: 0.55 }, { x: 0.24, y: 0.25 }, { x: 0.53, y: 0.72 },
          { x: 0.78, y: 0.3 }, { x: 0.95, y: 0.58 }
        ]
      })
    };
  }],
  ["terrain-raster-1", async () => makeRasterTerrainProject("terrain-raster-1", 1)],
  ["terrain-raster-3", async () => makeRasterTerrainProject("terrain-raster-3", 3)],
  ["terrain-raster-preview", async () => {
    const fixture = await makeRasterTerrainProject("terrain-raster-preview", 3);
    const project = fixture.project;
    const layer = project.layers.find(item => item.type === "background");
    return {
      ...fixture,
      preview: newObject("terrain", layer, {
        id: "terrain-raster-preview-stroke", x: 80, y: 130, w: 360, h: 150,
        brushSize: 64, strokeWidth: 64, opacity: 0.84,
        brushPreset: "organic", roughness: 0.35, softness: 2,
        texture: "grass", terrainColor: "#688847", seed: 47,
        noisePatternId: noisePattern.id, noiseIntensity: 0.28,
        noisePatternScale: 0.75,
        points: [
          { x: 0.05, y: 0.55 }, { x: 0.24, y: 0.25 }, { x: 0.53, y: 0.72 },
          { x: 0.78, y: 0.3 }, { x: 0.95, y: 0.58 }
        ]
      })
    };
  }],
  ["river-preview", () => {
    const project = makeProject("river-preview");
    const layer = project.layers.find(item => item.type === "drawing");
    return {
      project,
      preview: newObject("path", layer, {
        id: "river-preview-noise", x: 70, y: 170, w: 420, h: 150,
        points: [
          { x: 0.03, y: 0.65 }, { x: 0.33, y: 0.2 },
          { x: 0.68, y: 0.82 }, { x: 0.97, y: 0.35 }
        ],
        creationMode: "freehand", pathKind: "river", pathWidth: 48,
        color: "#4f91a8", texture: "stone", edgeStyle: "blended",
        noisePatternId: noisePattern.id, noiseIntensity: 0.3,
        noisePatternScale: 0.8, seed: 91
      })
    };
  }],
  ["road-preview", () => {
    const project = makeProject("road-preview");
    const layer = project.layers.find(item => item.type === "drawing");
    return {
      project,
      preview: newObject("path", layer, {
        id: "road-preview-noise", x: 70, y: 170, w: 420, h: 150,
        points: [
          { x: 0.03, y: 0.65 }, { x: 0.33, y: 0.2 },
          { x: 0.68, y: 0.82 }, { x: 0.97, y: 0.35 }
        ],
        creationMode: "freehand", pathKind: "road", pathWidth: 36,
        color: "#8a6847", texture: "dirt", edgeStyle: "blended",
        noisePatternId: noisePattern.id, noiseIntensity: 0.3,
        noisePatternScale: 0.8, seed: 91
      })
    };
  }],
  ["river-1", () => makeProject("river-1", 0, 0, 1, { noise: true })],
  ["river-3", () => makeProject("river-3", 0, 0, 3, { noise: true })],
  ["road-1", () => makeProject("road-1", 0, 1, 0, { noise: true })],
  ["road-3", () => makeProject("road-3", 0, 3, 0, { noise: true })],
  ["road-imported-asset", () => makeProject("road-imported-asset", 0, 1, 0, { noise: true, imported: true })],
  ["combined", () => makeProject("combined", 1, 1, 1, { noise: true })],
  ["combined-lighting", () => makeProject("combined-lighting", 1, 1, 1, { noise: true, lighting: true })],
  ["curves-no-noise", () => makeProject("curves-no-noise", 0, 2, 2)],
  ["outside-viewport", () => makeProject("outside-viewport", 0, 1, 1, { noise: true, outside: true })],
  ["hidden-layer", () => makeProject("hidden-layer", 0, 1, 1, { noise: true, hidden: true })]
];

const quickModesByFixture = {
  empty: ["static"],
  "terrain-1": ["first-render", "static"],
  "terrain-3": ["camera-pan", "camera-pan-blit", "camera-zoom"],
  "terrain-preview": ["drawing-preview", "drawing-preview-deferred"],
  "terrain-raster-1": ["first-render", "static"],
  "terrain-raster-3": ["camera-pan"],
  "terrain-raster-preview": ["drawing-preview", "drawing-preview-deferred"],
  "river-1": ["static"],
  "river-3": ["static", "camera-pan"],
  "river-preview": ["drawing-preview", "drawing-preview-deferred"],
  "road-1": ["static"],
  "road-3": ["static", "camera-pan"],
  "road-preview": ["drawing-preview", "drawing-preview-deferred"],
  "road-imported-asset": ["static"],
  combined: ["first-render", "static", "camera-pan", "camera-pan-blit", "camera-zoom"],
  "combined-lighting": ["static"],
  "curves-no-noise": ["static"],
  "outside-viewport": ["static"],
  "hidden-layer": ["static"]
};

async function makeRasterTerrainProject(name, count) {
  const project = makeProject(name);
  const layer = project.layers.find(item => item.type === "background");
  const strokes = Array.from({ length: count }, (_, index) => newObject("terrain", layer, {
    id: `${name}-stroke-${index}`,
    x: 80 + index * 480, y: 80 + index * 100, w: 340, h: 150,
    brushSize: 64, strokeWidth: 64, opacity: 0.84,
    brushPreset: "organic", roughness: 0.35, softness: 2,
    texture: "grass", terrainColor: "#688847", seed: index + 47,
    noisePatternId: noisePattern.id, noiseIntensity: 0.28,
    noisePatternScale: 0.75,
    points: [
      { x: 0.05, y: 0.55 }, { x: 0.24, y: 0.25 }, { x: 0.53, y: 0.72 },
      { x: 0.78, y: 0.3 }, { x: 0.95, y: 0.58 }
    ]
  }));
  await rasterizeTerrainOperation(project, layer.id, strokes, {
    drawStroke: (context, stroke, sourceProject, assets, sourceLayer) =>
      drawTerrainStrokeToContext(context, stroke, sourceProject, assets, sourceLayer)
  });
  return { project, bypassTerrainTiles: false };
}

function percentile(samples, ratio) {
  const sorted = [...samples].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * ratio))].toFixed(2));
}

function summarize(samples) {
  return {
    medianMs: percentile(samples, 0.5),
    p95Ms: percentile(samples, 0.95),
    samples: samples.length
  };
}

function render(project, context, zoom, cameraX, editor, preview = null,
  bypassNoiseCompositeCache = false, deferPreviewNoise = false, bypassTerrainTiles = true) {
  renderMap(context, project, project.assets, {
    camera: { x: cameraX, y: 0, zoom },
    width: canvasWidth, height: canvasHeight,
    grid: false, includeLighting: project.lighting.enabled, editor,
    bypassTerrainTiles,
    bypassNoiseCompositeCache,
    preview, deferPreviewNoise
  });
}

async function benchmarkFixture(name, makeFixture, zoom, mode) {
  const fixture = await makeFixture();
  const project = fixture.project ?? fixture;
  const preview = fixture.preview ?? null;
  const bypassTerrainTiles = fixture.bypassTerrainTiles ?? true;
  if (project.terrainSurfaces?.length) await waitForTerrainSurfaceTiles(project);
  const canvas = document.createElement("canvas");
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const blitCanvas = mode === "camera-pan-blit" ? document.createElement("canvas") : null;
  let panSnapshot = null;
  if (blitCanvas) {
    blitCanvas.width = canvasWidth;
    blitCanvas.height = canvasHeight;
  }
  const blitContext = blitCanvas?.getContext("2d");
  let panSnapshotSourceRenderMs = null;
  let panSnapshotCopyMs = null;
  if (mode === "camera-pan-blit") {
    clearRendererCache();
    if (project.terrainSurfaces?.length) await waitForTerrainSurfaceTiles(project);
    const setupStartedAt = performance.now();
    render(project, context, zoom, 0, true, preview, true, false, bypassTerrainTiles);
    panSnapshotSourceRenderMs = performance.now() - setupStartedAt;
    panSnapshot = document.createElement("canvas");
    panSnapshot.width = canvasWidth;
    panSnapshot.height = canvasHeight;
    const snapshotContext = panSnapshot.getContext("2d");
    if (!snapshotContext) throw new Error("Falha ao criar o canvas de snapshot do benchmark de pan.");
    const copyStartedAt = performance.now();
    snapshotContext.drawImage(canvas, 0, 0);
    panSnapshotCopyMs = performance.now() - copyStartedAt;
  }
  const cameraFor = index => mode === "camera-pan" ? -index * 1.25 : 0;
  const zoomFor = index => mode === "camera-zoom"
    ? zoom * (1 + ((index % 4) - 1.5) * 0.05) : zoom;
  const drawSample = (index, bypassNoiseCompositeCache) => {
    if (mode === "camera-pan-blit") {
      for (let frame = 0; frame < panFramesPerSample; frame++) {
        drawPanPreviewFrame(blitContext, panSnapshot,
          -((index * panFramesPerSample + frame) % 80) * 1.25, 0);
      }
    } else {
      render(project, context, zoomFor(index), cameraFor(index), true, preview,
        bypassNoiseCompositeCache, mode === "drawing-preview-deferred", bypassTerrainTiles);
    }
  };
  const measurements = {};
  for (const [cacheMode, bypassNoiseCompositeCache] of [
    ["cache-bypass", true], ["editor-cache", false]
  ]) {
    for (let index = 0; index < warmupCount; index++) {
      if (mode === "first-render") {
        clearRendererCache();
        if (project.terrainSurfaces?.length) await waitForTerrainSurfaceTiles(project);
      }
      if (["drawing-preview", "drawing-preview-deferred"].includes(mode) && preview) {
        preview.x = 80 + index * 1.25;
        preview.points[1].y = 0.25 + (index % 3) * 0.12;
      }
      drawSample(index, bypassNoiseCompositeCache);
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const samples = [];
    resetRendererDiagnostics();
    for (let index = 0; index < sampleCount; index++) {
      if (mode === "first-render") {
        clearRendererCache();
        if (project.terrainSurfaces?.length) await waitForTerrainSurfaceTiles(project);
      }
      const start = performance.now();
      if (["drawing-preview", "drawing-preview-deferred"].includes(mode) && preview) {
        preview.x = 80 + (index + warmupCount) * 1.25;
        preview.points[1].y = 0.25 + ((index + warmupCount) % 3) * 0.12;
      }
      drawSample(index + warmupCount, bypassNoiseCompositeCache);
      const elapsed = performance.now() - start;
      samples.push(mode === "camera-pan-blit" ? elapsed / panFramesPerSample : elapsed);
    }
    const diagnostics = getRendererDiagnostics();
    measurements[cacheMode] = {
      ...summarize(samples),
      cacheHits: diagnostics.counters.noiseCompositeCacheHits ?? 0,
      cacheMisses: diagnostics.counters.noiseCompositeCacheMisses ?? 0,
      cacheEntries: diagnostics.noiseCompositeCache.entries,
      cacheBytes: diagnostics.noiseCompositeCache.estimatedBytes,
      phaseTimings: diagnostics.phases,
      workCounts: diagnostics.counters
    };
  }
  canvas.width = 1;
  canvas.height = 1;
  if (blitCanvas) {
    blitCanvas.width = 1;
    blitCanvas.height = 1;
  }
  if (panSnapshot) {
    panSnapshot.width = 1;
    panSnapshot.height = 1;
  }
  return {
    fixture: name, zoom, mode,
    panSnapshotSourceRenderMs, panSnapshotCopyMs,
    ...measurements
  };
}

const results = [];
setRendererDiagnosticsEnabled(true);
try {
  for (const [name, fixture] of fixtures) {
    for (const zoom of quickRun ? [1] : zoomLevels) {
      const modes = quickRun ? quickModesByFixture[name] :
        ["static", "first-render", "camera-pan", "camera-zoom", "camera-pan-blit"];
      if (!quickRun &&
          ["terrain-preview", "river-preview", "road-preview", "terrain-raster-preview"].includes(name)) {
        modes.push("drawing-preview", "drawing-preview-deferred");
      }
      for (const mode of modes) {
        results.push(await benchmarkFixture(name, fixture, zoom, mode));
      }
    }
  }
} finally {
  setRendererDiagnosticsEnabled(false);
  clearRendererCache();
}

const report = {
  environment: {
    userAgent: navigator.userAgent,
    canvas: `${canvasWidth}x${canvasHeight}`,
    run: quickRun ? "quick" : "full",
    noisePattern: noisePattern.id,
    noisePatternPixels: `${noisePattern.width}x${noisePattern.height}`,
    synchronousCanvasSubmissionOnly: true,
    warmupCount,
    sampleCount,
    panFramesPerSample
  },
  results
};
window.atlasRendererBenchmarkReport = report;
document.getElementById("results").textContent = JSON.stringify(report, null, 2);
