import type { Settings } from "../types";
import { applyProfilePatch, diffProfileDoc } from "../../common/settings-profiles-sync";
import { readPersistedSettings, replacePersistedSettings } from "./settingsStore";
import {
  ELIGIBLE_PROFILE_KEYS,
  activeSettingsProfile,
  pickProfileSettings,
  profileKeysOf,
  withProfileSettings,
  type ProfileSettings,
  type SettingsProfile,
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
/** The active profile's content was replaced from outside (synchronization): `pp-settings`
 *  already holds the new values. Detail: the changed setting keys. Holders of a settings
 *  copy update only these keys, so an open settings dialog keeps its other edits. */
export const SETTINGS_PROFILE_CONTENT_APPLIED_EVENT = "pp-settings-profile-content-applied";

export interface SettingsProfileContentAppliedDetail {
  keys: string[];
}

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
/** The signed-in cloud account whose profiles are listed (see `settingsProfileCloud/`); "" when none. */
let currentAccount = "";

/** The cloud account whose profiles are listed now ("" when none is signed in). */
export function readSettingsProfilesAccount(): string {
  return currentAccount;
}

/** Set by the account synchronization when the signed-in account changes. */
export function setSettingsProfilesAccount(login: string): void {
  currentAccount = login.trim();
}

/** The participants whose state a profile holds (the registered ones and the client view). */
export function knownSettingsProfileParticipants(): string[] {
  return Array.from(new Set([CLIENT_VIEW_PROFILE_PARTICIPANT, ...participants.keys()]));
}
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
  /** The cloud account to store it in; the signed-in account when omitted, null for a device profile. */
  account?: string | null;
}

/** Creates a profile and, by default, activates it. Returns its id. */
export function createSettingsProfile(options: CreateSettingsProfileOptions): string {
  const id = newSettingsProfileId();
  const current: Partial<Settings> = readPersistedSettings();
  writeState(
    addSettingsProfileState(
      readSettingsProfiles(),
      {
        id,
        name: options.name,
        color: options.color,
        source: options.source,
        account: options.account === undefined ? currentAccount : options.account,
      },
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
 *
 * With `base` (the state the dialog started from) only the dialog's own changes are
 * written over the stored state, so profiles that synchronization added, removed or
 * changed meanwhile keep those changes unless the dialog changed the same values.
 */
export function commitSettingsProfilesState(next: SettingsProfilesState, extrasTouched: ReadonlySet<string>, base?: SettingsProfilesState): void {
  const stored = readSettingsProfiles();
  const draft: SettingsProfilesState = {
    ...next,
    profiles: next.profiles.map((profile) => {
      if (extrasTouched.has(profile.id)) return profile;
      const current = (base ?? stored).profiles.find((item) => item.id === profile.id);
      return current ? { ...profile, extras: current.extras } : profile;
    }),
  };
  if (!base) {
    writeState({ ...draft, activeId: stored.activeId });
    return;
  }
  const baseById = new Map(base.profiles.map((profile) => [profile.id, profile]));
  const draftById = new Map(draft.profiles.map((profile) => [profile.id, profile]));
  const profiles: SettingsProfile[] = [];
  // Stored order first (keeps what synchronization added), then the dialog's new profiles.
  for (const profile of stored.profiles) {
    const before = baseById.get(profile.id);
    const after = draftById.get(profile.id);
    if (before && !after) continue; // deleted in the dialog
    profiles.push(before && after ? applyProfilePatch(profile, diffProfileDoc(before, after)) : profile);
  }
  for (const profile of draft.profiles) {
    if (!baseById.has(profile.id) && !profiles.some((item) => item.id === profile.id)) profiles.push(profile);
  }
  writeState({
    ...stored,
    scope: draft.scope,
    askAtStartup: draft.askAtStartup,
    profiles: profiles.length > 0 ? profiles : stored.profiles,
  });
}

// ── synchronization support ─────────────────────────────────────────────────────

/** The synchronized content of a profile. */
export interface SettingsProfileContent {
  name: string;
  color: string;
  settings: ProfileSettings;
  extras: Record<string, unknown>;
}

/** A profile's content; the active profile's comes from the live settings and participants. */
export function readSettingsProfileContent(id: string): SettingsProfileContent | null {
  const state = readSettingsProfiles();
  const profile = state.profiles.find((item) => item.id === id);
  if (!profile) return null;
  if (profile.id !== state.activeId) {
    return { name: profile.name, color: profile.color, settings: { ...profile.settings }, extras: { ...profile.extras } };
  }
  return {
    name: profile.name,
    color: profile.color,
    settings: pickProfileSettings(readPersistedSettings(), profileKeysOf(state)),
    extras: { ...profile.extras, ...captureExtras() },
  };
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Replaces a profile's synchronized content (and optionally other profile fields).
 * On the active profile the new values take effect at once: `pp-settings`, the
 * participants, then {@link SETTINGS_PROFILE_CONTENT_APPLIED_EVENT} with the changed keys.
 */
export function applySettingsProfileContent(
  id: string,
  content: SettingsProfileContent,
  fields: Partial<Pick<SettingsProfile, "remote" | "share" | "detachedFrom" | "detachedFromAccount" | "account">> = {}
): boolean {
  const state = readSettingsProfiles();
  const profile = state.profiles.find((item) => item.id === id);
  if (!profile) return false;
  const settings = pickProfileSettings(content.settings as Partial<Settings>, ELIGIBLE_PROFILE_KEYS);
  const next: SettingsProfile = { ...profile, ...fields, name: content.name, color: content.color, settings, extras: { ...content.extras } };
  writeState({ ...state, profiles: state.profiles.map((item) => (item.id === id ? next : item)) });
  if (id !== state.activeId) return true;

  const keys = profileKeysOf(state);
  const current = readPersistedSettings();
  const effective = withProfileSettings(current, settings, keys);
  const changedKeys = keys.filter((key) => !sameJson(current[key], effective[key]));
  if (changedKeys.length > 0) replacePersistedSettings(effective);
  for (const [participantId, participant] of participants) {
    try {
      if (sameJson(participant.capture(), content.extras[participantId])) continue;
      participant.apply(content.extras[participantId]);
    } catch {
      /* keep applying the others */
    }
  }
  if (changedKeys.length > 0 && typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<SettingsProfileContentAppliedDetail>(SETTINGS_PROFILE_CONTENT_APPLIED_EVENT, { detail: { keys: changedKeys } })
    );
  }
  return true;
}

/** Writes a transformed profile state (synchronization bookkeeping: mirrors, sharing, detaching). */
export function mutateSettingsProfiles(transform: (state: SettingsProfilesState) => SettingsProfilesState): SettingsProfilesState {
  const state = readSettingsProfiles();
  const next = transform(state);
  if (next !== state) writeState(next);
  return next;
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
