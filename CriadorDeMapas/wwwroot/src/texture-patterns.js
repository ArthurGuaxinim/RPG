const generatedPatternCache = new Map();
const maximumGeneratedBytes = 16 * 1024 * 1024;
const maximumGeneratedPixels = 2_000_000;
const maximumGeneratedSide = 8192;
let generatedBytes = 0;

function sourceDimensions(source) {
  return {
    width: Math.round(source.naturalWidth || source.videoWidth || source.width || 0),
    height: Math.round(source.naturalHeight || source.videoHeight || source.height || 0)
  };
}

function blendChannel(first, second, progress) {
  return first + (second - first) * progress;
}

function averagePixels(first, firstIndex, second, secondIndex) {
  const firstAlpha = first[firstIndex + 3] / 255;
  const secondAlpha = second[secondIndex + 3] / 255;
  const alpha = (firstAlpha + secondAlpha) / 2;
  const result = [0, 0, 0, alpha * 255];
  if (alpha > 0) {
    for (let channel = 0; channel < 3; channel++) {
      result[channel] = (first[firstIndex + channel] * firstAlpha +
        second[secondIndex + channel] * secondAlpha) / (firstAlpha + secondAlpha);
    }
  }
  return result;
}

function blendSeam(canvas, axis, seam, band) {
  const width = canvas.width;
  const height = canvas.height;
  const horizontal = axis === "x";
  const span = horizontal ? height : width;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const wrap = seam === 0;
  const start = wrap ? 0 : seam - band;
  const firstImage = horizontal
    ? context.getImageData(start, 0, wrap ? band : band * 2, height)
    : context.getImageData(0, start, width, wrap ? band : band * 2);
  const secondImage = wrap
    ? horizontal
      ? context.getImageData(width - band, 0, band, height)
      : context.getImageData(0, height - band, width, band)
    : firstImage;
  const firstPixels = firstImage.data;
  const secondPixels = secondImage.data;
  const getIndex = (pixelsWidth, position, offset) => horizontal
    ? (position * pixelsWidth + offset) * 4
    : (offset * pixelsWidth + position) * 4;
  const writePair = (firstIndex, secondIndex, progress) => {
    const midpoint = averagePixels(firstPixels, firstIndex, secondPixels, secondIndex);
    const firstAlpha = firstPixels[firstIndex + 3];
    const secondAlpha = secondPixels[secondIndex + 3];
    for (let channel = 0; channel < 3; channel++) {
      firstPixels[firstIndex + channel] = Math.round(blendChannel(midpoint[channel],
        firstPixels[firstIndex + channel], progress));
      secondPixels[secondIndex + channel] = Math.round(blendChannel(midpoint[channel],
        secondPixels[secondIndex + channel], progress));
    }
    firstPixels[firstIndex + 3] = firstAlpha;
    secondPixels[secondIndex + 3] = secondAlpha;
  };
  for (let position = 0; position < span; position++) {
    for (let offset = 0; offset < band; offset++) {
      const progress = band > 1 ? offset / (band - 1) : 0;
      const firstOffset = wrap ? offset : band - 1 - offset;
      const secondOffset = wrap ? band - 1 - offset : band + offset;
      writePair(getIndex(firstImage.width, position, firstOffset),
        getIndex(secondImage.width, position, secondOffset), progress);
    }
  }
  context.putImageData(firstImage, horizontal ? start : 0, horizontal ? 0 : start);
  if (wrap) context.putImageData(secondImage,
    horizontal ? width - band : 0, horizontal ? 0 : height - band);
}

function blendSeamPixels(image, axis, seam, band) {
  const { width, height, data } = image;
  const horizontal = axis === "x";
  const span = horizontal ? height : width;
  const wrap = seam === 0;
  for (let position = 0; position < span; position++) {
    for (let offset = 0; offset < band; offset++) {
      const progress = band > 1 ? offset / (band - 1) : 0;
      const firstX = horizontal ? (wrap ? offset : seam - 1 - offset) : position;
      const firstY = horizontal ? position : (wrap ? offset : seam - 1 - offset);
      const secondX = horizontal ? (wrap ? width - 1 - offset : seam + offset) : position;
      const secondY = horizontal ? position : (wrap ? height - 1 - offset : seam + offset);
      const firstIndex = (firstY * width + firstX) * 4;
      const secondIndex = (secondY * width + secondX) * 4;
      const midpoint = averagePixels(data, firstIndex, data, secondIndex);
      for (let channel = 0; channel < 3; channel++) {
        data[firstIndex + channel] = Math.round(blendChannel(midpoint[channel],
          data[firstIndex + channel], progress));
        data[secondIndex + channel] = Math.round(blendChannel(midpoint[channel],
          data[secondIndex + channel], progress));
      }
    }
  }
}

