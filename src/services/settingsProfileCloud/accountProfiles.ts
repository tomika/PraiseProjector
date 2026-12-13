import {
  CLOUD_PROFILE_MAX_CHANGES,
  buildCloudProfileDoc,
  cloudProfileSignature,
  type CloudProfileChange,
  type CloudProfilesSyncRequest,
  type CloudProfilesSyncResponse,
} from "../../../common/settings-profiles-cloud";
import type { SyncedProfileDoc } from "../../../common/settings-profiles-sync";
import {
  DEFAULT_SETTINGS_PROFILE_ID,
  activeSettingsProfile,
  findBoundSettingsProfile,
  initialSettingsProfilesState,
  profileKeysOf,
  sameSettingsProfileAccount,
  type SettingsProfile,
  type SettingsProfilesState,
} from "../settingsProfileModel";
import {
  SETTINGS_PROFILES_CHANGED_EVENT,
  applySettingsProfileContent,
  knownSettingsProfileParticipants,
  mutateSettingsProfiles,
  readSettingsProfileContent,
  readSettingsProfiles,
  setSettingsProfilesAccount,
  switchSettingsProfile,
} from "../settingsProfiles";

/**
 * Settings profiles of the signed-in cloud account (see
 * `common/settings-profiles-cloud.ts` for the wire format and the rules).
 *
 * The profile list (`pp-settings-profiles`) holds the device profiles and the
 * profiles of the account signed in now (`SettingsProfile.account`). The profiles
 * of other accounts wait in this module's store (`pp-settings-profiles-cloud`),
 * "parked" until their account signs in again: a shared device never lists one
 * person's profiles to the next one. {@link reconcileSettingsProfilesAccount} moves
 * them when the signed-in account changes.
 *
 * Changes are noticed by comparing each account profile's document with the one
 * last synchronized ({@link trackSettingsProfileChanges}, run on every profile or
 * settings change): a different document records the time of the change. The
 * database synchronization uploads the changed documents and the deletions
 * ({@link prepareSettingsProfilesSync}) and applies the server's answer
 * ({@link applySettingsProfilesSync}): the later change wins.
 */

const STORE_KEY = "pp-settings-profiles-cloud";
const TRACK_DEBOUNCE_MS = 1000;

/** What the server last confirmed for a profile. */
interface SyncedEntry {
  /** The server's change time of the document. */
  modified: number;
  /** The server's document (the base of the next upload, so unknown content survives it). */
  doc: SyncedProfileDoc;
  /** Signature of this device's document right after it was applied or uploaded. */
  localSig: string;
}

/** A local change not confirmed by the server yet. */
interface PendingEntry {
  modified: number;
  deleted?: true;
  doc?: SyncedProfileDoc;
  sig?: string;
  /** A request may have changed the server's copy before its answer arrived. */
  attempted?: true;
}

interface AccountState {
  login: string;
  /** The `version` of the last applied answer. */
  since: number;
  synced: Record<string, SyncedEntry>;
  pending: Record<string, PendingEntry>;
  /** The account's profiles while another account (or none) is signed in. */
  parked: SettingsProfile[];
  /** The account's profile that was active when it got parked. */
  lastActiveId?: string;
}

interface CloudStore {
  version: 1;
  accounts: Record<string, AccountState>;
}

/** The detail of {@link SETTINGS_PROFILE_ACCOUNT_DETACHED_EVENT}. */
export interface SettingsProfileAccountDetachedDetail {
  profileId: string;
  login: string;
}

/** The active profile was deleted from the account on another device: it stays here as a device profile. */
export const SETTINGS_PROFILE_ACCOUNT_DETACHED_EVENT = "pp-settings-profile-account-detached";

/** The synchronization bookkeeping changed (e.g. the number of changes waiting for upload). */
export const SETTINGS_PROFILES_CLOUD_CHANGED_EVENT = "pp-settings-profiles-cloud-changed";

/** What a change waiting for upload does to the account's profile. */
export type PendingSettingsProfileKind = "new" | "changed" | "deleted";

/** A change of the signed-in account's profiles that the next synchronization uploads. */
export interface PendingSettingsProfileChange {
  id: string;
  kind: PendingSettingsProfileKind;
  name: string;
  color: string;
  /** This device's document (absent for a deletion). */
  local?: SyncedProfileDoc;
  /** The document last received from (or confirmed by) the server; absent for a new profile. */
  synced?: SyncedProfileDoc;
}

