import { compareImageFingerprints, findImages } from "../../common/image-fingerprint";
import type { PlannedPicture } from "../../chordpro/instruction-pictures";
import { fingerprintsOfDataUrl, fingerprintsOfImage, getAllImages, getImage } from "./ImageStorage";
import type { ImageFit } from "../utils/imageFit";

/**
 * Finds this device's own copies of the pictures planned in songs (chordpro/instruction-pictures.ts).
 * A picture is given by its id in the image library, or by "ext:" and its path in the picture folder.
 */

export type PictureLookup =
  | { readonly status: "found"; readonly id: string }
  /** Only alike: the user has to tell which one it is, if any. */
  | { readonly status: "unsure"; readonly candidates: readonly string[] }
  | { readonly status: "missing" };

export interface LoadedPicture {
  readonly id: string;
  readonly dataUrl: string;
  readonly fit?: ImageFit;
}

interface LibraryEntry {
  readonly id: string;
  fingerprints?: readonly string[];
}

const PAIRS_KEY = "pp-picture-pairs";
/** What a reference means on this device may have changed. */
export const PICTURE_LOOKUPS_CHANGED = "pp-picture-lookups-changed";
const MAX_CANDIDATES = 6;
const MISSING: PictureLookup = { status: "missing" };

export function decidePicture(reference: string, images: readonly { id: string; fingerprints?: readonly string[] }[]): PictureLookup {
  const found = findImages(reference, images);
  if (!found.length) return MISSING;
  // The nearest first; two copies of the same picture are equally good
  if (found[0].comparison.likeness === "same") return { status: "found", id: found[0].image.id };
  return { status: "unsure", candidates: found.slice(0, MAX_CANDIDATES).map(({ image }) => image.id) };
}

