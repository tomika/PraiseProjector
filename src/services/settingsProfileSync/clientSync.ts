import {
  applyProfilePatch,
  diffProfileDoc,
  filterProfilePatch,
  isEmptyProfilePatch,
  isSyncedProfilePath,
  mergeProfileDocs,
  parseSettingsProfilesRev,
  profilePatchRequiredRights,
  splitProfilePatch,
  type ProfileClientRight,
  type ProfilePatch,
  type SettingsProfileUpdateRequest,
  type SettingsProfileUpdateResponse,
  type SettingsProfilesQueryResponse,
  type SharedProfileEntry,
  type SyncedProfileDoc,
} from "../../../common/settings-profiles-sync";
import { readPersistedSettings, writePersistedSettings } from "../settingsStore";
import {
  cycledSettingsProfileId,
  profileKeysOf,
  type SettingsProfile,
  type SettingsProfileRemote,
  type SettingsProfilesState,
} from "../settingsProfileModel";
import {
  SETTINGS_PROFILES_CHANGED_EVENT,
  applySettingsProfileContent,
  mutateSettingsProfiles,
  readSettingsProfileContent,
  readSettingsProfiles,
  switchSettingsProfile,
} from "../settingsProfiles";

/**
 * Client side of the settings profile synchronization.
 *
 * While the client follows a host that shares profiles, those profiles appear in
 * the local profile list as mirrors (`SettingsProfile.remote`), next to the
 * device's own profiles. For every mirror the last document received from the
 * host is kept as its base (`pp-settings-profiles-sync`); local changes are
 * always the difference between that base and the profile's present content:
 *  - on a profile this device may edit, the difference is sent to the host;
 *  - on a read-only one it stays a local override until the host changes the
 *    same setting (then the host's value wins) or the user resets it.
 * The host's changes are merged three-way, so pending local changes survive.
 */

const STORE_KEY = "pp-settings-profiles-sync";
const PUSH_DEBOUNCE_MS = 1500;
/** Patches larger than this are sent in several requests. */
const MAX_PATCH_SIZE = 6000;

/** Fired once per connection when the followed host shares profiles (the client view offers the profile picker). */
export const SETTINGS_PROFILES_HOST_JOINED_EVENT = "pp-settings-profiles-host-joined";
/** Fired when a host stopped sharing the active profile and it became a local copy. */
export const SETTINGS_PROFILE_DETACHED_EVENT = "pp-settings-profile-detached";
/** The mirrors' bookkeeping changed (local override markers). */
export const SETTINGS_PROFILES_SYNC_CHANGED_EVENT = "pp-settings-profiles-sync-changed";

export interface SettingsProfilesHostJoinedDetail {
  hostId: string;
  hostName: string;
}

export interface SettingsProfileDetachedDetail {
  profileId: string;
  hostName: string;
}

/** How the client reaches the host (HTTP webserver or PPD control plane). */
export interface SettingsProfilesTransport {
  query(since: number): Promise<SettingsProfilesQueryResponse>;
  update(request: SettingsProfileUpdateRequest): Promise<SettingsProfileUpdateResponse>;
}

interface HostRecord {
  rev: number;
  hostName: string;
  rights: ProfileClientRight[];
}

interface MirrorRecord {
  hostId: string;
  remoteId: string;
  rev: number;
  base: SyncedProfileDoc;
}

interface ClientSyncStore {
  hosts: Record<string, HostRecord>;
  mirrors: Record<string, MirrorRecord>;
}

interface Connection {
  transport: SettingsProfilesTransport;
  fallbackName: string;
  hostId: string | null;
  announced: string | undefined | null;
  /** The last announcement, also while synchronizing is turned off (re-run when turned on). */
  lastAnnounced: string | undefined;
  joinedNotified: boolean;
}

let connection: Connection | null = null;
let queue: Promise<void> = Promise.resolve();
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let watching = false;

