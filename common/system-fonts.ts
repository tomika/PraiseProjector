/** Pure helper for the list of font families the format panel offers (no Node or DOM imports). */

/** Union of font family lists: case-insensitive duplicates dropped (first spelling wins), sorted. */
export function mergeFontFamilies(...lists: ReadonlyArray<readonly string[]>): string[] {
  const seen = new Map<string, string>();
  for (const list of lists) {
    for (const raw of list) {
      const family = typeof raw === "string" ? raw.trim() : "";
      // A leading dot marks a hidden system face
      if (!family || family.startsWith(".")) continue;
      const key = family.toLowerCase();
      if (!seen.has(key)) seen.set(key, family);
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** Lower case, accents removed: "Ő" and "o" match the same search text. */
function searchKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * The families matching a search text: every word of it must occur in the name (accents and
 * case ignored). Names that start with the text come first, then names with a word that does,
 * then the rest; each group keeps the order of `families`.
 */
export function filterFontFamilies(families: readonly string[], query: string): string[] {
  const words = searchKey(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...families];
  const whole = words.join(" ");
  const groups: string[][] = [[], [], []];
  for (const family of families) {
    const key = searchKey(family);
    if (!words.every((word) => key.includes(word))) continue;
    if (key.startsWith(whole)) groups[0].push(family);
    else if (words.every((word) => key.startsWith(word) || key.includes(` ${word}`))) groups[1].push(family);
    else groups[2].push(family);
  }
  return groups.flat();
}

export type FontRow =
  | { kind: "header"; section: "recommended" | "all" }
  | { kind: "font"; family: string }
  /** The search text itself, to use a font this list does not know (a name typed by hand). */
  | { kind: "typed"; family: string }
  | { kind: "empty" }
  /** Loads and shows every font (the short list offers it as its last row); `loading` while that runs. */
  | { kind: "more"; loading: boolean };

/**
 * Rows of the font list. Without a search text: the recommended fonts, then all the others
 * under their own headings. With one: the matching fonts in a single list, and, unless a font
 * carries exactly that name, the typed name as a last row. `more` makes it the short list: no
 * headings, and a last row that loads the rest (`all` then holds only what the short list shows).
 */
export function buildFontRows(recommended: readonly string[], all: readonly string[], query: string, more?: "offer" | "loading"): FontRow[] {
  const rows = buildListedRows(recommended, all, query);
  if (!more) return rows;
  return [...rows.filter((row) => row.kind !== "header"), { kind: "more", loading: more === "loading" }];
}

function buildListedRows(recommended: readonly string[], all: readonly string[], query: string): FontRow[] {
  const text = query.trim();
  if (!text) {
    const recommendedKeys = new Set(recommended.map((family) => family.toLowerCase()));
    const others = all.filter((family) => !recommendedKeys.has(family.toLowerCase()));
    const rows: FontRow[] = [];
    if (recommended.length > 0)
      rows.push({ kind: "header", section: "recommended" }, ...recommended.map((family): FontRow => ({ kind: "font", family })));
    if (others.length > 0) rows.push({ kind: "header", section: "all" }, ...others.map((family): FontRow => ({ kind: "font", family })));
    return rows;
  }
  const matches = filterFontFamilies(mergeFontFamilies(recommended, all), text);
  const rows: FontRow[] = matches.map((family) => ({ kind: "font", family }));
  if (rows.length === 0) rows.push({ kind: "empty" });
  if (!matches.some((family) => family.toLowerCase() === text.toLowerCase())) rows.push({ kind: "typed", family: text });
  return rows;
}

/** CSS generic family keywords: never quoted (a quoted "serif" names a font called serif). */
const GENERIC_FONT_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "math",
  "emoji",
  "fangsong",
]);

/**
 * A family name as CSS writes it in `font` / `font-family` (canvas `ctx.font` included): quoted,
 * since an unquoted name is valid only as identifiers ("Source Sans 3" is not, and an invalid
 * canvas font is silently ignored). Generic keywords stay bare; text that already is quoted or a
 * list is passed on unchanged.
 */
export function cssFontFamily(family: string): string {
  const name = family.trim();
  if (!name || GENERIC_FONT_FAMILIES.has(name.toLowerCase()) || /^["']/.test(name) || name.includes(",")) return name;
  return `"${name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** The first family of a CSS family list, unquoted: `"Times New Roman", serif` → Times New Roman. */
export function firstFontFamily(list: string): string {
  const text = list.trim();
  const quoted = /^(["'])((?:\\.|(?!\1)[^\\])*)\1/.exec(text);
  if (quoted) return quoted[2].replace(/\\(.)/g, "$1");
  return (text.split(",")[0] ?? "").trim().replace(/\s+/g, " ");
}

/** The parts of a CSS `font` shorthand the style editor changes. */
export interface CssFontParts {
  family: string;
  size: number;
  bold: boolean;
  italic: boolean;
}

/**
 * Reads a CSS `font` shorthand such as `bold italic 14px "Source Sans 3"` (style and weight
 * words, a px size, then the families, of which the first counts). Text without a px size is
 * read word by word: `bold` / `italic` set those, the rest is the family.
 */
export function parseCssFont(font: string | undefined, fallback: CssFontParts): CssFontParts {
  const text = font?.trim();
  if (!text) return fallback;
  const shorthand = /^((?:\S+\s+)*?)(\d+(?:\.\d+)?)px(?:\/\S+)?\s+(.+)$/i.exec(text);
  if (shorthand) {
    const words = shorthand[1].toLowerCase().split(/\s+/);
    const size = Math.round(parseFloat(shorthand[2]));
    return {
      family: firstFontFamily(shorthand[3]) || fallback.family,
      size: Number.isFinite(size) ? size : fallback.size,
      bold: words.includes("bold") || words.some((word) => /^\d{3}$/.test(word) && Number(word) >= 600),
      italic: words.includes("italic") || words.includes("oblique"),
    };
  }
  const familyWords: string[] = [];
  let bold = false;
  let italic = false;
  for (const word of text.split(/\s+/)) {
    const lower = word.toLowerCase();
    if (lower === "bold") bold = true;
    else if (lower === "italic") italic = true;
    else familyWords.push(word);
  }
  return { family: firstFontFamily(familyWords.join(" ")) || fallback.family, size: fallback.size, bold, italic };
}

/** A CSS `font` shorthand from its parts: `bold italic 14px "Source Sans 3"`. */
export function buildCssFont(font: CssFontParts): string {
  const parts: string[] = [];
  if (font.bold) parts.push("bold");
  if (font.italic) parts.push("italic");
  parts.push(`${Math.max(1, Math.round(font.size || 14))}px`);
  parts.push(cssFontFamily(font.family || "Arial"));
  return parts.join(" ");
}
