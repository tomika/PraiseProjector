import assert from "node:assert/strict";
import { test } from "node:test";
import { imageFingerprints } from "../../../common/image-fingerprint";
import { decidePicture } from "../plannedPictures";

/** A picture of waves, its colour channels in the given order. */
function fingerprints(seed: number, channels = [0, 1, 2]): string[] {
  const width = 160;
  const height = 90;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let light = 0;
      for (let wave = 1; wave < 12; wave++) light += Math.sin((x * ((seed * wave * 7) % 11) + y * ((seed * wave * 5) % 13)) / 40 + seed * wave);
      const colour = [150 + light * 10, 90 + light * 10, 40 + light * 10];
      channels.forEach((channel, at) => (data[(y * width + x) * 4 + at] = colour[channel]));
    }
  }
  return imageFingerprints({ data, width, height });
}

test("a reference finds the picture, asks about an alike one and misses a strange one", () => {
  const sea = { id: "sea", fingerprints: fingerprints(3) };
  const recoloured = { id: "recoloured", fingerprints: fingerprints(3, [2, 1, 0]) };
  const other = { id: "other", fingerprints: fingerprints(8) };
  const unread = { id: "unread" };
  const [reference] = sea.fingerprints;
  assert.deepEqual(decidePicture(reference, [unread, other, recoloured, sea]), { status: "found", id: "sea" });
  assert.deepEqual(decidePicture(reference, [other, recoloured]), { status: "unsure", candidates: ["recoloured"] });
  assert.deepEqual(decidePicture(reference, [other, unread]), { status: "missing" });
});
