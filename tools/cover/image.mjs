import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { PNG } from 'pngjs';

export const VIEWPORT = Object.freeze({ width: 1440, height: 900 });
export const DENSITY = 4;
const MAX_BYTES = 8 * 1024 * 1024;

// Logical bounds include both Explorer widths used by the pinned editor
const LOCK_REGIONS = [
  { name: 'Explorer', left: 160, right: 350, top: 189, bottom: 216 },
  { name: 'active tab', left: 310, right: 510, top: 48, bottom: 77 },
];
const MIN_GOLD_PIXELS = 6 * 5 * DENSITY ** 2;

function hasLockBody({ width, data }, region) {
  let gold = 0;
  for (let y = region.top * DENSITY; y < region.bottom * DENSITY; y++) {
    for (let x = region.left * DENSITY; x < region.right * DENSITY; x++) {
      const offset = (y * width + x) * 4;
      const red = data[offset];
      const green = data[offset + 1];
      const blue = data[offset + 2];
      // Both Apple and Linux color emoji paint a gold lock on the dark theme
      if (data[offset + 3] === 255 && red >= 105 && green >= 70 && red - blue > 30 && green - blue > 19) gold++;
    }
  }
  return gold >= MIN_GOLD_PIXELS;
}

export function validateCover(png) {
  assert.ok(png.length >= 24, 'Incomplete PNG header');
  assert.ok(png.length <= MAX_BYTES, 'Documentation cover exceeds the size limit');
  assert.equal(png.readUInt32BE(16), VIEWPORT.width * DENSITY, 'Unexpected cover width');
  assert.equal(png.readUInt32BE(20), VIEWPORT.height * DENSITY, 'Unexpected cover height');
  const image = PNG.sync.read(png);
  for (const region of LOCK_REGIONS) {
    assert.ok(hasLockBody(image, region), `Missing visible lock in the ${region.name}`);
  }
  return image.data;
}

export async function saveCover(output, png) {
  const pixels = validateCover(png);
  let existing;
  try {
    existing = await readFile(output);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (existing) {
    try {
      if (pixels.equals(validateCover(existing))) return false;
    } catch (error) {
      console.warn(`Replacing invalid cover: ${error.message}`);
    }
  }
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, png);
  return true;
}
