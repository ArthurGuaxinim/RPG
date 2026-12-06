import { addObject, newObject, validateProject } from "./model.js";
import { zoomAt } from "./geometry.js";
import { createCanvas2DRenderer } from "./canvas-renderer.js";
import { createPixiRenderer } from "./pixi-renderer.js";

const status = document.getElementById("status");
const results = document.getElementById("results");
const referenceCanvas = document.getElementById("reference-canvas");
const referenceContext = referenceCanvas.getContext("2d", { willReadFrequently: true });
const mount = document.getElementById("pixi-surface");
const interactionCanvas = document.getElementById("interaction-canvas");
const referenceRenderer = createCanvas2DRenderer(referenceCanvas, referenceContext);
let pixiRenderer;
let project;
let assets;
let gridEnabled = false;
let benchmarking = false;
let camera = { x: 30, y: 20, zoom: 1.25 };

function createFixtureSprite() {
  const canvas = document.createElement("canvas");
  canvas.width = 24;
  canvas.height = 24;
  const context = canvas.getContext("2d");
  context.fillStyle = "#f0d3ae";
  context.fillRect(0, 0, 24, 24);
  context.fillStyle = "#583b2a";
  context.fillRect(4, 4, 16, 16);
  context.fillStyle = "#8da76c";
  context.fillRect(8, 8, 8, 8);
  return {
    id: "renderer-equivalence-sprite",
    name: "fixture-sprite.png",
    dataUrl: canvas.toDataURL("image/png"),
    width: 24,
    height: 24
  };
}

function createFixtureMaterial(id = "renderer-equivalence-repeatable-material", seed = 0x7f4a7c15) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const context = canvas.getContext("2d");
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let y = 0; y < 32; y += 1) {
    for (let x = 0; x < 32; x += 1) {
      const shade = Math.floor(random() * 36);
      context.fillStyle = `rgb(${42 + shade},${78 + shade},${39 + shade})`;
      context.fillRect(x, y, 1, 1);
    }
  }
  return {
    id,
    name: `${id}.png`,
    dataUrl: canvas.toDataURL("image/png"),
    width: canvas.width,
    height: canvas.height
  };
}

function pointInPolygon(point, points) {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index++) {
    const currentPoint = points[index];
    const previousPoint = points[previous];
    const intersects = currentPoint.y > point.y !== previousPoint.y > point.y &&
      point.x < (previousPoint.x - currentPoint.x) * (point.y - currentPoint.y) /
      (previousPoint.y - currentPoint.y) + currentPoint.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

function polygonScreenPoints(object) {
  const centerX = object.x + object.w / 2;
  const centerY = object.y + object.h / 2;
  const angle = object.rotation * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return object.points.map(point => {
    const localX = object.x + point.x * object.w - centerX;
    const localY = object.y + point.y * object.h - centerY;
    return {
      x: camera.x + (centerX + localX * cosine - localY * sine) * camera.zoom,
      y: camera.y + (centerY + localX * sine + localY * cosine) * camera.zoom
    };
  });
}

function pixelDifference(left, right, region = null) {
  const x = region?.x ?? 0;
  const y = region?.y ?? 0;
  const width = Math.min(left.width, right.width) - x;
  const height = Math.min(left.height, right.height) - y;
  const maskPolygon = region?.maskPolygon ?? null;
  const a = left.getContext("2d", { willReadFrequently: true }).getImageData(x, y, width, height).data;
  const b = right.getContext("2d", { willReadFrequently: true }).getImageData(x, y, width, height).data;
  let changedChannels = 0;
  let changedPixels = 0;
  let comparedPixels = 0;
  let maximumChannelDelta = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let pixel = 0; pixel < width * height; pixel++) {
    const pixelX = pixel % width;
    const pixelY = Math.floor(pixel / width);
    if (maskPolygon && !pointInPolygon({ x: x + pixelX + 0.5, y: y + pixelY + 0.5 }, maskPolygon)) continue;
    comparedPixels++;
    let changed = false;
    for (let channel = 0; channel < 4; channel++) {
      const delta = Math.abs(a[pixel * 4 + channel] - b[pixel * 4 + channel]);
      if (delta) {
        changedChannels++;
        changed = true;
      }
      maximumChannelDelta = Math.max(maximumChannelDelta, delta);
    }
    if (changed) {
      changedPixels++;
      minX = Math.min(minX, pixelX);
      minY = Math.min(minY, pixelY);
      maxX = Math.max(maxX, pixelX);
      maxY = Math.max(maxY, pixelY);
    }
  }
  return {
    region: { x, y, width, height },
    comparedPixels,
    changedPixels,
    changedChannels,
    maximumChannelDelta,
    changedPixelRatio: comparedPixels ? Number((changedPixels / comparedPixels).toFixed(5)) : 0,
    changedBounds: changedPixels
      ? { left: x + minX, top: y + minY, right: x + maxX, bottom: y + maxY }
      : null
  };
}

