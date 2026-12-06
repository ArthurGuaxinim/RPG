import { addObject, createProject, newObject } from "./model.js";
import {
  clearRendererCache, getRendererDiagnostics, renderFullMap, renderMap, resetRendererDiagnostics,
  setRendererDiagnosticsEnabled
} from "./renderer.js";

const status = document.getElementById("status");
const results = document.getElementById("results");

function getMemorySnapshot() {
  const bytes = performance.memory?.usedJSHeapSize;
  return Number.isFinite(bytes) ? bytes : null;
}

function estimateExportWorkingSet(width, height, tileSize) {
  const bandHeight = Math.max(1, Math.min(128, Math.floor(16 * 1024 * 1024 / (width * 4))));
  return {
    bandHeight,
    retainedBandPixelsBytes: width * bandHeight * 4,
    largestTileCanvasBytes: (Math.min(width, tileSize) + 4) * (Math.min(bandHeight, height) + 4) * 4,
    scanlineBytes: width * 4 + 1
  };
}

async function runExportStress() {
  const button = document.getElementById("run-export");
  button.disabled = true;
  status.textContent = "Executando exportações PNG progressivas…";
  setRendererDiagnosticsEnabled(true);
  const sizes = [
    { name: "small", width: 1400, height: 1000 },
    { name: "medium", width: 2400, height: 1800 },
    { name: "wide-over-8192", width: 8200, height: 1200 },
    { name: "tall-over-8192", width: 256, height: 8200 }
  ];
  const originalAnimationFrame = window.requestAnimationFrame;
  window.requestAnimationFrame = callback => window.setTimeout(() => callback(performance.now()), 0);
  try {
    const report = {
      environment: {
        userAgent: navigator.userAgent,
        operatingSystem: navigator.platform,
        scheduler: "requestAnimationFrame cooperative yields use a timer in this harness so hidden test tabs make progress.",
        tileSize: 1024,
        cases: {}
      }
    };
    for (const size of sizes) {
      const project = createProject(`PNG stress ${size.name}`);
      project.width = size.width;
      project.height = size.height;
      project.background = { color: "#263544", texture: null };
      project.grid.visible = true;
      project.grid.size = 128;
      project.grid.opacity = .3;
      const drawing = project.layers.find(layer => layer.type === "drawing");
      addObject(project, newObject("line", drawing, {
        id: `png-boundary-${size.name}`,
        x: Math.min(1018, size.width - 30),
        y: Math.min(180, size.height - 15),
        w: Math.min(32, size.width - 30),
        h: 1,
        strokeWidth: 8,
        color: "#f0d3a8",
        points: [{ x: 0, y: .5 }, { x: 1, y: .5 }]
      }), drawing.id);
      clearRendererCache();
      resetRendererDiagnostics();
      const progress = [];
      const beforeHeap = getMemorySnapshot();
      const started = performance.now();
      const blob = await renderFullMap(project, [], {
        tileSize: 1024,
        includeGrid: true,
        includeLighting: false,
        camera: { x: 999, y: -250, zoom: 2.5 },
        onProgress: (completed, total) => progress.push([completed, total])
      });
      const elapsedMs = performance.now() - started;
      const image = await createImageBitmap(blob);
      const decodedDimensions = `${image.width}×${image.height}`;
      try {
        if (image.width !== size.width || image.height !== size.height) {
          throw new Error(`PNG ${size.name} retornou ${image.width}×${image.height}; esperado ${size.width}×${size.height}.`);
        }
        const sampleCanvas = document.createElement("canvas");
        sampleCanvas.width = 20;
        sampleCanvas.height = 20;
        const sampleContext = sampleCanvas.getContext("2d", { willReadFrequently: true });
        const sampleRegions = [[Math.min(1016, Math.max(0, size.width - 16)), Math.min(120, size.height - 16)]];
        if (size.width > 1024 && size.height > 184) sampleRegions.push([1016, 176]);
        const pixelComparisons = [];
        for (const [sampleX, sampleY] of sampleRegions) {
          sampleContext.drawImage(image, sampleX, sampleY, 16, 16, 2, 2, 16, 16);
          const exportedPixels = sampleContext.getImageData(2, 2, 16, 16).data;
          sampleContext.clearRect(0, 0, 20, 20);
          renderMap(sampleContext, project, [], {
            camera: { x: 2 - sampleX, y: 2 - sampleY, zoom: 1 },
            width: 20, height: 20, grid: true, selectedIds: [],
            includeLighting: false, editor: false
          });
          const referencePixels = sampleContext.getImageData(2, 2, 16, 16).data;
          let changedPixels = 0;
          let changedChannels = 0;
          let maximumChannelDelta = 0;
          let left = 16, top = 16, right = -1, bottom = -1;
          for (let index = 0; index < exportedPixels.length; index += 4) {
            let pixelChanged = false;
            for (let channel = 0; channel < 4; channel++) {
              const delta = Math.abs(exportedPixels[index + channel] - referencePixels[index + channel]);
              if (!delta) continue;
              pixelChanged = true;
              changedChannels++;
              maximumChannelDelta = Math.max(maximumChannelDelta, delta);
            }
            if (!pixelChanged) continue;
            const x = (index / 4) % 16;
            const y = Math.floor(index / 64);
            changedPixels++;
            left = Math.min(left, x);
            top = Math.min(top, y);
            right = Math.max(right, x);
            bottom = Math.max(bottom, y);
          }
          if (size.width > 1024 && sampleY === 176) {
            const lineContinuity = [6, 8, 10].every(x => exportedPixels[(4 * 16 + x) * 4] > 200);
            if (!lineContinuity) throw new Error(`PNG ${size.name} cortou o traço ao cruzar a fronteira do tile.`);
          }
          pixelComparisons.push({
            origin: [sampleX, sampleY],
            changedPixels,
            changedChannels,
            maximumChannelDelta,
            changedPixelBounds: right < left ? null : { left, top, right, bottom }
          });
        }
        report.environment.cases[size.name] = {
          dimensions: `${size.width}×${size.height}`,
          elapsedMs: Number(elapsedMs.toFixed(1)),
          blobBytes: blob.size,
          decodedDimensions,
          progressBands: progress.at(-1)?.[0] ?? 0,
          expectedBands: progress.at(-1)?.[1] ?? 0,
          workingSetEstimate: estimateExportWorkingSet(size.width, size.height, 1024),
          pixelComparisons
        };
      } finally {
        image.close();
      }
      const diagnostics = getRendererDiagnostics();
      Object.assign(report.environment.cases[size.name], {
        heapBeforeBytes: beforeHeap,
        heapAfterBytes: getMemorySnapshot(),
        rendererCacheAfterBytes: diagnostics.estimatedCacheBytes,
        viewportTilesAfterExport: diagnostics.cacheEntries.viewportTiles,
        viewportTilesRecomposed: diagnostics.counters.viewportTilesRecomposed ?? 0
      });
      status.textContent = `PNG ${size.name}: ${size.width} × ${size.height} concluído.`;
      results.textContent = JSON.stringify(report, null, 2);
    }
    window.AtlasPngStressBenchmark = report;
    status.textContent = "Estresse PNG concluído; relatório disponível em window.AtlasPngStressBenchmark.";
  } catch (error) {
    status.textContent = `Estresse PNG falhou: ${error instanceof Error ? error.message : String(error)}`;
    throw error;
  } finally {
    window.requestAnimationFrame = originalAnimationFrame;
    setRendererDiagnosticsEnabled(false);
    clearRendererCache();
    button.disabled = false;
  }
}

document.getElementById("run-export").addEventListener("click", () => void runExportStress());
