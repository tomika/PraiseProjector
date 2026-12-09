import type { Settings } from "../types";
import { readPersistedSettings, replacePersistedSettings } from "./settingsStore";
import {
  activeSettingsProfile,
  cycledSettingsProfileId,
  findBoundSettingsProfile,
  newSettingsProfileId,
  type SettingsProfileMetaPatch,
  addSettingsProfileState,
  normalizeSettingsProfilesState,
  recordSettingsProfileExtraState,
  removeSettingsProfileState,
  switchSettingsProfileState,
  updateSettingsProfileState,
  type SettingsProfileSource,
  type SettingsProfilesState,
} from "./settingsProfileModel";

/**
 * Storage and runtime side of the settings profiles (see `settingsProfileModel.ts`).
 * Plain module, no React and no Electron: both frontends and the standalone client
 * view use it, like `settingsStore.ts`.
 */

const STORAGE_KEY = "pp-settings-profiles";
/** The profile list or the active profile changed. */
export const SETTINGS_PROFILES_CHANGED_EVENT = "pp-settings-profiles-changed";
/** Another profile became active; `pp-settings` already holds its values. Holders of
 *  a full in-memory settings copy (`SettingsContext`) reload on it. */
export const SETTINGS_PROFILE_SWITCHED_EVENT = "pp-settings-profile-switched";

/** Participant id of the client view (its display settings). */
export const CLIENT_VIEW_PROFILE_PARTICIPANT = "client-view";

/** Per-profile state kept outside `pp-settings` by a live component. */
export interface SettingsProfileParticipant {
  /** The present state, stored into the profile being left. */
  capture(): unknown;
  /** Apply the activated profile's state; undefined means "use the defaults". */
  apply(value: unknown): void;
}

const participants = new Map<string, SettingsProfileParticipant>();
let cachedText: string | null | undefined;
let cachedState: SettingsProfilesState | null = null;

function readText(): string | null {
  try {
    return typeof window !== "undefined" ? (window.localStorage?.getItem(STORAGE_KEY) ?? null) : null;
  } catch {
    return null;
  }
}

/** The stored profiles (memoized per stored text, so it is stable for React). */
export function readSettingsProfiles(): SettingsProfilesState {
  const text = readText();
  if (cachedState && text === cachedText) return cachedState;
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  cachedText = text;
  cachedState = normalizeSettingsProfilesState(parsed);
  return cachedState;
}

export function readActiveSettingsProfileId(): string {
  return readSettingsProfiles().activeId;
}

function writeState(state: SettingsProfilesState): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const text = JSON.stringify(state);
      window.localStorage.setItem(STORAGE_KEY, text);
      cachedText = text;
      cachedState = state;
    }
  } catch {
    /* storage is optional in embedded webviews */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SETTINGS_PROFILES_CHANGED_EVENT));
}

function captureExtras(): Record<string, unknown> {
  const extras: Record<string, unknown> = {};
  for (const [id, participant] of participants) {
    try {
      extras[id] = participant.capture();
    } catch {
      /* a failing participant must not block the switch */
    }
  }
  return extras;
}

/** Registers a live participant; returns the unregister function. */
export function registerSettingsProfileParticipant(id: string, participant: SettingsProfileParticipant): () => void {
  participants.set(id, participant);
  return () => {
    if (participants.get(id) === participant) participants.delete(id);
  };
}

/** The active profile's stored state of one participant. */
export function readActiveSettingsProfileExtra(participantId: string): unknown {
  return activeSettingsProfile(readSettingsProfiles()).extras[participantId];
}

/** Keeps the active profile's copy of a participant's state current, so a switch made
 *  while the participant is not mounted still finds its latest state. */
export function recordSettingsProfileExtra(participantId: string, value: unknown): void {
  const state = readSettingsProfiles();
  const previous = activeSettingsProfile(state).extras[participantId];
  if (JSON.stringify(previous) === JSON.stringify(value)) return;
  writeState(recordSettingsProfileExtraState(state, participantId, value));
}