/** What one synchronization did to the account's profiles (for the synchronization's report). */
export interface SettingsProfilesSyncSummary {
  /** Changes the server took over (documents and deletions). */
  uploaded: Array<{ id: string; name: string; deleted: boolean }>;
  /** Documents received from the server; `previous` is this device's version before (absent: new here). */
  downloaded: Array<{ id: string; name: string; previous?: SyncedProfileDoc; current: SyncedProfileDoc }>;
  /** Profiles deleted from the account elsewhere; the active one stays here as a device profile. */
  removed: Array<{ id: string; name: string; keptAsDeviceProfile: boolean }>;
}

export const EMPTY_SETTINGS_PROFILES_SYNC_SUMMARY: SettingsProfilesSyncSummary = { uploaded: [], downloaded: [], removed: [] };

let currentLogin = "";
let trackTimer: ReturnType<typeof setTimeout> | null = null;

const accountKey = (login: string) => login.trim().toLocaleLowerCase();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStore(): CloudStore {
  try {
    const text = typeof window !== "undefined" ? window.localStorage?.getItem(STORE_KEY) : null;
    const parsed: unknown = text ? JSON.parse(text) : null;
    if (isRecord(parsed) && parsed.version === 1 && isRecord(parsed.accounts)) return parsed as unknown as CloudStore;
  } catch {
    /* start over */
  }
  return { version: 1, accounts: {} };
}

function writeStore(store: CloudStore): void {
  try {
    window.localStorage?.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    /* storage is optional in embedded webviews */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SETTINGS_PROFILES_CLOUD_CHANGED_EVENT));
}

function accountOf(store: CloudStore, login: string): AccountState {
  const key = accountKey(login);
  const existing = store.accounts[key];
  if (existing) {
    existing.synced ??= {};
    existing.pending ??= {};
    existing.parked ??= [];
    return existing;
  }
  const created: AccountState = { login: login.trim(), since: 0, synced: {}, pending: {}, parked: [] };
  store.accounts[key] = created;
  return created;
}

const ownedBy = (profile: SettingsProfile, login: string) => sameSettingsProfileAccount(profile.account, login);

/** This device's document of a listed profile (null when it is not listed). */
function localDoc(state: SettingsProfilesState, profile: SettingsProfile, base: SyncedProfileDoc | undefined): SyncedProfileDoc | null {
  const content = readSettingsProfileContent(profile.id);
  if (!content) return null;
  return buildCloudProfileDoc(
    { name: content.name, color: content.color, settings: content.settings as Record<string, unknown>, extras: content.extras },
    base,
    profileKeysOf(state),
    knownSettingsProfileParticipants()
  );
}

/** The cloud account whose profiles are listed now ("" when none). */
export function currentSettingsProfilesAccount(): string {
  return currentLogin;
}

/** The number of the signed-in account's profile changes waiting for upload (as last tracked). */
export function countPendingSettingsProfileChanges(): number {
  if (!currentLogin) return 0;
  const account = readStore().accounts[accountKey(currentLogin)];
  return account?.pending ? Object.keys(account.pending).length : 0;
}

/** The changes of `login`'s profiles that the next synchronization would upload (tracked now). */
export function listPendingSettingsProfileChanges(login: string): PendingSettingsProfileChange[] {
  if (!login || !sameSettingsProfileAccount(login, currentLogin)) return [];
  trackSettingsProfileChanges();
  const account = accountOf(readStore(), login);
  const state = readSettingsProfiles();
  return Object.entries(account.pending).map(([id, pending]) => {
    const synced = account.synced[id]?.doc;
    const local = pending.deleted ? undefined : pending.doc;
    const listed = state.profiles.find((profile) => profile.id === id);
    const shown = local ?? synced;
    return {
      id,
      kind: pending.deleted ? "deleted" : synced ? "changed" : "new",
      name: shown?.name ?? listed?.name ?? id,
      color: shown?.color ?? listed?.color ?? "#7a7a7a",
      ...(local ? { local } : {}),
      ...(synced ? { synced } : {}),
    };
  });
}

/** Records the documents this device holds now as the baselines of `ids` (after applying a server document). */
function rebaseline(login: string, documents: ReadonlyArray<{ id: string; modified: number; doc: SyncedProfileDoc }>): void {
  if (documents.length === 0) return;
  const store = readStore();
  const account = accountOf(store, login);
  const state = readSettingsProfiles();
  for (const item of documents) {
    const profile = state.profiles.find((candidate) => candidate.id === item.id);
    const doc = profile ? localDoc(state, profile, item.doc) : null;
    account.synced[item.id] = { modified: item.modified, doc: item.doc, localSig: doc ? cloudProfileSignature(doc) : "" };
  }
  writeStore(store);
}

