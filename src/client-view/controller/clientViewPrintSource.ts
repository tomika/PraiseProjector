/**
 * The client view's song view settings as the print window takes them over: read
 * from its persisted snapshot (the same one a restart restores), so the print
 * window needs neither the live store nor the window that opened it.
 */
import { PERSIST_KEY, PERSIST_VERSION, restoreDisplaySettings, type DisplaySettings } from "./ClientViewStore";
import type { PrintInstructionsMode } from "../../services/printSettings";

export interface ClientViewPrintSource {
  display: DisplaySettings;
  /** The wand: instructions, the song's comments, or neither. */
  instructions: PrintInstructionsMode;
}

/** The device-preference prefix of the REST/Direct client's storage (see `createDeviceApi`). */
const PREFERENCE_PREFIX = "pp-pref-";

/** The wand state of a persisted snapshot, as the print window's instructions choice. */
export function printInstructionsOfSnapshot(snapshot: { showInstructions?: unknown; showSongComments?: unknown }): PrintInstructionsMode {
  return snapshot.showInstructions === true ? "instructions" : snapshot.showSongComments === true ? "comments" : "off";
}

/** A snapshot's text taken over; null for anything that is not a current-version snapshot. */
export function parseClientViewPrintSource(raw: string | null | undefined): ClientViewPrintSource | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object" || parsed.version !== PERSIST_VERSION) return null;
    if (!parsed.displaySettings || typeof parsed.displaySettings !== "object") return null;
    return { display: restoreDisplaySettings(parsed.displaySettings), instructions: printInstructionsOfSnapshot(parsed) };
  } catch {
    return null;
  }
}

/** The stored client view settings of this device; the local database's snapshot first. */
export function readClientViewPrintSource(): ClientViewPrintSource | null {
  try {
    const storage = window.localStorage;
    const local = parseClientViewPrintSource(storage.getItem(PREFERENCE_PREFIX + PERSIST_KEY));
    if (local) return local;
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(`${PREFERENCE_PREFIX}${PERSIST_KEY}-`) || key.includes("transition")) continue;
      const other = parseClientViewPrintSource(storage.getItem(key));
      if (other) return other;
    }
  } catch {
    /* storage is optional in embedded webviews */
  }
  return null;
}