function render() {
  if (!project || !pixiRenderer) return;
  const width = referenceCanvas.width;
  const height = referenceCanvas.height;
  const options = {
    camera,
    width,
    height,
    grid: gridEnabled,
    selectedIds: [],
    preview: null,
    marquee: null,
    includeLighting: false,
    editor: false
  };
  referenceRenderer.renderViewport({ project, assets, options });
  pixiRenderer.renderViewport({ project, assets, options });
  const pixiCanvas = pixiRenderer.extractCanvas();
  const diagnostics = pixiRenderer.getDiagnostics();
  const texturedPolygon = project.objects.find(object => object.id === "fixture-webgl-textured-polygon");
  const maskPolygon = texturedPolygon ? polygonScreenPoints(texturedPolygon) : null;
  const polygonRegion = maskPolygon?.length ? {
    x: Math.max(0, Math.floor(Math.min(...maskPolygon.map(point => point.x)))),
    y: Math.max(0, Math.floor(Math.min(...maskPolygon.map(point => point.y)))),
    right: Math.min(width, Math.ceil(Math.max(...maskPolygon.map(point => point.x)))),
    bottom: Math.min(height, Math.ceil(Math.max(...maskPolygon.map(point => point.y))))
  } : null;
  const texturePixelDifference = polygonRegion && polygonRegion.right > polygonRegion.x &&
    polygonRegion.bottom > polygonRegion.y
    ? pixelDifference(referenceCanvas, pixiCanvas, {
      x: polygonRegion.x,
      y: polygonRegion.y,
      width: polygonRegion.right - polygonRegion.x,
      height: polygonRegion.bottom - polygonRegion.y,
      maskPolygon
    })
    : null;
  results.textContent = JSON.stringify({
    fixture: "renderer-basic.atlas.json",
    viewport: { width, height },
    camera,
    map: {
      width: project.width, height: project.height, gridEnabled,
      shape: project.grid.shape, cellSize: project.grid.size
    },
    pixelDifference: pixelDifference(referenceCanvas, pixiCanvas),
    texturePixelDifference,
    pixi: diagnostics,
    referenceBackend: referenceRenderer.id,
    note: "Pixel deltas are reported, not hidden by a tolerance; the PixiJS proof of concept intentionally omits documented renderer features."
  }, null, 2);
}

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    medianMs: Number(sorted[Math.floor((sorted.length - 1) * 0.5)].toFixed(3)),
    p95Ms: Number(sorted[Math.floor((sorted.length - 1) * 0.95)].toFixed(3)),
    meanMs: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3))
  };
}

function benchmarkBackend(backend, scene, sceneAssets, options) {
  for (let index = 0; index < 5; index++) {
    backend.renderViewport({ project: scene, assets: sceneAssets, options });
  }
  const samples = [];
  for (let index = 0; index < 30; index++) {
    const startedAt = performance.now();
    backend.renderViewport({ project: scene, assets: sceneAssets, options });
    samples.push(performance.now() - startedAt);
  }
  return summarize(samples);
}

