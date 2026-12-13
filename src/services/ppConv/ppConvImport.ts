import { Unzip, UnzipInflate } from "fflate";
import { PP_CONV_AUDIO_OPERATION } from "../../../common/pp-conv";
import type { PpConvOperation, PpConvResult } from "./ppConvClient";

/** The importer's own way of reading a PDF (its text), offered next to the service's operations. */
export const PDF_TEXT_METHOD = "pdf-text";

const PICTURE_SUFFIXES = [".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tif", ".tiff", ".webp"];
const AUDIO_SUFFIXES = [".aac", ".aif", ".aiff", ".alac", ".amr", ".flac", ".m4a", ".mka", ".mp3", ".oga", ".ogg", ".opus", ".wav", ".wma"];
const VIDEO_SUFFIXES = [".3gp", ".avi", ".flv", ".m2ts", ".m4v", ".mkv", ".mov", ".mp4", ".mpeg", ".mpg", ".ogv", ".webm", ".wmv"];

function suffixOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.substring(dot).toLowerCase() : "";
}

export function isPictureFile(name: string): boolean {
  return PICTURE_SUFFIXES.includes(suffixOf(name));
}

export function recordingKind(fileName: string, mediaType: string): "audio" | "video" | null {
  if (mediaType.startsWith("audio/")) return "audio";
  if (mediaType.startsWith("video/")) return "video";
  const suffix = suffixOf(fileName);
  if (AUDIO_SUFFIXES.includes(suffix)) return "audio";
  if (VIDEO_SUFFIXES.includes(suffix)) return "video";
  return null;
}

/** pp-conv advertises common audio suffixes, and FFmpeg also reads other recordings. */
export function ppConvRecordingAccept(operations: readonly PpConvOperation[]): string[] {
  const operation = operations.find(({ id }) => id === PP_CONV_AUDIO_OPERATION);
  return operation ? ["audio/*", "video/*", ...new Set([...AUDIO_SUFFIXES, ...VIDEO_SUFFIXES, ...operation.input])] : [];
}

/**
 * Recordings go to `audio-song`. For pictures and PDFs, offer `auto` first, then PDF text
 * extraction and the operations that accept the suffix.
 */
