import { renderFullMap, renderMap } from "./renderer.js";
import { assertRendererBackend, normalizeRenderOptions } from "./renderer-interface.js";

export function createCanvas2DRenderer(canvas, context) {
  if (!canvas || !context) throw new Error("O backend Canvas 2D precisa de canvas e contexto válidos.");
  return assertRendererBackend({
    id: "canvas-2d",
    capabilities: Object.freeze({ fullScene: true, viewportExport: true }),
    resize({ width, height, pixelRatio }) {
      const nextWidth = Math.max(1, Math.round(width * pixelRatio));
      const nextHeight = Math.max(1, Math.round(height * pixelRatio));
      const changed = canvas.width !== nextWidth || canvas.height !== nextHeight;
      if (changed) {
        canvas.width = nextWidth;
        canvas.height = nextHeight;
      }
      return changed;
    },
    renderViewport({ project, assets, options }) {
      renderMap(context, project, assets, normalizeRenderOptions(project, options));
    },
    exportMap({ project, assets, options }) {
      return renderFullMap(project, assets, options);
    },
    destroy() {}
  });
}
