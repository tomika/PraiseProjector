import {
  messageLength,
  sliceMessage,
  type MessageDivision,
  type MessageDocument,
  type MessageParagraph,
  type MessageRun,
} from "../../common/message-document";
import { referenceForVerses, verseChanges, versesOf, type MessageReferenceMode } from "../../common/message-reference";
import { byPicture } from "../../common/message-pictures";
import { layoutMessage, type MessageFont, type MessageFontMeasurer, type MessageLayout } from "./messageLayout";

/** Divides a message too long for one picture into parts projected one after the other (pure). */

export interface MessagePartsInput {
  font: MessageFont;
  width: number;
  height: number;
  /** The smallest share of the font size a picture may be drawn with (1 = never reduced). */
  minimumScale: number;
  division: MessageDivision;
  /** Whether the references under a part name the whole passages or the verses of that part. */
  reference: Exclude<MessageReferenceMode, "off">;
  /** Prefers to end a part with a sentence or a clause. */
  natural: boolean;
}

/** The smallest letters of a message kept whole, as a share of the picture's shorter side. */
const WHOLE_MESSAGE_LEAST_SIZE = 0.03;

/**
 * The smallest font a message kept whole is drawn with, in pixels of the picture. It depends only on
 * what can still be read, not on the font size set or the limits of the song sections.
 */
export function wholeMessageMinimumSize(fontSize: number, renderWidth: number, renderHeight: number): number {
  return Math.min(fontSize, Math.max(6, Math.min(renderWidth, renderHeight) * WHOLE_MESSAGE_LEAST_SIZE));
}

