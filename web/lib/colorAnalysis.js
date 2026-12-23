export function clampByte(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 0;
  }
  return Math.max(0, Math.min(255, Math.round(numeric)));
}

export function rgbToHex(red, green, blue) {
  const hexRed = clampByte(red).toString(16).padStart(2, '0');
  const hexGreen = clampByte(green).toString(16).padStart(2, '0');
  const hexBlue = clampByte(blue).toString(16).padStart(2, '0');
  return `#${hexRed}${hexGreen}${hexBlue}`;
}

export function rgbToHsl(red, green, blue) {
  const normRed = red / 255;
  const normGreen = green / 255;
  const normBlue = blue / 255;
  const maxChannel = Math.max(normRed, normGreen, normBlue);
  const minChannel = Math.min(normRed, normGreen, normBlue);
  const lightness = (maxChannel + minChannel) / 2;
  const delta = maxChannel - minChannel;

  if (delta === 0) {
    return { hue: 0, saturation: 0, lightness };
  }

  const saturation =
    lightness > 0.5
      ? delta / (2 - maxChannel - minChannel)
      : delta / (maxChannel + minChannel);

  let hue = 0;
  if (maxChannel === normRed) {
    hue = (normGreen - normBlue) / delta + (normGreen < normBlue ? 6 : 0);
  } else if (maxChannel === normGreen) {
    hue = (normBlue - normRed) / delta + 2;
  } else {
    hue = (normRed - normGreen) / delta + 4;
  }

  return { hue: hue / 6, saturation, lightness };
}

export function lerpColor(fromColor, toColor, factor) {
  const clampedFactor = Math.max(0, Math.min(1, Number(factor) || 0));
  const red = clampByte(fromColor.r + (toColor.r - fromColor.r) * clampedFactor);
  const green = clampByte(fromColor.g + (toColor.g - fromColor.g) * clampedFactor);
  const blue = clampByte(fromColor.b + (toColor.b - fromColor.b) * clampedFactor);
  return {
    r: red,
    g: green,
    b: blue,
    hex: rgbToHex(red, green, blue),
  };
}

export function colorDistance(colorA, colorB) {
  if (!colorA || !colorB) {
    return Infinity;
  }
  const diffRed = colorA.r - colorB.r;
  const diffGreen = colorA.g - colorB.g;
  const diffBlue = colorA.b - colorB.b;
  return Math.sqrt(diffRed * diffRed + diffGreen * diffGreen + diffBlue * diffBlue);
}

