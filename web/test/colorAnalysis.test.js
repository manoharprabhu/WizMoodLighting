import test from 'node:test';
import assert from 'node:assert/strict';
import {
  colorDistance,
  extractScreenColor,
  lerpColor,
  rgbToHex,
} from '../lib/colorAnalysis.js';

function makeSolidFrame(width, height, red, green, blue, alpha = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = red;
    data[offset + 1] = green;
    data[offset + 2] = blue;
    data[offset + 3] = alpha;
  }
  return data;
}

test('dominant mode preserves exact bright color via bucket average instead of darkening', () => {
  const frame = makeSolidFrame(10, 10, 255, 255, 255);
  const result = extractScreenColor(frame, 10, 10, { mode: 'dominant', sampleStep: 1 });
  assert.equal(result.r, 255);
  assert.equal(result.g, 255);
  assert.equal(result.b, 255);
  assert.equal(result.hex, '#ffffff');
  assert.equal(result.matchedPixels, 100);
});

test('dominant mode ignores dark letterbox pixels and selects brightest dominant region', () => {
  const width = 10;
  const height = 10;
  const data = makeSolidFrame(width, height, 5, 5, 5);

  for (let row = 4; row < 6; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const idx = (row * width + col) * 4;
      data[idx] = 240;
      data[idx + 1] = 80;
      data[idx + 2] = 20;
      data[idx + 3] = 255;
    }
  }

  const result = extractScreenColor(data, width, height, {
    mode: 'dominant',
    sampleStep: 1,
    minBrightness: 0.1,
  });
  assert.equal(result.r, 240);
  assert.equal(result.g, 80);
  assert.equal(result.b, 20);
  assert.equal(result.matchedPixels, 20);
});

test('vibrant mode favors saturated color over larger neutral gray background', () => {
  const width = 10;
  const height = 10;
  const data = makeSolidFrame(width, height, 210, 210, 210);

  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const idx = (row * width + col) * 4;
      data[idx] = 20;
      data[idx + 1] = 160;
      data[idx + 2] = 255;
      data[idx + 3] = 255;
    }
  }

  const vibrant = extractScreenColor(data, width, height, { mode: 'vibrant', sampleStep: 1 });
  const dominant = extractScreenColor(data, width, height, { mode: 'dominant', sampleStep: 1 });

  assert.deepEqual({ r: vibrant.r, g: vibrant.g, b: vibrant.b }, { r: 20, g: 160, b: 255 });
  assert.deepEqual({ r: dominant.r, g: dominant.g, b: dominant.b }, { r: 210, g: 210, b: 210 });
});

test('average mode blends non-dark pixels accurately', () => {
  const width = 2;
  const height = 1;
  const data = new Uint8ClampedArray([
    200, 100, 0, 255,
    100, 200, 100, 255,
  ]);
  const result = extractScreenColor(data, width, height, { mode: 'average', sampleStep: 1 });
  assert.equal(result.r, 150);
  assert.equal(result.g, 150);
  assert.equal(result.b, 50);
});

test('all-dark frame returns fallback color', () => {
  const frame = makeSolidFrame(8, 8, 4, 4, 4);
  const result = extractScreenColor(frame, 8, 8, {
    mode: 'dominant',
    sampleStep: 1,
    minBrightness: 0.1,
    fallbackColor: { r: 255, g: 180, b: 90 },
  });
  assert.deepEqual({ r: result.r, g: result.g, b: result.b }, { r: 255, g: 180, b: 90 });
  assert.equal(result.matchedPixels, 0);
});

test('lerpColor, rgbToHex, and colorDistance behave accurately', () => {
  const midpoint = lerpColor({ r: 0, g: 100, b: 200 }, { r: 100, g: 200, b: 0 }, 0.5);
  assert.deepEqual(midpoint, { r: 50, g: 150, b: 100, hex: '#329664' });
  assert.equal(rgbToHex(15, 255, 0), '#0fff00');
  assert.equal(colorDistance({ r: 0, g: 0, b: 0 }, { r: 3, g: 4, b: 0 }), 5);
});