function readStore(): ClientSyncStore {
  try {
    const text = typeof window !== "undefined" ? window.localStorage?.getItem(STORE_KEY) : null;
    const parsed = text ? (JSON.parse(text) as Partial<ClientSyncStore>) : null;
    return {
      hosts: parsed?.hosts && typeof parsed.hosts === "object" ? parsed.hosts : {},
      mirrors: parsed?.mirrors && typeof parsed.mirrors === "object" ? parsed.mirrors : {},
    };
  } catch {
    return { hosts: {}, mirrors: {} };
  }
}

function writeStore(store: ClientSyncStore): void {
  try {
    window.localStorage?.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    /* without storage the next connection starts over */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SETTINGS_PROFILES_SYNC_CHANGED_EVENT));
}

function isEnabled(): boolean {
  return readPersistedSettings().syncSettingsProfilesWithHost !== false;
}

function canSync(current: Connection): boolean {
  return connection === current && isEnabled();
}

function followedHostId(): string | null | undefined {
  return parseSettingsProfilesRev(connection?.lastAnnounced)?.hostId ?? connection?.hostId;
}

/** Hides saved mirrors of other hosts from profile lists. Keep the active profile available offline. */
export function getVisibleSettingsProfiles(
  state = readSettingsProfiles(),
  showDisconnected = readPersistedSettings().showDisconnectedGuestProfiles === true,
  keepVisible: readonly string[] = []
): SettingsProfile[] {
  if (showDisconnected) return state.profiles;
  const hostId = followedHostId();
  return state.profiles.filter(
    (profile) => !profile.remote || profile.remote.hostId === hostId || profile.id === state.activeId || keepVisible.includes(profile.id)
  );
}

/** Only inactive copies from disconnected hosts can be removed locally. */
export function removableGuestProfiles(state = readSettingsProfiles()): (SettingsProfile & { remote: SettingsProfileRemote })[] {
  const hostId = followedHostId();
  return state.profiles.filter(
    (profile): profile is SettingsProfile & { remote: SettingsProfileRemote } =>
      !!profile.remote && profile.remote.hostId !== hostId && profile.id !== state.activeId
  );
}

/** Removes offline copies and their cached documents. The next follow requests the current host documents again. */
export function removeGuestProfilesLocally(ids: readonly string[]): void {
  const selected = new Set(ids);
  const profiles = removableGuestProfiles().filter((profile) => selected.has(profile.id));
  if (profiles.length === 0) return;
  const removed = new Set(profiles.map((profile) => profile.id));
  const store = readStore();
  for (const profile of profiles) {
    delete store.hosts[profile.remote.hostId];
    delete store.mirrors[profile.id];
  }
  // Invalidate the revision before removing local copies, so even an unchanged host sends them again.
  writeStore(store);
  mutateSettingsProfiles((state) => ({ ...state, profiles: state.profiles.filter((profile) => !removed.has(profile.id)) }));
}

/** Cycles through the same profiles as the profile picker. */
export function cycleVisibleSettingsProfile(direction: 1 | -1): boolean {
  const state = readSettingsProfiles();
  const id = cycledSettingsProfileId({ ...state, profiles: getVisibleSettingsProfiles(state) }, direction);
  return id !== null && switchSettingsProfile(id);
}

/** The local id of a host profile's mirror. */
export function mirrorProfileId(hostId: string, remoteId: string): string {
  return `h-${hostId}-${remoteId}`;
}

/**
 * A mirror's present content as a synchronized document. Settings this device
 * keeps at device level are taken from the base, so they never count as a local
 * change (the device neither applies nor removes them).
 */
function localDocOf(state: SettingsProfilesState, localId: string, base: SyncedProfileDoc): SyncedProfileDoc | null {
  const content = readSettingsProfileContent(localId);
  if (!content) return null;
  const own = new Set<string>(profileKeysOf(state));
  const settings: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base.settings)) if (!own.has(key)) settings[key] = value;
  for (const [key, value] of Object.entries(content.settings)) if (own.has(key)) settings[key] = value;
  return { name: content.name, color: content.color, settings, extras: content.extras };
}

