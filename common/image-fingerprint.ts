/**
 * Recognizes the same picture in differently stored copies (pure, no DOM or Node imports).
 *
 * A fingerprint is made of what a copy keeps when it is resized, stretched or compressed again: a
 * 256-bit perceptual hash of the brightness, built like Meta's PDQ (64×64 averages, the 16×16 lowest
 * frequencies of their cosine transform, each compared with the median), and the average colours of
 * 4×4 fields, since the hash alone cannot tell the recoloured variants of a background apart.
 * It is not bit-compatible with PDQ. Two copies rarely have equal fingerprints, only near ones:
 * compare them with `compareImageFingerprints`, never with `===`.
 *
 * A cropped, mirrored or rotated copy is another picture. Black bars around it are left out.
 */

/** Pixels as a canvas gives them: RGBA, one byte each. */
export interface ImagePixels {
  readonly data: ArrayLike<number>;
  readonly width: number;
  readonly height: number;
}

/**
 * same = certainly the same picture; similar = perhaps, somebody has to look at it (another
 * colouring, a heavily damaged copy, or too little on the picture to be sure); different = another one.
 */
export type ImageLikeness = "same" | "similar" | "different";

export interface ImageComparison {
  readonly likeness: ImageLikeness;
  /** Differing bits of the 256 of the hash. */
  readonly distance: number;
  /** Average distance of the colours, on a scale of 0–255. */
  readonly colour: number;
}

const VERSION = "1";
const HASH_BYTES = 32;
const COLOUR_FIELDS = 4;
const COLOUR_VALUES = COLOUR_FIELDS * COLOUR_FIELDS * 2;
const COLOUR_STEP = 8;
const HASH_CHARS = Math.ceil((HASH_BYTES * 8) / 6);
const COLOUR_CHARS = Math.ceil((COLOUR_VALUES * 5) / 6);

const GRID = 64;
const FREQUENCIES = 16;
/** Weaker frequencies are the noise of the compression on an even surface: they set no bit. */
const NOISE = 6;
/** With fewer bits set the hash says too little: below the first the colours have to agree too, below the second it is never sure. */
const TELLING_BITS = 64;
const FEWEST_BITS = 24;

const SAME_BITS = 31;
const SIMILAR_BITS = 70;
const SAME_COLOUR = 10;

const BLACK = 12;
const BAR_STRETCHES = 32;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The share each pixel from `start` on has in the `count` equal fields of a length. */
function shares(start: number, length: number, count: number): { field: number; share: number }[][] {
  const size = length / count;
  return Array.from({ length }, (_, index) => {
    const parts: { field: number; share: number }[] = [];
    const last = Math.min(count - 1, Math.ceil((index + 1) / size) - 1);
    for (let field = Math.floor(index / size); field <= last; field++) {
      const share = (Math.min(index + 1, (field + 1) * size) - Math.max(index, field * size)) / size;
      if (share > 0) parts.push({ field, share });
    }
    return parts;
  });
}

/** Average brightness, blue and red difference (Y, Cb, Cr) of GRID×GRID fields; transparent parts count as black. */
function averages({ data, width }: ImagePixels, box: Box): [Float64Array, Float64Array, Float64Array] {
  const planes: [Float64Array, Float64Array, Float64Array] = [
    new Float64Array(GRID * GRID),
    new Float64Array(GRID * GRID),
    new Float64Array(GRID * GRID),
  ];
  const columns = shares(box.x, box.width, GRID);
  const rows = shares(box.y, box.height, GRID);
  const red = new Float64Array(GRID);
  const green = new Float64Array(GRID);
  const blue = new Float64Array(GRID);
  for (let y = 0; y < box.height; y++) {
    red.fill(0);
    green.fill(0);
    blue.fill(0);
    let at = ((box.y + y) * width + box.x) * 4;
    for (let x = 0; x < box.width; x++, at += 4) {
      const alpha = data[at + 3] / 255;
      for (const { field, share } of columns[x]) {
        const weight = share * alpha;
        red[field] += data[at] * weight;
        green[field] += data[at + 1] * weight;
        blue[field] += data[at + 2] * weight;
      }
    }
    for (const { field, share } of rows[y]) {
      for (let x = 0; x < GRID; x++) {
        const index = field * GRID + x;
        planes[0][index] += share * (0.299 * red[x] + 0.587 * green[x] + 0.114 * blue[x]);
        planes[1][index] += share * (-0.1687 * red[x] - 0.3313 * green[x] + 0.5 * blue[x]);
        planes[2][index] += share * (0.5 * red[x] - 0.4187 * green[x] - 0.0813 * blue[x]);
      }
    }
  }
  return planes;
}

