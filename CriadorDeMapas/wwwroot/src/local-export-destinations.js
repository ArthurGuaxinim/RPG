import { createAtlasMapPackage } from "./atlas-map-package.js";

function pngFilename(name) {
  return `${name.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-|-$/g, "") || "mapa"}.png`;
}

export async function prepareLocalExport(destination, {
  pngBlob, project, resolutionScale, includeGrid, signal
}) {
  if (!(pngBlob instanceof Blob) || pngBlob.type !== "image/png") {
    throw new Error("O destino local recebeu uma imagem PNG inválida.");
  }
  if (destination === "png") {
    return { blob: pngBlob, filename: pngFilename(project.name), label: "PNG" };
  }
  if (destination === "package") {
    const { blob } = await createAtlasMapPackage(pngBlob, project, {
      resolutionScale, includeGrid, signal
    });
    return {
      blob,
      filename: `atlas-map-${project.width * resolutionScale}x${project.height * resolutionScale}.atlas-map.zip`,
      label: "Pacote Atlas"
    };
  }
  throw new Error(`Destino de exportação local não suportado: ${destination}`);
}
