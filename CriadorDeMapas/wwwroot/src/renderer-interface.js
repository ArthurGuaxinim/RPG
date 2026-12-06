/**
 * @typedef {{ x: number, y: number, zoom: number }} RendererCamera
 * @typedef {Object} RendererOptions
 * @property {RendererCamera} camera
 * @property {number} width
 * @property {number} height
 * @property {boolean} grid
 * @property {string[]} selectedIds
 * @property {Object|null} preview
 * @property {Object|null} marquee
 * @property {boolean} includeLighting
 * @property {boolean} editor
 * @property {Object|null} brushCursor
 * @typedef {{ project: Object, assets: Object[], options: RendererOptions }} RendererFrame
 * @typedef {Object} RendererBackend
 * @property {string} id
 * @property {Object} capabilities
 * @property {(size: {width: number, height: number, pixelRatio: number}) => boolean} resize
 * @property {(frame: RendererFrame) => void} renderViewport
 * @property {(request: {project: Object, assets: Object[], options?: Object}) => Promise<Blob>} exportMap
 * @property {() => void|Promise<void>} destroy
 */

export function normalizeRenderOptions(project, options = {}) {
  const width = options.width;
  const height = options.height;
  const camera = options.camera ?? { x: 0, y: 0, zoom: 1 };
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new Error("A viewport do renderizador precisa ter dimensões positivas e finitas.");
  }
  if (![camera.x, camera.y, camera.zoom].every(Number.isFinite) || camera.zoom <= 0) {
    throw new Error("A câmera do renderizador contém coordenadas ou zoom inválidos.");
  }
  return {
    ...options,
    camera: { x: camera.x, y: camera.y, zoom: camera.zoom },
    width,
    height,
    grid: options.grid ?? true,
    selectedIds: Array.isArray(options.selectedIds) ? [...options.selectedIds] : [],
    preview: options.preview ?? null,
    marquee: options.marquee ?? null,
    includeLighting: options.includeLighting ?? Boolean(project.lighting?.enabled),
    editor: options.editor ?? true,
    brushCursor: options.brushCursor ?? null
  };
}

export function assertRendererBackend(renderer) {
  const requiredMethods = ["resize", "renderViewport", "exportMap", "destroy"];
  if (!renderer || typeof renderer.id !== "string" ||
      requiredMethods.some(method => typeof renderer[method] !== "function")) {
    throw new Error("O backend não implementa o contrato de renderização do Atlas.");
  }
  return renderer;
}