function createBenchmarkScene({
  name, polygonCount, spriteCount = 0, textureCount, vertexCount, width, height, layerCount = 1
}) {
  const scene = structuredClone(project);
  scene.width = width;
  scene.height = height;
  scene.grid.visible = false;
  scene.background.texture = null;
  const materialAssets = Array.from({ length: textureCount }, (_, index) =>
    index === 0 ? assets.find(asset => asset.id === "renderer-equivalence-repeatable-material") :
    createFixtureMaterial(`benchmark-material-${index}`, 0x7f4a7c15 + index * 101));
  const sceneAssets = materialAssets;
  scene.assets = sceneAssets;
  const layer = scene.layers.find(item => item.id === "fixture-drawing");
  const drawingLayers = Array.from({ length: layerCount }, (_, index) => {
    if (index === 0) return layer;
    const benchmarkLayer = {
      ...layer,
      id: `${name}-drawing-${index}`,
      name: `Benchmark — desenho ${index + 1}`,
      order: Math.max(...scene.layers.map(item => item.order)) + index
    };
    scene.layers.push(benchmarkLayer);
    return benchmarkLayer;
  });
  const columns = Math.max(1, Math.ceil(Math.sqrt(polygonCount)));
  const spacing = polygonCount > 128 ? 80 : 56;
  const size = polygonCount > 128 ? 56 : 48;
  const points = Array.from({ length: vertexCount }, (_, index) => {
    const angle = index * Math.PI * 2 / vertexCount;
    return { x: 0.5 + Math.cos(angle) * 0.48, y: 0.5 + Math.sin(angle) * 0.48 };
  });
  scene.objects = Array.from({ length: polygonCount }, (_, index) => newObject("polygon", drawingLayers[index % drawingLayers.length], {
    id: `${name}-polygon-${index}`,
    x: index % columns * spacing,
    y: Math.floor(index / columns) * spacing,
    w: size,
    h: size,
    opacity: 0.9,
    fillAssetId: materialAssets[index % materialAssets.length].id,
    textureScale: 0.8,
    textureRotation: index % 4 * 9,
    textureOffsetX: index % 13,
    textureOffsetY: index % 7,
    points
  }));
  const assetLayer = scene.layers.find(item => item.id === "fixture-assets");
  for (let index = 0; index < spriteCount; index++) {
    scene.objects.push(newObject("image", assetLayer, {
      id: `${name}-sprite-${index}`,
      x: index % 16 * 88,
      y: Math.floor(index / 16) * 88,
      w: 60,
      h: 60,
      rotation: index % 8 * 5,
      opacity: 0.9,
      assetId: materialAssets[index % materialAssets.length].id,
      blocksLight: false
    }));
  }
  return { scene, sceneAssets };
}