function remoteFor(
  hostId: string,
  hostName: string,
  entry: Pick<SharedProfileEntry, "id" | "share">,
  rights: ProfileClientRight[]
): SettingsProfileRemote {
  return { hostId, hostName, remoteId: entry.id, share: entry.share, rights: [...rights] };
}

/** The part of a local change this device may send to the host (the rest stays a local override). */
function sendablePatch(patch: ProfilePatch, remote: SettingsProfileRemote): ProfilePatch {
  if (remote.share !== "edit") return {};
  return filterProfilePatch(patch, (path) => {
    if (!isSyncedProfilePath(path)) return false;
    const [required] = profilePatchRequiredRights({ unset: [path] });
    return remote.rights.includes(required);
  });
}

function dispatch<T>(name: string, detail: T): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<T>(name, { detail }));
}

/** Applies the host's answer: new and changed mirrors, removed ones, rights. */
function applyQueryResponse(response: SettingsProfilesQueryResponse, fallbackName: string): void {
  const store = readStore();
  const hostId = response.hostId;
  const hostName = response.hostName || store.hosts[hostId]?.hostName || fallbackName;
  const changedById = new Map(response.profiles.map((entry) => [entry.id, entry]));
  const shared = new Set(response.ids);

  for (const entry of response.profiles) {
    const localId = mirrorProfileId(hostId, entry.id);
    const record = store.mirrors[localId];
    const state = readSettingsProfiles();
    const exists = state.profiles.some((profile) => profile.id === localId);
    const remote = remoteFor(hostId, hostName, entry, response.rights);
    if (exists && record) {
      const local = localDocOf(state, localId, record.base) ?? record.base;
      const { doc } = mergeProfileDocs(record.base, local, entry.doc);
      applySettingsProfileContent(localId, doc, { remote });
    } else if (exists) {
      // A mirror without bookkeeping (storage cleared): the host's version wins.
      applySettingsProfileContent(localId, entry.doc, { remote });
    } else {
      mutateSettingsProfiles((current) => ({
        ...current,
        profiles: [
          ...current.profiles,
          { id: localId, name: entry.doc.name, color: entry.doc.color, settings: {}, extras: {}, remote } satisfies SettingsProfile,
        ],
      }));
      applySettingsProfileContent(localId, entry.doc, { remote });
    }
    store.mirrors[localId] = { hostId, remoteId: entry.id, rev: entry.rev, base: entry.doc };
  }

  // Rights and host name of the unchanged mirrors; removal of the unshared ones.
  const detached: string[] = [];
  mutateSettingsProfiles((current) => {
    let profiles = current.profiles;
    let touched = false;
    profiles = profiles.flatMap((profile) => {
      if (profile.remote?.hostId !== hostId) return [profile];
      if (!shared.has(profile.remote.remoteId)) {
        touched = true;
        delete store.mirrors[profile.id];
        if (profile.id === current.activeId) {
          detached.push(profile.id);
          const { remote: _remote, ...rest } = profile;
          return [{ ...rest, detachedFrom: hostName || profile.remote.hostName || fallbackName }];
        }
        return [];
      }
      if (changedById.has(profile.remote.remoteId)) return [profile];
      const sameRights = profile.remote.rights.join() === response.rights.join() && profile.remote.hostName === hostName;
      if (sameRights) return [profile];
      touched = true;
      return [{ ...profile, remote: { ...profile.remote, hostName, rights: [...response.rights] } }];
    });
    return touched ? { ...current, profiles } : current;
  });

  store.hosts[hostId] = { rev: response.rev, hostName, rights: [...response.rights] };
  writeStore(store);
  for (const profileId of detached) dispatch<SettingsProfileDetachedDetail>(SETTINGS_PROFILE_DETACHED_EVENT, { profileId, hostName });
}