function seamlessOpaqueMirrorTexture(source, width, height, columns, rows) {
  const sourceContext = source.getContext("2d", { willReadFrequently: true });
  if (!sourceContext) return null;
  const sourceImage = sourceContext.getImageData(0, 0, width, height);
  const output = document.createElement("canvas");
  output.width = width * columns;
  output.height = height * rows;
  const context = output.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("O navegador não conseguiu preparar a textura repetível.");
  const image = context.createImageData(output.width, output.height);
  const pixels = image.data;
  for (let y = 0; y < output.height; y++) {
    const sourceY = y < height ? y : height - 1 - (y % height);
    for (let x = 0; x < output.width; x++) {
      const sourceX = x < width ? x : width - 1 - (x % width);
      const sourceIndex = (sourceY * width + sourceX) * 4;
      const outputIndex = (y * output.width + x) * 4;
      pixels[outputIndex] = sourceImage.data[sourceIndex];
      pixels[outputIndex + 1] = sourceImage.data[sourceIndex + 1];
      pixels[outputIndex + 2] = sourceImage.data[sourceIndex + 2];
      pixels[outputIndex + 3] = sourceImage.data[sourceIndex + 3];
    }
  }
  const band = Math.max(1, Math.min(24, Math.floor(Math.min(width, height) / 10)));
  const verticalSeams = columns > 1
    ? [0, ...Array.from({ length: columns - 1 }, (_, index) => (index + 1) * width)]
    : [0];
  const horizontalSeams = rows > 1
    ? [0, ...Array.from({ length: rows - 1 }, (_, index) => (index + 1) * height)]
    : [0];
  for (const seam of verticalSeams) blendSeamPixels(image, "x", seam, band);
  for (const seam of horizontalSeams) blendSeamPixels(image, "y", seam, band);
  context.putImageData(image, 0, 0);
  return output;
}

function seamlessMirrorTexture(source, width, height, columns, rows) {
  const canvas = document.createElement("canvas");
  canvas.width = width * columns;
  canvas.height = height * rows;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("O navegador não conseguiu preparar a textura repetível.");

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      context.save();
      const mirrorX = column % 2 === 1;
      const mirrorY = row % 2 === 1;
      context.setTransform(mirrorX ? -1 : 1, 0, 0, mirrorY ? -1 : 1,
        mirrorX ? (column + 1) * width : column * width,
        mirrorY ? (row + 1) * height : row * height);
      context.drawImage(source, 0, 0, width, height);
      context.restore();
    }
  }

  const originalTile = context.getImageData(0, 0, width, height);
  let hasTransparency = false;
  for (let index = 3; index < originalTile.data.length; index += 4) {
    if (originalTile.data[index] < 255) {
      hasTransparency = true;
      break;
    }
  }
  if (hasTransparency) {
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").putImageData(originalTile, 0, 0);
    columns = 1;
    rows = 1;
  }

  const band = Math.max(1, Math.min(24, Math.floor(Math.min(width, height) / 10)));
  const verticalSeams = columns > 1
    ? [0, ...Array.from({ length: columns - 1 }, (_, index) => (index + 1) * width)]
    : [0];
  const horizontalSeams = rows > 1
    ? [0, ...Array.from({ length: rows - 1 }, (_, index) => (index + 1) * height)]
    : [0];
  for (const seam of verticalSeams) blendSeam(canvas, "x", seam, band);
  for (const seam of horizontalSeams) blendSeam(canvas, "y", seam, band);
  return canvas;
}

function evictGeneratedPatterns(requiredBytes) {
  while (generatedBytes + requiredBytes > maximumGeneratedBytes && generatedPatternCache.size) {
    const [source, entry] = generatedPatternCache.entries().next().value;
    generatedPatternCache.delete(source);
    generatedBytes -= entry.bytes;
  }
}

export function prepareRepeatableTexture(source, { assumeOpaque = false } = {}) {
  const { width, height } = sourceDimensions(source);
  if (!width || !height || width * height > maximumGeneratedPixels) return source;
  const existing = generatedPatternCache.get(source);
  if (existing) {
    generatedPatternCache.delete(source);
    generatedPatternCache.set(source, existing);
    return existing.canvas;
  }

  let columns = 1;
  let rows = 1;
  if (width <= maximumGeneratedSide / 2 && height <= maximumGeneratedSide / 2 &&
      width * height <= 1_000_000) {
    columns = 2;
    rows = 2;
  } else if (width <= maximumGeneratedSide / 2) columns = 2;
  else if (height <= maximumGeneratedSide / 2) rows = 2;
  else return source;

  const bytes = width * columns * height * rows * 4;
  if (bytes > maximumGeneratedBytes) return source;
  const output = assumeOpaque && typeof source.getContext === "function" &&
      width <= 128 && height <= 128
    ? seamlessOpaqueMirrorTexture(source, width, height, columns, rows) ??
      seamlessMirrorTexture(source, width, height, columns, rows)
    : seamlessMirrorTexture(source, width, height, columns, rows);
  const outputBytes = output.width * output.height * 4;
  evictGeneratedPatterns(outputBytes);
  generatedPatternCache.set(source, { canvas: output, bytes: outputBytes });
  generatedBytes += outputBytes;
  return output;
}

export function releaseRepeatableTexture(source) {
  const entry = generatedPatternCache.get(source);
  if (!entry) return false;
  generatedPatternCache.delete(source);
  generatedBytes -= entry.bytes;
  return true;
}

export function clearRepeatableTextureCache() {
  generatedPatternCache.clear();
  generatedBytes = 0;
}

export function getRepeatableTextureDiagnostics() {
  return {
    entries: generatedPatternCache.size,
    estimatedBytes: generatedBytes,
    maximumBytes: maximumGeneratedBytes
  };
}
