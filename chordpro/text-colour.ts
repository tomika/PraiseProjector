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
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: Rgb, background: Rgb): number {
  const a = luminance(foreground) + 0.05;
  const b = luminance(background) + 0.05;
  return Math.max(a, b) / Math.min(a, b);
}

/** Move toward black or white by the smallest amount that passes 4.5:1. */
export function readableTextColour(requested: string | undefined, background: string, dark = false): string | undefined {
  const text = requested && parseColour(requested);
  if (!text) return;
  const bg = backgroundRgb(background, dark ? black : white);
  if (contrast(text, bg) >= 4.5) return requested;
  const candidates = [black, white].flatMap((end) => {
    if (contrast(end, bg) < 4.5) return [];
    let low = 0;
    let high = 1;
    const mix = (amount: number): Rgb => [
      Math.round(text[0] + (end[0] - text[0]) * amount),
      Math.round(text[1] + (end[1] - text[1]) * amount),
      Math.round(text[2] + (end[2] - text[2]) * amount),
    ];
    for (let i = 0; i < 12; i++) {
      const mid = (low + high) / 2;
      if (contrast(mix(mid), bg) >= 4.5) high = mid;
      else low = mid;
    }
    return [{ amount: high, colour: mix(high) }];
  });
  candidates.sort((a, b) => a.amount - b.amount);
  const result = candidates[0]?.colour;
  return result && rgbToHex(result);
}