function readPairs(): Record<string, string> {
  try {
    const pairs: unknown = JSON.parse(localStorage.getItem(PAIRS_KEY) ?? "{}");
    return pairs && typeof pairs === "object" && !Array.isArray(pairs) ? (pairs as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** The user's word that this picture is the one referred to; kept on this device only. */
export function pairPicture(reference: string, id: string): void {
  localStorage.setItem(PAIRS_KEY, JSON.stringify({ ...readPairs(), [reference]: id }));
  forgetLookups();
}

/** The references this picture stands for because it was paired with them. */
export function pairedReferences(id: string): string[] {
  return Object.entries(readPairs()).flatMap(([reference, paired]) => (paired === id ? [reference] : []));
}

/** Pairs references with pictures brought from another device, where this one would not find a picture for them. */
export function pairMissingReferences(references: ReadonlyMap<string, string>, library: readonly LibraryEntry[]): void {
  const pairs = readPairs();
  const missing = [...references].filter(([reference]) => {
    const paired = pairs[reference];
    if (paired && (paired.startsWith("ext:") || library.some(({ id }) => id === paired))) return false;
    return decidePicture(reference, library).status !== "found";
  });
  if (!missing.length) return;
  localStorage.setItem(PAIRS_KEY, JSON.stringify({ ...pairs, ...Object.fromEntries(missing) }));
  forgetLookups();
}

let library: Promise<LibraryEntry[]> | undefined;
let completeLibrary: Promise<LibraryEntry[]> | undefined;
const lookups = new Map<string, Promise<PictureLookup>>();

function forgetLookups(): void {
  lookups.clear();
  window.dispatchEvent(new CustomEvent(PICTURE_LOOKUPS_CHANGED));
}

if (typeof window !== "undefined") {
  window.addEventListener("pp-images-changed", () => {
    library = completeLibrary = undefined;
    forgetLookups();
  });
}

const readLibrary = () => (library ??= getAllImages().then((images) => images.map(({ id, fingerprints }) => ({ id, fingerprints }))));

async function completeEntries(entries: LibraryEntry[]): Promise<LibraryEntry[]> {
  for (const entry of entries) {
    if (entry.fingerprints) continue;
    const image = await getImage(entry.id);
    entry.fingerprints = image ? await fingerprintsOfImage(image) : [];
    // The interface goes on between two pictures
    await new Promise((resolve) => setTimeout(resolve));
  }
  return entries;
}

/** The library with every fingerprint: the first time this reads all pictures, one after the other. */
export const readCompleteLibrary = (): Promise<readonly LibraryEntry[]> => (completeLibrary ??= readLibrary().then(completeEntries));

/** Which of these references this device finds now, but would not without the images to be deleted: another copy may stay. */
export async function referencesLostWithout(references: readonly string[], deleted: ReadonlySet<string>): Promise<ReadonlySet<string>> {
  if (!references.length) return new Set();
  const pairs = readPairs();
  const entries = await readLibrary();
  const known = new Set(entries.map(({ id }) => id));
  const leaving = await completeEntries(entries.filter(({ id }) => deleted.has(id)));
  const missedAmong = (wanted: readonly string[], images: readonly LibraryEntry[]) =>
    wanted.filter((reference) => decidePicture(reference, images).status !== "found");
  const concerned = references.filter((reference) => {
    const paired = pairs[reference];
    if (paired && (paired.startsWith("ext:") || known.has(paired))) return deleted.has(paired);
    return decidePicture(reference, leaving).status === "found";
  });
  // Reading the rest of the library is slow the first time, so only when the pictures read already do not decide it
  const staying = entries.filter(({ id }) => !deleted.has(id));
  const unsure = missedAmong(concerned, staying);
  return new Set(unsure.length ? missedAmong(unsure, await completeEntries(staying)) : []);
}

async function findPicture(reference: string): Promise<PictureLookup> {
  const paired = readPairs()[reference];
  const known = await readLibrary();
  if (paired && (paired.startsWith("ext:") ? await loadPicture(paired) : known.some(({ id }) => id === paired)))
    return { status: "found", id: paired };
  const quick = decidePicture(reference, known);
  return quick.status === "found" ? quick : decidePicture(reference, await readCompleteLibrary());
}

export function lookUpPicture(reference: string): Promise<PictureLookup> {
  let lookup = lookups.get(reference);
  if (!lookup) {
    lookup = findPicture(reference).catch((error) => {
      console.error("PlannedPictures", "Failed to look up a picture", error);
      return MISSING;
    });
    lookups.set(reference, lookup);
  }
  return lookup;
}

export async function loadPicture(id: string): Promise<LoadedPicture | null> {
  if (id.startsWith("ext:")) {
    const dataUrl = await window.electronAPI?.readImageAsDataUrl?.(id.slice(4));
    return dataUrl ? { id, dataUrl } : null;
  }
  const image = await getImage(id);
  return image && { id, dataUrl: image.dataUrl, fit: image.fit };
}

/** The reference to a picture of this device; null when the picture cannot be read. */
export async function referToPicture(id: string): Promise<PlannedPicture | null> {
  if (id.startsWith("ext:")) {
    const picture = await loadPicture(id);
    const [reference] = picture ? await fingerprintsOfDataUrl(picture.dataUrl) : [];
    if (!reference) return null;
    // The folder is not searched: the path is the way back to the picture
    pairPicture(reference, id);
    return { reference, name: id.split(/[\\/]/).pop() ?? "" };
  }
  const image = await getImage(id);
  const fingerprints = image ? await fingerprintsOfImage(image) : [];
  const [reference] = fingerprints;
  if (!image || !reference) return null;
  // The library read earlier has to know it too, or the look-up would go through all the pictures
  const entry = (await library)?.find((known) => known.id === id);
  if (entry) entry.fingerprints = fingerprints;
  lookups.delete(reference);
  // An even picture is not recognized for sure even by itself, and an earlier pairing may name another one
  const paired = readPairs()[reference];
  if (paired ? paired !== id : compareImageFingerprints(reference, reference).likeness !== "same") pairPicture(reference, id);
  return { reference, name: image.name };
}
