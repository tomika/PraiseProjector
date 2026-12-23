/**
 * The pictures planned for a message (pure). Every character of the text can say which picture stands
 * behind it (`MessageMarks.picture`), so the choice goes with the text wherever it is copied, divided
 * or kept: the whole message can have one, or each of its parts its own.
 */

import type { PlannedPicture } from "./image-fingerprint";
import { formatMessage, messageLength, sliceMessage, type MessageDocument, type MessageRun } from "./message-document";

/** The text itself, without what is repeated under every part of it. */
function ownRuns({ paragraphs }: MessageDocument): MessageRun[] {
  const own = paragraphs.filter(({ repeat }) => !repeat);
  return (own.length > 0 ? own : paragraphs).flatMap(({ runs }) => runs).filter(({ text }) => text.trim());
}

/** The different pictures of the message that can be shown, in the order of the text. */
export function messagePictures(document: MessageDocument): PlannedPicture[] {
  const pictures = new Map<string, PlannedPicture>();
  for (const { picture } of ownRuns(document)) if (picture && !pictures.has(picture.reference)) pictures.set(picture.reference, picture);
  return [...pictures.values()];
}

/** The picture a message, or a part of it, is projected with: only one can be shown, so the first one. */
export function pictureOfMessage(document: MessageDocument): PlannedPicture | undefined {
  return ownRuns(document).find(({ picture }) => picture)?.picture;
}

/** The picture all of the text has. */
function commonPicture(document: MessageDocument): PlannedPicture | undefined {
  const [first, ...others] = ownRuns(document);
  return others.every(({ picture }) => picture?.reference === first?.picture?.reference) ? first?.picture : undefined;
}

/** Gives the picture to the text that has none. */
export function withPicture(document: MessageDocument, picture: PlannedPicture | undefined): MessageDocument {
  if (!picture || document.paragraphs.every(({ runs }) => runs.every((run) => run.picture))) return document;
  return {
    version: 1,
    paragraphs: document.paragraphs.map((paragraph) => ({
      ...paragraph,
      runs: paragraph.runs.map((run) => (run.picture ? run : { ...run, picture })),
    })),
  };
}

/** Text added to a message with one picture belongs to that picture too. */
export function keepCommonPicture(before: MessageDocument, after: MessageDocument): MessageDocument {
  return withPicture(after, commonPicture(before));
}

/** The pieces of the text between two changes of the picture. */
export function byPicture(document: MessageDocument): MessageDocument[] {
  const cuts = [0];
  let at = 0;
  let last: { run: MessageRun; from: number } | undefined;
  for (const { runs } of document.paragraphs) {
    for (const run of runs) {
      if (run.text.trim()) {
        // A verse number belongs to the text after it
        if (last && last.run.picture?.reference !== run.picture?.reference) {
          const cut = last.run.superscript ? last.from : at;
          if (cut > cuts[cuts.length - 1]) cuts.push(cut);
        }
        last = { run, from: at };
      }
      at += run.text.length;
    }
    at++;
  }
  if (cuts.length === 1) return [document];
  cuts.push(messageLength(document));
  return cuts.slice(1).map((end, index) => sliceMessage(document, cuts[index], end));
}

/** How much text there is, whatever blanks a division leaves out. */
function textSize(document: MessageDocument): number {
  return ownRuns(document).reduce((size, { text }) => size + text.replace(/\s/g, "").length, 0);
}

/** Gives the picture (null = none) to the whole message, or to one of the parts it is divided into. */
export function setMessagePicture(
  document: MessageDocument,
  picture: PlannedPicture | null,
  part?: { readonly parts: readonly MessageDocument[]; readonly index: number }
): MessageDocument {
  const length = messageLength(document);
  if (!part) return formatMessage(document, 0, length, { picture });
  const before = part.parts.slice(0, part.index).reduce((size, item) => size + textSize(item), 0);
  const after = before + textSize(part.parts[part.index]);
  let [from, to, size, at] = [length, 0, 0, 0];
  for (const { repeat, runs } of document.paragraphs) {
    for (const { text } of runs) {
      for (const character of text) {
        const start = at;
        at += character.length;
        if (repeat || !character.trim()) continue;
        if (size >= before && size < after) {
          from = Math.min(from, start);
          to = at;
        }
        size += character.length;
      }
    }
    at++;
  }
  return from < to ? formatMessage(document, from, to, { picture }) : document;
}
