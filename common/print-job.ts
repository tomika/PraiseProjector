/**
 * What the print window asks the Electron main process for: a native print job or
 * a PDF file, for a page size given in portrait micrometres plus an orientation.
 * Pure, so the main process can validate the untrusted IPC payload and tests can
 * run without Electron.
 */

export interface PrintJobOptions {
  /** The page in portrait orientation, in micrometres (what `webContents.print` takes). */
  pageSize: { widthMicrons: number; heightMicrons: number };
  landscape: boolean;
}

export interface PrintPdfOptions extends PrintJobOptions {
  /** The file name the save dialog starts with, without a folder. */
  suggestedName: string;
}

export interface PrintJobResult {
  ok: boolean;
  /** Set when `ok` is false; a cancelled dialog is `cancelled` instead. */
  error?: string;
  cancelled?: boolean;
  /** The file a PDF was written to. */
  filePath?: string;
}

/** Smallest and largest page edge accepted: 50 mm to 1 m. */
const MIN_PAGE_MICRONS = 50_000;
const MAX_PAGE_MICRONS = 1_000_000;

function parsePageSize(raw: unknown): PrintJobOptions["pageSize"] | null {
  if (!raw || typeof raw !== "object") return null;
  const { widthMicrons, heightMicrons } = raw as Record<string, unknown>;
  const valid = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= MIN_PAGE_MICRONS && value <= MAX_PAGE_MICRONS;
  return valid(widthMicrons) && valid(heightMicrons) ? { widthMicrons: Math.round(widthMicrons), heightMicrons: Math.round(heightMicrons) } : null;
}

/** A print job request checked field by field; null when it is not one. */
export function parsePrintJob(raw: unknown): PrintJobOptions | null {
  if (!raw || typeof raw !== "object") return null;
  const { pageSize, landscape } = raw as Record<string, unknown>;
  const size = parsePageSize(pageSize);
  if (!size || typeof landscape !== "boolean") return null;
  return { pageSize: size, landscape };
}

/** A PDF request: a print job plus a file name that cannot leave the chosen folder. */
export function parsePrintPdf(raw: unknown): PrintPdfOptions | null {
  const job = parsePrintJob(raw);
  if (!job) return null;
  const suggested = (raw as Record<string, unknown>).suggestedName;
  return { ...job, suggestedName: safePdfFileName(typeof suggested === "string" ? suggested : "") };
}

/** A file name for the PDF: no path, no characters Windows refuses, always `.pdf`. */
export function safePdfFileName(name: string): string {
  const base =
    name
      .replace(/[\\/:*?"<>|]/g, " ")
      .replace(/\p{Cc}/gu, " ")
      .replace(/\s+/g, " ")
      .replace(/^[ .]+|[ .]+$/g, "")
      .slice(0, 120) || "song";
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`;
}
