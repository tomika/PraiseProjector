import {
  isFormattedMessage,
  marksOf,
  messageDocument,
  messageText,
  nearestMessageSize,
  type MessageAlign,
  type MessageDocument,
  type MessageMarks,
  type MessageParagraph,
  type MessageRun,
} from "../../../../common/message-document";

/**
 * Formatted text of the clipboard ↔ message document. Reads only structure and inline styles
 * (what word processors and browsers put on the clipboard), never a style sheet.
 */

/** The part of a DOM node the reader needs (the tests feed it another DOM). */
export interface HtmlNode {
  nodeType: number;
  nodeName: string;
  nodeValue: string | null;
  childNodes: ArrayLike<HtmlNode>;
  getAttribute?(name: string): string | null;
}

const SKIPPED = new Set([
  "HEAD",
  "STYLE",
  "SCRIPT",
  "TITLE",
  "META",
  "LINK",
  "TEMPLATE",
  "NOSCRIPT",
  "IFRAME",
  "OBJECT",
  "SVG",
  "SELECT",
  "TEXTAREA",
]);
const BLOCKS = new Set([
  ...["ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "CAPTION", "CENTER", "DD", "DIV", "DL", "DT", "FIGCAPTION", "FIGURE", "FOOTER", "FORM"],
  ...["H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "TABLE", "TBODY", "TFOOT", "THEAD"],
  ...["TR", "UL"],
]);
const HEADING_SIZES: Record<string, number> = { H1: 2, H2: 1.5, H3: 1.17, H4: 1, H5: 0.83, H6: 0.67 };
const FONT_TAG_SIZES = [10, 13, 16, 18, 24, 32, 48];
const SIZE_KEYWORDS: Record<string, number> = {
  "xx-small": 9,
  "x-small": 10,
  small: 13,
  medium: 16,
  large: 18,
  "x-large": 24,
  "xx-large": 32,
  "xxx-large": 48,
};
const PX_PER_UNIT: Record<string, number> = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, rem: 16 };
const NAMED_COLOURS: Record<string, string> = {
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  yellow: "#ffff00",
  orange: "#ffa500",
  purple: "#800080",
  magenta: "#ff00ff",
  fuchsia: "#ff00ff",
  cyan: "#00ffff",
  aqua: "#00ffff",
  lime: "#00ff00",
  teal: "#008080",
  navy: "#000080",
  maroon: "#800000",
  olive: "#808000",
  brown: "#a52a2a",
  pink: "#ffc0cb",
  gold: "#ffd700",
};

function parseStyle(text: string | null | undefined): Map<string, string> {
  const style = new Map<string, string>();
  for (const declaration of (text ?? "").split(";")) {
    const colon = declaration.indexOf(":");
    if (colon <= 0) continue;
    const value = declaration
      .slice(colon + 1)
      .replace(/!important/i, "")
      .trim()
      .toLowerCase();
    style.set(declaration.slice(0, colon).trim().toLowerCase(), value);
  }
  return style;
}

/**
 * A colour as #rrggbb. Black, white and greys are left out: they are the ordinary text colour of
 * the page it was copied from, and the projection has its own.
 */
export function pastedColour(value: string | null | undefined): string | undefined {
  const text = value?.trim().toLowerCase();
  if (!text) return undefined;
  let hex = NAMED_COLOURS[text];
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  if (short) hex = `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  else if (/^#[0-9a-f]{6}$/.test(text)) hex = text;
  else {
    const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/.exec(text);
    if (rgb && (rgb[4] === undefined || Number(rgb[4]) > 0)) {
      hex = `#${[rgb[1], rgb[2], rgb[3]].map((part) => Math.min(255, Number(part)).toString(16).padStart(2, "0")).join("")}`;
    }
  }
  if (!hex) return undefined;
  const channels = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return Math.max(...channels) - Math.min(...channels) < 32 ? undefined : hex;
}

function fontSizePx(value: string | undefined, parentPx: number): number | undefined {
  if (!value) return undefined;
  if (SIZE_KEYWORDS[value]) return SIZE_KEYWORDS[value];
  if (value === "smaller") return parentPx / 1.2;
  if (value === "larger") return parentPx * 1.2;
  const match = /^([\d.]+)\s*(px|pt|pc|in|cm|mm|rem|em|%)$/.exec(value);
  if (!match) return undefined;
  const number = Number(match[1]);
  const px = match[2] === "em" ? number * parentPx : match[2] === "%" ? (number / 100) * parentPx : number * PX_PER_UNIT[match[2]];
  return Number.isFinite(px) && px > 0 ? px : undefined;
}

