import { useCallback, useMemo, useRef, useState } from "react";
import type { Settings } from "../../../types";
import {
  activeSettingsProfile,
  exportSettingsProfiles,
  importSettingsProfilesState,
  keyScope,
  newSettingsProfileId,
  pickProfileSettings,
  profileKeysOf,
  removeSettingsProfileState,
  setSettingsKeyScopeState,
  updateSettingsProfileState,
  withProfileSettings,
  type ExportedSettingsProfile,
  type ProfileSettings,
  type SettingsKeyScope,
  type SettingsProfile,
  type SettingsProfileKey,
  type SettingsProfileMetaPatch,
  type SettingsProfileSource,
  type SettingsProfilesFile,
  type SettingsProfilesState,
} from "../../../services/settingsProfileModel";
import { commitSettingsProfilesState, readSettingsProfiles, switchSettingsProfile } from "../../../services/settingsProfiles";
import { removeGuestProfilesLocally } from "../../../services/settingsProfileSync/clientSync";
import { readPersistedSettings, writePersistedSettings } from "../../../services/settingsStore";

/**
 * The settings dialog's working copy of the settings profiles, saved with OK and
 * dropped with Cancel like every other settings change.
 *
 * The dialog edits one profile at a time (`editingId`, the active one at first): its
 * values are the settings draft of `SettingsContext`, so every settings tab edits it.
 * The other profiles' values are in `state`. Changing the edited profile moves the
 * values between the two. The profile to activate after OK is `pendingActiveId`.
 */

export interface SettingsProfilesDraftApi {
  state: SettingsProfilesState;
  /** The stored active profile. */
  activeId: string;
  editingId: string;
  pendingActiveId: string;
  dirty: boolean;
  profileKeys: readonly SettingsProfileKey[];
  scopeOf: (key: SettingsProfileKey) => SettingsKeyScope;
  valueOf: (profileId: string, key: SettingsProfileKey) => unknown;
  defaultOf: (key: SettingsProfileKey) => unknown;
  setValue: (profileId: string, key: SettingsProfileKey, value: unknown) => void;
  /** Copies one profile's value of `key` to the listed profiles. */
  copyValueToProfiles: (fromId: string, key: SettingsProfileKey, profiles: readonly SettingsProfile[]) => void;
  extrasOf: (profileId: string, participantId: string) => unknown;
  setExtras: (profileId: string, participantId: string, value: unknown) => void;
  setScope: (key: SettingsProfileKey, scope: SettingsKeyScope) => void;
  setEditing: (id: string) => void;
  setPendingActive: (id: string) => void;
  create: (options: { name: string; color: string; source: SettingsProfileSource }) => string;
  duplicate: (id: string, name: string) => string;
  update: (id: string, patch: SettingsProfileMetaPatch) => void;
  remove: (id: string) => void;
  guestCopiesToRemove: ReadonlySet<string>;
  queueGuestCopyRemoval: (ids: readonly string[]) => void;
  importProfiles: (profiles: readonly ExportedSettingsProfile[]) => string[];
  exportFile: (ids: readonly string[], displayName: (profile: SettingsProfile) => string) => SettingsProfilesFile;
  setAskAtStartup: (ask: boolean) => void;
  /** The settings to save for the active profile, then the step that stores the profiles. */
  prepareCommit: () => { activeSettings: Settings; finalize: () => void } | null;
}

interface DraftState {
  /** The stored state when the dialog opened: OK writes only the changes made since. */
  base: SettingsProfilesState;
  state: SettingsProfilesState;
  editingId: string;
  pendingActiveId: string;
  extrasTouched: Set<string>;
  guestCopiesToRemove: Set<string>;
  dirty: boolean;
}

function initialDraft(): DraftState {
  const state = readSettingsProfiles();
  return {
    base: state,
    state,
    editingId: state.activeId,
    pendingActiveId: state.activeId,
    extrasTouched: new Set(),
    guestCopiesToRemove: new Set(),
    dirty: false,
  };
}