/**
 * Drops a change waiting for upload: the profile gets the last synchronized
 * document back (a deleted one returns to the list, one moved to the device
 * returns to the account). A new profile has nothing to return to: false.
 * When an earlier request may already have stored the dropped change, the
 * restored document goes up as a newer change, so it wins on the server too.
 */
export function revertSettingsProfileChange(login: string, id: string, now = Date.now()): boolean {
  if (!login || !sameSettingsProfileAccount(login, currentLogin)) return false;
  trackSettingsProfileChanges(now);
  const store = readStore();
  const account = accountOf(store, login);
  const synced = account.synced[id];
  const pending = account.pending[id];
  if (!synced || !pending) return false;
  delete account.pending[id];
  writeStore(store);

  applyLocally(id, synced.doc, account.login);
  rebaseline(login, [{ id, modified: synced.modified, doc: synced.doc }]);

  if (pending.attempted) {
    const after = readStore();
    const afterAccount = accountOf(after, login);
    const state = readSettingsProfiles();
    const profile = state.profiles.find((item) => item.id === id);
    const doc = profile ? localDoc(state, profile, synced.doc) : null;
    if (doc) {
      afterAccount.pending[id] = { modified: Math.max(now, pending.modified + 1), doc, sig: cloudProfileSignature(doc), attempted: true };
      writeStore(after);
    }
  }
  return true;
}

/**
 * Records the changes of the signed-in account's profiles since the last call:
 * a changed document gets the time `now`, a profile missing from the list
 * becomes a deletion. Cheap when nothing changed.
 */
export function trackSettingsProfileChanges(now = Date.now()): void {
  if (!currentLogin) return;
  const store = readStore();
  const account = accountOf(store, currentLogin);
  const state = readSettingsProfiles();
  let changed = false;
  const listed = new Set<string>();

  for (const profile of state.profiles) {
    if (!ownedBy(profile, currentLogin)) continue;
    listed.add(profile.id);
    const synced = account.synced[profile.id];
    const doc = localDoc(state, profile, synced?.doc);
    if (!doc) continue;
    const sig = cloudProfileSignature(doc);
    const pending = account.pending[profile.id];
    if (pending && !pending.deleted && pending.sig === sig) continue;
    if (synced && synced.localSig === sig && !pending?.attempted) {
      // Changed back to what the server holds.
      if (pending) {
        delete account.pending[profile.id];
        changed = true;
      }
      continue;
    }
    account.pending[profile.id] = {
      modified: Math.max(now, (pending?.modified ?? 0) + 1),
      doc,
      sig,
      attempted: pending?.attempted,
    };
    changed = true;
  }

  const parked = new Set(account.parked.map((profile) => profile.id));
  for (const id of new Set([...Object.keys(account.synced), ...Object.keys(account.pending)])) {
    if (listed.has(id) || parked.has(id)) continue;
    const pending = account.pending[id];
    if (pending?.deleted) continue;
    if (account.synced[id] || pending?.attempted) {
      account.pending[id] = {
        modified: Math.max(now, (pending?.modified ?? 0) + 1),
        deleted: true,
        attempted: pending?.attempted,
      };
    } else delete account.pending[id];
    changed = true;
  }
  if (changed) writeStore(store);
}

function scheduleTrack(): void {
  if (trackTimer) clearTimeout(trackTimer);
  trackTimer = setTimeout(() => {
    trackTimer = null;
    trackSettingsProfileChanges();
  }, TRACK_DEBOUNCE_MS);
}

/** Starts noticing the changes of the account's profiles. Returns the stop function. */
export function startSettingsProfilesAccountTracking(): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(SETTINGS_PROFILES_CHANGED_EVENT, scheduleTrack);
  window.addEventListener("pp-settings-changed", scheduleTrack);
  return () => {
    window.removeEventListener(SETTINGS_PROFILES_CHANGED_EVENT, scheduleTrack);
    window.removeEventListener("pp-settings-changed", scheduleTrack);
    if (trackTimer) {
      clearTimeout(trackTimer);
      trackTimer = null;
    }
  };
}

/** A device profile to fall back to (the default one is recreated when none is left). */
function ensureDeviceProfile(): string {
  const state = readSettingsProfiles();
  const device =
    state.profiles.find((profile) => profile.id === DEFAULT_SETTINGS_PROFILE_ID && !profile.account) ??
    state.profiles.find((p) => !p.account && !p.remote);
  if (device) return device.id;
  const fresh = initialSettingsProfilesState().profiles[0];
  const id = state.profiles.some((profile) => profile.id === fresh.id) ? `${fresh.id}-${Date.now().toString(36)}` : fresh.id;
  mutateSettingsProfiles((current) => ({ ...current, profiles: [{ ...fresh, id }, ...current.profiles] }));
  return id;
}

