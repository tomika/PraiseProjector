/**
 * The file that takes background pictures and earlier messages from one device to another (pure):
 * an ordinary zip with the pictures in it, so that any program can open them, and a manifest.
 */

import { isImageFingerprint } from "./image-fingerprint";

const FORMAT = "praiseprojector-pictures";
const VERSION = 1;

export const PACKAGE_MANIFEST = "manifest.json";

export interface PackagedPicture {
  /** Its path in the zip. */
  readonly file: string;
  readonly name: string;
  readonly mimeType: string;
  /** The picture's own fit on the projection. */
  readonly fit?: string;
  readonly fingerprints?: readonly string[];
  /** The planned pictures it stood for on the device it comes from, also those it was paired with by hand. */
  readonly references?: readonly string[];
}

export interface PicturePackageManifest {
  readonly pictures: readonly PackagedPicture[];
  /** Entries of the message history, checked by their own reader. */
  readonly messages: readonly unknown[];
  /** Message categories, checked by their own reader; versions up to 2.0.117 leave them out. */
  readonly categories?: readonly unknown[];
}

/** unknown = no such package; newer = made by a version that writes them another way. */
export type PicturePackageProblem = "unknown" | "newer";

export class PicturePackageError extends Error {
  constructor(readonly problem: PicturePackageProblem) {
    super(`Picture package: ${problem}`);
  }
}

export function formatPackageManifest({ pictures, messages, categories = [] }: PicturePackageManifest): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, pictures, messages, ...(categories.length > 0 && { categories }) }, null, 1);
}

const fingerprintList = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isImageFingerprint) : []);

export function parsePackageManifest(text: string): PicturePackageManifest {
  let data: Record<string, unknown> | null;
  try {
    data = JSON.parse(text) as Record<string, unknown> | null;
  } catch {
    throw new PicturePackageError("unknown");
  }
  if (data?.format !== FORMAT || typeof data.version !== "number") throw new PicturePackageError("unknown");
  if (data.version > VERSION) throw new PicturePackageError("newer");
  const pictures = (Array.isArray(data.pictures) ? data.pictures : []).flatMap((item: Record<string, unknown> | null): PackagedPicture[] => {
    if (typeof item?.file !== "string" || typeof item.mimeType !== "string" || !/^image\/[\w.+-]+$/.test(item.mimeType)) return [];
    const fingerprints = fingerprintList(item.fingerprints);
    const references = fingerprintList(item.references);
    return [
      {
        file: item.file,
        name: typeof item.name === "string" ? item.name : "",
        mimeType: item.mimeType,
        ...(typeof item.fit === "string" && { fit: item.fit }),
        ...(fingerprints.length > 0 && { fingerprints }),
        ...(references.length > 0 && { references }),
      },
    ];
  });
  return {
    pictures,
    messages: Array.isArray(data.messages) ? data.messages : [],
    ...(Array.isArray(data.categories) && { categories: data.categories }),
  };
}

const EXTENSIONS: Readonly<Record<string, string>> = { "image/jpeg": "jpg", "image/svg+xml": "svg" };

/** A name every system can unpack, unique by its number. */
export function packagedFileName(index: number, name: string, mimeType: string): string {
  const base = name
    .replace(/\.[^.]*$/, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "_")
    .slice(0, 60)
    .replace(/[. ]+$/, "");
  const extension = EXTENSIONS[mimeType] ?? mimeType.replace(/^image\//, "").replace(/\W+/g, "");
  return `images/${String(index + 1).padStart(3, "0")}${base && ` ${base}`}.${extension}`;
}
