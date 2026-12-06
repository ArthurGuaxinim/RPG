import { createProject } from "./model.js";
import { BRUSH_PRESETS } from "./brush-presets.js";
import { drawTerrainStrokeToContext } from "./renderer.js";
import { listNoisePatterns, loadNoisePattern } from "./noise-patterns.js";

const sampleRoot = document.querySelector("#samples");
const metrics = document.querySelector("#metrics");
const status = document.querySelector("#status");
const patternSelect = document.querySelector("#noise-pattern");
let patterns = [];
let renderVersion = 0;
const trajectories = [
  [{ x: 12, y: 38 }, { x: 298, y: 38 }],
  [{ x: 12, y: 103 }, { x: 76, y: 74 }, { x: 150, y: 128 }, { x: 220, y: 74 }, { x: 298, y: 103 }],
  [{ x: 18, y: 168 }, { x: 49, y: 153 }, { x: 76, y: 160 }],
  [{ x: 82, y: 192 }, { x: 140, y: 162 }, { x: 208, y: 192 }, { x: 282, y: 163 }]
];
const project = createProject("Brush comparison");
const layer = project.layers.find(item => item.type === "background");

for (const preset of BRUSH_PRESETS) {
  const article = document.createElement("article");
  const title = document.createElement("h2");
  title.textContent = preset.name;
  const description = document.createElement("p");
  description.textContent = preset.description;
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 220;
  article.append(title, description, canvas);
  sampleRoot.append(article);
  preset.canvas = canvas;
}

function stroke(points, preset, settings, index) {
  const id = `brush-preview-${preset.id}-${index}`;
  return {
    id, type: "terrain", layerId: layer.id, x: 0, y: 0, w: 320, h: 220, rotation: 0,
    opacity: index === 3 ? settings.opacity * 0.65 : settings.opacity,
    points: points.map(point => ({ x: point.x / 320, y: point.y / 220 })),
    color: index === 3 ? "#536c8e" : "#796140",
    brushSize: index === 2 ? settings.size * 0.6 : settings.size,
    brushPreset: preset.id,
    brushMode: preset.mode,
    softness: preset.softness,
    roughness: preset.roughness,
    texture: preset.texture,
    textureScale: 1,
    textureRotation: 0,
    seed: 20260417 + index,
    noisePatternId: settings.noisePatternId,
    noisePatternScale: 0.75,
    noisePatternRotation: 0,
    noiseIntensity: 0.28
  };
}

async function render() {
  const settings = {
    size: Number(document.querySelector("#size").value),
    opacity: Number(document.querySelector("#opacity").value),
    zoom: Number(document.querySelector("#zoom").value),
    noisePatternId: patternSelect.value || null
  };
  const version = ++renderVersion;
  status.textContent = "Preparando a comparação…";
  try {
    if (settings.noisePatternId) await loadNoisePattern(settings.noisePatternId);
  } catch (error) {
    status.textContent = `Falha ao carregar o pattern: ${error instanceof Error ? error.message : String(error)}`;
    return;
  }
  if (version !== renderVersion) return;
  const started = performance.now();
  for (const preset of BRUSH_PRESETS) {
    const canvas = preset.canvas;
    const ctx = canvas.getContext("2d");
    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#b7a98f";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(settings.zoom, settings.zoom);
    trajectories.forEach((points, index) =>
      drawTerrainStrokeToContext(ctx, stroke(points, preset, settings, index), project, [], layer));
    ctx.restore();
  }
  const elapsed = performance.now() - started;
  const estimatedCanvasBytes = BRUSH_PRESETS.length * 320 * 220 * 4;
  metrics.textContent = `Render de ${BRUSH_PRESETS.length} amostras: ${elapsed.toFixed(2)} ms. Estimativa dos buffers dos canvases: ${(estimatedCanvasBytes / 1024 / 1024).toFixed(2)} MiB (não inclui memória do processo, texturas ou overhead do navegador).`;
  status.textContent = settings.noisePatternId
    ? `Galeria usa o renderer de produção com "${patterns.find(pattern => pattern.id === settings.noisePatternId)?.name}".`
    : "Galeria usa o renderer de produção sem noise pattern.";
}

document.querySelectorAll(".controls input").forEach(input => input.addEventListener("input", () => { void render(); }));
patternSelect.addEventListener("change", () => { void render(); });
listNoisePatterns().then(available => {
  patterns = available.filter(pattern => pattern.compatibleTools.includes("terrain"));
  for (const pattern of patterns) patternSelect.add(new Option(pattern.name, pattern.id));
  void render();
}).catch(error => {
  status.textContent = `Biblioteca offline indisponível: ${error instanceof Error ? error.message : String(error)}`;
  void render();
});
