import {
  Application, Container, Graphics, Rectangle, Sprite, Texture
} from "../vendor/pixi/pixi.js";
import { hexGridSegments, objectCorners, worldToScreen } from "./geometry.js";
import { sortLayers } from "./model.js";
import { assertRendererBackend, normalizeRenderOptions } from "./renderer-interface.js";
import { renderFullMap } from "./renderer.js";
import { prepareRepeatableTexture } from "./texture-patterns.js";

const supportedObjects = new Set(["image", "background", "draw", "line", "wall", "door", "window", "polygon"]);
const unsupportedObjects = new Set(["terrain", "text", "light", "lightRegion"]);

function colorNumber(color, fallback = 0xd6a772) {
  return /^#[0-9a-f]{6}$/i.test(color ?? "") ? Number.parseInt(color.slice(1), 16) : fallback;
}

function localPoints(object) {
  return object.points.map(point => ({
    x: point.x * object.w - object.w / 2,
    y: point.y * object.h - object.h / 2
  }));
}

function patternMatrix(texture, object) {
  const scale = Math.max(0.01, object.textureScale ?? 1);
  const angle = (object.textureRotation ?? 0) * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return {
    a: cosine * texture.source.width * scale,
    b: sine * texture.source.width * scale,
    c: -sine * texture.source.height * scale,
    d: cosine * texture.source.height * scale,
    tx: object.textureOffsetX ?? 0,
    ty: object.textureOffsetY ?? 0
  };
}

function drawPath(graphics, points, color, width, fill = false) {
  if (points.length < (fill ? 3 : 2)) return;
  graphics.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index++) {
    graphics.lineTo(points[index].x, points[index].y);
  }
  if (fill) graphics.closePath().fill({ color });
  graphics.stroke({ color, width: Math.max(0.1, width) });
}

function createObjectNode(object) {
  const container = new Container();
  if (object.type === "image") {
    const sprite = new Sprite(Texture.EMPTY);
    sprite.anchor.set(0.5);
    container.addChild(sprite);
    return {
      type: object.type, container, sprite, graphics: null, maskGraphics: null, materialSprite: null
    };
  }
  if (object.type === "polygon") {
    const graphics = new Graphics();
    container.addChild(graphics);
    return { type: object.type, container, sprite: null, graphics, materialTexture: null };
  }
  const graphics = new Graphics();
  container.addChild(graphics);
  return { type: object.type, container, sprite: null, graphics, materialTexture: null };
}

