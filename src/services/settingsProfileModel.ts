import type { Settings } from "../types";
import { LEGACY_STRIP_COVERS_SONG_KEY, normalizeOptionsStripPlacement } from "../shared/optionsStripPlacement";
import {
  isProfileShareMode,
  normalizeProfileClientRights,
  type ProfileClientRight,
  type ProfileShareMode,
} from "../../common/settings-profiles-sync";

/**
 * Settings profiles: several people take turns on one device, each with their own
 * personal settings. Pure state logic; storage and events live in `settingsProfiles.ts`.
 *
 * Settings are split in two levels:
 *  - device level: everything that belongs to the machine (projector monitor,
 *    webserver, services, performance, logging, update channel). Switching profile
 *    never changes these.
 *  - profile level: the keys in {@link SETTINGS_PROFILE_KEYS} (theme, interface
 *    language and the client view's own settings) by default.
 *
 * {@link OPTIONAL_PROFILE_KEYS} (the full view's own settings, the projection look)
 * are device level by default.
 * Per device, any eligible key can be moved to the other level ({@link SettingsProfilesState.scope}).
 * The lists are explicit, so a newly added setting stays device level until it is
 * consciously added here.
 *
 * `pp-settings` keeps holding the effective settings, so every existing reader stays
 * as it is. A switch stores the profile-level keys of `pp-settings` into the profile
 * being left and writes the target profile's values in their place. A key the target
 * profile does not hold is removed, so its default applies.
 *
 * Besides `pp-settings`, participants (the client view's display settings, for
 * example) keep their own per-profile state in {@link SettingsProfile.extras}.
 */

export const SETTINGS_PROFILE_KEYS = [
  // What the client view itself changes (its display settings travel as the
  // client view participant's state in `extras`).
  "theme",
  "language",
  "clientViewChordTransitions",
  "clientViewUseSongColours",
  "clientViewKeepOptionsOpenInLandscape",
  "clientViewCloseOptionsOnPortrait",
  "clientViewAlwaysShowPlaylistActions",
  "clientViewSongViewPerMode",
  "clientViewSongViewPerOrientation",
  "clientViewZoomFontSizePerOrientation",
  "clientViewOptionsGripTap",
  "clientViewOptionsStripPlacement",
  "clientViewOptionsBarOpacity",
  "clientViewOptionsPanelOpacity",
  "clientViewOptionsGripOpacity",
  "clientViewOptionsGripActiveOpacity",
  "clientViewListRowFontSize",
  "clientViewPitchPicker",
] as const satisfies readonly (keyof Settings)[];

/** Keys that are device level unless the device moves them to the profiles: the full view's own settings and the projection look. */
export const OPTIONAL_PROFILE_KEYS = [
  // Look of the full view
  "baseFontSize",
  "fontSizeMode",
  "useFontAwesomeIcons",
  "showTooltips",
  "suggestTutorialAtStartup",
  "showCloudNetworkErrorToasts",
  "automaticViewSwitch",
  "previewPanelCollapseMode",
  "realSectionPreview",
  "previewFontInSections",
  // Editor
  "editorChordSystem",
  "instructionsColourRailSide",
  "instructionsPictureEditing",
  // Text colours in every view
  "textColourContrast",
  "hideChordsInReadonlyEditor",
  "metaLayoutInReadonlyEditor",
  "musicBesideTitleInReadonlyEditor",
  "hideMetaLabelsInReadonlyEditor",
  "sectionHighlightInEditor",
  "sectionSelByEditorLineSel",
  "sectionSelByEditorDblclk",
  "useSectionColoring",
  "verseSectionColor",
  "chorusSectionColor",
  "bridgeSectionColor",
  "chordProStyles",
  "scoreDefaults",
  // Song list and search
  "defaultSongLanguage",
  "songLanguageFilter",
  "preferenceFilter",
  "songListShowMarked",
  "songListShowSongs",
  "songListShowTextOnly",
  "songListShowScoreOnly",
  "songListOrder",
  "showHeldSongs",
  "leaderTreeView",
  "fullViewPlaylistShowButtons",
  "fullViewPlaylistShowKey",
  "playlistShowUnreachableVersionMarks",
  "searchMaxResults",
  "traditionalSearchCaseSensitive",
  "traditionalSearchWholeWords",
  // Printing
  "printSettings",
  // Hardware control (keyboard / MIDI bindings)
  "hardwareInput",
  // Projection look
  "displayFontName",
  "displayFontSize",
  "displayFontAlign",
  "displayFontBold",
  "displayFontItalic",
  "displayFontUnderline",
  "displayTextShadowEnabled",
  "projectionUseSongColours",
  "textBandOpacity",
  "keepMessagePicture",
  "keepSectionPicture",
  "displayTextShadowOffset",
  "displayTextShadowBlur",
  "displayTextShadowColor",
  "displayTextShadowOpacity",
  "backgroundColor",
  "textColor",
  "textBorderColor",
  "textBorderWidth",
  "selectedBackgroundImageId",
  "backgroundImageFit",
] as const satisfies readonly (keyof Settings)[];