/**
 * Lists the profiles of `login` (the signed-in account, "" for none) and parks
 * the other accounts' profiles. The profile of a parked account that was active
 * is remembered and becomes active again when that account signs in (unless the
 * account has a profile bound to it, which the sign-in activates itself).
 */
export function reconcileSettingsProfilesAccount(login: string): void {
  const next = login.trim();
  // Last changes of the account being left, while its profiles are still listed.
  if (currentLogin && !sameSettingsProfileAccount(currentLogin, next)) trackSettingsProfileChanges();

  const store = readStore();
  let state = readSettingsProfiles();
  const foreign = state.profiles.filter((profile) => profile.account && !sameSettingsProfileAccount(profile.account, next));
  if (foreign.length > 0) {
    const active = activeSettingsProfile(state);
    if (foreign.some((profile) => profile.id === active.id)) {
      accountOf(store, active.account!).lastActiveId = active.id;
      // Switching first stores the live values into the profile being parked.
      switchSettingsProfile(ensureDeviceProfile());
      state = readSettingsProfiles();
    }
    const foreignIds = new Set(foreign.map((profile) => profile.id));
    for (const profile of state.profiles) {
      if (!foreignIds.has(profile.id)) continue;
      const account = accountOf(store, profile.account!);
      account.parked = [...account.parked.filter((item) => item.id !== profile.id), profile];
    }
    mutateSettingsProfiles((current) => ({ ...current, profiles: current.profiles.filter((profile) => !foreignIds.has(profile.id)) }));
  }

  currentLogin = next;
  setSettingsProfilesAccount(next);
  if (next) {
    const account = accountOf(store, next);
    const parked = account.parked;
    const lastActiveId = account.lastActiveId;
    account.parked = [];
    delete account.lastActiveId;
    if (parked.length > 0) {
      mutateSettingsProfiles((current) => ({
        ...current,
        profiles: [...current.profiles, ...parked.filter((profile) => !current.profiles.some((item) => item.id === profile.id))],
      }));
    }
    writeStore(store);
    const restored = readSettingsProfiles();
    if (
      lastActiveId &&
      !activeSettingsProfile(restored).account &&
      restored.profiles.some((profile) => profile.id === lastActiveId) &&
      !findBoundSettingsProfile(restored, { user: next })
    ) {
      switchSettingsProfile(lastActiveId);
    }
  } else writeStore(store);
}

/**
 * The `settingsProfiles` part of a `/dbsync` request for `login`, or null when
 * nothing can be synchronized. The changes of the `skip` profiles stay pending.
 */
export function prepareSettingsProfilesSync(login: string, skip: ReadonlySet<string> = new Set()): CloudProfilesSyncRequest | null {
  if (!login || !sameSettingsProfileAccount(login, currentLogin)) return null;
  trackSettingsProfileChanges();
  const store = readStore();
  const account = accountOf(store, login);
  const changes: CloudProfileChange[] = [];
  const toSend = Object.entries(account.pending).filter(([id]) => !skip.has(id));
  for (const [id, pending] of toSend.slice(0, CLOUD_PROFILE_MAX_CHANGES)) {
    pending.attempted = true;
    changes.push(pending.deleted ? { id, modified: pending.modified, deleted: true } : { id, modified: pending.modified, doc: pending.doc! });
  }
  if (changes.length > 0) writeStore(store);
  return { since: account.since, changes };
}

/** Removes a profile the account deleted elsewhere; the active one stays as a device profile. */
function removeLocally(id: string, login: string): void {
  const state = readSettingsProfiles();
  const profile = state.profiles.find((item) => item.id === id);
  if (!profile || !ownedBy(profile, login)) return;
  if (state.activeId === id) {
    mutateSettingsProfiles((current) => ({
      ...current,
      profiles: current.profiles.map((item) => {
        if (item.id !== id) return item;
        const detached: SettingsProfile = { ...item, detachedFromAccount: login };
        delete detached.account;
        return detached;
      }),
    }));
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent<SettingsProfileAccountDetachedDetail>(SETTINGS_PROFILE_ACCOUNT_DETACHED_EVENT, { detail: { profileId: id, login } })
      );
    }
    return;
  }
  mutateSettingsProfiles((current) => ({ ...current, profiles: current.profiles.filter((item) => item.id !== id) }));
}