export function ppConvImportMethods(fileName: string, operations: readonly PpConvOperation[], mediaType = ""): string[] {
  const suffix = suffixOf(fileName);
  const isPdf = suffix === ".pdf";
  if (!isPdf && !PICTURE_SUFFIXES.includes(suffix)) {
    const audio = operations.find(({ id }) => id === PP_CONV_AUDIO_OPERATION);
    return audio && (audio.input.includes(suffix) || recordingKind(fileName, mediaType)) ? [audio.id] : [];
  }
  const accepting = operations.filter((operation) => operation.id !== PP_CONV_AUDIO_OPERATION && operation.input.includes(suffix));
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

/** How fast (in seconds) the shown time follows a new estimate, at the start of a job. */
const ETA_FOLLOW_SECONDS = 12;
/** Below this many seconds per remaining 100 % of progress the countdown slows down. */
const ETA_SLOWDOWN_SECONDS = 30;
/** The recent pace is measured over about this long (but not before this much progress history). */
const ETA_RECENT_WINDOW_MS = 30_000;
const ETA_RECENT_MIN_WINDOW_MS = 15_000;
const ETA_RECENT_MIN_PERCENT = 2;
const ETA_MIN_SECONDS = 0.01;

/**
 * The remaining time as the importer shows it. The service reports progress only now and
 * then, but the work goes on in between, so the value counts down every second instead of
 * waiting for the next report (extrapolating from a stale percentage would make it grow).
 * A new report only moves the target the shown value follows, with a bounded speed, so
 * the display never jumps. Near zero the countdown slows down in proportion to the progress
 * still missing: it approaches zero but does not reach it while the job is far from done.
 *
 * The longer the job has run the more the target trusts the recent pace over the average
 * since the start (a slow start would otherwise keep the estimate high to the end), and
 * the faster the shown value follows a lower target.
 *
 * Newer pp-conv versions send their own estimate with the job (they know the stages ahead,
 * the device, whether the model is loaded, and how long such jobs took before): when one
 * comes it is the target instead of the extrapolated one, followed the same way.
 */
export class RemainingTimeEstimator {
  private since: number | null = null;
  private percent = 0;
  /** The progress reports of the last while, oldest first; the first is at least the window old when there is one that old. */
  private reports: { time: number; percent: number }[] = [];
  /** The latest estimate, counted down like the shown value. */
  private target = 0;
  private shown: number | null = null;
  private at = 0;

  /**
   * The service reported `percent` at `now` (call it for a running job), with its own estimate
   * of the remaining seconds when it gives one.
   */
  observe(now: number, percent: number, serviceSeconds: number | null = null): number | null {
    const fresh = this.shown === null;
    if (this.since === null) {
      this.since = now;
      this.reports.push({ time: now, percent });
    }
    if (serviceSeconds === null || !fresh) this.advance(now);
    if (percent !== this.percent) {
      this.percent = percent;
      this.reports.push({ time: now, percent });
      while (this.reports.length > 1 && this.reports[1].time <= now - ETA_RECENT_WINDOW_MS) this.reports.shift();
      if (serviceSeconds === null) this.retarget(now);
    }
    return serviceSeconds === null ? this.read() : this.follow(now, serviceSeconds);
  }

  /** The service's own estimate of the remaining seconds at `now` (also for a waiting job). */
  follow(now: number, seconds: number): number | null {
    const fresh = this.shown === null;
    if (!fresh) this.advance(now);
    this.target = Math.max(ETA_MIN_SECONDS, seconds);
    if (fresh) {
      this.shown = this.target;
      this.at = now;
    }
    return this.read();
  }

  /** The shown seconds at `now`; null while there is too little progress to tell. */
  advance(now: number): number | null {
    if (this.since === null && this.shown === null) return null;
    if (this.shown === null) {
      this.retarget(now);
      return this.read();
    }
    let left = (now - this.at) / 1000;
    if (left > 0) this.at = now;
    while (left > 0) {
      const dt = Math.min(left, 0.5);
      left -= dt;
      this.step(dt);
    }
    return this.read();
  }

  private read(): number | null {
    return this.shown === null ? null : Math.max(1, Math.ceil(this.shown - 1e-6));
  }

  /** The average-pace estimate, moved towards the one from the recent pace as the job progresses. */
  private estimate(now: number): number | null {
    const average = this.since === null ? null : estimateRemainingSeconds(this.since, now, this.percent);
    if (average === null) return null;
    const first = this.reports[0];
    const seconds = (now - first.time) / 1000;
    const progressed = this.percent - first.percent;
    if (now - first.time < ETA_RECENT_MIN_WINDOW_MS || progressed < ETA_RECENT_MIN_PERCENT) return average;
    const recent = ((100 - this.percent) * seconds) / progressed;
    const weight = Math.min(1, Math.max(0, this.percent / 100));
    return Math.ceil(average * (1 - weight) + recent * weight);
  }

  private retarget(now: number): void {
    const estimate = this.estimate(now);
    if (estimate === null) {
      if (this.percent >= 100) this.shown = null;
      return;
    }
    this.target = estimate;
    if (this.shown === null) {
      this.shown = estimate;
      this.at = now;
    }
  }

  private step(dt: number): void {
    const shown = this.shown ?? 0;
    const horizon = Math.max(0.5, (ETA_SLOWDOWN_SECONDS * (100 - this.percent)) / 100);
    const slowdown = (seconds: number) => Math.min(1, Math.max(0.02, seconds / horizon));
    // A lower target is followed more boldly as the job nears its end, a higher one always gently.
    const bold = this.target < shown ? Math.min(1, Math.max(0, this.percent / 100)) : 0;
    const followSeconds = Math.max(2, ETA_FOLLOW_SECONDS * (1 - bold));
    const maxFollow = Math.max(1, (0.05 + 0.15 * bold) * Math.max(shown, this.target));
    const follow = Math.max(-maxFollow, Math.min(maxFollow, (this.target - shown) / followSeconds));
    this.shown = Math.max(ETA_MIN_SECONDS, shown + dt * (follow - slowdown(shown)));
    this.target = Math.max(ETA_MIN_SECONDS, this.target - dt * slowdown(this.target));
  }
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
 * The files the importer continues with: one `.chp` or `.mxl` named after the source,
 * or the songs of a ZIP. Throws when the result cannot be used.
 */
export function ppConvResultFiles(result: PpConvResult, sourceName: string): File[] {
  if (!result.data.byteLength) throw new Error("Empty conversion result");
  const dot = sourceName.lastIndexOf(".");
  const stem = (dot > 0 ? sourceName.substring(0, dot) : sourceName) || "import";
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