function setProfileSetting(state: SettingsProfilesState, profileId: string, key: SettingsProfileKey, value: unknown): SettingsProfilesState {
  return {
    ...state,
    profiles: state.profiles.map((profile) => (profile.id === profileId ? { ...profile, settings: { ...profile.settings, [key]: value } } : profile)),
  };
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

export function useSettingsProfilesDraft(
  settings: Settings | null,
  replaceSettings: (next: Settings) => void,
  updateSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void,
  getDefaultSettings: () => Settings
): SettingsProfilesDraftApi {
  const [draft, setDraft] = useState<DraftState>(initialDraft);
  // Callbacks read the latest values without re-creating on every keystroke.
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const defaults = useMemo(() => getDefaultSettings(), [getDefaultSettings]);

  const profileKeys = useMemo(() => profileKeysOf(draft.state), [draft.state]);
  const activeId = draft.state.activeId;

  const change = useCallback((update: (current: DraftState) => DraftState) => {
    setDraft((current) => ({ ...update(current), dirty: true }));
  }, []);

  /** Complete settings: `values` over the device part of `base`, the defaults for what is missing. */
  const compose = useCallback(
    (base: Settings, values: ProfileSettings, keys: readonly SettingsProfileKey[]): Settings => {
      const next = withProfileSettings(base, values, keys) as Record<string, unknown>;
      for (const key of keys) {
        if (next[key] === undefined) next[key] = defaults[key];
      }
      return next as unknown as Settings;
    },
    [defaults]
  );

  const scopeOf = useCallback((key: SettingsProfileKey) => keyScope(draft.state, key), [draft.state]);

  const valueOf = useCallback(
    (profileId: string, key: SettingsProfileKey): unknown => {
      if (keyScope(draft.state, key) === "device" || profileId === draft.editingId) return settings?.[key];
      const profile = draft.state.profiles.find((item) => item.id === profileId);
      return profile?.settings[key] ?? defaults[key];
    },
    [draft.state, draft.editingId, settings, defaults]
  );

  const setValue = useCallback(
    (profileId: string, key: SettingsProfileKey, value: unknown) => {
      const current = draftRef.current;
      if (keyScope(current.state, key) === "device" || profileId === current.editingId) {
        updateSetting(key, value as Settings[typeof key]);
        return;
      }
      change((d) => ({ ...d, state: setProfileSetting(d.state, profileId, key, value) }));
    },
    [change, updateSetting]
  );

  const copyValueToProfiles = useCallback(
    (fromId: string, key: SettingsProfileKey, profiles: readonly SettingsProfile[]) => {
      const value = valueOf(fromId, key);
      const current = draftRef.current;
      if (fromId !== current.editingId) updateSetting(key, value as Settings[typeof key]);
      change((d) => {
        let state = d.state;
        for (const profile of profiles) {
          if (profile.id !== d.editingId && profile.id !== fromId) state = setProfileSetting(state, profile.id, key, value);
        }
        return { ...d, state };
      });
    },
    [change, updateSetting, valueOf]
  );

  const extrasOf = useCallback(
    (profileId: string, participantId: string) => draft.state.profiles.find((profile) => profile.id === profileId)?.extras[participantId],
    [draft.state]
  );

  const setExtras = useCallback(
    (profileId: string, participantId: string, value: unknown) => {
      change((d) => {
        const extrasTouched = new Set(d.extrasTouched).add(profileId);
        return {
          ...d,
          extrasTouched,
          state: {
            ...d.state,
            profiles: d.state.profiles.map((profile) => {
              if (profile.id !== profileId) return profile;
              const extras = { ...profile.extras };
              if (value === undefined) delete extras[participantId];
              else extras[participantId] = value;
              return { ...profile, extras };
            }),
          },
        };
      });
    },
    [change]
  );

  const setScope = useCallback(
    (key: SettingsProfileKey, scope: SettingsKeyScope) => {
      const seed = settingsRef.current?.[key];
      change((d) => ({ ...d, state: setSettingsKeyScopeState(d.state, key, scope, seed, d.editingId) }));
    },
    [change]
  );

  const setEditing = useCallback(
    (id: string) => {
      const current = draftRef.current;
      const live = settingsRef.current;
      if (!live || id === current.editingId) return;
      const target = current.state.profiles.find((profile) => profile.id === id);
      if (!target) return;
      const keys = profileKeysOf(current.state);
      const stored = pickProfileSettings(live, keys);
      const left = current.state.profiles.find((profile) => profile.id === current.editingId);
      // Moving the values between the draft and the state is no change by itself, but
      // edits made to the profile being left are (OK must store them even when the
      // active profile is edited again by then).
      const edited = !!left && !sameValue(pickProfileSettings(left.settings, keys), stored);
      setDraft((d) => ({
        ...d,
        editingId: id,
        dirty: d.dirty || edited,
        state: { ...d.state, profiles: d.state.profiles.map((profile) => (profile.id === d.editingId ? { ...profile, settings: stored } : profile)) },
      }));
      replaceSettings(compose(live, target.settings, keys));
    },
    [compose, replaceSettings]
  );

  const setPendingActive = useCallback((id: string) => change((d) => ({ ...d, pendingActiveId: id })), [change]);

  /** The present values of a profile (the live draft for the edited one). */
  const valuesOf = useCallback((d: DraftState, profileId: string): ProfileSettings => {
    if (profileId === d.editingId && settingsRef.current) return pickProfileSettings(settingsRef.current, profileKeysOf(d.state));
    return { ...(d.state.profiles.find((profile) => profile.id === profileId)?.settings ?? {}) };
  }, []);

  const addProfile = useCallback(
    (profile: SettingsProfile) => {
      change((d) => ({
        ...d,
        extrasTouched: new Set(d.extrasTouched).add(profile.id),
        state: { ...d.state, profiles: [...d.state.profiles, profile] },
      }));
    },
    [change]
  );

  const create = useCallback(
    (options: { name: string; color: string; source: SettingsProfileSource }) => {
      const d = draftRef.current;
      const id = newSettingsProfileId();
      const from = d.state.profiles.find((profile) => profile.id === d.editingId);
      addProfile({
        id,
        name: options.name.trim(),
        color: options.color,
        settings: options.source === "current" ? valuesOf(d, d.editingId) : {},
        extras: options.source === "current" && from ? { ...from.extras } : {},
      });
      return id;
    },
    [addProfile, valuesOf]
  );

  const duplicate = useCallback(
    (sourceId: string, name: string) => {
      const d = draftRef.current;
      const source = d.state.profiles.find((profile) => profile.id === sourceId);
      const id = newSettingsProfileId();
      addProfile({
        id,
        name,
        color: source?.color ?? "#7a7a7a",
        settings: valuesOf(d, sourceId),
        extras: { ...(source?.extras ?? {}) },
        // A copy of an account profile stays in the account.
        ...(source?.account ? { account: source.account } : {}),
      });
      return id;
    },
    [addProfile, valuesOf]
  );

  const update = useCallback(
    (id: string, patch: SettingsProfileMetaPatch) => change((d) => ({ ...d, state: updateSettingsProfileState(d.state, id, patch) })),
    [change]
  );

  const remove = useCallback(
    (id: string) => {
      const d = draftRef.current;
      if (id === d.state.activeId) return;
      if (id === d.editingId) setEditing(d.state.activeId);
      change((current) => ({
        ...current,
        pendingActiveId: current.pendingActiveId === id ? current.state.activeId : current.pendingActiveId,
        state: removeSettingsProfileState(current.state, id),
      }));
    },
    [change, setEditing]
  );

  const queueGuestCopyRemoval = useCallback(
    (ids: readonly string[]) => {
      const current = draftRef.current;
      if (ids.includes(current.editingId)) setEditing(current.state.activeId);
      change((d) => ({
        ...d,
        pendingActiveId: ids.includes(d.pendingActiveId) ? d.state.activeId : d.pendingActiveId,
        guestCopiesToRemove: new Set([...d.guestCopiesToRemove, ...ids]),
      }));
    },
    [change, setEditing]
  );

  const importProfiles = useCallback(
    (profiles: readonly ExportedSettingsProfile[]) => {
      const ids = profiles.map(() => newSettingsProfileId());
      change((d) => {
        let next = 0;
        const result = importSettingsProfilesState(d.state, profiles, () => ids[next++]);
        const extrasTouched = new Set(d.extrasTouched);
        for (const id of result.ids) extrasTouched.add(id);
        return { ...d, extrasTouched, state: result.state };
      });
      return ids;
    },
    [change]
  );

  const exportFile = useCallback(
    (ids: readonly string[], displayName: (profile: SettingsProfile) => string) => {
      const d = draftRef.current;
      const profiles = d.state.profiles
        .filter((profile) => ids.includes(profile.id))
        .map((profile) => ({ ...profile, settings: valuesOf(d, profile.id) }));
      return exportSettingsProfiles(profiles, displayName, new Date());
    },
    [valuesOf]
  );

  const setAskAtStartup = useCallback((ask: boolean) => change((d) => ({ ...d, state: { ...d.state, askAtStartup: ask } })), [change]);

  const prepareCommit = useCallback(() => {
    const d = draftRef.current;
    const live = settingsRef.current;
    if (!live) return null;
    const keys = profileKeysOf(d.state);
    const editedValues = pickProfileSettings(live, keys);
    const state: SettingsProfilesState = {
      ...d.state,
      profiles: d.state.profiles.map((profile) => (profile.id === d.editingId ? { ...profile, settings: editedValues } : profile)),
    };
    const active = activeSettingsProfile(state);
    const activeSettings = d.editingId === active.id ? live : compose(live, active.settings, keys);
    const finalize = () => {
      if (!d.dirty && d.editingId === active.id) return;
      commitSettingsProfilesState(state, d.extrasTouched, d.base);
      // The settings save keeps theme and language (other contexts own them): write the active profile's.
      const persisted = readPersistedSettings();
      const patch: Partial<Settings> = {};
      if (!sameValue(persisted.theme, activeSettings.theme)) patch.theme = activeSettings.theme;
      if (!sameValue(persisted.language, activeSettings.language)) patch.language = activeSettings.language;
      if (Object.keys(patch).length > 0) writePersistedSettings(patch);
      if (d.pendingActiveId !== active.id) switchSettingsProfile(d.pendingActiveId);
      removeGuestProfilesLocally([...d.guestCopiesToRemove]);
    };
    return { activeSettings, finalize };
  }, [compose]);

  return {
    state: draft.state,
    activeId,
    editingId: draft.editingId,
    pendingActiveId: draft.pendingActiveId,
    dirty: draft.dirty,
    profileKeys,
    scopeOf,
    valueOf,
    defaultOf: (key) => defaults[key],
    setValue,
    copyValueToProfiles,
    extrasOf,
    setExtras,
    setScope,
    setEditing,
    setPendingActive,
    create,
    duplicate,
    update,
    remove,
    guestCopiesToRemove: draft.guestCopiesToRemove,
    queueGuestCopyRemoval,
    importProfiles,
    exportFile,
    setAskAtStartup,
    prepareCommit,
  };
}