/** Writes a received document into the list (adding the profile when it is new here). */
function applyLocally(id: string, doc: SyncedProfileDoc, login: string): void {
  const content = { name: doc.name, color: doc.color, settings: doc.settings, extras: doc.extras };
  if (readSettingsProfiles().profiles.some((profile) => profile.id === id)) {
    applySettingsProfileContent(id, content, { account: login });
    return;
  }
  mutateSettingsProfiles((current) => ({
    ...current,
    profiles: [...current.profiles, { id, name: "", color: doc.color, settings: {}, extras: {}, account: login }],
  }));
  applySettingsProfileContent(id, content, { account: login });
}

/**
 * Applies the server's answer to a request made by {@link prepareSettingsProfilesSync}
 * and tells what changed. Without an answer (an older server) the changes stay pending.
 */
export function applySettingsProfilesSync(
  login: string,
  sent: CloudProfilesSyncRequest,
  response: CloudProfilesSyncResponse | null
): SettingsProfilesSyncSummary {
  const summary: SettingsProfilesSyncSummary = { uploaded: [], downloaded: [], removed: [] };
  if (!response || !sameSettingsProfileAccount(login, currentLogin)) return summary;
  // Changes made while the request was out.
  trackSettingsProfileChanges();
  const store = readStore();
  const account = accountOf(store, login);
  const sentById = new Map(sent.changes.map((change) => [change.id, change]));
  const returnedIds = new Set(response.profiles.map((profile) => profile.id));
  for (const change of sent.changes) {
    if (!change.deleted || returnedIds.has(change.id)) continue;
    // The server returns the row for every uploaded deletion that has one.
    // An absent row already satisfies this deletion.
    delete account.synced[change.id];
    const pending = account.pending[change.id];
    if (pending?.deleted && pending.modified === change.modified) delete account.pending[change.id];
  }
  const toApply: Array<{ id: string; deleted: boolean; doc?: SyncedProfileDoc; modified: number }> = [];

  for (const entry of response.profiles) {
    const pending = account.pending[entry.id];
    const sentChange = sentById.get(entry.id);
    const sentSig = sentChange?.doc ? cloudProfileSignature(sentChange.doc) : undefined;
    const changedSinceSent = !!pending && pending.modified !== sentChange?.modified;

    if (sentChange && !!entry.deleted === !!sentChange.deleted && (entry.deleted || cloudProfileSignature(entry.doc) === sentSig)) {
      // The server holds what this device sent.
      const name = entry.doc?.name ?? account.synced[entry.id]?.doc.name ?? entry.id;
      summary.uploaded.push({ id: entry.id, name, deleted: !!entry.deleted });
      if (entry.deleted) delete account.synced[entry.id];
      else account.synced[entry.id] = { modified: entry.modified, doc: entry.doc!, localSig: sentSig! };
      if (!changedSinceSent) delete account.pending[entry.id];
      continue;
    }
    if (pending && (sentChange ? changedSinceSent : pending.modified > entry.modified)) {
      // A newer local change: it goes up next time, on top of the server's document.
      if (entry.doc) account.synced[entry.id] = { modified: entry.modified, doc: entry.doc, localSig: account.synced[entry.id]?.localSig ?? "" };
      else delete account.synced[entry.id];
      continue;
    }
    delete account.pending[entry.id];
    toApply.push({ id: entry.id, deleted: !!entry.deleted, doc: entry.doc, modified: entry.modified });
  }
  account.since = response.version;
  writeStore(store);

  for (const item of toApply) {
    const before = readSettingsProfiles();
    const listed = before.profiles.find((profile) => profile.id === item.id && ownedBy(profile, account.login));
    if (item.deleted) {
      if (listed) summary.removed.push({ id: item.id, name: listed.name, keptAsDeviceProfile: before.activeId === item.id });
      removeLocally(item.id, account.login);
      continue;
    }
    const previous = listed ? readSettingsProfileContent(item.id) : null;
    applyLocally(item.id, item.doc!, account.login);
    summary.downloaded.push({
      id: item.id,
      name: item.doc!.name,
      current: item.doc!,
      ...(previous ? { previous: { name: previous.name, color: previous.color, settings: { ...previous.settings }, extras: previous.extras } } : {}),
    });
  }

  // The documents as this device holds them after applying are the new baselines.
  const after = readStore();
  const afterAccount = accountOf(after, login);
  for (const item of toApply) if (item.deleted) delete afterAccount.synced[item.id];
  writeStore(after);
  rebaseline(
    login,
    toApply.filter((item) => !item.deleted).map((item) => ({ id: item.id, modified: item.modified, doc: item.doc! }))
  );
  return summary;
}

/** Test hook: forget the signed-in account. */
export function resetSettingsProfilesAccountForTests(): void {
  currentLogin = "";
  setSettingsProfilesAccount("");
  if (trackTimer) clearTimeout(trackTimer);
  trackTimer = null;
}
