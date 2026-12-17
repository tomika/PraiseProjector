import type { ChordSystemCode } from "../common/pp-types";
import { convertChordProNotation } from "./chord-system-conversion";

const CHORDPRO_MIME = "text/chordpro";
const CHORDPRO_WEB_MIME = "web text/chordpro";
const CHORD_SYSTEM_MIME = "web application/x-praiseprojector-chord-system";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function readText(): Promise<string> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
    return navigator.clipboard.readText();
  }
  throw new Error("Clipboard read is not supported in this environment");
}

/**
 * What the last write that only reached the plain text clipboard stored, so this
 * app can still paste it back with its chords and structure.
 */
let plainOnlyWrite: { text: string; plain: string; chordpro: string; system: ChordSystemCode } | null = null;

/**
 * The record of what this app wrote to a plain text clipboard, if the clipboard
 * still holds it. Line breaks may come back as CRLF. Other text means the
 * clipboard changed since: the record is dropped, so a later copy of the same
 * text elsewhere is not taken for this app's.
 */
function ownPlainWrite(text: string) {
  if (!plainOnlyWrite) return null;
  if (text.replace(/\r\n?/g, "\n") === plainOnlyWrite.text.replace(/\r\n?/g, "\n")) return plainOnlyWrite;
  plainOnlyWrite = null;
  return null;
}

/** The ChordPro text behind plain clipboard text this app wrote, if it is that text. */
function fromPlainText(text: string): { text: string; isChordPro: boolean; system?: ChordSystemCode } {
  const own = ownPlainWrite(text);
  return own ? { text: own.chordpro, isChordPro: true, system: own.system } : { text, isChordPro: false };
}

/** Plain clipboard text; the plain variant of what this app wrote when only plain text could hold it. */
export async function readPlainText(): Promise<string> {
  const text = await readText();
  return ownPlainWrite(text)?.plain ?? text;
}

export async function writeText(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  throw new Error("Clipboard write is not supported in this environment");
}

/**
 * Writes clipboard content with multiple types. Resolves to "rich" when the
 * ChordPro payload was stored, "plain" when only plain text could be written.
 * There `keepChordProAsText` (a cut) stores the ChordPro text itself, so the
 * cut content is not lost; this app pastes either one back as ChordPro.
 *
 * Browser note:
 * - Most Chromium builds preserve custom formats only with the `web ` prefix.
 * - `text/chordpro` may be dropped by the platform clipboard bridge.
 */
export async function writeItems(
  plain: string,
  chordpro: string,
  editorSystem: ChordSystemCode,
  options: { keepChordProAsText?: boolean } = {}
): Promise<"rich" | "plain"> {
  const original = chordpro;
  // Earlier versions read the ChordPro payload as G and ignore the system marker.
  // Store it in G, so pasting it there gives the same chords. The plain text keeps
  // the editor's notation.
  const stored = editorSystem === "G" ? undefined : convertChordProNotation(chordpro, editorSystem, "G");
  const system = stored?.issues.length ? editorSystem : "G";
  if (stored && !stored.issues.length) chordpro = stored.text;
  if (typeof navigator !== "undefined" && navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    const escaped = escapeHtml(plain).replace(/\n/g, "<br>");
    const html = `<pre>${escaped}</pre>`;

    // Preferred payload: web custom type + common text/html + text/plain.
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([plain], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
          [CHORDPRO_WEB_MIME]: new Blob([chordpro], { type: CHORDPRO_WEB_MIME }),
          [CHORD_SYSTEM_MIME]: new Blob([system], { type: CHORD_SYSTEM_MIME }),
        }),
      ]);
      plainOnlyWrite = null;
      return "rich";
    } catch {
      // Try legacy custom MIME if platform/browser supports it. It carries no system
      // marker, so it is written only in the G notation its readers assume; without
      // it only plain text remains, written below.
      if (system === "G") {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({
              "text/plain": new Blob([plain], { type: "text/plain" }),
              "text/html": new Blob([html], { type: "text/html" }),
              [CHORDPRO_MIME]: new Blob([chordpro], { type: CHORDPRO_MIME }),
            }),
          ]);
          plainOnlyWrite = null;
          return "rich";
        } catch {
          // Fall back below.
        }
      }
    }
  }

  // Final fallback: plain text only.
  const text = options.keepChordProAsText ? original : plain;
  await writeText(text);
  plainOnlyWrite = { text, plain, chordpro: original, system: editorSystem };
  return "plain";
}

/**
 * The text of an HTML clipboard payload: line breaks and block ends become new
 * lines, tags are dropped and character references decoded.
 */
export function htmlToText(html: string): string {
  const marked = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
    // Source line breaks are spaces, except inside preformatted text.
    .split(/(<pre\b[\s\S]*?<\/pre\s*>)/i)
    .map((part, i) => (i % 2 ? part.replace(/\r\n?/g, "\n") : part.replace(/\r?\n/g, " ")))
    .join("")
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|pre|blockquote)\s*>/gi, "\n");
  let text: string;
  if (typeof DOMParser !== "undefined") {
    text = new DOMParser().parseFromString(marked, "text/html").body.textContent ?? "";
  } else {
    text = marked
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, "\u00a0")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#(\d+);/g, (_m, code: string) => String.fromCodePoint(Number(code)))
      .replace(/&amp;/g, "&");
  }
  return text.replace(/\u00a0/g, " ").replace(/\n$/, "");
}

/**
 * Reads clipboard content preferring the ChordPro custom type, then plain text,
 * and only then the text of an HTML payload.
 */
export async function readBestText(): Promise<{ text: string; isChordPro: boolean; system?: ChordSystemCode }> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.read) {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        if (item.types.includes(CHORDPRO_WEB_MIME)) {
          const blob = await item.getType(CHORDPRO_WEB_MIME);
          // Without a marker the payload comes from an earlier version, which wrote G.
          const system = item.types.includes(CHORD_SYSTEM_MIME) ? await (await item.getType(CHORD_SYSTEM_MIME)).text() : "G";
          return { text: await blob.text(), isChordPro: true, system: system === "S" ? "S" : "G" };
        }
        if (item.types.includes(CHORDPRO_MIME)) {
          const blob = await item.getType(CHORDPRO_MIME);
          return { text: await blob.text(), isChordPro: true, system: "G" };
        }
      }
      for (const item of items) {
        if (item.types.includes("text/plain")) {
          const blob = await item.getType("text/plain");
          return fromPlainText(await blob.text());
        }
      }
      for (const item of items) {
        if (item.types.includes("text/html")) {
          const blob = await item.getType("text/html");
          return { text: htmlToText(await blob.text()), isChordPro: false };
        }
      }
      return { text: "", isChordPro: false };
    } catch (error) {
      console.error("Error reading clipboard items, falling back to readText:", error);
    }
  }

  return fromPlainText(await readText());
}
