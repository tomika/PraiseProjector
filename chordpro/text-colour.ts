import { readPersistedTextColourContrast } from "../common/text-colour-contrast";

export type TextColourTarget = "text" | "chorus" | "tab";

export interface TextColourDirective {
  target: TextColourTarget;
  argument: string;
}

export const textColourPalette = {
  red: "#e53935",
  orange: "#ee7600",
  yellow: "#e6b800",
  green: "#299447",
  cyan: "#159caa",
  blue: "#3578da",
  purple: "#9b53c9",
  pink: "#d84b89",
} as const;

export function parseTextColourDirective(line: string): TextColourDirective | undefined {
  const match = /^\s*\{\s*(text|chorus|tab)colou?r(?=\s|:|\})\s*:?\s*([^}]*)\}\s*$/i.exec(line);
  if (match) return { target: match[1].toLowerCase() as TextColourTarget, argument: match[2].trim().replace(/^(["'])(.*?)\1$/, "$2") };
}

/** The wire still carries a legacy-readable line at the same instruction index. */
const textColourInstructionVersion = "\tpp-text-colour/1";

export function parseTextColourInstruction(line: string): TextColourDirective | undefined {
  if (!line.endsWith(textColourInstructionVersion)) return;
  const directive = parseTextColourDirective(line.slice(0, -textColourInstructionVersion.length));
  if (directive?.target === "text") return directive;
}

export function formatTextColourInstruction(argument: string): string {
  return (argument ? `{textcolour:${argument}}` : "{textcolour}") + textColourInstructionVersion;
}

export class TextColourState {
  private readonly stacks: Record<TextColourTarget, string[]> = { text: [], chorus: [], tab: [] };

  apply(directive: TextColourDirective) {
    if (directive.argument && !parseColour(directive.argument)) return;
    const targets: TextColourTarget[] = directive.target === "text" ? ["text", "chorus"] : [directive.target];
    for (const target of targets) {
      if (directive.argument) this.stacks[target].push(directive.argument);
      else this.stacks[target].pop();
    }
  }

  colour(target: TextColourTarget): string | undefined {
    return this.stacks[target].at(-1);
  }
}

type Rgb = readonly [number, number, number];
const black: Rgb = [0, 0, 0];
const white: Rgb = [255, 255, 255];
let context: CanvasRenderingContext2D | null | undefined;

function canvasColour(value: string): string | undefined {
  if (typeof document === "undefined") return;
  context ??= document.createElement("canvas").getContext("2d");
  if (!context) return;
  context.fillStyle = "#010203";
  context.fillStyle = value;
  if (context.fillStyle !== "#010203") return context.fillStyle;
}

function parseHex(value: string): Rgb | undefined {
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(value)?.[1];
  if (!hex) return;
  const [r, g, b] = Array.from({ length: 3 }, (_, i) => Number.parseInt(hex.length === 3 ? hex[i].repeat(2) : hex.slice(i * 2, i * 2 + 2), 16));
  return [r, g, b];
}

function parseColour(value: string): Rgb | undefined {
  const hex = parseHex(value);
  if (hex) return hex;
  if (!/^[a-z]+$/i.test(value)) return;
  const known = (
    {
      black: "#000000",
      white: "#ffffff",
      red: "#ff0000",
      green: "#008000",
      blue: "#0000ff",
      yellow: "#ffff00",
      magenta: "#ff00ff",
      cyan: "#00ffff",
      gray: "#808080",
      grey: "#808080",
      orange: "#ffa500",
      purple: "#800080",
      pink: "#ffc0cb",
    } as Record<string, string>
  )[value.toLowerCase()];
  if (known) return parseHex(known);
  const resolved = canvasColour(value);
  if (resolved) return parseHex(resolved);
}

function rgbToHex(rgb: Rgb): string {
  return "#" + rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("");
}

export function textColourToHex(value: string): string | undefined {
  const rgb = parseColour(value);
  return rgb && rgbToHex(rgb);
}

function backgroundRgb(value: string, surface: Rgb): Rgb {
  const input = value.trim();
  const solid = parseColour(input);
  if (solid) return solid;
  if (/^(?:#[\da-f]{4}|#[\da-f]{8}|rgba?\([\d.,%/\s]+\))$/i.test(input)) {
    const colour = canvasColour(input) ?? input;
    const hex = parseHex(colour);
    if (hex) return hex;
    const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/i.exec(colour);
    if (rgb) {
      const alpha = Math.min(1, Number(rgb[4] ?? 1));
      const composite = (channel: number) => Number(rgb[channel + 1]) * alpha + surface[channel] * (1 - alpha);
      return [composite(0), composite(1), composite(2)];
    }
  }
  return surface;
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: Rgb, background: Rgb): number {
  const a = luminance(foreground) + 0.05;
  const b = luminance(background) + 0.05;
  return Math.max(a, b) / Math.min(a, b);
}

/** Whether black is easier to read on the colour than white. */
export function isLightColour(value: string): boolean {
  const rgb = parseColour(value);
  return !!rgb && contrast(rgb, black) > contrast(rgb, white);
}

type Lab = readonly [number, number, number];

const toLinear = (channel: number) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055) * 255;

/** sRGB → OKLab (Björn Ottosson's matrices). */
function oklab(rgb: Rgb): Lab {
  const [r, g, b] = rgb.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab → linear sRGB channels in 0–1 (may fall outside the gamut). */
function linearRgb([lightness, a, b]: Lab): [number, number, number] {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (channels: readonly number[]) => channels.every((value) => value >= -1e-6 && value <= 1 + 1e-6);

/**
 * The colour at OKLab lightness `lightness` with the hue of `lab`, keeping as
 * much of its chroma as sRGB can show there.
 */
function atLightness(lab: Lab, lightness: number): Rgb {
  const scaled = (k: number): Lab => [lightness, lab[1] * k, lab[2] * k];
  let k = 1;
  if (!inGamut(linearRgb(scaled(1)))) {
    let low = 0;
    let high = 1;
    for (let i = 0; i < 14; i++) {
      const mid = (low + high) / 2;
      if (inGamut(linearRgb(scaled(mid)))) low = mid;
      else high = mid;
    }
    k = low;
  }
  const [r, g, b] = linearRgb(scaled(k)).map((value) => Math.round(Math.min(255, Math.max(0, fromLinear(Math.min(1, Math.max(0, value)))))));
  return [r, g, b];
}

/**
 * The requested colour itself when it reaches `target` contrast against the
 * background, otherwise the same hue made lighter or darker (in OKLCH, so it
 * keeps its saturation instead of fading toward grey) by the smallest step that
 * reaches it. Where neither direction can reach it, the one that gets closest.
 * `target` defaults to the saved `textColourContrast`.
 */
export function readableTextColour(
  requested: string | undefined,
  background: string,
  dark = false,
  target = readPersistedTextColourContrast()
): string | undefined {
  const text = requested && parseColour(requested);
  if (!text) return;
  const bg = backgroundRgb(background, dark ? black : white);
  if (contrast(text, bg) >= target) return requested;
  const lab = oklab(text);
  const directions = [0, 1].map((end) => {
    const extreme = atLightness(lab, end);
    const best = contrast(extreme, bg);
    if (best < target) return { change: Infinity, best, colour: extreme };
    let low = lab[0];
    let high = end;
    for (let i = 0; i < 16; i++) {
      const mid = (low + high) / 2;
      if (contrast(atLightness(lab, mid), bg) >= target) high = mid;
      else low = mid;
    }
    return { change: Math.abs(high - lab[0]), best, colour: atLightness(lab, high) };
  });
  directions.sort((a, b) => a.change - b.change || b.best - a.best);
  return rgbToHex(directions[0].colour);
}