type Context = { marks: MessageMarks; px: number; align?: MessageAlign; preserve: boolean };
type RawRun = { text: string; marks: MessageMarks; px: number };
type RawLine = { align?: MessageAlign; runs: RawRun[] };

function contextOf(node: HtmlNode, parent: Context): Context | null {
  const name = node.nodeName.toUpperCase();
  const attribute = (key: string) => node.getAttribute?.(key) ?? null;
  const style = parseStyle(attribute("style"));
  if (style.get("display") === "none" || style.get("visibility") === "hidden" || style.get("mso-hide") === "all") return null;
  const marks = { ...parent.marks };
  let { px, align, preserve } = parent;

  if (name === "B" || name === "STRONG" || name === "TH" || HEADING_SIZES[name]) marks.bold = true;
  if (name === "I" || name === "EM" || name === "CITE") marks.italic = true;
  if (name === "U" || name === "INS") marks.underline = true;
  if (name === "SUP") marks.superscript = true;
  if (HEADING_SIZES[name]) px *= HEADING_SIZES[name];
  if (name === "PRE") preserve = true;
  if (name === "CENTER") align = "center";
  if (name === "FONT") {
    const colour = pastedColour(attribute("color"));
    if (colour) marks.colour = colour;
    px = FONT_TAG_SIZES[Number(attribute("size")) - 1] ?? px;
  }

  const weight = style.get("font-weight");
  if (weight) {
    if (weight === "bold" || weight === "bolder" || Number(weight) >= 600) marks.bold = true;
    else if (weight === "normal" || Number(weight) > 0) delete marks.bold;
  }
  const slant = style.get("font-style");
  if (slant === "italic" || slant?.startsWith("oblique")) marks.italic = true;
  else if (slant === "normal") delete marks.italic;
  const decoration = `${style.get("text-decoration") ?? ""} ${style.get("text-decoration-line") ?? ""}`;
  if (decoration.includes("underline")) marks.underline = true;
  // A link's own underline is no formatting of the text
  else if (decoration.includes("none")) delete marks.underline;
  const raise = style.get("vertical-align");
  if (raise === "super") marks.superscript = true;
  else if (raise === "baseline") delete marks.superscript;
  if (style.has("color")) {
    const colour = pastedColour(style.get("color"));
    if (colour) marks.colour = colour;
    else if (style.get("color") !== "inherit") delete marks.colour;
  }
  const size = fontSizePx(style.get("font-size"), parent.px);
  // The smaller type of a superscript belongs to it (the projection sets it itself)
  if (size && !marks.superscript) px = size;
  const textAlign = style.get("text-align") ?? attribute("align")?.toLowerCase();
  if (textAlign === "center" || textAlign === "right") align = textAlign;
  // Left is what every page has unless it says otherwise: the projection's own alignment stays
  else if (textAlign) align = undefined;
  const whiteSpace = style.get("white-space");
  if (whiteSpace) preserve = whiteSpace.startsWith("pre") || whiteSpace === "break-spaces";
  return { marks, px, align, preserve };
}

/** The size most of the text has: the others are relative to it. */
function commonSize(lines: readonly RawLine[]): number {
  const weights = new Map<number, number>();
  for (const { runs } of lines) for (const { px, text } of runs) weights.set(px, (weights.get(px) ?? 0) + text.trim().length);
  let best = 16;
  let bestWeight = 0;
  for (const [px, weight] of weights) if (weight > bestWeight) [best, bestWeight] = [px, weight];
  return best;
}

function trimLine(line: RawLine): RawLine {
  const runs = line.runs.map((run) => ({ ...run }));
  while (runs.length > 0) {
    runs[0].text = runs[0].text.replace(/^[ \t]+/, "");
    if (runs[0].text) break;
    runs.shift();
  }
  while (runs.length > 0) {
    const last = runs[runs.length - 1];
    last.text = last.text.replace(/[ \t]+$/, "");
    if (last.text) break;
    runs.pop();
  }
  return { ...line, runs };
}