/** Offsets just after which a part may end, by how good a place that is. */
function breakPlaces(document: MessageDocument): { at: number; rank: number }[] {
  const places: { at: number; rank: number }[] = [];
  let start = 0;
  let verse: string | undefined;
  for (const { runs } of document.paragraphs) {
    const text = runs.map((run) => run.text).join("");
    let at = start;
    for (const run of runs) {
      // Before a verse number, or a verse shown without one; the blanks before it may hang over the line's end
      const blanks = /\s*$/.exec(text.slice(0, at - start))![0].length;
      if ((run.superscript || (run.verse && run.verse !== verse)) && at - blanks > start) places.push({ at: at - blanks, rank: 1 });
      verse = run.verse ?? verse;
      at += run.text.length;
    }
    for (const match of text.matchAll(/([.!?…]|[,;:–])["”“»«’')\]]*(?=\s)/gu)) {
      places.push({ at: start + match.index + match[0].length, rank: ".!?…".includes(match[1]) ? 1 : 2 });
    }
    start += text.length + 1;
    places.push({ at: start - 1, rank: 0 });
  }
  return places;
}

/** Without the empty lines and blanks around it. */
function trimmed(document: MessageDocument): MessageDocument {
  const filled = (item: MessageParagraph) => item.runs.some((run) => run.text.trim());
  const first = document.paragraphs.findIndex(filled);
  if (first < 0) return { version: 1, paragraphs: [{ runs: [] }] };
  let last = document.paragraphs.length - 1;
  while (!filled(document.paragraphs[last])) last--;
  const paragraphs = document.paragraphs.slice(first, last + 1).map(({ runs, ...style }) => ({ ...style, runs: [...runs] }));
  const strip = (runs: MessageRun[], index: number, blanks: RegExp) => {
    while (!runs.at(index)!.text.trim()) runs.splice(index, 1);
    const run = runs.at(index)!;
    runs.splice(index, 1, { ...run, text: run.text.replace(blanks, "") });
  };
  strip(paragraphs[0].runs, 0, /^\s+/);
  strip(paragraphs[paragraphs.length - 1].runs, -1, /\s+$/);
  return { version: 1, paragraphs };
}

/** Every verse, or every paragraph of a text without verses, on its own. */
function byVerse(document: MessageDocument): MessageDocument[] {
  const cuts: number[] = [];
  let at = 0;
  let verse: string | undefined;
  for (const { runs } of document.paragraphs) {
    cuts.push(at);
    for (const run of runs) {
      if ((run.superscript && /^\s*\d/.test(run.text)) || (run.verse && run.verse !== verse)) cuts.push(at);
      verse = run.verse ?? verse;
      at += run.text.length;
    }
    at++;
  }
  cuts.push(messageLength(document));
  return cuts
    .slice(1)
    .map((end, index) => trimmed(sliceMessage(document, cuts[index], end)))
    .filter((part) => messageLength(part) > 0);
}

/**
 * Fills one picture after the other, `room` high. A part ends after the last line that fits, or a
 * little earlier where the text allows it better: after a paragraph, a verse, a sentence or a clause.
 */
function fill(
  document: MessageDocument,
  room: number,
  natural: boolean,
  layout: (part: MessageDocument, maxHeight: number) => MessageLayout
): { parts: MessageDocument[]; goodEnds: number } {
  const parts: MessageDocument[] = [];
  let goodEnds = 0;
  let rest = document;
  for (;;) {
    const { lines, height } = layout(rest, room);
    parts.push(rest);
    if (height <= room) return { parts, goodEnds };
    let count = lines.findIndex((line) => line.top + line.height > room);
    if (count < 1) count = 1;
    let cut = lines[count - 1].to;
    if (natural) {
      const usedAt = (offset: number) => {
        const index = lines.findIndex((line) => offset <= line.to);
        return index < 0 ? 0 : (index + 1) / count;
      };
      const places = breakPlaces(sliceMessage(rest, 0, Math.min(cut + 2, messageLength(rest)))).filter(({ at }) => at > 0 && at <= cut);
      for (const [rank, least] of [0.6, 0.75, 0.85].entries()) {
        const best = places.filter((place) => place.rank === rank && usedAt(place.at) >= least).pop();
        if (best) {
          cut = best.at;
          goodEnds += rank < 2 ? 2 : 1;
          break;
        }
      }
    }
    // A verse number belongs to the text after it
    const last = sliceMessage(rest, 0, cut).paragraphs.at(-1)?.runs.at(-1);
    if (last?.superscript && cut > last.text.length) cut -= last.text.length;
    const length = messageLength(rest);
    if (cut <= 0 || cut >= length) return { parts, goodEnds };
    parts[parts.length - 1] = trimmed(sliceMessage(rest, 0, cut));
    const next = trimmed(sliceMessage(rest, cut, length));
    if (messageLength(next) === 0 || messageLength(next) >= length) return { parts, goodEnds };
    rest = next;
  }
}

/** Longer messages are not evened out: it would take long, and only their last part gains by it. */
const MOST_EVENED_PARTS = 12;

/**
 * The parts of the message, each fitting the picture. Like the lines of a song, a text divided
 * automatically fills the pictures evenly. The repeated paragraphs at the end stand under every part.
 */
export function divideMessage(document: MessageDocument, input: MessagePartsInput, measurer: MessageFontMeasurer): MessageDocument[] {
  const { font, width, height, minimumScale, division, reference, natural } = input;
  if (width <= 0 || height <= 0) return [document];
  const layout = (part: MessageDocument, maxHeight: number, size = font.size) => layoutMessage(part, { ...font, size }, width, measurer, maxHeight);
  const smallest = font.size * Math.min(1, minimumScale);
  const fits = (part: MessageDocument) => layout(part, height, smallest).height <= height;
  // Divided with the font size set, like a song; a whole message only when even the smallest font cannot hold it
  const partSize = division === "whole" ? smallest : font.size;
  const layoutPart = (part: MessageDocument, maxHeight: number) => layout(part, maxHeight, partSize);

  let bodyLength = document.paragraphs.length;
  while (bodyLength > 0 && document.paragraphs[bodyLength - 1].repeat) bodyLength--;
  const repeated = document.paragraphs.slice(bodyLength);
  const body = trimmed({ version: 1, paragraphs: document.paragraphs.slice(0, bodyLength) });
  if (messageLength(body) === 0) return [document];
  // Another picture behind the text needs a part of its own, unless the message is to stay in one
  const pictured = division === "whole" ? [body] : byPicture(body).map(trimmed);
  if (division !== "verse" && pictured.length === 1 && layoutPart(document, height).height <= height) return [document];
  const repeatedHeight = repeated.length > 0 ? layoutPart({ version: 1, paragraphs: repeated }, height).height : 0;
  // A long repeated text must not take the room from the message itself
  const room = Math.max(height - repeatedHeight, height * 0.4);
  // A passage none of whose verses can be told apart keeps its reference as it is
  const sources = versesOf(body);
  const changes = verseChanges(document);
  const repeatedUnder = (part: MessageDocument) => {
    if (reference === "whole") return repeated;
    const verses = versesOf(part);
    return repeated.flatMap((item) =>
      item.reference && !sources.has(item.reference.source) ? item : (referenceForVerses(item, verses, changes) ?? [])
    );
  };
  const withRepeated = (part: MessageDocument): MessageDocument => ({ version: 1, paragraphs: [...part.paragraphs, ...repeatedUnder(part)] });

  const filled = (part: MessageDocument): MessageDocument[] => {
    let best = fill(part, room, natural, layoutPart);
    const { length } = best.parts;
    if (length < 2 || length > MOST_EVENED_PARTS) return best.parts;
    // Less room with no more parts leaves no nearly empty one at the end; good ends matter more
    for (let share = 0.95; share >= 0.5; share -= 0.05) {
      const evened = fill(part, room * share, natural, layoutPart);
      if (evened.parts.length > length) break;
      if (evened.goodEnds >= best.goodEnds) best = evened;
    }
    return best.parts;
  };
  if (division !== "verse") return pictured.flatMap(filled).map(withRepeated);
  return pictured.flatMap(byVerse).flatMap((verse) => (fits(withRepeated(verse)) ? [withRepeated(verse)] : filled(verse).map(withRepeated)));
}

/** The part that shows the text the selected one begins with, after the message has been divided another way. */
export function samePlace(parts: readonly MessageDocument[], selected: number, divided: readonly MessageDocument[]): number {
  const size = ({ paragraphs }: MessageDocument) =>
    paragraphs.reduce(
      (sum, { repeat, runs }) => sum + (repeat ? 0 : runs.reduce((length, run) => length + run.text.replace(/\s/g, "").length, 0)),
      0
    );
  const before = parts.slice(0, selected).reduce((sum, part) => sum + size(part), 0);
  let end = 0;
  const index = divided.findIndex((part) => (end += size(part)) > before);
  return Math.max(0, index);
}
