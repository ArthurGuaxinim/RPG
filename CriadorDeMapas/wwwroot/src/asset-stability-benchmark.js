import { fileToAsset, getAssetImportDiagnostics, resetAssetImportDiagnostics, setAssetImportDiagnosticsEnabled } from "./asset-import.js";
import { createProject, addObject, newObject } from "./model.js";
import { DocumentHistory } from "./history.js";
import { clearRendererCache, getRendererDiagnostics, renderFullMap, renderMap, setRendererDiagnosticsEnabled } from "./renderer.js";
import { deleteProject, loadProject, openDatabase, saveProject } from "./storage.js";

const results = document.getElementById("results");
const status = document.getElementById("status");
const progress = document.getElementById("progress");
const runButton = document.getElementById("run");

function heapSnapshot() {
  const memory = performance.memory;
  return memory ? {
    usedJsHeapBytes: memory.usedJSHeapSize,
    totalJsHeapBytes: memory.totalJSHeapSize,
    jsHeapLimitBytes: memory.jsHeapSizeLimit
  } : { usedJsHeapBytes: null, totalJsHeapBytes: null, jsHeapLimitBytes: null };
}

function snapshot(label, project, assetList = project.assets) {
  const encodedCharacters = assetList.reduce((total, asset) => total + (asset.dataUrl?.length ?? 0), 0);
  const renderer = getRendererDiagnostics();
  const importer = getAssetImportDiagnostics();
  return {
    label,
    assets: assetList.length,
    mapAssetReferences: project.objects.filter(object => object.type === "image" || object.fillAssetId).length,
    encodedDataUrlCharacters: encodedCharacters,
    encodedBytesLowerBound: Math.floor(encodedCharacters * 3 / 4),
    estimatedDecodedImageBytes: renderer.cacheEntries.estimatedDecodedImageBytes,
    decodedImageCache: renderer.decodedImageCache,
    decodedImages: renderer.cacheEntries.decodedImages,
    pendingDecodedImages: renderer.cacheEntries.pendingDecodedImages,
    estimatedCanvasBytes: renderer.estimatedCanvasBytes,
    activeImportCanvasBytes: importer.activeTemporaryCanvasBytes,
    inFlightDecodedPixels: importer.inFlightDecodedPixels,
    ...heapSnapshot()
  };
}

function canvasBlob(canvas, type = "image/png") {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error(`Falha ao codificar fixture ${type}.`)), type);
  });
}

