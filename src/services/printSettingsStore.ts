import { readPersistedSettings, writePersistedSettings } from "./settingsStore";
import { resolvePrintSettings, type PrintSettings } from "./printSettings";

/** The print settings in `pp-settings`, carried over from the former `printing*` keys on first use. */
export function readPrintSettings(): PrintSettings {
  return resolvePrintSettings(readPersistedSettings() as Record<string, unknown>);
}

export function writePrintSettings(settings: PrintSettings): void {
  writePersistedSettings({ printSettings: settings });
}