export type DefaultProfileKey = (typeof SETTINGS_PROFILE_KEYS)[number];
export type SettingsProfileKey = DefaultProfileKey | (typeof OPTIONAL_PROFILE_KEYS)[number];
export type ProfileSettings = Partial<Pick<Settings, SettingsProfileKey>>;
export type SettingsKeyScope = "profile" | "device";

export const ELIGIBLE_PROFILE_KEYS: readonly SettingsProfileKey[] = [...SETTINGS_PROFILE_KEYS, ...OPTIONAL_PROFILE_KEYS];

export interface SettingsProfile {
  id: string;
  /** Empty for the built-in default profile: the UI shows its localized name. */
  name: string;
  color: string;
  /** The profile-level settings stored while another profile is active. */
  settings: ProfileSettings;
  /** Participant state kept outside `pp-settings`, keyed by participant id. */
  extras: Record<string, unknown>;
  /** Activated when this user signs in (compared case-insensitively). */
  bindUser?: string;
  /** Activated when this leader gets selected. */
  bindLeaderId?: string;
  /** Host side: the profile is shared with the clients of this device (absent: not shared). */
  share?: ProfileShareMode;
  /** Client side: a copy of a host's shared profile, kept in sync while following that host. */
  remote?: SettingsProfileRemote;
  /** A former host profile that the host deleted or stopped sharing (the host's name). */
  detachedFrom?: string;
  /** A former account profile that was deleted from the account on another device (the account's login). */
  detachedFromAccount?: string;
  /**
   * The cloud account (login) this profile belongs to: it is synchronized with the
   * account's other devices and listed only while that account is signed in.
   * Absent: a device profile. Never set on the built-in default profile or a mirror.
   */
  account?: string;
}

/** Whether two account logins name the same account (logins compare case-insensitively). */
export function sameSettingsProfileAccount(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
}

/** The host a mirrored profile belongs to and what this device may do with it. */
export interface SettingsProfileRemote {
  hostId: string;
  hostName: string;
  /** The profile's id on the host. */
  remoteId: string;
  share: ProfileShareMode;
  /** This device's rights on the host. */
  rights: ProfileClientRight[];
}

/** Whether this device may change the values of a mirrored profile on its host. */
export function canEditRemoteProfile(remote: SettingsProfileRemote): boolean {
  return remote.share === "edit" && remote.rights.includes("edit");
}

/** Whether this device may do `right` (rename, delete) with a mirrored profile on its host. */
export function hasRemoteProfileRight(remote: SettingsProfileRemote, right: ProfileClientRight): boolean {
  return remote.share === "edit" && remote.rights.includes(right);
}

export interface SettingsProfilesState {
  version: 1;
  activeId: string;
  profiles: SettingsProfile[];
  /** Per-device level overrides of eligible keys (only the ones differing from the default). */
  scope: Partial<Record<SettingsProfileKey, SettingsKeyScope>>;
  /** Ask at app start which profile to use (only asked with more than one profile). */
  askAtStartup: boolean;
}

export type SettingsProfileSource = "current" | "defaults";
export type SettingsProfileNameError = "empty" | "taken";

export const DEFAULT_SETTINGS_PROFILE_ID = "default";
export const SETTINGS_PROFILE_NAME_MAX_LENGTH = 40;
export const SETTINGS_PROFILE_COLORS = ["#4a7bd0", "#2e9e6a", "#d08a2e", "#c24a6b", "#8a5cc7", "#2a9bb3", "#b5a12c", "#7a7a7a"] as const;