/** Sends the local changes of the host's editable mirrors. */
async function pushLocalChanges(current: Connection, hostId: string): Promise<void> {
  const state = readSettingsProfiles();
  for (const profile of state.profiles) {
    if (profile.remote?.hostId !== hostId) continue;
    const store = readStore();
    const record = store.mirrors[profile.id];
    if (!record) continue;
    const local = localDocOf(readSettingsProfiles(), profile.id, record.base);
    if (!local) continue;
    const patch = sendablePatch(diffProfileDoc(record.base, local), profile.remote);
    if (isEmptyProfilePatch(patch)) continue;

    let sentBase = record.base;
    let latest: SharedProfileEntry | undefined;
    for (const part of splitProfilePatch(patch, MAX_PATCH_SIZE)) {
      if (!canSync(current)) return;
      const response = await current.transport.update({ op: "patch", hostId, id: profile.remote.remoteId, baseRev: record.rev, patch: part });
      if (!canSync(current)) return;
      if (response.status !== "ok") {
        console.warn("SettingsProfileSync", `Host refused the profile change (${response.status})`, response.error ?? "");
        break;
      }
      sentBase = applyProfilePatch(sentBase, part);
      latest = response.profile ?? latest;
    }
    if (!latest) continue;
    // Changes made while the request was on its way stay pending on top of the host's answer.
    const now = localDocOf(readSettingsProfiles(), profile.id, sentBase) ?? sentBase;
    const { doc } = mergeProfileDocs(sentBase, now, latest.doc);
    const fresh = readStore();
    fresh.mirrors[profile.id] = { hostId, remoteId: latest.id, rev: latest.rev, base: latest.doc };
    writeStore(fresh);
    applySettingsProfileContent(profile.id, doc, { remote: { ...profile.remote, share: latest.share } });
  }
}

function enqueue(work: () => Promise<void>): Promise<void> {
  queue = queue.then(work, work).catch((error) => {
    console.warn("SettingsProfileSync", "Synchronization failed", error);
  });
  return queue;
}

/**
 * One synchronization round after an announcement. `undefined` means the host
 * does not know profile sharing (an older host): nothing to do. An empty string
 * means it shares nothing and lets no client create a profile now: asked once
 * per connection when this device has mirrors, so the ones of this host get
 * removed, or when this connection already knows the host, so its rights
 * (the create right) are withdrawn.
 */
async function synchronize(current: Connection, announced: string | undefined): Promise<void> {
  if (announced === undefined || !canSync(current)) return;
  const parsed = parseSettingsProfilesRev(announced);
  const store = readStore();
  if (!parsed) {
    const mirrors = Object.values(store.mirrors);
    // Stale: the rights of a host this connection knows and its mirrors; without a known host, any mirror.
    const stale = current.hostId ? !!store.hosts[current.hostId] || mirrors.some((mirror) => mirror.hostId === current.hostId) : mirrors.length > 0;
    if (!stale) return;
  }
  const known = parsed ? store.hosts[parsed.hostId] : current.hostId ? store.hosts[current.hostId] : undefined;
  if (parsed && known && known.rev === parsed.rev) {
    const hostChanged = current.hostId !== parsed.hostId;
    current.hostId = parsed.hostId;
    if (hostChanged) dispatch(SETTINGS_PROFILES_SYNC_CHANGED_EVENT, undefined);
  } else {
    const since = parsed && known ? known.rev : 0;
    const response = await current.transport.query(since);
    if (!canSync(current)) return;
    current.hostId = response.hostId;
    applyQueryResponse(response, current.fallbackName);
  }
  const hostId = current.hostId;
  if (!hostId) return;
  await pushLocalChanges(current, hostId);
  if (!canSync(current)) return;
  // The profile picker opens for a host that shares profiles, not for one that only lets the client create them.
  const sharesProfiles = readSettingsProfiles().profiles.some((profile) => profile.remote?.hostId === hostId);
  if (!current.joinedNotified && parsed && sharesProfiles) {
    current.joinedNotified = true;
    const hostName = readStore().hosts[hostId]?.hostName || current.fallbackName;
    dispatch<SettingsProfilesHostJoinedDetail>(SETTINGS_PROFILES_HOST_JOINED_EVENT, { hostId, hostName });
  }
}

