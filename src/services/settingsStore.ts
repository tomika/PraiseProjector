import type { Settings } from "../types";
import { PERSISTED_SETTINGS_KEY as SETTINGS_KEY, readPersistedSettingsText } from "../../common/persisted-settings";

export { readPersistedSettingsText };

/**
 * Single low-level owner of the persisted `pp-settings` blob.
 *
 * The app has TWO frontends — the full view (wrapped in `SettingsContext`) and the
 * new client view (which, when booted standalone via `client-view.tsx`, has NO
 * `SettingsContext` at all). Both, plus assorted non-React code (`DirectClientApi`,
 * `RestCore`), read and write the same `pp-settings` key, so the source of truth has
 * to be a plain module — not React state. `SettingsContext` is a *consumer* of this
 * store (it re-reads on the change event), not its authority.
 * The raw storage read lives in `common/persisted-settings.ts` for modules outside `src/`.
 */

/** Settings keys that can be written from outside `SettingsContext` (the session
 *  hub's feature toggles). `SettingsContext` re-reads exactly these on the change
 *  event so a client-view toggle is not clobbered by a later full-view save. */
export const SESSION_TOGGLE_KEYS = ["externalWebDisplayEnabled", "iWebEnabled", "ppdSessionEnabled"] as const;

/** Every boolean setting written from outside `SettingsContext`: the session
 *  toggles and the leader pickers' group-tree switch (both frontends write it
 *  with {@link writePersistedSettings}). `SettingsContext` re-reads these on the
 *  change event. */
export const EXTERNALLY_WRITTEN_BOOLEAN_KEYS = [
  ...SESSION_TOGGLE_KEYS,
  "leaderTreeView",
  "syncSettingsProfilesWithHost",
  "clientViewUseSongColours",
] as const;

/** Subscribes to one boolean of `pp-settings`, also when another frontend or
 *  window writes it. Returns an unsubscribe function. */
export function watchPersistedBoolean(key: (typeof EXTERNALLY_WRITTEN_BOOLEAN_KEYS)[number], onChange: (value: boolean) => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const handler = () => onChange(readPersistedSettings()[key] === true);
  window.addEventListener("pp-settings-changed", handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener("pp-settings-changed", handler);
    window.removeEventListener("storage", handler);
  };
}

/** Read the persisted settings object (raw, NOT merged with defaults). Returns an
 *  empty object when nothing is stored or storage is unavailable (embedded webviews). */
export function readPersistedSettings(): Partial<Settings> {
  try {
    const raw = readPersistedSettingsText();
    return raw ? (JSON.parse(raw) as Partial<Settings>) : {};
  } catch {
    return {};
  }
}

/**
 * The single low-level writer for `pp-settings`: merge `patch` into the persisted
 * object, persist it, and notify listeners via the `pp-settings-changed` event.
 * Returns the merged object. Safe to call without React / `SettingsContext`, so the
 * standalone client view and the full view share one source of truth.
 */
export function writePersistedSettings(patch: Partial<Settings>): Partial<Settings> {
  return writePersistedSettingsResult(patch).settings;
}

export interface PersistedSettingsWrite {
  /** The merged settings object (what readers see in memory). */
  settings: Partial<Settings>;
  /** False when storage was unavailable or rejected the write. */
  persisted: boolean;
}

/** {@link writePersistedSettings} that also reports whether the write reached storage,
 *  so a caller can tell a durable save from an in-memory-only update. */
export function writePersistedSettingsResult(patch: Partial<Settings>): PersistedSettingsWrite {
  const next = { ...readPersistedSettings(), ...patch };
  let persisted = false;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      persisted = true;
    }
  } catch {
    /* storage is optional in embedded webviews */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("pp-settings-changed"));
  return { settings: next, persisted };
}

/** Replaces the whole persisted object (keys missing from `next` are removed) and
 *  notifies listeners. Used by the settings profile switch, which has to drop the
 *  profile-level keys the target profile does not hold. */
export function replacePersistedSettings(next: Partial<Settings>): boolean {
  let persisted = false;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      persisted = true;
    }
  } catch {
    /* storage is optional in embedded webviews */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("pp-settings-changed"));
  return persisted;
}

const HARDWARE_LEGACY_BACKUP_KEY = "pp-hardware-input-legacy-backup";

/** Stores the one-time restore point of the legacy hardware fields. An existing
 *  backup is never replaced. Returns whether a backup is now in storage. */
export function writeHardwareLegacyBackup(backup: object): boolean {
  try {
    if (typeof window === "undefined" || !window.localStorage) return false;
    if (window.localStorage.getItem(HARDWARE_LEGACY_BACKUP_KEY) !== null) return true;
    window.localStorage.setItem(HARDWARE_LEGACY_BACKUP_KEY, JSON.stringify(backup));
    return true;
  } catch {
    return false;
  }
}

export function readHardwareLegacyBackup(): unknown {
  try {
    const raw = typeof window !== "undefined" ? window.localStorage?.getItem(HARDWARE_LEGACY_BACKUP_KEY) : null;
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** The light/dark theme preference, stored under `theme` in the `pp-settings`
 *  blob. It is shared by BOTH frontends — the full view (`ThemeContext`) and the
 *  client view — so the choice never diverges between them. */
export type ThemeSetting = Settings["theme"];

/** Read the shared theme preference, defaulting to "auto" when unset or invalid. */
export function readThemeSetting(): ThemeSetting {
  const { theme } = readPersistedSettings();
  return theme === "light" || theme === "dark" || theme === "auto" ? theme : "auto";
}

/** Write the shared theme preference (notifies listeners via `pp-settings-changed`). */
export function writeThemeSetting(theme: ThemeSetting): void {
  writePersistedSettings({ theme });
}