/** Reads a parsed HTML body. Undefined when it holds no text. */
export function messageFromHtmlNode(root: HtmlNode): MessageDocument | undefined {
  const lines: RawLine[] = [];
  let line: RawLine | null = null;
  // A collapsible blank is written only before more text of the same line
  let blank: RawRun | null = null;
  // A line holding only the mark of its list item: a block inside the item continues it
  let bulletLine: RawLine | null = null;

  const endLine = () => {
    if (line) lines.push(line);
    line = null;
    blank = null;
  };
  const write = (text: string, context: Context) => {
    line ??= { align: context.align, runs: [] };
    if (blank && line.runs.length > 0) line.runs.push(blank);
    blank = null;
    line.runs.push({ text, marks: context.marks, px: context.px });
  };
  const writeText = (raw: string, context: Context) => {
    const text = raw.replace(/[\u200b\u2060\ufeff\u00ad]/g, "");
    if (context.preserve) {
      text.split(/\r\n|\r|\n/).forEach((part, index) => {
        if (index > 0) {
          line ??= { align: context.align, runs: [] };
          endLine();
        }
        if (part) write(part, context);
      });
      return;
    }
    for (const part of text.split(/([ \t\r\n\f]+)/)) {
      if (!part) continue;
      if (/^[ \t\r\n\f]/.test(part)) blank ??= { text: " ", marks: context.marks, px: context.px };
      else write(part, context);
    }
  };

  const walk = (node: HtmlNode, parent: Context, list: { ordered: boolean; index: number } | null) => {
    if (node.nodeType === 3) return writeText(node.nodeValue ?? "", parent);
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
    const name = node.nodeName.toUpperCase();
    if (SKIPPED.has(name)) return;
    if (name === "BR") {
      line ??= { align: parent.align, runs: [] };
      return endLine();
    }
    const context = contextOf(node, parent);
    if (!context) return;
    const block = BLOCKS.has(name);
    if (block && !(line && line === bulletLine && line.runs.length === 1)) endLine();
    if (name === "LI") {
      if (list) list.index++;
      write(list?.ordered ? `${list.index}.\u00a0` : "•\u00a0", context);
      bulletLine = line;
    }
    const ownList = name === "OL" || name === "UL" ? { ordered: name === "OL", index: Number(node.getAttribute?.("start") || 1) - 1 } : list;
    const before = lines.length;
    for (let i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i], context, ownList);
    if (name === "TD" || name === "TH") blank ??= { text: " ", marks: {}, px: context.px };
    if (block) {
      // An empty paragraph (a word processor writes a no-break space into it) is an empty line
      if (name === "P" && !line && lines.length === before) lines.push({ align: context.align, runs: [] });
      endLine();
    }
  };
  walk(root, { marks: {}, px: 16, preserve: false }, null);
  endLine();

  const trimmed = lines.map(trimLine).map((item) => (item.runs.every(({ text }) => !text.trim()) ? { ...item, runs: [] } : item));
  while (trimmed.length > 0 && trimmed[0].runs.length === 0) trimmed.shift();
  while (trimmed.length > 0 && trimmed[trimmed.length - 1].runs.length === 0) trimmed.pop();
  if (trimmed.length === 0) return undefined;
  const base = commonSize(trimmed);
  return messageDocument(
    trimmed.map(({ align, runs }): MessageParagraph => {
      const sized = runs.map(({ text, marks, px }): MessageRun => ({ ...marksOf({ ...marks, size: nearestMessageSize(px / base) }), text }));
      return align ? { align, runs: sized } : { runs: sized };
    })
  );
}

export function messageFromHtml(html: string): MessageDocument | undefined {
  // A parsed document runs no scripts and loads nothing
  return messageFromHtmlNode(new DOMParser().parseFromString(html, "text/html").body as unknown as HtmlNode);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The document as HTML for the clipboard, with the formatting in tags and inline styles. */
export function messageToHtml(document: MessageDocument): string {
  if (!isFormattedMessage(document)) return `<div style="white-space:pre-wrap">${escapeHtml(messageText(document)).replace(/\n/g, "<br>")}</div>`;
  return document.paragraphs
    .map(({ align, runs }) => {
      const content = runs
        .map((run) => {
          const styles = [run.colour && `color:${run.colour}`, run.size && `font-size:${run.size}em`].filter(Boolean).join(";");
          let html = escapeHtml(run.text);
          if (run.superscript) html = `<sup>${html}</sup>`;
          if (run.underline) html = `<u>${html}</u>`;
          if (run.italic) html = `<i>${html}</i>`;
          if (run.bold) html = `<b>${html}</b>`;
          return styles ? `<span style="${styles}">${html}</span>` : html;
        })
        .join("");
      return `<p style="margin:0;white-space:pre-wrap${align ? `;text-align:${align}` : ""}">${content || "<br>"}</p>`;
    })
    .join("");
}