async function runBenchmark() {
  if (benchmarking) return;
  benchmarking = true;
  let completedReport = null;
  try {
  const benchmarkCases = [
    { name: "small-map", polygonCount: 1, textureCount: 1, vertexCount: 4, width: 420, height: 260 },
    { name: "medium-multi-layer", polygonCount: 64, textureCount: 1, vertexCount: 4, width: 640, height: 480, layerCount: 4 },
    { name: "large-object-map", polygonCount: 400, textureCount: 1, vertexCount: 4, width: 1600, height: 1200 },
    { name: "multiple-textures", polygonCount: 128, textureCount: 8, vertexCount: 4, width: 1024, height: 768 },
    { name: "complex-geometries", polygonCount: 24, textureCount: 1, vertexCount: 64, width: 640, height: 400 },
    { name: "dense-sprites", polygonCount: 0, spriteCount: 128, textureCount: 8, vertexCount: 4, width: 1600, height: 1200 }
  ];
  const matrix = [];
  for (const benchmarkCase of benchmarkCases) {
    const { scene, sceneAssets } = createBenchmarkScene(benchmarkCase);
    const options = {
    camera: { x: 0, y: 0, zoom: 1 },
    width: referenceCanvas.width,
    height: referenceCanvas.height,
    grid: false,
    selectedIds: [],
    includeLighting: false,
    editor: false
    };
    referenceRenderer.renderViewport({ project: scene, assets: sceneAssets, options });
    pixiRenderer.renderViewport({ project: scene, assets: sceneAssets, options });
    for (let attempt = 0; attempt < 100 &&
      pixiRenderer.getDiagnostics().textures !== benchmarkCase.textureCount; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 20));
    }
    if (pixiRenderer.getDiagnostics().textures !== benchmarkCase.textureCount) {
    throw new Error(`O WebGL não carregou todas as texturas para o cenário ${benchmarkCase.name}.`);
    }
    await new Promise(resolve => setTimeout(resolve, 50));
    const canvas2D = benchmarkBackend(referenceRenderer, scene, sceneAssets, options);
    const pixi = benchmarkBackend(pixiRenderer, scene, sceneAssets, options);
    matrix.push({
    name: benchmarkCase.name,
    map: { width: scene.width, height: scene.height },
    polygons: benchmarkCase.polygonCount,
    sprites: benchmarkCase.spriteCount ?? 0,
    objects: benchmarkCase.polygonCount + (benchmarkCase.spriteCount ?? 0),
    layers: benchmarkCase.layerCount ?? 1,
    verticesPerPolygon: benchmarkCase.vertexCount,
    textureAssets: benchmarkCase.textureCount,
    canvas2D,
    pixi,
    textureBytes: pixiRenderer.getDiagnostics().estimatedTextureBytes
    });
  }
  const lightingScene = structuredClone(project);
  lightingScene.width = 1200;
  lightingScene.height = 800;
  lightingScene.lighting.enabled = true;
  const lightingLayer = lightingScene.layers.find(layer => layer.id === "fixture-lighting");
  lightingScene.objects = [newObject("light", lightingLayer, {
    id: "benchmark-dynamic-light", x: 290, y: 170, w: 1, h: 1,
    radius: 360, intensity: 0.85, color: "#f6b952", enabled: true
  })];
  const lightingOptions = {
    camera: { x: 0, y: 0, zoom: 1 },
    width: referenceCanvas.width,
    height: referenceCanvas.height,
    grid: false,
    selectedIds: [],
    includeLighting: true,
    editor: false
  };
  const unlitOptions = { ...lightingOptions, includeLighting: false };
  referenceRenderer.renderViewport({ project: lightingScene, assets: [], options: unlitOptions });
  const unlitCanvas = document.createElement("canvas");
  unlitCanvas.width = referenceCanvas.width;
  unlitCanvas.height = referenceCanvas.height;
  unlitCanvas.getContext("2d").drawImage(referenceCanvas, 0, 0);
  const lightingCanvasBaseline = benchmarkBackend(referenceRenderer, lightingScene, [], lightingOptions);
  const lightingDifference = pixelDifference(unlitCanvas, referenceCanvas);
  if (!lightingDifference.changedPixels) throw new Error("O baseline Canvas 2D não aplicou a fonte de luz de teste.");
  const report = {
    scenarios: matrix,
    lighting: {
    canvas2DBaseline: lightingCanvasBaseline,
    changedPixelsVsUnlit: lightingDifference.changedPixels,
    webgl: "not comparable: dynamic lighting remains on Canvas 2D and is not migrated"
    },
    samplesPerBackend: 30,
    warmupFramesPerBackend: 5,
    viewport: { width: referenceCanvas.width, height: referenceCanvas.height },
    webglDiagnostics: pixiRenderer.getDiagnostics(),
    userAgent: navigator.userAgent,
    caveat: "performance.now() mede submissão síncrona do quadro; o driver/GPU pode concluir trabalho depois. FPS físico e memória dedicada da GPU não são expostos por este navegador."
  };
  window.AtlasRendererBenchmark = report;
  completedReport = report;
  status.textContent = "Benchmark de seis cenários concluído: 5 quadros de aquecimento e 30 amostras por backend.";
  } finally {
    benchmarking = false;
    render();
    if (completedReport) {
      results.textContent = JSON.stringify({ ...JSON.parse(results.textContent), benchmark: completedReport }, null, 2);
    }
  }
}