const cosines = Array.from({ length: FREQUENCIES }, (_, frequency) =>
  Float64Array.from({ length: GRID }, (_, x) => Math.sqrt(2 / GRID) * Math.cos((Math.PI * (2 * x + 1) * (frequency + 1)) / (2 * GRID)))
);

function hashBits(brightness: Float64Array): boolean[] {
  const half = cosines.map((wave) =>
    Float64Array.from({ length: GRID }, (_, x) => wave.reduce((sum, value, y) => sum + value * brightness[y * GRID + x], 0))
  );
  const strengths = half.flatMap((row) => cosines.map((wave) => wave.reduce((sum, value, x) => sum + value * row[x], 0)));
  const sorted = [...strengths].sort((a, b) => a - b);
  const threshold = Math.max((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2, 0) + NOISE;
  return strengths.map((strength) => strength > threshold);
}

function colourLevels(planes: readonly Float64Array[]): number[] {
  const size = GRID / COLOUR_FIELDS;
  return planes.flatMap((plane) => {
    const sums = new Float64Array(COLOUR_FIELDS * COLOUR_FIELDS);
    plane.forEach((value, index) => {
      sums[Math.floor(index / GRID / size) * COLOUR_FIELDS + Math.floor((index % GRID) / size)] += value;
    });
    return Array.from(sums, (sum) => Math.max(-16, Math.min(15, Math.round(sum / (size * size) / COLOUR_STEP))));
  });
}

/** The picture between even black bars at two opposite sides or all around; null without such bars. */
function insideBlackBars({ data, width, height }: ImagePixels): Box | null {
  const brightness = (x: number, y: number) => {
    const at = (y * width + x) * 4;
    return (Math.max(data[at], data[at + 1], data[at + 2]) * data[at + 3]) / 255;
  };
  /** Whether a line is black everywhere: judged by stretches, as the compression leaves brighter specks near the picture. */
  const isBlack = (across: number, at: (position: number) => number) => {
    const stretch = Math.max(1, Math.ceil(across / BAR_STRETCHES));
    for (let start = 0; start < across; start += stretch) {
      const end = Math.min(across, start + stretch);
      let sum = 0;
      for (let position = start; position < end; position++) sum += at(position);
      if (sum / (end - start) > BLACK) return false;
    }
    return true;
  };
  const bars = (length: number, across: number, at: (line: number, position: number) => number) => {
    // Both bars are equally wide; one that seems wider goes on in a dark part of the picture
    let bar = 0;
    while (bar < length * 0.45 && isBlack(across, (position) => at(bar, position)) && isBlack(across, (position) => at(length - 1 - bar, position))) {
      bar++;
    }
    // A line more: the edge of the bar is blurred
    return bar >= length * 0.01 ? { start: bar + 1, length: length - 2 * bar - 2 } : { start: 0, length };
  };
  const vertical = bars(height, width, (line, position) => brightness(position, line));
  const horizontal = bars(width, height, (line, position) => brightness(line, position));
  if (vertical.length < 8 || horizontal.length < 8 || (vertical.length === height && horizontal.length === width)) return null;
  return { x: horizontal.start, y: vertical.start, width: horizontal.length, height: vertical.length };
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function encodeBits(bits: readonly boolean[]): string {
  let text = "";
  for (let at = 0; at < bits.length; at += 6) {
    let value = 0;
    for (let bit = 0; bit < 6; bit++) value = value * 2 + (bits[at + bit] ? 1 : 0);
    text += ALPHABET[value];
  }
  return text;
}

function decodeBits(text: string, count: number): boolean[] {
  return Array.from({ length: count }, (_, bit) => ((ALPHABET.indexOf(text[Math.floor(bit / 6)]) >> (5 - (bit % 6))) & 1) === 1);
}

function fingerprint(pixels: ImagePixels, box: Box): string {
  const [brightness, blueDifference, redDifference] = averages(pixels, box);
  const colours = colourLevels([blueDifference, redDifference]);
  const colourBits = colours.flatMap((level) => [16, 8, 4, 2, 1].map((bit) => ((level + 16) & bit) !== 0));
  return VERSION + encodeBits(hashBits(brightness)) + encodeBits(colourBits);
}

/**
 * The fingerprints of a picture. The first one identifies it, wherever a picture is referred to.
 * A picture with black bars has a second one, with the bars: they may belong to the picture.
 */
export function imageFingerprints(pixels: ImagePixels): string[] {
  const { width, height } = pixels;
  if (!(width > 0) || !(height > 0)) return [];
  const whole = fingerprint(pixels, { x: 0, y: 0, width, height });
  const inside = insideBlackBars(pixels);
  return inside ? [fingerprint(pixels, inside), whole] : [whole];
}

const FINGERPRINT = new RegExp(`^${VERSION}[A-Za-z0-9_-]{${HASH_CHARS + COLOUR_CHARS}}$`);

/** Whether the text is a fingerprint this version can compare. */
export function isImageFingerprint(value: unknown): value is string {
  return typeof value === "string" && FINGERPRINT.test(value);
}

export function compareImageFingerprints(a: string, b: string): ImageComparison {
  if (!isImageFingerprint(a) || !isImageFingerprint(b)) return { likeness: "different", distance: 256, colour: 255 };
  const hash = (text: string) => decodeBits(text.slice(1), HASH_BYTES * 8);
  const levels = (text: string) => {
    const bits = decodeBits(text.slice(1 + HASH_CHARS), COLOUR_VALUES * 5);
    return Array.from({ length: COLOUR_VALUES }, (_, index) =>
      bits.slice(index * 5, index * 5 + 5).reduce((value, bit) => value * 2 + Number(bit), 0)
    );
  };
  const [hashA, hashB] = [hash(a), hash(b)];
  const distance = hashA.filter((bit, index) => bit !== hashB[index]).length;
  const [levelsA, levelsB] = [levels(a), levels(b)];
  const squares = levelsA.reduce((sum, level, index) => sum + ((level - levelsB[index]) * COLOUR_STEP) ** 2, 0);
  const colour = Math.sqrt(squares / (COLOUR_VALUES / 2));
  const fewest = Math.min(hashA.filter(Boolean).length, hashB.filter(Boolean).length);
  const sameColour = colour <= SAME_COLOUR;
  let likeness: ImageLikeness = "different";
  // Of few bits fewer may differ
  if (sameColour && fewest >= FEWEST_BITS && distance <= Math.min(SAME_BITS, fewest / 2)) likeness = "same";
  // Pictures with few bits are near each other even when they have nothing in common
  else if (fewest >= TELLING_BITS ? distance <= SIMILAR_BITS : sameColour && distance <= SAME_BITS) likeness = "similar";
  return { likeness, distance, colour };
}

const LIKENESS_ORDER: readonly ImageLikeness[] = ["same", "similar", "different"];

/** The better one first: surer, then nearer, then nearer in colour. */
export function byImageLikeness(a: ImageComparison, b: ImageComparison): number {
  return LIKENESS_ORDER.indexOf(a.likeness) - LIKENESS_ORDER.indexOf(b.likeness) || a.distance - b.distance || a.colour - b.colour;
}

/** The pictures that are or may be the one referred to, the most likely first. */
export function findImages<T extends { readonly fingerprints?: readonly string[] }>(
  reference: string,
  images: readonly T[]
): { image: T; comparison: ImageComparison }[] {
  return images
    .flatMap((image) => {
      const [comparison] = (image.fingerprints ?? []).map((own) => compareImageFingerprints(reference, own)).sort(byImageLikeness);
      return comparison && comparison.likeness !== "different" ? [{ image, comparison }] : [];
    })
    .sort((a, b) => byImageLikeness(a.comparison, b.comparison));
}

/** A picture planned for a song or a message: only what it is recognized by is stored, never the picture. */
export type PlannedPicture = {
  /** Its fingerprint. */
  readonly reference: string;
  /** What the user knows the picture by, also where it is missing. */
  readonly name: string;
};
