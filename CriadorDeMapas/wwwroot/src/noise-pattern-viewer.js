import { createProject, newObject } from "./model.js";
import { renderMap } from "./renderer.js";
import { getNoisePatternDiagnostics, listNoisePatterns, loadNoisePattern, retryNoisePattern } from "./noise-patterns.js";

const byId = id => document.getElementById(id);
const catalog = byId("catalog");
const canvas = byId("preview");
const context = canvas.getContext("2d", { willReadFrequently: true });
const status = byId("status");
const metrics = byId("metrics");
let patterns = [];
let selected = null;
let sourceImage = null;
let lastRenderMs = 0;
const thumbnailObserver = typeof IntersectionObserver === "function"
  ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      thumbnailObserver.unobserve(entry.target);
      void drawThumbnail(entry.target);
    }
  }, { root: catalog })
  : null;

async function drawThumbnail(button) {
  const pattern = patterns.find(item => item.id === button.dataset.patternId);
  if (!pattern) return;
  const thumbnail = button.querySelector("canvas");
  const thumbnailContext = thumbnail.getContext("2d");
  if (!thumbnailContext) return;
  try {
    const image = await loadNoisePattern(pattern.id);
    thumbnailContext.drawImage(image, 0, 0, thumbnail.width, thumbnail.height);
  } catch (error) {
    const detail = button.querySelector("small");
    detail.textContent = `Arquivo inválido: ${error instanceof Error ? error.message : String(error)}`;
  }
}

function selectPattern(id) {
  const item = patterns.find(pattern => pattern.id === id);
  if (!item) return;
  selected = item;
  for (const button of catalog.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.patternId === id));
  }
  byId("pattern-scale").value = String(item.parameters.scale);
  byId("intensity").value = String(item.parameters.intensity);
  byId("rotation").value = String(item.parameters.rotation);
  byId("offset-x").value = String(item.parameters.offsetX ?? 0);
  byId("offset-y").value = String(item.parameters.offsetY ?? 0);
  const target = byId("target-tool");
  target.replaceChildren(...item.compatibleTools.map(tool => new Option(
    { terrain: "Terreno", road: "Estrada", river: "Rio" }[tool], tool
  )));
  target.disabled = item.compatibleTools.length === 0;
  byId("apply").disabled = item.compatibleTools.length === 0;
  void loadSelectedPattern();
}

async function loadSelectedPattern(retry = false) {
  if (!selected) return;
  status.textContent = `Validando e decodificando "${selected.name}"…`;
  try {
    sourceImage = retry ? await retryNoisePattern(selected.id) : await loadNoisePattern(selected.id);
    status.textContent = `${selected.name} · ${selected.width} × ${selected.height} · ${selected.format} · ${selected.channels} · ${selected.repeatable ? "repetível" : "máscara local"}.`;
    renderPreview();
  } catch (error) {
    sourceImage = null;
    status.textContent = `Falha no arquivo ${selected.path}: ${error instanceof Error ? error.message : String(error)}`;
    renderPreview();
  }
}

function inspectedTile() {
  if (!sourceImage) return null;
  const scratch = document.createElement("canvas");
  scratch.width = sourceImage.width;
  scratch.height = sourceImage.height;
  const scratchContext = scratch.getContext("2d", { willReadFrequently: true });
  if (!scratchContext) throw new Error("Não foi possível criar o buffer temporário de inspeção.");
  scratchContext.drawImage(sourceImage, 0, 0);
  const image = scratchContext.getImageData(0, 0, scratch.width, scratch.height);
  const channel = byId("channel").value;
  const contrast = Number(byId("contrast").value);
  for (let offset = 0; offset < image.data.length; offset += 4) {
    const red = image.data[offset];
    const green = image.data[offset + 1];
    const blue = image.data[offset + 2];
    if (channel === "gray") {
      const value = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      const adjusted = Math.max(0, Math.min(255, (value - 128) * contrast + 128));
      image.data[offset] = image.data[offset + 1] = image.data[offset + 2] = adjusted;
    } else if (["red", "green", "blue"].includes(channel)) {
      const component = image.data[offset + ({ red: 0, green: 1, blue: 2 })[channel]];
      const adjusted = Math.max(0, Math.min(255, (component - 128) * contrast + 128));
      image.data[offset] = channel === "red" ? adjusted : 0;
      image.data[offset + 1] = channel === "green" ? adjusted : 0;
      image.data[offset + 2] = channel === "blue" ? adjusted : 0;
      image.data[offset + 3] = 255;
    } else if (channel === "alpha") {
      const alpha = image.data[offset + 3];
      image.data[offset] = image.data[offset + 1] = image.data[offset + 2] = alpha;
      image.data[offset + 3] = 255;
    } else {
      image.data[offset] = Math.max(0, Math.min(255, (red - 128) * contrast + 128));
      image.data[offset + 1] = Math.max(0, Math.min(255, (green - 128) * contrast + 128));
      image.data[offset + 2] = Math.max(0, Math.min(255, (blue - 128) * contrast + 128));
    }
  }
  scratchContext.putImageData(image, 0, 0);
  return scratch;
}