/** Activates a profile. Returns false when it is unknown or already active. */
export function switchSettingsProfile(targetId: string): boolean {
  const result = switchSettingsProfileState(readSettingsProfiles(), readPersistedSettings(), captureExtras(), targetId);
  if (!result) return false;
  writeState(result.state);
  replacePersistedSettings(result.settings);
  for (const [id, participant] of participants) {
    try {
      participant.apply(result.target.extras[id]);
    } catch {
      /* keep switching the others */
    }
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SETTINGS_PROFILE_SWITCHED_EVENT));
  return true;
}

export interface CreateSettingsProfileOptions {
  name: string;
  color: string;
  source: SettingsProfileSource;
  /** Switch to the new profile right away (default). */
  activate?: boolean;
}

/** Creates a profile and, by default, activates it. Returns its id. */
export function createSettingsProfile(options: CreateSettingsProfileOptions): string {
  const id = newSettingsProfileId();
  const current: Partial<Settings> = readPersistedSettings();
  writeState(
    addSettingsProfileState(
      readSettingsProfiles(),
      { id, name: options.name, color: options.color, source: options.source },
      current,
      captureExtras()
    )
  );
  if (options.activate !== false) switchSettingsProfile(id);
  return id;
}

export function updateSettingsProfile(id: string, patch: SettingsProfileMetaPatch): void {
  writeState(updateSettingsProfileState(readSettingsProfiles(), id, patch));
}

/** Deletes an inactive profile. Returns false when it cannot be deleted. */
export function deleteSettingsProfile(id: string): boolean {
  const state = readSettingsProfiles();
  const next = removeSettingsProfileState(state, id);
  if (next === state) return false;
  writeState(next);
  return true;
}

/** Subscribes to profile list / active profile changes, also from other windows. */
export function subscribeSettingsProfiles(listener: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  window.addEventListener(SETTINGS_PROFILES_CHANGED_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SETTINGS_PROFILES_CHANGED_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Activates the next (or previous) profile, cycling. Returns false with a single profile. */
export function cycleSettingsProfile(direction: 1 | -1): boolean {
  const id = cycledSettingsProfileId(readSettingsProfiles(), direction);
  return id !== null && switchSettingsProfile(id);
}

/** Activates the profile bound to a user who just signed in or a leader just selected. */
export function applySettingsProfileBinding(binding: { user?: string | null; leaderId?: string | null }): boolean {
  const profile = findBoundSettingsProfile(readSettingsProfiles(), binding);
  return !!profile && switchSettingsProfile(profile.id);
}

/**
 * Writes the settings dialog's edited profile state. Participant state the dialog did
 * not touch is taken from storage, because a live participant may have recorded a
 * newer copy meanwhile. `activeId` must still be the stored one: switching is a
 * separate step ({@link switchSettingsProfile}).
 */
export function commitSettingsProfilesState(next: SettingsProfilesState, extrasTouched: ReadonlySet<string>): void {
  const stored = readSettingsProfiles();
  writeState({
    ...next,
    activeId: stored.activeId,
    profiles: next.profiles.map((profile) => {
      if (extrasTouched.has(profile.id)) return profile;
      const current = stored.profiles.find((item) => item.id === profile.id);
      return current ? { ...profile, extras: current.extras } : profile;
    }),
  });
}

// ── startup question ────────────────────────────────────────────────────────────

const STARTUP_ASKED_KEY = "pp-settings-profile-startup-asked";

/** True once per app session when the device asks which profile to use. */
export function shouldAskSettingsProfileAtStartup(): boolean {
  const state = readSettingsProfiles();
  if (!state.askAtStartup || state.profiles.length < 2) return false;
  try {
    return typeof window !== "undefined" && window.sessionStorage?.getItem(STARTUP_ASKED_KEY) !== "1";
  } catch {
    return true;
  }
}

/** Records that the startup question was answered in this app session (reloads do not ask again). */
export function markSettingsProfileStartupAsked(): void {
  try {
    window.sessionStorage?.setItem(STARTUP_ASKED_KEY, "1");
  } catch {
    /* without session storage a reload asks again */
  }
}