async function initialize() {
  const fixtureUrl = new URL("../tests/fixtures/renderer-basic.atlas.json", import.meta.url);
  const response = await fetch(fixtureUrl);
  if (!response.ok) throw new Error(`Falha ao carregar a fixture (${response.status}).`);
  project = validateProject(await response.json());
  const sprite = createFixtureSprite();
  const material = createFixtureMaterial();
  assets = [...project.assets, sprite, material];
  project.assets = assets;
  const assetLayer = project.layers.find(layer => layer.id === "fixture-assets");
  addObject(project, newObject("image", assetLayer, {
    id: "fixture-sprite",
    assetId: sprite.id,
    x: 315,
    y: 110,
    w: 70,
    h: 84,
    rotation: 23,
    opacity: 0.75,
    points: []
  }), assetLayer.id);
  const drawingLayer = project.layers.find(layer => layer.id === "fixture-drawing");
  addObject(project, newObject("polygon", drawingLayer, {
    id: "fixture-webgl-textured-polygon",
    x: 100, y: 80, w: 440, h: 320, opacity: 0.9,
    fillAssetId: material.id, textureScale: 0.8, textureRotation: 9,
    textureOffsetX: 4, textureOffsetY: -3,
    points: [{ x: 0.05, y: 0.2 }, { x: 0.8, y: 0 }, { x: 1, y: 0.75 }, { x: 0.25, y: 1 }]
  }), drawingLayer.id);
  referenceRenderer.resize({ width: 640, height: 400, pixelRatio: 1 });
  pixiRenderer = await createPixiRenderer({
    mount, interactionCanvas, onInvalidate: () => { if (!benchmarking) render(); }
  });
  pixiRenderer.resize({ width: 640, height: 400, pixelRatio: 1 });
  render();
  status.textContent = "Ambos os renderizadores estão ativos; aguarde o carregamento da textura antes de inspecionar o diff.";
  for (let attempt = 0; attempt < 100 && pixiRenderer.getDiagnostics().textures !== 2; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  render();
  status.textContent = "Fixture, sprite e material WebGL carregados. Use pan/zoom e o benchmark para comparar Canvas 2D com o componente texturizado.";
}

document.getElementById("zoom-in").addEventListener("click", () => {
  camera = zoomAt(camera, { x: 320, y: 200 }, 1.2);
  render();
});
document.getElementById("zoom-out").addEventListener("click", () => {
  camera = zoomAt(camera, { x: 320, y: 200 }, 1 / 1.2);
  render();
});
document.getElementById("pan-left").addEventListener("click", () => { camera = { ...camera, x: camera.x - 32 }; render(); });
document.getElementById("pan-right").addEventListener("click", () => { camera = { ...camera, x: camera.x + 32 }; render(); });
document.getElementById("reset-camera").addEventListener("click", () => { camera = { x: 30, y: 20, zoom: 1.25 }; render(); });
document.getElementById("hex-grid").addEventListener("click", () => {
  project.width = 1800;
  project.height = 1200;
  project.grid.visible = true;
  project.grid.shape = "hex";
  project.grid.size = 48;
  project.grid.opacity = 0.7;
  gridEnabled = true;
  camera = { x: 20, y: 16, zoom: 0.38 };
  render();
  status.textContent = "Grade hexagonal pointy-top ativa no mapa de 1.800 × 1.200 px; compare as duas vistas e teste zoom/pan.";
});
document.getElementById("square-grid").addEventListener("click", () => {
  project.width = 1800;
  project.height = 1200;
  project.grid.visible = true;
  project.grid.shape = "square";
  project.grid.size = 48;
  project.grid.opacity = 0.7;
  gridEnabled = true;
  render();
  status.textContent = "Grade quadrada de referência ativa no mesmo mapa.";
});
document.getElementById("hide-grid").addEventListener("click", () => {
  gridEnabled = false;
  render();
  status.textContent = "Grade ocultada.";
});
document.getElementById("run-benchmark").addEventListener("click", async () => {
  try { await runBenchmark(); }
  catch (error) {
    status.textContent = `Falha no benchmark: ${error instanceof Error ? error.message : String(error)}`;
  }
});
window.addEventListener("pagehide", () => {
  void pixiRenderer?.destroy();
  referenceRenderer.destroy();
}, { once: true });

initialize().catch(error => {
  status.textContent = `Falha ao inicializar a comparação: ${error instanceof Error ? error.message : String(error)}`;
  results.textContent = "O Canvas 2D da aplicação continua sendo o renderizador de produção.";
});