function renderPatternSample() {
  const project = createProject("Noise pattern inspection");
  project.width = 512;
  project.height = 340;
  project.background = { color: "#b8aa8c", texture: null };
  project.grid.visible = false;
  const terrainLayer = project.layers.find(layer => layer.type === "background");
  const drawingLayer = project.layers.find(layer => layer.type === "drawing");
  project.objects.push(newObject("terrain", terrainLayer, {
    id: "noise-terrain-preview", x: 15, y: 16, w: 480, h: 1, rotation: 0,
    points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }], opacity: 1, brushSize: 42, strokeWidth: 42,
    brushPreset: "hard-round", brushMode: "soft", texture: "grass", seed: 782, softness: 0,
    noisePatternId: selected.id, noisePatternScale: Number(byId("pattern-scale").value),
    noisePatternRotation: Number(byId("rotation").value),
    noisePatternOffsetX: Number(byId("offset-x").value), noisePatternOffsetY: Number(byId("offset-y").value),
    noiseIntensity: Number(byId("intensity").value)
  }));
  project.objects.push(newObject("path", drawingLayer, {
    id: "noise-road-preview", x: 15, y: 96, w: 480, h: 65, rotation: 0,
    points: [{ x: 0, y: 0.5 }, { x: 0.4, y: 0.15 }, { x: 0.7, y: 0.82 }, { x: 1, y: 0.45 }],
    opacity: 1, pathKind: "road", pathWidth: 26, edgeStyle: "blended", texture: "dirt",
    color: "#9b7650", seed: 782, noisePatternId: selected.id,
    noisePatternScale: Number(byId("pattern-scale").value),
    noisePatternRotation: Number(byId("rotation").value),
    noisePatternOffsetX: Number(byId("offset-x").value), noisePatternOffsetY: Number(byId("offset-y").value),
    noiseIntensity: Number(byId("intensity").value)
  }));
  project.objects.push(newObject("path", drawingLayer, {
    id: "noise-river-preview", x: 15, y: 205, w: 480, h: 80, rotation: 0,
    points: [{ x: 0, y: 0.55 }, { x: 0.4, y: 0.9 }, { x: 0.7, y: 0.1 }, { x: 1, y: 0.45 }],
    opacity: 1, pathKind: "river", pathWidth: 30, edgeStyle: "worn", texture: "stone",
    color: "#579bb0", seed: 782, noisePatternId: selected.id,
    noisePatternScale: Number(byId("pattern-scale").value),
    noisePatternRotation: Number(byId("rotation").value),
    noisePatternOffsetX: Number(byId("offset-x").value), noisePatternOffsetY: Number(byId("offset-y").value),
    noiseIntensity: Number(byId("intensity").value)
  }));
  renderMap(context, project, [], {
    camera: { x: 0, y: 0, zoom: 1 }, width: canvas.width, height: canvas.height,
    grid: false, includeLighting: false, editor: false
  });
}

