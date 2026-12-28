import { strToU8, unzipSync, Zip, ZipPassThrough } from "fflate";
import { findImages, type PlannedPicture } from "../../common/image-fingerprint";
import {
  formatPackageManifest,
  packagedFileName,
  PACKAGE_MANIFEST,
  parsePackageManifest,
  PicturePackageError,
  type PackagedPicture,
  type PicturePackageManifest,
} from "../../common/picture-package";
import {
  mergeIntoMessageCategories,
  readMessageCategories,
  type MessageCategory,
  type MessageCategoryMerge,
} from "../shared/message/messageCategories";
import { mergeIntoMessageHistory, parseMessageHistory, type MessageHistoryEntry, type MessageHistoryMerge } from "../shared/message/messageHistory";
import { IMAGE_FITS } from "../utils/imageFit";
import { fingerprintsOfDataUrl, fingerprintsOfImage, getImage, listImages, notifyImagesChanged, storeImage } from "./ImageStorage";
import { loadPicture, lookUpPicture, pairedReferences, pairMissingReferences, readCompleteLibrary } from "./plannedPictures";

/**
 * Takes pictures, earlier messages and message categories to another device in one file (common/picture-package.ts).
 * Pictures are given by their id in the image library, or by "ext:" and their path in the picture folder.
 */

/** Asked between two pictures: a true answer ends the work there. */
export type IsCancelled = () => boolean;
export type ReportProgress = (done: number, total: number) => void;

export interface PictureSelection {
  /** Each picture with the planned ones it stands for. */
  readonly pictures: ReadonlyMap<string, readonly string[]>;
  /** The names of the planned pictures this device does not have. */
  readonly lost: readonly string[];
  /** The size of those that stand in the picture folder, not in the library. */
  readonly folderBytes: number;
}

/** This device's own copies of planned pictures. */
export async function selectPlannedPictures(planned: readonly PlannedPicture[]): Promise<PictureSelection> {
  const pictures = new Map<string, string[]>();
  const lost: string[] = [];
  let folderBytes = 0;
  for (const { reference, name } of new Map(planned.map((picture) => [picture.reference, picture])).values()) {
    const lookup = await lookUpPicture(reference);
    if (lookup.status !== "found") {
      lost.push(name);
      continue;
    }
    if (lookup.id.startsWith("ext:") && !pictures.has(lookup.id)) folderBytes += dataUrlBytes((await loadPicture(lookup.id))?.dataUrl);
    pictures.set(lookup.id, [...(pictures.get(lookup.id) ?? []), reference]);
  }
  return { pictures, lost, folderBytes };
}

/** About how large the file in a base64 data URL is. */
const dataUrlBytes = (dataUrl = ""): number => Math.floor(((dataUrl.length - dataUrl.indexOf(",") - 1) * 3) / 4);

function bytesOfDataUrl(dataUrl: string): { bytes: Uint8Array; mimeType: string } {
  const comma = dataUrl.indexOf(",");
  const header = dataUrl.slice(5, comma);
  const body = dataUrl.slice(comma + 1);
  const mimeType = header.split(";")[0];
  if (!header.endsWith(";base64")) return { bytes: strToU8(decodeURIComponent(body)), mimeType };
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
  return { bytes, mimeType };
}

export interface PackagedMessages {
  readonly messages: readonly MessageHistoryEntry[];
  readonly categories: readonly MessageCategory[];
}

/** Makes the package; null when it was cancelled. */
export async function createPicturePackage(
  pictures: PictureSelection["pictures"],
  { messages, categories }: PackagedMessages,
  onProgress: ReportProgress,
  isCancelled: IsCancelled
): Promise<{ file: Blob; pictures: number } | null> {
  const parts: Blob[] = [];
  let pending: Uint8Array<ArrayBuffer>[] = [];
  let failure: Error | null = null;
  const zip = new Zip((error, data) => {
    if (error) failure = error;
    else pending.push(data as Uint8Array<ArrayBuffer>);
  });
  /** Pictures are compressed already, so they are only put after each other; the browser may keep the finished parts on disk. */
  const add = (name: string, bytes: Uint8Array) => {
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    entry.push(bytes, true);
    if (failure) throw failure;
    parts.push(new Blob(pending));
    pending = [];
  };

  const packed: PackagedPicture[] = [];
  let done = 0;
  for (const [id, planned] of pictures) {
    onProgress(done++, pictures.size);
    if (isCancelled()) return null;
    const stored = id.startsWith("ext:") ? null : await getImage(id);
    const picture = stored ?? (await loadPicture(id));
    // Deleted meanwhile
    if (!picture) continue;
    const { bytes, mimeType } = bytesOfDataUrl(picture.dataUrl);
    const name = stored?.name ?? id.split(/[\\/]/).pop() ?? "";
    const fingerprints = stored ? await fingerprintsOfImage(stored) : await fingerprintsOfDataUrl(picture.dataUrl);
    const references = [...new Set([...planned, ...pairedReferences(id)])];
    const file = packagedFileName(packed.length, name, mimeType);
    add(file, bytes);
    packed.push({ file, name, mimeType, fit: picture.fit, fingerprints, references });
    await new Promise((resolve) => setTimeout(resolve));
  }
  add(PACKAGE_MANIFEST, strToU8(formatPackageManifest({ pictures: packed, messages, categories })));
  zip.end();
  if (failure) throw failure;
  return { file: new Blob([...parts, ...pending], { type: "application/zip" }), pictures: packed.length };
}

