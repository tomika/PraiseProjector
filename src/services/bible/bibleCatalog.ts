/**
 * The list of Bibles the project's site offers (`/bibles/catalog.json`). Everything about them comes
 * from there, their names, descriptions and legal notices included, so the offer can change without
 * a new version of the app.
 */

/** A text by language code. */
export type CatalogText = Readonly<Record<string, string>>;

export interface BibleDownload {
  /** The id the module gets when it is installed. */
  readonly id: string;
  /** In the folder of the catalog. */
  readonly file: string;
  readonly size: number;
  readonly sha256: string;
  readonly title: CatalogText;
  readonly about?: CatalogText;
  /** What has to be known before downloading it: licence, restrictions. */
  readonly notice?: CatalogText;
}

const MAX_TEXT_LENGTH = 1000;

function readText(value: unknown): CatalogText | undefined {
  if (!value || typeof value !== "object") return undefined;
  const texts = Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string" && !!entry[1].trim());
  return texts.length > 0 ? Object.fromEntries(texts.map(([language, text]) => [language, text.trim().slice(0, MAX_TEXT_LENGTH)])) : undefined;
}

/** The usable entries of the catalog; null when it is none. One this version cannot read is left out. */
export function parseBibleCatalog(value: unknown): BibleDownload[] | null {
  const bibles = value && typeof value === "object" ? (value as { bibles?: unknown }).bibles : undefined;
  if (!Array.isArray(bibles)) return null;
  const read = new Map<string, BibleDownload>();
  for (const item of bibles as unknown[]) {
    const { id, file, size, sha256, title, about, notice } = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const name = readText(title);
    if (typeof id !== "string" || !id || read.has(id) || !name) continue;
    if (typeof file !== "string" || !/^[\w-][\w.-]*\.zip$/.test(file)) continue;
    if (typeof size !== "number" || !(size > 0) || typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) continue;
    const [description, warning] = [readText(about), readText(notice)];
    read.set(id, { id, file, size, sha256, title: name, ...(description && { about: description }), ...(warning && { notice: warning }) });
  }
  return [...read.values()];
}

/** The text in this language, else in English, else in any. */
export function catalogText(text: CatalogText, language: string): string {
  return text[language] ?? text.en ?? Object.values(text)[0] ?? "";
}
