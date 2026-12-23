import assert from "node:assert/strict";
import { test } from "node:test";
import { compareImageFingerprints, findImages, imageFingerprints, isImageFingerprint, type ImagePixels } from "../image-fingerprint";

type Painter = (x: number, y: number) => readonly [number, number, number];

/** A picture painted from its relative coordinates, so that any size of it can be made. */
function paint(width: number, height: number, painter: Painter, noise = 0): ImagePixels {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 1;
  const speck = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed / 2147483647 - 0.5) * 2 * noise;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const colour = painter((x + 0.5) / width, (y + 0.5) / height);
      const at = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) data[at + channel] = colour[channel] + speck();
      data[at + 3] = 255;
    }
  }
  return { data, width, height };
}

/** A scene of coloured blobs. */
function scene(seed: number): Painter {
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  random();
  const blobs = Array.from({ length: 40 }, () => ({
    x: random(),
    y: random(),
    size: 0.03 + random() * 0.15,
    colour: [random() * 255, random() * 255, random() * 255],
  }));
  return (x, y) => {
    const colour: [number, number, number] = [90, 100, 110];
    for (const blob of blobs) {
      const across = x - blob.x;
      const down = y - blob.y;
      const squared = across * across + down * down;
      if (squared >= blob.size * blob.size) continue;
      const share = Math.min(1, 2 - (2 * Math.sqrt(squared)) / blob.size);
      for (let channel = 0; channel < 3; channel++) colour[channel] += (blob.colour[channel] - colour[channel]) * share;
    }
    return colour;
  };
}

/** The picture in the middle of a black one. */
function withBars(painter: Painter, width: number, height: number, inner: { width: number; height: number }): Painter {
  return (x, y) => {
    const across = ((x - 0.5) * width) / inner.width + 0.5;
    const down = ((y - 0.5) * height) / inner.height + 0.5;
    return across < 0 || across > 1 || down < 0 || down > 1 ? [0, 0, 0] : painter(across, down);
  };
}

const [original] = imageFingerprints(paint(600, 400, scene(1)));

test("a fingerprint is short text that can stand in a line of instructions", () => {
  assert.equal(original.length, 71);
  assert.match(original, /^1[A-Za-z0-9_-]+$/);
  assert.ok(isImageFingerprint(original));
  assert.ok(!isImageFingerprint(`2${original.slice(1)}`));
  assert.ok(!isImageFingerprint(original.slice(1)));
  assert.ok(!isImageFingerprint(undefined));
});

test("fingerprints stay as they are: they are stored in songs and messages", () => {
  const [stripes] = imageFingerprints(paint(128, 128, (x, y) => [x * 255, y * 255, (Math.sin(x * 20) * Math.cos(y * 14) + 1) * 127]));
  assert.equal(stripes, "1A4C8AAOg_AD8AAOArAACAAwAAgAEAAIAAAAAAAAAAAAtScqSi-D3Ne5aXzvtkKYQ2FCpbE");
});

test("resized, stretched and noisy copies are the same picture", () => {
  for (const [width, height, noise] of [
    [600, 400, 12],
    [900, 600, 0],
    [301, 199, 5],
    [640, 360, 5],
    [400, 300, 5],
    [90, 60, 0],
  ]) {
    const [copy] = imageFingerprints(paint(width, height, scene(1), noise));
    const { likeness, distance } = compareImageFingerprints(original, copy);
    assert.equal(likeness, "same", `${width}×${height}: ${distance}`);
  }
});

test("black bars are left out, at the sides as well as above and below", () => {
  for (const [width, height, inner] of [
    [800, 450, { width: 675, height: 450 }],
    [600, 600, { width: 600, height: 400 }],
  ] as const) {
    const prints = imageFingerprints(paint(width, height, withBars(scene(1), width, height, inner), 4));
    assert.equal(prints.length, 2);
    assert.equal(compareImageFingerprints(original, prints[0]).likeness, "same");
    assert.notEqual(compareImageFingerprints(original, prints[1]).likeness, "same");
  }
  assert.equal(imageFingerprints(paint(600, 400, scene(1))).length, 1);
});

test("other pictures are different", () => {
  for (let seed = 2; seed < 12; seed++) {
    const [other] = imageFingerprints(paint(300, 200, scene(seed)));
    assert.equal(compareImageFingerprints(original, other).likeness, "different", `scene ${seed}`);
  }
});

test("another colouring of the same picture is only similar", () => {
  const painter = scene(1);
  // The brightness kept, one tint over everything
  const [recoloured] = imageFingerprints(
    paint(600, 400, (x, y) => {
      const [red, green, blue] = painter(x, y);
      const brightness = 0.299 * red + 0.587 * green + 0.114 * blue;
      return [brightness + 40, brightness - 30, brightness + 50];
    })
  );
  const { likeness, distance, colour } = compareImageFingerprints(original, recoloured);
  assert.equal(likeness, "similar", `${distance} bits, colour ${colour}`);
});

test("an even surface or a plain gradient is never surely the same", () => {
  const surfaces = [0, 90, 255].map((value) => imageFingerprints(paint(80, 60, () => [value, value, value]))[0]);
  assert.equal(compareImageFingerprints(surfaces[1], surfaces[1]).likeness, "similar");
  assert.equal(compareImageFingerprints(surfaces[0], original).likeness, "different");
  const [blue] = imageFingerprints(paint(80, 60, () => [0, 60, 200]));
  assert.equal(compareImageFingerprints(blue, surfaces[1]).likeness, "different");
  const [gradient] = imageFingerprints(paint(80, 60, (_, y) => [y * 200, y * 200, y * 200]));
  assert.equal(compareImageFingerprints(gradient, gradient).likeness, "similar");
});

test("transparent parts count as black", () => {
  const { data, width, height } = paint(60, 60, () => [255, 255, 255]);
  const clear = Array.from(data, (value, index) => (index % 4 === 3 ? 0 : value));
  assert.deepEqual(imageFingerprints({ data: clear, width, height }), imageFingerprints(paint(60, 60, () => [0, 0, 0])));
});

test("pictures of a few pixels and empty ones do no harm", () => {
  assert.ok(isImageFingerprint(imageFingerprints(paint(1, 1, () => [10, 200, 30]))[0]));
  assert.ok(isImageFingerprint(imageFingerprints(paint(3, 200, scene(4)))[0]));
  assert.deepEqual(imageFingerprints({ data: [], width: 0, height: 0 }), []);
});

test("the most likely pictures come first, unknown ones are left out", () => {
  const print = (seed: number, noise = 0) => imageFingerprints(paint(300, 200, scene(seed), noise));
  const images = [
    { id: "other", fingerprints: print(2) },
    { id: "noisy", fingerprints: print(1, 40) },
    { id: "old" },
    { id: "exact", fingerprints: [original] },
  ];
  assert.deepEqual(
    findImages(original, images).map(({ image }) => image.id),
    ["exact", "noisy"]
  );
  assert.deepEqual(findImages("nonsense", images), []);
});