function renderPreview() {
  const started = performance.now();
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!sourceImage || !selected) {
    context.fillStyle = "#202833";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#d9e0e7";
    context.fillText("Selecione um pattern local válido.", 20, 28);
    metrics.textContent = "";
    return;
  }
  if (byId("view-mode").value === "terrain") {
    byId("channel").disabled = true;
    byId("contrast").disabled = true;
    renderPatternSample();
  } else {
    byId("channel").disabled = false;
    byId("contrast").disabled = false;
    const image = inspectedTile();
    const zoom = Number(byId("zoom").value);
    const width = image.width * zoom;
    const height = image.height * zoom;
    if (byId("view-mode").value === "repeat") {
      const pattern = context.createPattern(image, "repeat");
      if (pattern && typeof DOMMatrix !== "undefined") pattern.setTransform(new DOMMatrix().scale(zoom));
      context.fillStyle = pattern ?? "#777";
      context.fillRect(0, 0, canvas.width, canvas.height);
    } else {
      context.imageSmoothingEnabled = false;
      context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    }
    image.width = 1;
    image.height = 1;
  }
  lastRenderMs = performance.now() - started;
  const diagnostics = getNoisePatternDiagnostics();
  const pixels = sourceImage.width * sourceImage.height;
  const edgeDelta = (() => {
    const edgeCanvas = document.createElement("canvas");
    edgeCanvas.width = sourceImage.width;
    edgeCanvas.height = sourceImage.height;
    const edgeContext = edgeCanvas.getContext("2d", { willReadFrequently: true });
    if (!edgeContext) return null;
    edgeContext.drawImage(sourceImage, 0, 0);
    const data = edgeContext.getImageData(0, 0, edgeCanvas.width, edgeCanvas.height).data;
    let horizontal = 0;
    let vertical = 0;
    for (let y = 0; y < edgeCanvas.height; y++) {
      const left = (y * edgeCanvas.width) * 4;
      const right = (y * edgeCanvas.width + edgeCanvas.width - 1) * 4;
      horizontal += Math.abs(data[left] - data[right]) + Math.abs(data[left + 1] - data[right + 1]) +
        Math.abs(data[left + 2] - data[right + 2]);
    }
    for (let x = 0; x < edgeCanvas.width; x++) {
      const top = x * 4;
      const bottom = ((edgeCanvas.height - 1) * edgeCanvas.width + x) * 4;
      vertical += Math.abs(data[top] - data[bottom]) + Math.abs(data[top + 1] - data[bottom + 1]) +
        Math.abs(data[top + 2] - data[bottom + 2]);
    }
    return {
      horizontal: (horizontal / (edgeCanvas.height * 3)).toFixed(1),
      vertical: (vertical / (edgeCanvas.width * 3)).toFixed(1)
    };
  })();
  metrics.textContent = `Render local: ${lastRenderMs.toFixed(2)} ms\n` +
    `Pixels-fonte: ${pixels.toLocaleString("pt-BR")} · estimativa RGBA: ${(pixels * 4 / 1024 / 1024).toFixed(2)} MiB\n` +
    `Cache decodificado da biblioteca: ${(diagnostics.estimatedDecodedBytes / 1024 / 1024).toFixed(2)} / ${(diagnostics.maximumDecodedBytes / 1024 / 1024).toFixed(0)} MiB\n` +
    `Diferença média nas bordas: esquerda/direita ${edgeDelta.horizontal}, topo/base ${edgeDelta.vertical} níveis RGB (diagnóstico, não prova ausência de costura em todas as repetições).`;
}

async function initialize() {
  try {
    patterns = await listNoisePatterns();
    for (const pattern of patterns) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.patternId = pattern.id;
      button.setAttribute("aria-pressed", "false");
      const thumbnail = document.createElement("canvas");
      thumbnail.width = 96;
      thumbnail.height = 72;
      const title = document.createElement("strong");
      title.textContent = pattern.name;
      const detail = document.createElement("small");
      detail.textContent = `${pattern.description} · ${pattern.width}×${pattern.height} · ${pattern.repeatable ? "repetível" : "local"}`;
      const info = document.createElement("span");
      info.append(title, detail);
      button.append(thumbnail, info);
      button.addEventListener("click", () => selectPattern(pattern.id));
      catalog.append(button);
      if (thumbnailObserver) thumbnailObserver.observe(button);
      else void drawThumbnail(button);
    }
    if (patterns.length) selectPattern(patterns[0].id);
  } catch (error) {
    status.textContent = `Erro no catálogo: ${error instanceof Error ? error.message : String(error)}`;
    renderPreview();
  }
}

for (const id of ["view-mode", "channel", "zoom", "contrast", "pattern-scale", "intensity", "rotation", "offset-x", "offset-y"]) {
  byId(id).addEventListener("input", renderPreview);
  byId(id).addEventListener("change", renderPreview);
}
byId("reload").addEventListener("click", () => { if (selected) void loadSelectedPattern(true); });
byId("apply").addEventListener("click", () => {
  if (!selected) return;
  const tool = byId("target-tool").value;
  if (!selected.compatibleTools.includes(tool)) {
    status.textContent = `O pattern "${selected.name}" não é compatível com a ferramenta escolhida.`;
    return;
  }
  const message = {
    type: "atlas-noise-pattern-selected",
    patternId: selected.id,
    tool,
    parameters: {
      scale: Number(byId("pattern-scale").value),
      intensity: Number(byId("intensity").value),
      rotation: Number(byId("rotation").value),
      offsetX: Number(byId("offset-x").value),
      offsetY: Number(byId("offset-y").value)
    }
  };
  if (window.opener && !window.opener.closed) {
    window.opener.postMessage(message, location.origin);
    status.textContent = `Enviado ao editor para ${tool}. As imagens continuarão locais e offline.`;
    return;
  }
  localStorage.setItem("atlas-noise-selection", JSON.stringify(message));
  location.href = "/";
});

initialize();