function schedulePush(): void {
  if (!connection?.hostId) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    const current = connection;
    if (!current?.hostId || !isEnabled()) return;
    const hostId = current.hostId;
    void enqueue(() => pushLocalChanges(current, hostId));
  }, PUSH_DEBOUNCE_MS);
}

function startWatching(): void {
  if (watching || typeof window === "undefined") return;
  watching = true;
  window.addEventListener(SETTINGS_PROFILES_CHANGED_EVENT, schedulePush);
  window.addEventListener("pp-settings-changed", schedulePush);
}

function stopWatching(): void {
  if (!watching) return;
  watching = false;
  window.removeEventListener(SETTINGS_PROFILES_CHANGED_EVENT, schedulePush);
  window.removeEventListener("pp-settings-changed", schedulePush);
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
}

export interface SettingsProfilesHostConnection {
  /** The host announced a profiles revision (`Display.settingsProfilesRev`): empty when it shares nothing and lets no client create, undefined from an older host. */
  announce(rev: string | undefined): void;
  /** Repeats a failed synchronization with the last announcement (e.g. once the PPD session access arrived). */
  retry(): void;
  /** Ends synchronizing with this host (the mirrors stay). */
  disconnect(): void;
}

/** Starts synchronizing with the followed host. A newer connection replaces the previous one. */
export function connectSettingsProfilesHost(transport: SettingsProfilesTransport, fallbackName: string): SettingsProfilesHostConnection {
  const current: Connection = { transport, fallbackName, hostId: null, announced: null, lastAnnounced: undefined, joinedNotified: false };
  const replaced = connection !== null;
  connection = current;
  startWatching();
  if (replaced) dispatch(SETTINGS_PROFILES_SYNC_CHANGED_EVENT, undefined);
  return {
    announce(rev) {
      if (connection !== current) return;
      const previousHostId = parseSettingsProfilesRev(current.lastAnnounced)?.hostId;
      current.lastAnnounced = rev;
      if (previousHostId !== parseSettingsProfilesRev(rev)?.hostId) dispatch(SETTINGS_PROFILES_SYNC_CHANGED_EVENT, undefined);
      if (rev === current.announced) return;
      current.announced = rev;
      void enqueue(() =>
        synchronize(current, rev).catch((error: unknown) => {
          // Not reached the host (PPD access not granted yet, network): the next announcement retries.
          if (current.announced === rev) current.announced = null;
          throw error;
        })
      );
    },
    retry() {
      if (connection !== current || current.announced === current.lastAnnounced) return;
      this.announce(current.lastAnnounced);
    },
    disconnect() {
      if (connection !== current) return;
      connection = null;
      stopWatching();
      dispatch(SETTINGS_PROFILES_SYNC_CHANGED_EVENT, undefined);
    },
  };
}

/** Whether this device synchronizes profiles with the hosts it follows (device level setting, on by default). */
export function isSettingsProfilesSyncEnabled(): boolean {
  return isEnabled();
}

/** Turns profile synchronization with followed hosts on or off; turning it on synchronizes at once. */
export function setSettingsProfilesSyncEnabled(enabled: boolean): void {
  if (isEnabled() === enabled) return;
  writePersistedSettings({ syncSettingsProfilesWithHost: enabled });
  const current = connection;
  if (!enabled || !current) return;
  const rev = current.lastAnnounced;
  current.announced = rev;
  void enqueue(() =>
    synchronize(current, rev).catch((error: unknown) => {
      if (current.announced === rev) current.announced = null;
      throw error;
    })
  );
}

