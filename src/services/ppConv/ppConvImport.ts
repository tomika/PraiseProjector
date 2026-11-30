import { Unzip, UnzipInflate } from "fflate";
import type { PpConvOperation, PpConvResult } from "./ppConvClient";

/** The importer's own way of reading a PDF (its text), offered next to the service's operations. */
export const PDF_TEXT_METHOD = "pdf-text";

/** Picture suffixes the importer hands to pp-conv; any other file keeps the document import. */
export const PICTURE_SUFFIXES = [".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tif", ".tiff", ".webp"];

function suffixOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.substring(dot).toLowerCase() : "";
}

export function isPictureFile(name: string): boolean {
  return PICTURE_SUFFIXES.includes(suffixOf(name));
}

/**
 * The ways a file can be imported with the service, the default first: `auto` (the
 * service decides) whenever it takes the file, then for a PDF the importer's own text
 * extraction, then every operation that accepts the file's suffix, so a wrong automatic
 * decision can be corrected. Empty: the service does not take this file (or the file is
 * not a picture or a PDF).
 */
export function ppConvImportMethods(fileName: string, operations: readonly PpConvOperation[]): string[] {
  const suffix = suffixOf(fileName);
  const isPdf = suffix === ".pdf";
  if (!isPdf && !PICTURE_SUFFIXES.includes(suffix)) return [];
  const accepting = operations.filter((operation) => operation.input.includes(suffix));
  const concrete = accepting.filter((operation) => operation.id !== "auto").map((operation) => operation.id);
  const auto = accepting.some((operation) => operation.id === "auto");
  if (!auto && !concrete.length) return [];
  return [...(auto ? ["auto"] : []), ...(isPdf ? [PDF_TEXT_METHOD] : []), ...concrete];
}

/**
 * The seconds a running conversion still needs, extrapolated from its progress since it
 * started running (the time it waited in the queue does not count); null while there is
 * too little progress to tell.
 */
export function estimateRemainingSeconds(runningSince: number, now: number, percent: number): number | null {
  const elapsed = (now - runningSince) / 1000;
  if (elapsed < 2 || percent < 1 || percent >= 100) return null;
  return Math.ceil((elapsed * (100 - percent)) / percent);
}

/** Every suffix some operation accepts, sorted, for the file chooser. */
export function ppConvInputSuffixes(operations: readonly PpConvOperation[]): string[] {
  return [...new Set(operations.flatMap((operation) => operation.input))].sort();
}

const MAX_SONGS = 500;
const MAX_SONG_BYTES = 256 * 1024;
const MAX_BATCH_BYTES = 8 * 1024 * 1024;
const ZIP_CHUNK_BYTES = 4 * 1024;

function hasZipEnd(data: ArrayBuffer): boolean {
  const view = new DataView(data);
  const commentLimit = data.byteLength - 22 - 65535;
  for (let offset = data.byteLength - 22; offset >= Math.max(0, commentLimit); offset--) {
    // The ZIP end-of-central-directory record ends with a two-byte comment length and the comment.
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === data.byteLength) return true;
  }
  return false;
}

/** The ChordPro songs of a ZIP (one `.chp` per song), in archive order, with bounded decoding. */
export function readConvertedChordProBatch(data: ArrayBuffer): File[] {
  if (data.byteLength > MAX_BATCH_BYTES || !hasZipEnd(data)) throw new Error("Invalid ChordPro archive");
  let entryCount = 0;
  let songCount = 0;
  let batchBytes = 0;
  const songs: File[] = [];
  const zip = new Unzip((entry) => {
    if (++entryCount > MAX_SONGS) throw new Error("Too many entries in the ChordPro archive");
    const filename = entry.name.split(/[\\/]/).pop();
    if (!filename || !/\.chp$/i.test(filename)) return;
    if (entry.originalSize !== undefined && (entry.originalSize <= 0 || entry.originalSize > MAX_SONG_BYTES)) {
      throw new Error("Invalid ChordPro archive entry size");
    }

    songCount++;
    let songBytes = 0;
    let text = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    entry.ondata = (error, bytes, final) => {
      if (error) throw error;
      songBytes += bytes.byteLength;
      batchBytes += bytes.byteLength;
      if (songBytes > MAX_SONG_BYTES || batchBytes > MAX_BATCH_BYTES) throw new Error("ChordPro archive exceeds the import limit");
      text += decoder.decode(bytes, { stream: !final });
      if (final) {
        if (!text.trim() || (entry.originalSize !== undefined && entry.originalSize !== songBytes)) throw new Error("Invalid ChordPro song");
        songs.push(new File([text], filename, { type: "text/plain" }));
      }
    };
    entry.start();
  });
  zip.register(UnzipInflate);
  // Feed bounded chunks so a highly compressed entry cannot expand in one allocation.
  const bytes = new Uint8Array(data);
  for (let offset = 0; offset < bytes.length; offset += ZIP_CHUNK_BYTES) {
    zip.push(bytes.subarray(offset, offset + ZIP_CHUNK_BYTES), offset + ZIP_CHUNK_BYTES >= bytes.length);
  }
  if (!songs.length || songs.length !== songCount) throw new Error("Invalid ChordPro archive contents");
  return songs;
}

/**
 * The files the importer continues with: one `.chp` or `.mxl` named after the picture,
 * or the songs of a ZIP. Throws when the result cannot be used.
 */
export function ppConvResultFiles(result: PpConvResult, pictureName: string): File[] {
  if (!result.data.byteLength) throw new Error("Empty conversion result");
  const dot = pictureName.lastIndexOf(".");
  const stem = (dot > 0 ? pictureName.substring(0, dot) : pictureName) || "picture";
  if (result.kind === "zip") {
    const songs = readConvertedChordProBatch(result.data);
    if (songs.length === 1) return [new File([songs[0]], `${stem}.chp`, { type: "text/plain" })];
    return songs.map((song, index) => new File([song], `${stem} (${index + 1}).chp`, { type: "text/plain" }));
  }
  if (result.kind === "chp") {
    const song = new TextDecoder("utf-8", { fatal: true }).decode(result.data);
    if (!song.trim()) throw new Error("Empty ChordPro result");
    return [new File([song], `${stem}.chp`, { type: "text/plain" })];
  }
  return [new File([result.data], `${stem}.mxl`, { type: "application/vnd.recordare.musicxml" })];
}