export interface PackageImportReport extends MessageHistoryMerge, MessageCategoryMerge {
  /** Pictures new on this device. */
  readonly added: number;
  /** Pictures it already had. */
  readonly known: number;
  readonly failed: number;
  /** The browser gave no more room: the rest of the pictures was left out. */
  readonly full: boolean;
  readonly cancelled: boolean;
}

const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;
const MAX_PICTURE_BYTES = 200 * 1024 * 1024;

function readEntry(zip: Uint8Array, name: string, limit: number): Uint8Array<ArrayBuffer> | undefined {
  return unzipSync(zip, { filter: (entry) => entry.name === name && entry.originalSize <= limit })[name] as Uint8Array<ArrayBuffer> | undefined;
}

function readManifest(zip: Uint8Array): PicturePackageManifest {
  let bytes: Uint8Array | undefined;
  try {
    bytes = readEntry(zip, PACKAGE_MANIFEST, MAX_MANIFEST_BYTES);
  } catch {
    // Not even a zip
  }
  if (!bytes) throw new PicturePackageError("unknown");
  return parsePackageManifest(new TextDecoder().decode(bytes));
}

const isQuotaError = (error: unknown) => error instanceof DOMException && /quota/i.test(`${error.name} ${error.message}`);

/** Takes over what this device does not have yet. Throws a PicturePackageError for a file that is no package. */
export async function importPicturePackage(file: Blob, onProgress: ReportProgress, isCancelled: IsCancelled): Promise<PackageImportReport> {
  const zip = new Uint8Array(await file.arrayBuffer());
  const { pictures, messages, categories } = readManifest(zip);
  const library = pictures.length ? [...(await readCompleteLibrary())] : [];
  const sizes = pictures.length ? await listImages() : [];

  /** The library's own copy: the very same file, or a picture that is surely the same. */
  const findKnown = async (mimeType: string, dataUrl: () => Promise<string>, size: number, fingerprint: string | undefined) => {
    for (const image of sizes) {
      if (image.size === size && image.mimeType === mimeType && (await getImage(image.id))?.dataUrl === (await dataUrl())) return image.id;
    }
    const [nearest] = fingerprint ? findImages(fingerprint, library) : [];
    return nearest?.comparison.likeness === "same" ? nearest.image.id : undefined;
  };

  let [added, known, failed, done] = [0, 0, 0, 0];
  let full = false;
  let cancelled = false;
  const references = new Map<string, string>();
  const now = Date.now();
  try {
    for (const { file: path, name, mimeType, fit, fingerprints: packed, references: planned = [] } of pictures) {
      onProgress(done, pictures.length);
      if ((cancelled = isCancelled())) break;
      try {
        const bytes = readEntry(zip, path, MAX_PICTURE_BYTES);
        if (!bytes) throw new Error("Not in the package");
        const picture = new Blob([bytes], { type: mimeType });
        let read: Promise<string> | undefined;
        const dataUrl = () => (read ??= dataUrlOf(picture));
        const fingerprints = packed ?? (await fingerprintsOfDataUrl(await dataUrl()));
        let id = await findKnown(mimeType, dataUrl, bytes.length, fingerprints[0]);
        if (id) known++;
        else {
          // The library shows the latest first: the order of the package stays
          const stored = await storeImage({
            name,
            mimeType,
            dataUrl: await dataUrl(),
            size: bytes.length,
            fit: IMAGE_FITS.find((item) => item === fit),
            fingerprints: fingerprints.length ? [...fingerprints] : undefined,
            dateAdded: now - done,
          });
          id = stored.id;
          library.push({ id, fingerprints });
          sizes.push(stored);
          added++;
        }
        for (const reference of planned) references.set(reference, id);
      } catch (error) {
        console.warn("PicturePackage", `Picture not imported: ${name}`, error);
        if ((full = isQuotaError(error))) break;
        failed++;
      }
      done++;
    }
  } finally {
    pairMissingReferences(references, library);
    if (added) notifyImagesChanged();
  }
  const mergedCategories = mergeIntoMessageCategories(cancelled ? [] : readMessageCategories(categories));
  const merged = mergeIntoMessageHistory(cancelled ? [] : parseMessageHistory(JSON.stringify(messages)));
  return { added, known, failed, full, cancelled, ...mergedCategories, ...merged };
}

function dataUrlOf(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("Not readable"));
    reader.readAsDataURL(blob);
  });
}