async function makePngFile(name, width, height, color) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (color === "noise") {
    const pixels = context.createImageData(width, height);
    let seed = 0x31415926;
    for (let index = 0; index < pixels.data.length; index += 4) {
      seed = (Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x6d2b79f5) | 0;
      pixels.data[index] = seed & 255;
      pixels.data[index + 1] = seed >>> 8 & 255;
      pixels.data[index + 2] = seed >>> 16 & 255;
      pixels.data[index + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
  } else {
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
  }
  try {
    return new File([await canvasBlob(canvas)], name, { type: "image/png" });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function makeRasterFile(name, width, height, color, type) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").fillStyle = color;
  canvas.getContext("2d").fillRect(0, 0, width, height);
  try {
    const blob = await canvasBlob(canvas, type);
    if (blob.type !== type) throw new Error(`Este navegador não suporta a fixture ${type}.`);
    return new File([blob], name, { type });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function oversizedPngHeader() {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  bytes.set([73, 72, 68, 82], 12);
  new DataView(bytes.buffer).setUint32(16, 8193);
  new DataView(bytes.buffer).setUint32(20, 1);
  return new File([bytes], "unsafe-8193px.png", { type: "image/png" });
}

function cloneProject(project) {
  const snapshot = structuredClone({ ...project, assets: [] });
  snapshot.assets = project.assets.slice();
  return snapshot;
}

function percentile(values, ratio) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] ?? 0;
}

async function runBenchmark() {
  runButton.disabled = true;
  setAssetImportDiagnosticsEnabled(true);
  setRendererDiagnosticsEnabled(true);
  resetAssetImportDiagnostics();
  clearRendererCache();
  const started = performance.now();
  const stageSamples = new Map();
  const rendererScenarios = [];
  const phaseSnapshots = [];
  const fixtures = [];
  const importedAssets = [];
  let project = createProject("Asset stability benchmark");
  project.width = 1600;
  project.height = 1200;
  const history = new DocumentHistory(100);
  const fixtureSummary = [];
  try {
    phaseSnapshots.push(snapshot("before-fixtures", project));
    fixtures.push(await makePngFile("tiny.png", 64, 64, "#b98558"));
    fixtures.push(await makePngFile("large-dimensions-small-file.png", 4096, 4096, "#436b86"));
    fixtures.push(await makePngFile("large-compressed-file.png", 1024, 1024, "noise"));
    fixtures.push(await makeRasterFile("format-jpeg.jpg", 320, 240, "#8b6c48", "image/jpeg"));
    fixtures.push(await makeRasterFile("format-webp.webp", 320, 240, "#557a6a", "image/webp"));
    fixtures.push(new File([
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="#7284a0"/></svg>'
    ], "format-svg.svg", { type: "image/svg+xml" }));
    const repeatedSmall = await makePngFile("many-small.png", 64, 64, "#718c61");
    for (let index = 0; index < 32; index++) fixtures.push(new File([repeatedSmall], `small-${index}.png`, { type: "image/png" }));
    for (let index = 0; index < 4; index++) {
      fixtures.push(await makePngFile(`high-resolution-${index}.png`, 2048, 2048, `hsl(${index * 83} 55% 48%)`));
    }
    fixtures.push(new File(["not an image"], "invalid-image.txt", { type: "text/plain" }));
    fixtures.push(oversizedPngHeader());
    phaseSnapshots.push(snapshot("fixtures-ready", project));
    fixtureSummary.push(...fixtures.map(file => ({ name: file.name, bytes: file.size })));

    progress.max = fixtures.length;
    for (let index = 0; index < fixtures.length; index++) {
      const file = fixtures[index];
      status.textContent = `Importando serialmente ${index + 1}/${fixtures.length}: ${file.name}`;
      try {
        const asset = await fileToAsset(file, { source: "folder", folderId: "benchmark", path: file.name }, {
          onStage: sample => {
            const values = stageSamples.get(sample.stage) ?? [];
            values.push({ ...sample, ...heapSnapshot() });
            stageSamples.set(sample.stage, values);
          }
        });
        importedAssets.push(asset);
      } catch (error) {
        fixtureSummary.find(item => item.name === file.name).error = error.message;
      }
      progress.value = index + 1;
      if ((index + 1) % 4 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    const fixtureCount = fixtures.length;
    fixtures.length = 0;
    project.assets = importedAssets;
    phaseSnapshots.push(snapshot("assets-imported", project));

    for (const [index, asset] of importedAssets.entries()) {
      const before = cloneProject(project);
      const layer = project.layers.find(item => item.type === "assets");
      const width = Math.min(280, asset.width);
      const height = width * asset.height / asset.width;
      addObject(project, newObject("image", layer, {
        id: `benchmark-image-${index}`,
        assetId: asset.id,
        x: 100 + index % 8 * 30,
        y: 100 + Math.floor(index / 8) * 30,
        w: width,
        h: height
      }), layer.id);
      history.record(before, project);
    }
    phaseSnapshots.push(snapshot("inserted-with-history", project));
    const historyStats = history.getDiagnostics();

    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 640;
    const context = canvas.getContext("2d");
    const renderScenario = async (label, lighting) => {
      project.lighting.enabled = lighting;
      if (lighting && !project.objects.some(object => object.type === "light")) {
        const layer = project.layers.find(item => item.type === "lighting");
        project.objects.push(newObject("light", layer, {
          id: "benchmark-light", x: 380, y: 280, radius: 260, intensity: 0.8, color: "#ffd38b"
        }));
        for (let index = 0; index < 24; index++) {
          project.objects.push(newObject("wall", project.layers.find(item => item.type === "occlusion"), {
            id: `benchmark-wall-${index}`, x: index * 45, y: 560, w: 40, h: 1, thickness: 5,
            points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]
          }));
        }
      }
      const samples = [];
      for (let attempt = 0; attempt < 6; attempt++) {
        const renderStarted = performance.now();
        renderMap(context, project, project.assets, {
          camera: { x: 0, y: 0, zoom: 0.6 }, width: 960, height: 640,
          grid: false, includeLighting: lighting, editor: false
        });
        if (attempt === 0) {
          await new Promise(resolve => setTimeout(resolve, 100));
          continue;
        }
        samples.push(performance.now() - renderStarted);
      }
      rendererScenarios.push({
        label,
        samples: samples.length,
        medianMs: Number(percentile(samples, 0.5).toFixed(2)),
        p95Ms: Number(percentile(samples, 0.95).toFixed(2))
      });
      phaseSnapshots.push(snapshot(label, project));
    };
    await renderScenario("render-assets-only", false);
    await renderScenario("render-assets-lighting-blockers", true);
    await new Promise(resolve => setTimeout(resolve, 100));
    phaseSnapshots.push(snapshot("after-image-decodes", project));
    const rendererStats = getRendererDiagnostics();

    const exportBlob = await renderFullMap(project, project.assets, { includeGrid: false, includeLighting: false, tileSize: 128 });
    const exportedBitmap = await createImageBitmap(exportBlob);
    const exportDimensions = { width: exportedBitmap.width, height: exportedBitmap.height, bytes: exportBlob.size };
    exportedBitmap.close();
    phaseSnapshots.push(snapshot("png-export-complete", project));

    const storageProject = {
      ...project,
      id: crypto.randomUUID(),
      objects: project.objects.filter(object => object.type === "image").slice(0, 12),
      assets: importedAssets.slice(0, 12)
    };
    const database = await openDatabase();
    try {
      await saveProject(database, storageProject);
      phaseSnapshots.push(snapshot("indexeddb-saved", storageProject));
      const restored = await loadProject(database, storageProject.id);
      if (!restored || restored.assets.length !== storageProject.assets.length) throw new Error("Projeto de assets não foi restaurado integralmente do IndexedDB.");
      phaseSnapshots.push(snapshot("indexeddb-reopened", restored));
      restored.assets.length = 0;
      await deleteProject(database, storageProject.id);
      storageProject.assets.length = 0;
      storageProject.objects.length = 0;
    } finally {
      database.close();
    }

    const beforeRemove = cloneProject(project);
    project.objects = project.objects.filter(object => object.type !== "image");
    history.record(beforeRemove, project);
    phaseSnapshots.push(snapshot("map-images-removed-assets-retained", project));
    clearRendererCache();
    phaseSnapshots.push(snapshot("renderer-cache-cleared", project));

    project.assets = [];
    phaseSnapshots.push(snapshot("catalog-assets-removed-undo-still-available", project));
    history.clear();
    importedAssets.length = 0;
    clearRendererCache();
    project = createProject("Project switched");
    phaseSnapshots.push(snapshot("project-switched-history-cleared", project));

    const repeatCycle = [];
    for (let cycle = 1; cycle <= 3; cycle++) {
      const cycleAssets = [];
      for (let index = 0; index < 12; index++) {
        const asset = await fileToAsset(repeatedSmall, { source: "folder", folderId: `cycle-${cycle}`, path: `${index}.png` });
        cycleAssets.push(asset);
      }
      project.assets = cycleAssets;
      repeatCycle.push(snapshot(`repeat-import-${cycle}`, project));
      project.assets = [];
      clearRendererCache();
      history.clear();
      cycleAssets.length = 0;
      repeatCycle.push(snapshot(`repeat-cleanup-${cycle}`, project));
    }
    phaseSnapshots.push(...repeatCycle);

    const stageSummary = Object.fromEntries([...stageSamples].map(([stage, samples]) => {
      const heap = samples.map(sample => sample.usedJsHeapBytes).filter(Number.isFinite);
      return [stage, {
        samples: samples.length,
        heapUsedMedianBytes: heap.length ? percentile(heap, 0.5) : null,
        heapUsedP95Bytes: heap.length ? percentile(heap, 0.95) : null,
        maximumSourceBytes: Math.max(0, ...samples.map(sample => sample.sourceBytes)),
        maximumDecodedPixelEstimateBytes: Math.max(0, ...samples.map(sample => sample.estimatedDecodedPixelBytes)),
        maximumActiveCanvasEstimateBytes: Math.max(0, ...samples.map(sample => sample.temporaryCanvasBytes))
      }];
    }));
    const importedCount = fixtureSummary.filter(item => !item.error).length;
    const report = {
      environment: {
        userAgent: navigator.userAgent,
        deviceMemoryGiB: navigator.deviceMemory ?? null,
        viewport: { width: innerWidth, height: innerHeight },
        elapsedMs: Math.round(performance.now() - started),
        heapAvailable: Boolean(performance.memory)
      },
      fixtureCount,
      importedCount,
      failedFixtures: fixtureSummary.filter(item => item.error),
      fixtures: fixtureSummary,
      stageSummary,
      rendererScenarios,
      historyStats,
      rendererStats,
      exportDimensions,
      phaseSnapshots,
      limitations: [
        "Heap JS não representa memória total do processo, do decodificador, GPU ou canvases do navegador.",
        "Estimativa RGBA é largura × altura × 4; o navegador pode manter cópias adicionais ou tiled backing stores.",
        "A coleta de lixo não é forçada; snapshots após remoção não garantem liberação imediata.",
        "Fixtures sintéticas não substituem a pasta real que provocou o Out of Memory."
      ]
    };
    results.textContent = JSON.stringify(report, null, 2);
    status.textContent = `Concluído em ${report.environment.elapsedMs} ms · ${fixtureCount} fixtures · ${importedCount} assets válidos.`;
  } catch (error) {
    status.textContent = `Falha: ${error instanceof Error ? error.message : String(error)}`;
    results.textContent = `${status.textContent}\n${results.textContent}`;
  } finally {
    setRendererDiagnosticsEnabled(false);
    setAssetImportDiagnosticsEnabled(false);
    clearRendererCache();
    runButton.disabled = false;
  }
}

runButton.addEventListener("click", () => { void runBenchmark(); });