export function extractScreenColor(rgbaData, width, height, options = {}) {
  const mode = options.mode || 'dominant';
  const sampleStep = Math.max(1, Math.floor(Number(options.sampleStep) || 2));
  const minBrightness =
    options.minBrightness === undefined ? 0.1 : Math.max(0, Math.min(0.95, Number(options.minBrightness)));
  const fallback = options.fallbackColor || { r: 255, g: 255, b: 255 };

  if (!rgbaData || width <= 0 || height <= 0) {
    return {
      r: clampByte(fallback.r),
      g: clampByte(fallback.g),
      b: clampByte(fallback.b),
      hex: rgbToHex(fallback.r, fallback.g, fallback.b),
      sampledPixels: 0,
      matchedPixels: 0,
    };
  }

  let sampledPixels = 0;
  let matchedPixels = 0;

  if (mode === 'average') {
    let sumRed = 0;
    let sumGreen = 0;
    let sumBlue = 0;

    for (let row = 0; row < height; row += sampleStep) {
      const rowOffset = row * width * 4;
      for (let col = 0; col < width; col += sampleStep) {
        const idx = rowOffset + col * 4;
        const red = rgbaData[idx];
        const green = rgbaData[idx + 1];
        const blue = rgbaData[idx + 2];
        const alpha = rgbaData[idx + 3];
        if (alpha < 128) {
          continue;
        }

        sampledPixels += 1;
        const lightness = (Math.max(red, green, blue) + Math.min(red, green, blue)) / 510;
        if (lightness <= minBrightness) {
          continue;
        }

        matchedPixels += 1;
        sumRed += red;
        sumGreen += green;
        sumBlue += blue;
      }
    }

    if (matchedPixels === 0) {
      return {
        r: clampByte(fallback.r),
        g: clampByte(fallback.g),
        b: clampByte(fallback.b),
        hex: rgbToHex(fallback.r, fallback.g, fallback.b),
        sampledPixels,
        matchedPixels,
      };
    }

    const avgRed = clampByte(sumRed / matchedPixels);
    const avgGreen = clampByte(sumGreen / matchedPixels);
    const avgBlue = clampByte(sumBlue / matchedPixels);
    return finalizeNonBlack(avgRed, avgGreen, avgBlue, fallback, sampledPixels, matchedPixels);
  }

  const buckets = new Map();
  const preferVibrant = mode === 'vibrant';

  for (let row = 0; row < height; row += sampleStep) {
    const rowOffset = row * width * 4;
    for (let col = 0; col < width; col += sampleStep) {
      const idx = rowOffset + col * 4;
      const red = rgbaData[idx];
      const green = rgbaData[idx + 1];
      const blue = rgbaData[idx + 2];
      const alpha = rgbaData[idx + 3];
      if (alpha < 128) {
        continue;
      }

      sampledPixels += 1;
      const maxChannel = Math.max(red, green, blue);
      const minChannel = Math.min(red, green, blue);
      const lightness = (maxChannel + minChannel) / 510;
      if (lightness <= minBrightness) {
        continue;
      }

      matchedPixels += 1;
      let weight = 1;
      if (preferVibrant) {
        const delta = (maxChannel - minChannel) / 255;
        const saturation =
          delta === 0
            ? 0
            : lightness > 0.5
              ? delta / (2 - (maxChannel + minChannel) / 255)
              : delta / ((maxChannel + minChannel) / 255);
        const whitePenalty = lightness > 0.92 && saturation < 0.2 ? 0.35 : 1;
        weight = (0.15 + saturation * saturation * 3.0) * whitePenalty;
      }

      const key = ((red >> 5) << 10) | ((green >> 5) << 5) | (blue >> 5);
      const existing = buckets.get(key);
      if (existing) {
        existing.sumRed += red;
        existing.sumGreen += green;
        existing.sumBlue += blue;
        existing.count += 1;
        existing.score += weight;
      } else {
        buckets.set(key, {
          sumRed: red,
          sumGreen: green,
          sumBlue: blue,
          count: 1,
          score: weight,
        });
      }
    }
  }

  if (buckets.size === 0) {
    return {
      r: clampByte(fallback.r),
      g: clampByte(fallback.g),
      b: clampByte(fallback.b),
      hex: rgbToHex(fallback.r, fallback.g, fallback.b),
      sampledPixels,
      matchedPixels,
    };
  }

  let winningBucket = null;
  for (const bucket of buckets.values()) {
    if (!winningBucket || bucket.score > winningBucket.score) {
      winningBucket = bucket;
    }
  }

  const avgRed = clampByte(winningBucket.sumRed / winningBucket.count);
  const avgGreen = clampByte(winningBucket.sumGreen / winningBucket.count);
  const avgBlue = clampByte(winningBucket.sumBlue / winningBucket.count);
  return finalizeNonBlack(avgRed, avgGreen, avgBlue, fallback, sampledPixels, matchedPixels);
}

function finalizeNonBlack(red, green, blue, fallback, sampledPixels, matchedPixels) {
  if (red === 0 && green === 0 && blue === 0) {
    return {
      r: clampByte(fallback.r),
      g: clampByte(fallback.g),
      b: clampByte(fallback.b),
      hex: rgbToHex(fallback.r, fallback.g, fallback.b),
      sampledPixels,
      matchedPixels,
    };
  }

  return {
    r: red,
    g: green,
    b: blue,
    hex: rgbToHex(red, green, blue),
    sampledPixels,
    matchedPixels,
  };
}