export async function createPixiRenderer({
  mount, interactionCanvas, onInvalidate = () => {}, onContextLost = () => {}, onContextRestored = () => {}
}) {
  if (!mount || !interactionCanvas) {
    throw new Error("O backend PixiJS precisa do contêiner do viewport e do canvas de interação.");
  }

  const startedAt = performance.now();
  const app = new Application();
  let destroyed = false;
  let initializationMs = 0;
  let viewportWidth = 1;
  let viewportHeight = 1;
  let resolution = Math.min(globalThis.devicePixelRatio || 1, 2);
  let renderedFrames = 0;
  let lastFrameMs = 0;
  let releasedTextureCount = 0;
  let lastAssetLoadMs = 0;
  let contextLost = false;
  let maxTextureSize = 0;
  let lastCamera = { x: 0, y: 0, zoom: 1 };
  let lastLayerOrder = [];
  const world = new Container();
  const background = new Graphics();
  const backgroundColor = new Graphics();
  const grid = new Graphics();
  const selection = new Graphics();
  const layersById = new Map();
  const objectsById = new Map();
  const texturesById = new Map();

  try {
    await app.init({
      width: viewportWidth,
      height: viewportHeight,
      resolution,
      autoDensity: true,
      autoStart: false,
      antialias: true,
      backgroundAlpha: 0,
      preference: "webgl",
      powerPreference: "high-performance"
    });
  } catch (error) {
    const message = `Não foi possível inicializar o backend PixiJS/WebGL: ${error instanceof Error ? error.message : String(error)}`;
    try {
      app.destroy({ removeView: true }, { children: true, texture: true, textureSource: true });
    } catch (cleanupError) {
      throw new Error(`${message}; a limpeza parcial também falhou: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`, { cause: error });
    }
    throw new Error(message, { cause: error });
  }
  const gl = app.renderer.context?.gl;
  const webGLVersion = app.renderer.context?.webGLVersion ?? 0;
  if (!gl || webGLVersion < 2) {
    app.destroy({ removeView: true }, { children: true, texture: true, textureSource: true });
    throw new Error("O backend PixiJS requer WebGL 2; Canvas 2D continua disponível como fallback.");
  }
  maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  initializationMs = performance.now() - startedAt;

  app.stop();
  app.ticker.stop();
  app.stage.addChild(world);
  app.stage.addChild(selection);
  app.canvas.setAttribute("aria-hidden", "true");
  app.canvas.dataset.renderer = "pixi";
  Object.assign(app.canvas.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    display: "block",
    pointerEvents: "none"
  });
  mount.insertBefore(app.canvas, interactionCanvas.nextSibling);

  function handleContextLost(event) {
    event.preventDefault();
    contextLost = true;
    onContextLost(new Error("O contexto WebGL foi perdido; Canvas 2D está ativo até a recuperação."));
  }

  function handleContextRestored() {
    contextLost = false;
    onContextRestored();
  }

  app.canvas.addEventListener("webglcontextlost", handleContextLost);
  app.canvas.addEventListener("webglcontextrestored", handleContextRestored);

  function releaseTexture(id) {
    const entry = texturesById.get(id);
    if (!entry) return;
    entry.image.onload = null;
    entry.image.onerror = null;
    if (entry.texture) entry.texture.destroy(true);
    if (entry.repeatableTexture) entry.repeatableTexture.destroy(true);
    entry.image.removeAttribute("src");
    texturesById.delete(id);
    releasedTextureCount++;
  }

  function textureFor(asset, repeatable = false) {
    let entry = texturesById.get(asset.id);
    if (entry?.dataUrl === asset.dataUrl) {
      if (entry.state === "failed") throw new Error(entry.error);
      if (entry.state !== "ready") return null;
      if (repeatable && !entry.repeatableTexture) {
        const source = prepareRepeatableTexture(entry.image);
        if (source.width > maxTextureSize || source.height > maxTextureSize) {
          entry.state = "failed";
          entry.error = `A textura ${asset.name ?? asset.id} excede o limite WebGL de ${maxTextureSize} pixels por lado; Canvas 2D será usado.`;
          throw new Error(entry.error);
        }
        entry.repeatableTexture = Texture.from(source);
      }
      if (!repeatable && !entry.texture) entry.texture = Texture.from(entry.image);
      return repeatable ? entry.repeatableTexture : entry.texture;
    }
    if (entry) releaseTexture(asset.id);
    const image = new Image();
    entry = { dataUrl: asset.dataUrl, image, texture: null, state: "loading", startedAt: performance.now() };
    texturesById.set(asset.id, entry);
    image.onload = () => {
      if (destroyed || texturesById.get(asset.id) !== entry) return;
      if (image.naturalWidth > maxTextureSize || image.naturalHeight > maxTextureSize) {
        entry.state = "failed";
        entry.error = `A textura ${asset.name ?? asset.id} excede o limite WebGL de ${maxTextureSize} pixels por lado; Canvas 2D será usado.`;
        onInvalidate();
        return;
      }
      entry.state = "ready";
      entry.loadMs = performance.now() - entry.startedAt;
      lastAssetLoadMs = entry.loadMs;
      onInvalidate();
    };
    image.onerror = () => {
      if (texturesById.get(asset.id) === entry) {
        entry.state = "failed";
        entry.error = `Não foi possível carregar a textura ${asset.name ?? asset.id} no backend WebGL.`;
        onInvalidate();
      }
    };
    image.src = asset.dataUrl;
    return null;
  }

  function updateObjectNode(object, layerContainer, assetsById) {
    if (!supportedObjects.has(object.type) || object.opacity <= 0) return;
    let node = objectsById.get(object.id);
    if (node && node.type !== object.type) {
      node.container.destroy({ children: true, texture: false, textureSource: false });
      objectsById.delete(object.id);
      node = null;
    }
    if (!node) {
      node = createObjectNode(object);
      objectsById.set(object.id, node);
    }
    const { container, graphics, sprite } = node;
    container.visible = true;
    container.alpha = object.opacity;
    container.position.set(object.x + object.w / 2, object.y + object.h / 2);
    container.rotation = object.rotation * Math.PI / 180;

    if (object.type === "image") {
      const asset = assetsById.get(object.assetId);
      const texture = asset ? textureFor(asset) : null;
      if (!texture) {
        container.visible = false;
      } else {
        sprite.texture = texture;
        sprite.width = object.w;
        sprite.height = object.h;
        sprite.scale.x = object.mirrorX ? -Math.abs(sprite.scale.x) : Math.abs(sprite.scale.x);
      }
    } else if (object.type === "polygon") {
      graphics.clear();
      const points = localPoints(object);
      const color = colorNumber(object.color);
      const materialAsset = object.fillAssetId ? assetsById.get(object.fillAssetId) : null;
      const materialTexture = materialAsset ? textureFor(materialAsset, true) : null;
      node.materialTexture = materialTexture;
      if (materialAsset) {
        if (materialTexture) {
          materialTexture.source.addressMode = "repeat";
          if (points.length >= 3) graphics.poly(points).fill({
            texture: materialTexture,
            textureSpace: "global",
            matrix: patternMatrix(materialTexture, object)
          });
        }
        if (object.outline && points.length >= 3) {
          graphics.poly(points).stroke({
            color: colorNumber(object.outlineColor ?? object.color),
            width: Math.max(0.1, object.strokeWidth ?? 3)
          });
        }
      } else {
        if (points.length >= 3) {
          graphics.poly(points).fill({ color });
          if (object.outline) graphics.poly(points).stroke({
            color: colorNumber(object.outlineColor ?? object.color),
            width: Math.max(0.1, object.strokeWidth ?? 3)
          });
        }
      }
    } else {
      graphics.clear();
      const points = localPoints(object);
      const color = colorNumber(object.color);
      if (object.type === "background") {
        graphics.rect(-object.w / 2, -object.h / 2, object.w, object.h)
          .fill({ color });
      } else {
        const width = object.type === "terrain" ? object.brushSize :
          object.type === "wall" || object.type === "door" || object.type === "window"
            ? object.thickness ?? 5 : object.strokeWidth ?? 4;
        drawPath(graphics, points, color, width);
      }
    }
    layerContainer.addChild(container);
  }

  function resize({ width, height, pixelRatio = resolution }) {
    if (destroyed) return false;
    const nextWidth = Math.max(1, Math.round(width));
    const nextHeight = Math.max(1, Math.round(height));
    const nextResolution = Math.max(1, Math.min(pixelRatio, 2));
    const changed = viewportWidth !== nextWidth || viewportHeight !== nextHeight || resolution !== nextResolution;
    if (!changed) return false;
    viewportWidth = nextWidth;
    viewportHeight = nextHeight;
    resolution = nextResolution;
    app.renderer.resolution = resolution;
    app.renderer.resize(viewportWidth, viewportHeight);
    app.canvas.style.width = "100%";
    app.canvas.style.height = "100%";
    return true;
  }

  function renderViewport({ project, assets, options }) {
    if (destroyed) throw new Error("O backend PixiJS já foi destruído.");
    if (contextLost) throw new Error("O contexto WebGL está perdido; o Canvas 2D permanece ativo.");
    const frameStarted = performance.now();
    const normalized = normalizeRenderOptions(project, options);
    const { camera } = normalized;
    lastCamera = { ...camera };
    world.position.set(camera.x, camera.y);
    world.scale.set(camera.zoom);

    const usedAssetIds = new Set(project.objects.flatMap(object => [
      object.type === "image" ? object.assetId : null,
      object.type === "polygon" ? object.fillAssetId : null
    ].filter(Boolean)));
    for (const id of texturesById.keys()) if (!usedAssetIds.has(id)) releaseTexture(id);
    const layerIds = new Set(project.layers.map(layer => layer.id));
    for (const [id, layer] of layersById) {
      if (layerIds.has(id)) continue;
      layer.destroy({ children: true, texture: false, textureSource: false });
      layersById.delete(id);
    }
    const objectIds = new Set(project.objects.map(object => object.id));
    for (const [id, node] of objectsById) {
      if (objectIds.has(id)) continue;
      node.container.destroy({ children: true, texture: false, textureSource: false });
      objectsById.delete(id);
    }

    const assetsById = new Map(assets.map(asset => [asset.id, asset]));
    world.removeChildren();
    background.clear().rect(0, 0, project.width, project.height)
      .fill({ color: 0x202720 });
    world.addChild(background);
    const sortedLayers = sortLayers(project);
    lastLayerOrder = sortedLayers.map(layer => layer.id);
    const liveLayerContainers = new Map();
    for (const layer of sortedLayers) {
      let layerContainer = layersById.get(layer.id);
      if (!layerContainer) {
        layerContainer = new Container();
        layersById.set(layer.id, layerContainer);
      }
      layerContainer.removeChildren();
      layerContainer.visible = layer.visible;
      layerContainer.alpha = layer.opacity;
      liveLayerContainers.set(layer.id, layerContainer);
      world.addChild(layerContainer);
    }

    const unsupportedTypes = new Set();
    for (const object of project.objects) {
      if (unsupportedObjects.has(object.type)) {
        unsupportedTypes.add(object.type);
        const obsoleteNode = objectsById.get(object.id);
        if (obsoleteNode) {
          obsoleteNode.container.destroy({ children: true, texture: false, textureSource: false });
          objectsById.delete(object.id);
        }
        continue;
      }
      const layerContainer = liveLayerContainers.get(object.layerId);
      if (layerContainer?.visible) updateObjectNode(object, layerContainer, assetsById);
    }

    const baseLayer = sortedLayers.find(layer => layer.type === "background" && layer.visible);
    if (baseLayer) {
      backgroundColor.clear().rect(0, 0, project.width, project.height)
        .fill({ color: colorNumber(project.background.color) });
      backgroundColor.alpha = baseLayer.opacity;
      const backgroundIndex = world.children.indexOf(liveLayerContainers.get(baseLayer.id));
      world.addChildAt(backgroundColor, Math.max(1, backgroundIndex));
      if (project.background.texture) unsupportedTypes.add("procedural-background-texture");
    }
    if (project.lighting.enabled || project.lighting.dayNight?.enabled ||
        project.objects.some(object => object.type === "lightRegion")) unsupportedTypes.add("lighting");
    if (project.objects.some(object => object.type === "polygon" && object.texture && !object.fillAssetId)) {
      unsupportedTypes.add("polygon-procedural-texture");
    }
    grid.clear();
    if (normalized.grid && project.grid.visible && project.grid.shape === "hex") {
      const worldLeft = Math.max(0, -camera.x / camera.zoom);
      const worldTop = Math.max(0, -camera.y / camera.zoom);
      const worldRight = Math.min(project.width, (normalized.width - camera.x) / camera.zoom);
      const worldBottom = Math.min(project.height, (normalized.height - camera.y) / camera.zoom);
      if (worldRight >= worldLeft && worldBottom >= worldTop) {
        grid.alpha = project.grid.opacity;
        for (const { a, b } of hexGridSegments(project.grid.size, {
          left: worldLeft, top: worldTop, right: worldRight, bottom: worldBottom
        })) {
          grid.moveTo(a.x, a.y).lineTo(b.x, b.y);
        }
        grid.stroke({ color: colorNumber(project.grid.color, 0xc4cbd0), width: 1 / camera.zoom });
      }
    } else if (normalized.grid && project.grid.visible && project.grid.shape === "square") {
      const worldLeft = Math.max(0, -camera.x / camera.zoom);
      const worldTop = Math.max(0, -camera.y / camera.zoom);
      const worldRight = Math.min(project.width, (normalized.width - camera.x) / camera.zoom);
      const worldBottom = Math.min(project.height, (normalized.height - camera.y) / camera.zoom);
      const spacing = project.grid.size;
      const color = colorNumber(project.grid.color, 0xc4cbd0);
      grid.alpha = project.grid.opacity;
      for (let x = Math.ceil(worldLeft / spacing) * spacing; x <= worldRight; x += spacing) {
        grid.moveTo(x, worldTop).lineTo(x, worldBottom);
      }
      for (let y = Math.ceil(worldTop / spacing) * spacing; y <= worldBottom; y += spacing) {
        grid.moveTo(worldLeft, y).lineTo(worldRight, y);
      }
      grid.stroke({ color, width: 1 / camera.zoom });
    }
    world.addChild(grid);

    selection.clear();
    if (normalized.editor && normalized.selectedIds.length) {
      const selected = new Set(normalized.selectedIds);
      for (const object of project.objects) {
        if (!selected.has(object.id)) continue;
        const corners = objectCorners(object).map(point => worldToScreen(point, camera));
        if (!corners.length) continue;
        selection.moveTo(corners[0].x, corners[0].y);
        for (let index = 1; index < corners.length; index++) {
          selection.lineTo(corners[index].x, corners[index].y);
        }
        selection.closePath().stroke({ color: 0xf5d6ad, width: 1 });
      }
    }

    app.renderer.render({ container: app.stage });
    renderedFrames++;
    lastFrameMs = performance.now() - frameStarted;
    app.canvas.dataset.renderedLayers = String(sortedLayers.filter(layer => layer.visible).length);
    app.canvas.dataset.renderedSprites = String([...objectsById.values()].filter(node => node.sprite?.visible).length);
    app.canvas.dataset.unsupportedFeatures = [...unsupportedTypes].sort().join(",");
  }

  return assertRendererBackend({
    id: "pixi-webgl-poc",
    capabilities: Object.freeze({
      fullScene: false,
      viewportExport: false,
      gridShapes: ["square", "hex"],
      supportedObjects: [...supportedObjects],
      unsupportedObjects: [...unsupportedObjects],
      supportedMaterials: ["polygon-imported-texture"],
      unsupportedMaterials: ["procedural-textures", "terrain", "path-textures", "wall-textures"],
      effects: ["lighting", "terrain-textures", "text", "advanced-editor-overlays"]
    }),
    resize,
    renderViewport,
    exportMap({ project, assets, options }) {
      return renderFullMap(project, assets, options);
    },
    getDiagnostics() {
      return {
        initialized: !destroyed,
        contextLost,
        webGLVersion,
        maxTextureSize,
        initializationMs: Number(initializationMs.toFixed(2)),
        frames: renderedFrames,
        lastFrameMs: Number(lastFrameMs.toFixed(3)),
        camera: { ...lastCamera },
        textures: [...texturesById.values()].filter(entry => entry.state === "ready").length,
        estimatedTextureBytes: [...texturesById.values()].reduce((sum, entry) => {
          const regularBytes = entry.texture ? entry.image.naturalWidth * entry.image.naturalHeight * 4 : 0;
          const repeatableBytes = entry.repeatableTexture
            ? entry.repeatableTexture.source.width * entry.repeatableTexture.source.height * 4 : 0;
          return sum + regularBytes + repeatableBytes;
        }, 0),
        lastAssetLoadMs: Number(lastAssetLoadMs.toFixed(2)),
        releasedTextures: releasedTextureCount,
        layers: layersById.size,
        layerOrder: [...lastLayerOrder],
        sprites: [...objectsById.entries()].filter(([, node]) => node.sprite?.visible).map(([id, node]) => ({
          id,
          x: Number(node.container.x.toFixed(3)),
          y: Number(node.container.y.toFixed(3)),
          rotation: Number(node.container.rotation.toFixed(5)),
          alpha: Number(node.container.alpha.toFixed(3)),
          width: Number(node.sprite.width.toFixed(3)),
          height: Number(node.sprite.height.toFixed(3)),
          mirrorX: node.sprite.scale.x < 0
        })),
        spriteCount: [...objectsById.values()].filter(node => node.sprite?.visible).length,
        polygonMaterialCount: [...objectsById.values()].filter(node => node.materialTexture).length,
        unsupportedFeatures: (app.canvas.dataset.unsupportedFeatures ?? "").split(",").filter(Boolean)
      };
    },
    extractCanvas() {
      if (destroyed) throw new Error("O backend PixiJS já foi destruído.");
      return app.renderer.extract.canvas({
        target: app.stage,
        frame: new Rectangle(0, 0, viewportWidth, viewportHeight)
      });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      app.canvas.removeEventListener("webglcontextlost", handleContextLost);
      app.canvas.removeEventListener("webglcontextrestored", handleContextRestored);
      for (const id of [...texturesById.keys()]) releaseTexture(id);
      layersById.clear();
      objectsById.clear();
      app.destroy({ removeView: true }, { children: true, texture: true, textureSource: true });
    }
  });
}