const DEFAULT_KEY_SET: ReadonlySet<string> = new Set(SETTINGS_PROFILE_KEYS);
const ELIGIBLE_KEY_SET: ReadonlySet<string> = new Set(ELIGIBLE_PROFILE_KEYS);

export function isEligibleProfileKey(key: string): key is SettingsProfileKey {
  return ELIGIBLE_KEY_SET.has(key);
}

export function defaultKeyScope(key: SettingsProfileKey): SettingsKeyScope {
  return DEFAULT_KEY_SET.has(key) ? "profile" : "device";
}

export function keyScope(state: SettingsProfilesState, key: SettingsProfileKey): SettingsKeyScope {
  return state.scope[key] ?? defaultKeyScope(key);
}

/** The keys that are profile level on this device. */
export function profileKeysOf(state: SettingsProfilesState): SettingsProfileKey[] {
  return ELIGIBLE_PROFILE_KEYS.filter((key) => keyScope(state, key) === "profile");
}

export function initialSettingsProfilesState(): SettingsProfilesState {
  return {
    version: 1,
    activeId: DEFAULT_SETTINGS_PROFILE_ID,
    profiles: [{ id: DEFAULT_SETTINGS_PROFILE_ID, name: "", color: SETTINGS_PROFILE_COLORS[0], settings: {}, extras: {} }],
    scope: {},
    askAtStartup: false,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function normalizeRemote(raw: unknown): SettingsProfileRemote | undefined {
  if (!isRecord(raw)) return undefined;
  const { hostId, hostName, remoteId, share } = raw;
  if (typeof hostId !== "string" || !hostId || typeof remoteId !== "string" || !remoteId || !isProfileShareMode(share)) return undefined;
  return { hostId, hostName: typeof hostName === "string" ? hostName : "", remoteId, share, rights: normalizeProfileClientRights(raw.rights) };
}

function normalizeProfile(item: Record<string, unknown>, id: string): SettingsProfile {
  const profile: SettingsProfile = {
    id,
    name: typeof item.name === "string" ? item.name.trim().slice(0, SETTINGS_PROFILE_NAME_MAX_LENGTH) : "",
    color: typeof item.color === "string" && item.color ? item.color : SETTINGS_PROFILE_COLORS[0],
    settings: isRecord(item.settings) ? pickProfileSettings(item.settings as Partial<Settings>, ELIGIBLE_PROFILE_KEYS) : {},
    extras: isRecord(item.extras) ? { ...item.extras } : {},
  };
  const bindUser = optionalText(item.bindUser);
  const bindLeaderId = optionalText(item.bindLeaderId);
  if (bindUser) profile.bindUser = bindUser;
  if (bindLeaderId) profile.bindLeaderId = bindLeaderId;
  if (isProfileShareMode(item.share)) profile.share = item.share;
  const remote = normalizeRemote(item.remote);
  if (remote) profile.remote = remote;
  const detachedFrom = optionalText(item.detachedFrom);
  if (detachedFrom && !remote) profile.detachedFrom = detachedFrom;
  const detachedFromAccount = optionalText(item.detachedFromAccount);
  if (detachedFromAccount && !remote) profile.detachedFromAccount = detachedFromAccount;
  const account = optionalText(item.account);
  if (account && !remote && id !== DEFAULT_SETTINGS_PROFILE_ID) profile.account = account;
  return profile;
}

function normalizeScope(raw: unknown): SettingsProfilesState["scope"] {
  const scope: SettingsProfilesState["scope"] = {};
  if (!isRecord(raw)) return scope;
  for (const [key, value] of Object.entries(raw)) {
    if (isEligibleProfileKey(key) && (value === "profile" || value === "device") && value !== defaultKeyScope(key)) scope[key] = value;
  }
  return scope;
}

/** Validates stored state; always returns at least one profile and a valid active id. */
export function normalizeSettingsProfilesState(raw: unknown): SettingsProfilesState {
  if (!isRecord(raw) || !Array.isArray(raw.profiles)) return initialSettingsProfilesState();
  const seen = new Set<string>();
  const profiles: SettingsProfile[] = [];
  for (const item of raw.profiles) {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    profiles.push(normalizeProfile(item, item.id));
  }
  if (profiles.length === 0) return initialSettingsProfilesState();
  const activeId = typeof raw.activeId === "string" && seen.has(raw.activeId) ? raw.activeId : profiles[0].id;
  return { version: 1, activeId, profiles, scope: normalizeScope(raw.scope), askAtStartup: raw.askAtStartup === true };
}

export function activeSettingsProfile(state: SettingsProfilesState): SettingsProfile {
  return state.profiles.find((profile) => profile.id === state.activeId) ?? state.profiles[0];
}

/** The `keys` part of a settings object (the default profile keys when omitted). */
export function pickProfileSettings(settings: Partial<Settings>, keys: readonly SettingsProfileKey[] = SETTINGS_PROFILE_KEYS): ProfileSettings {
  const picked: Record<string, unknown> = {};
  for (const key of keys) {
    if (settings[key] !== undefined) picked[key] = settings[key];
  }
  // A profile stored before clientViewOptionsStripPlacement replaced the boolean
  // clientViewOptionsStripCoversSong keeps its choice.
  const legacyCoversSong = (settings as Record<string, unknown>)[LEGACY_STRIP_COVERS_SONG_KEY];
  if (
    keys.includes("clientViewOptionsStripPlacement") &&
    picked.clientViewOptionsStripPlacement === undefined &&
    typeof legacyCoversSong === "boolean"
  ) {
    picked.clientViewOptionsStripPlacement = normalizeOptionsStripPlacement(undefined, legacyCoversSong);
  }
  return picked as ProfileSettings;
}

/** `settings` with its `keys` replaced by `profileSettings` (the ones it lacks removed). */
export function withProfileSettings(
  settings: Partial<Settings>,
  profileSettings: ProfileSettings,
  keys: readonly SettingsProfileKey[] = SETTINGS_PROFILE_KEYS
): Partial<Settings> {
  const replaced = new Set<string>(keys);
  // The replaced boolean goes with its successor, so it cannot stand in for a profile's default.
  if (replaced.has("clientViewOptionsStripPlacement")) replaced.add(LEGACY_STRIP_COVERS_SONG_KEY);
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (!replaced.has(key)) next[key] = value;
  }
  return { ...(next as Partial<Settings>), ...pickProfileSettings(profileSettings, keys) };
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
}

export function validateSettingsProfileName(state: SettingsProfilesState, name: string, exceptId?: string): SettingsProfileNameError | null {
  if (!name.trim()) return "empty";
  return state.profiles.some((profile) => profile.id !== exceptId && profile.name && sameName(profile.name, name)) ? "taken" : null;
}

/** `name`, or `name (2)`, `name (3)`, … whichever is not taken yet. */
export function uniqueSettingsProfileName(state: SettingsProfilesState, name: string): string {
  const base = name.trim().slice(0, SETTINGS_PROFILE_NAME_MAX_LENGTH - 5) || "?";
  if (!validateSettingsProfileName(state, base)) return base;
  for (let index = 2; ; index++) {
    const candidate = `${base} (${index})`;
    if (!validateSettingsProfileName(state, candidate)) return candidate;
  }
}

/** The first color not used by any profile (cycles when all are taken). */
export function nextSettingsProfileColor(state: SettingsProfilesState): string {
  const used = new Set(state.profiles.map((profile) => profile.color));
  return SETTINGS_PROFILE_COLORS.find((color) => !used.has(color)) ?? SETTINGS_PROFILE_COLORS[state.profiles.length % SETTINGS_PROFILE_COLORS.length];
}

/** The active profile with the current values stored into it. */
function captureActive(state: SettingsProfilesState, current: Partial<Settings>, extrasNow: Record<string, unknown>): SettingsProfile {
  const active = activeSettingsProfile(state);
  return { ...active, settings: pickProfileSettings(current, profileKeysOf(state)), extras: { ...active.extras, ...extrasNow } };
}

function replaceProfile(state: SettingsProfilesState, profile: SettingsProfile): SettingsProfile[] {
  return state.profiles.map((item) => (item.id === profile.id ? profile : item));
}

export interface SettingsProfileSwitch {
  state: SettingsProfilesState;
  /** The new effective `pp-settings` object. */
  settings: Partial<Settings>;
  target: SettingsProfile;
}

/**
 * Leaves the active profile (storing the current profile-level values and
 * participant state into it) and activates `targetId`. Null when the target is
 * unknown or already active.
 */
export function switchSettingsProfileState(
  state: SettingsProfilesState,
  current: Partial<Settings>,
  extrasNow: Record<string, unknown>,
  targetId: string
): SettingsProfileSwitch | null {
  if (targetId === state.activeId) return null;
  const target = state.profiles.find((profile) => profile.id === targetId);
  if (!target) return null;
  const left = captureActive(state, current, extrasNow);
  return {
    state: { ...state, activeId: target.id, profiles: replaceProfile(state, left) },
    settings: withProfileSettings(current, target.settings, profileKeysOf(state)),
    target,
  };
}

/** The profile after (or before) the active one, cycling; null with a single profile. */
export function cycledSettingsProfileId(state: SettingsProfilesState, direction: 1 | -1): string | null {
  if (state.profiles.length < 2) return null;
  const index = Math.max(
    0,
    state.profiles.findIndex((profile) => profile.id === state.activeId)
  );
  return state.profiles[(index + direction + state.profiles.length) % state.profiles.length].id;
}

export interface NewSettingsProfile {
  id: string;
  name: string;
  color: string;
  source: SettingsProfileSource;
  /** The cloud account to store it in (empty or absent: a device profile). */
  account?: string | null;
}

/** Adds a profile (without activating it). "current" copies the active profile's present values. */
export function addSettingsProfileState(
  state: SettingsProfilesState,
  profile: NewSettingsProfile,
  current: Partial<Settings>,
  extrasNow: Record<string, unknown>
): SettingsProfilesState {
  const copy = profile.source === "current" ? captureActive(state, current, extrasNow) : null;
  const created: SettingsProfile = {
    id: profile.id,
    name: profile.name.trim().slice(0, SETTINGS_PROFILE_NAME_MAX_LENGTH),
    color: profile.color,
    settings: copy ? { ...copy.settings } : {},
    extras: copy ? { ...copy.extras } : {},
  };
  const account = optionalText(profile.account);
  if (account && profile.id !== DEFAULT_SETTINGS_PROFILE_ID) created.account = account;
  return { ...state, profiles: [...state.profiles, created] };
}

export interface SettingsProfileMetaPatch {
  name?: string;
  color?: string;
  /** Empty string removes the binding. */
  bindUser?: string;
  bindLeaderId?: string;
  /** Host side sharing; null stops sharing. */
  share?: ProfileShareMode | null;
  /** The cloud account to store the profile in; null makes it a device profile. */
  account?: string | null;
}

export function updateSettingsProfileState(state: SettingsProfilesState, id: string, patch: SettingsProfileMetaPatch): SettingsProfilesState {
  return {
    ...state,
    profiles: state.profiles.map((profile) => {
      if (profile.id !== id) return profile;
      const next: SettingsProfile = { ...profile };
      if (patch.name !== undefined) next.name = patch.name.trim().slice(0, SETTINGS_PROFILE_NAME_MAX_LENGTH);
      if (patch.color !== undefined) next.color = patch.color;
      if (patch.bindUser !== undefined) {
        const value = optionalText(patch.bindUser);
        if (value) next.bindUser = value;
        else delete next.bindUser;
      }
      if (patch.bindLeaderId !== undefined) {
        const value = optionalText(patch.bindLeaderId);
        if (value) next.bindLeaderId = value;
        else delete next.bindLeaderId;
      }
      if (patch.share !== undefined) {
        if (patch.share) next.share = patch.share;
        else delete next.share;
      }
      if (patch.account !== undefined) {
        const value = optionalText(patch.account);
        if (value && !next.remote && next.id !== DEFAULT_SETTINGS_PROFILE_ID) {
          next.account = value;
          delete next.detachedFrom;
          delete next.detachedFromAccount;
        } else delete next.account;
      }
      return next;
    }),
  };
}

/** Removes a profile. The active and the last remaining profile cannot be removed. */
export function removeSettingsProfileState(state: SettingsProfilesState, id: string): SettingsProfilesState {
  if (id === state.activeId || state.profiles.length <= 1) return state;
  return { ...state, profiles: state.profiles.filter((profile) => profile.id !== id) };
}

/** Stores one participant's present state into the active profile. */
export function recordSettingsProfileExtraState(state: SettingsProfilesState, participantId: string, value: unknown): SettingsProfilesState {
  const active = activeSettingsProfile(state);
  return { ...state, profiles: replaceProfile(state, { ...active, extras: { ...active.extras, [participantId]: value } }) };
}

/**
 * Moves a key to the other level. Made profile level, every profile except
 * `exceptId` (the one whose value lives in the live settings) starts with
 * `seedValue`, so nothing changes visibly. Made device level, the profiles' copies
 * are dropped.
 */
export function setSettingsKeyScopeState(
  state: SettingsProfilesState,
  key: SettingsProfileKey,
  scope: SettingsKeyScope,
  seedValue: unknown,
  exceptId: string
): SettingsProfilesState {
  if (keyScope(state, key) === scope) return state;
  const nextScope = { ...state.scope };
  if (scope === defaultKeyScope(key)) delete nextScope[key];
  else nextScope[key] = scope;
  const profiles = state.profiles.map((profile) => {
    const settings: Record<string, unknown> = { ...profile.settings };
    if (scope === "device") delete settings[key];
    else if (profile.id !== exceptId && seedValue !== undefined) settings[key] = seedValue;
    return { ...profile, settings: settings as ProfileSettings };
  });
  return { ...state, scope: nextScope, profiles };
}

/** The profile bound to this user or leader, if any. */
export function findBoundSettingsProfile(
  state: SettingsProfilesState,
  binding: { user?: string | null; leaderId?: string | null }
): SettingsProfile | null {
  const user = binding.user?.trim();
  if (user) {
    const found = state.profiles.find((profile) => profile.bindUser && sameName(profile.bindUser, user));
    if (found) return found;
  }
  const leaderId = binding.leaderId?.trim();
  if (leaderId) return state.profiles.find((profile) => profile.bindLeaderId === leaderId) ?? null;
  return null;
}

/** The letter shown in a profile's colored badge. */
export function settingsProfileInitial(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toLocaleUpperCase() : "";
}

// ── export / import ────────────────────────────────────────────────────────────

export const SETTINGS_PROFILES_FILE_FORMAT = "praiseprojector-settings-profiles";

export interface ExportedSettingsProfile {
  name: string;
  color: string;
  settings: ProfileSettings;
  extras: Record<string, unknown>;
}

export interface SettingsProfilesFile {
  format: typeof SETTINGS_PROFILES_FILE_FORMAT;
  version: 1;
  exportedAt: string;
  profiles: ExportedSettingsProfile[];
}

/** The export file of `profiles`. Bindings stay on the device; `displayName` names the default profile. */
export function exportSettingsProfiles(
  profiles: readonly SettingsProfile[],
  displayName: (profile: SettingsProfile) => string,
  now: Date
): SettingsProfilesFile {
  return {
    format: SETTINGS_PROFILES_FILE_FORMAT,
    version: 1,
    exportedAt: now.toISOString(),
    profiles: profiles.map((profile) => ({
      name: displayName(profile),
      color: profile.color,
      settings: { ...profile.settings },
      extras: { ...profile.extras },
    })),
  };
}

export type SettingsProfilesImport = { ok: true; profiles: ExportedSettingsProfile[] } | { ok: false; error: "invalid" | "empty" };

/** Parses an export file; unknown setting keys are dropped. */
export function parseSettingsProfilesFile(text: string): SettingsProfilesImport {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "invalid" };
  }
  if (!isRecord(raw) || raw.format !== SETTINGS_PROFILES_FILE_FORMAT || !Array.isArray(raw.profiles)) return { ok: false, error: "invalid" };
  const profiles = raw.profiles.filter(isRecord).map((item) => {
    const profile = normalizeProfile(item, "imported");
    return { name: profile.name, color: profile.color, settings: profile.settings, extras: profile.extras };
  });
  return profiles.length > 0 ? { ok: true, profiles } : { ok: false, error: "empty" };
}

/** Adds imported profiles under new ids; a taken name gets a numbered suffix. */
export function importSettingsProfilesState(
  state: SettingsProfilesState,
  imported: readonly ExportedSettingsProfile[],
  newId: () => string
): { state: SettingsProfilesState; ids: string[] } {
  let next = state;
  const ids: string[] = [];
  for (const profile of imported) {
    const id = newId();
    ids.push(id);
    next = {
      ...next,
      profiles: [
        ...next.profiles,
        {
          id,
          name: uniqueSettingsProfileName(next, profile.name),
          color: profile.color,
          settings: pickProfileSettings(profile.settings, ELIGIBLE_PROFILE_KEYS),
          extras: { ...profile.extras },
        },
      ],
    };
  }
  return { state: next, ids };
}

export function newSettingsProfileId(): string {
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Math.random().toString(36).slice(2);
  return `p-${random}`;
}