/** Sends pending local changes now and resolves when the synchronization queue is idle. */
export function flushSettingsProfilesSync(): Promise<void> {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  const current = connection;
  if (current?.hostId && isEnabled()) {
    const hostId = current.hostId;
    void enqueue(() => pushLocalChanges(current, hostId));
  }
  return queue;
}

/**
 * What to report to the followed host about the active profile: its id on the
 * host when it is one of that host's mirrors, "" otherwise; undefined while no
 * profile-sharing host is followed (nothing to report).
 */
export function activeHostProfileId(): string | undefined {
  const hostId = connection?.hostId;
  if (!hostId) return undefined;
  if (!isEnabled()) return "";
  const state = readSettingsProfiles();
  const active = state.profiles.find((profile) => profile.id === state.activeId);
  return active?.remote?.hostId === hostId ? active.remote.remoteId : "";
}

/** Whether a mirror holds local changes not on the host (read-only overrides or not yet sent edits). */
export function hasLocalProfileChanges(profileId: string): boolean {
  const record = readStore().mirrors[profileId];
  if (!record) return false;
  const local = localDocOf(readSettingsProfiles(), profileId, record.base);
  return !!local && !isEmptyProfilePatch(diffProfileDoc(record.base, local));
}

/** Drops a mirror's local changes: back to the host's last version. */
export function resetProfileToHost(profileId: string): boolean {
  const record = readStore().mirrors[profileId];
  if (!record) return false;
  applySettingsProfileContent(profileId, record.base);
  writeStore(readStore());
  return true;
}

/** Whether a host is reachable for profile requests right now (create/delete on the host). */
export function connectedSettingsProfilesHost(): { hostId: string; hostName: string; rights: ProfileClientRight[] } | null {
  const hostId = connection?.hostId;
  if (!hostId) return null;
  const host = readStore().hosts[hostId];
  return host ? { hostId, hostName: host.hostName, rights: [...host.rights] } : null;
}

/** Creates a profile on the followed host; resolves to the local mirror's id. */
export async function createProfileOnHost(doc: SyncedProfileDoc): Promise<string | null> {
  const current = connection;
  if (!current?.hostId) return null;
  const hostId = current.hostId;
  let created: string | null = null;
  await enqueue(async () => {
    if (!canSync(current)) return;
    const response = await current.transport.update({ op: "create", hostId, doc });
    if (response.status !== "ok" || !response.profile) return;
    const store = readStore();
    const host = store.hosts[hostId];
    applyQueryResponse(
      {
        hostId,
        hostName: host?.hostName ?? current.fallbackName,
        rev: host?.rev ?? 0,
        rights: host?.rights ?? [],
        ids: [
          ...readSettingsProfiles()
            .profiles.filter((p) => p.remote?.hostId === hostId)
            .map((p) => p.remote!.remoteId),
          response.profile.id,
        ],
        profiles: [response.profile],
      },
      current.fallbackName
    );
    created = mirrorProfileId(hostId, response.profile.id);
    // The user is already working with the host's profiles: no picker on joining.
    current.joinedNotified = true;
  });
  return created;
}

/** Deletes a mirrored profile on its host (and here). */
export async function deleteProfileOnHost(profileId: string): Promise<boolean> {
  const current = connection;
  const state = readSettingsProfiles();
  const profile = state.profiles.find((item) => item.id === profileId);
  if (!current?.hostId || !profile?.remote || profile.remote.hostId !== current.hostId || profileId === state.activeId) return false;
  const remote = profile.remote;
  let ok = false;
  await enqueue(async () => {
    if (!canSync(current)) return;
    const response = await current.transport.update({ op: "delete", hostId: remote.hostId, id: remote.remoteId });
    if (response.status !== "ok") return;
    ok = true;
    const store = readStore();
    delete store.mirrors[profileId];
    writeStore(store);
    mutateSettingsProfiles((now) => (now.activeId === profileId ? now : { ...now, profiles: now.profiles.filter((item) => item.id !== profileId) }));
  });
  return ok;
}
