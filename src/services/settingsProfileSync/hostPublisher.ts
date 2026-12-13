import {
  PPD_PROFILE_CHUNK_SIZE,
  chunkText,
  deepEqual,
  effectiveProfileClientRights,
  filterProfilePatch,
  formatSettingsProfilesRev,
  isEmptyProfilePatch,
  isSyncedProfilePath,
  profileCreationOffered,
  profilePatchRequiredRights,
  applyProfilePatch,
  type PpdProfilesRequest,
  type PpdProfilesResult,
  type ProfileClientRight,
  type ProfileShareMode,
  type ProfileSyncRequester,
  type SettingsProfileUpdateRequest,
  type SettingsProfileUpdateResponse,
  type SettingsProfilesManifest,
  type SettingsProfilesQueryResponse,
  type SharedProfileEntry,
  type SyncedProfileDoc,
} from "../../../common/settings-profiles-sync";
import { readPersistedSettings } from "../settingsStore";
import {
  ELIGIBLE_PROFILE_KEYS,
  isEligibleProfileKey,
  newSettingsProfileId,
  pickProfileSettings,
  removeSettingsProfileState,
  uniqueSettingsProfileName,
} from "../settingsProfileModel";
import {
  SETTINGS_PROFILES_CHANGED_EVENT,
  applySettingsProfileContent,
  mutateSettingsProfiles,
  readSettingsProfileContent,
  readSettingsProfiles,
} from "../settingsProfiles";
import type { Settings } from "../../types";

/**
 * Host side of the settings profile synchronization: publishes the shared
 * profiles, answers the clients' queries and applies their changes.
 *
 * The published snapshot (`pp-settings-profiles-published`) holds every shared
 * profile's last published document with the host revision of its last change.
 * A change of a shared profile (made here or by a client), of its sharing or of
 * the client rights bumps the revision; the webserver and the PPD host announce
 * it to the followers in `Display.settingsProfilesRev`.
 *
 * This module is the only writer of the shared profiles on the host: both
 * webservers (Electron, Android) forward the requests here, and the PPD control
 * host calls it directly.
 */

const STORE_KEY = "pp-settings-profiles-published";
const REFRESH_DEBOUNCE_MS = 800;

interface PublishedEntry {
  rev: number;
  share: ProfileShareMode;
  doc: SyncedProfileDoc;
}

interface PublishedStore {
  hostId: string;
  rev: number;
  order: string[];
  profiles: Record<string, PublishedEntry>;
  /** Signature of the client rights, so a rights change also reaches the clients. */
  rightsSig: string;
  /** Some client may create a profile: announced even when nothing is shared, so the clients learn their rights. */
  offersCreate: boolean;
}

type RevListener = (rev: string) => void;

let defaultProfileName = "";
let hostName = "";
let started = 0;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let cachedStore: PublishedStore | null = null;
const listeners = new Set<RevListener>();

function randomHostId(): string {
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Math.random().toString(36).slice(2);
  return `h${random.replace(/-/g, "").slice(0, 16)}`;
}

function readStore(): PublishedStore {
  if (cachedStore) return cachedStore;
  let parsed: Partial<PublishedStore> | null = null;
  try {
    const text = typeof window !== "undefined" ? window.localStorage?.getItem(STORE_KEY) : null;
    parsed = text ? (JSON.parse(text) as Partial<PublishedStore>) : null;
  } catch {
    parsed = null;
  }
  cachedStore = {
    hostId: typeof parsed?.hostId === "string" && parsed.hostId ? parsed.hostId : randomHostId(),
    rev: typeof parsed?.rev === "number" && parsed.rev >= 0 ? parsed.rev : 0,
    order: Array.isArray(parsed?.order) ? parsed.order.filter((id): id is string => typeof id === "string") : [],
    profiles: parsed?.profiles && typeof parsed.profiles === "object" ? parsed.profiles : {},
    rightsSig: typeof parsed?.rightsSig === "string" ? parsed.rightsSig : "",
    offersCreate: typeof parsed?.offersCreate === "boolean" ? parsed.offersCreate : offersCreate(readPersistedSettings()),
  };
  return cachedStore;
}

function writeStore(store: PublishedStore): void {
  cachedStore = store;
  try {
    window.localStorage?.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    /* the in-memory snapshot still serves this run */
  }
}

function currentRev(store: PublishedStore): string {
  return formatSettingsProfilesRev(store.hostId, store.rev, store.order.length, store.offersCreate);
}

function notify(store: PublishedStore): void {
  const rev = currentRev(store);
  for (const listener of listeners) {
    try {
      listener(rev);
    } catch {
      /* one listener must not stop the others */
    }
  }
}

function offersCreate(settings: Partial<Settings>): boolean {
  return profileCreationOffered(settings.allClientsProfileRights, settings.profileClientRights);
}

function rightsSignature(settings: Partial<Settings>): string {
  return JSON.stringify([settings.allClientsProfileRights ?? [], settings.profileClientRights ?? []]);
}

/** The document a shared profile is published with. */
function publishedDoc(id: string): SyncedProfileDoc | null {
  const content = readSettingsProfileContent(id);
  if (!content) return null;
  return {
    name: content.name || defaultProfileName,
    color: content.color,
    settings: { ...content.settings } as Record<string, unknown>,
    extras: content.extras,
  };
}

/**
 * Recomputes the shared documents and bumps the revision of the changed ones.
 * Returns whether anything was published.
 */
export function refreshPublishedSettingsProfiles(): boolean {
  const store = readStore();
  const state = readSettingsProfiles();
  const settings = readPersistedSettings();
  // A mirror of another host is never passed on; the source setting picks the device or the account profiles.
  const source = settings.settingsProfilesShareSource ?? "both";
  const shared = state.profiles.filter(
    (profile) => profile.share && !profile.remote && (source === "both" || (source === "account") === !!profile.account)
  );
  const order = shared.map((profile) => profile.id);
  const rightsSig = rightsSignature(settings);
  const creatable = offersCreate(settings);

  let rev = store.rev;
  let changed = rightsSig !== store.rightsSig || creatable !== store.offersCreate || !deepEqual(order, store.order);
  const profiles: Record<string, PublishedEntry> = {};
  const bump = () => {
    if (!changed || rev === store.rev) rev = store.rev + 1;
    changed = true;
    return rev;
  };
  if (changed) bump();
  for (const profile of shared) {
    const doc = publishedDoc(profile.id);
    if (!doc) continue;
    const previous = store.profiles[profile.id];
    if (previous && previous.share === profile.share && deepEqual(previous.doc, doc)) {
      profiles[profile.id] = previous;
      continue;
    }
    profiles[profile.id] = { rev: bump(), share: profile.share!, doc };
  }
  if (!changed) return false;
  const next: PublishedStore = { hostId: store.hostId, rev, order, profiles, rightsSig, offersCreate: creatable };
  writeStore(next);
  notify(next);
  return true;
}

/** The value of `Display.settingsProfilesRev` ("" when nothing is shared and no client may create a profile). */
export function getPublishedSettingsProfilesRev(): string {
  return currentRev(readStore());
}

export function getSettingsProfilesHostId(): string {
  const store = readStore();
  let persisted = false;
  try {
    persisted = typeof window !== "undefined" && !!window.localStorage?.getItem(STORE_KEY);
  } catch {
    persisted = false;
  }
  // The id must survive a restart before anybody remembers it.
  if (!persisted) writeStore(store);
  return store.hostId;
}

/** Calls `listener` with the new announced revision after every publication. */
export function subscribePublishedSettingsProfiles(listener: RevListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The name the host's unnamed default profile is published with, and the host's own name. */
export function configureSettingsProfilesHost(options: { defaultProfileName?: string; hostName?: string }): void {
  if (options.defaultProfileName !== undefined) defaultProfileName = options.defaultProfileName;
  if (options.hostName !== undefined) hostName = options.hostName;
  scheduleRefresh();
}

function scheduleRefresh(): void {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    refreshPublishedSettingsProfiles();
  }, REFRESH_DEBOUNCE_MS);
}

/** Starts watching local changes of the shared profiles. Returns the stop function. */
export function startSettingsProfilesHost(): () => void {
  if (typeof window === "undefined") return () => undefined;
  started++;
  window.addEventListener(SETTINGS_PROFILES_CHANGED_EVENT, scheduleRefresh);
  window.addEventListener("pp-settings-changed", scheduleRefresh);
  refreshPublishedSettingsProfiles();
  return () => {
    window.removeEventListener(SETTINGS_PROFILES_CHANGED_EVENT, scheduleRefresh);
    window.removeEventListener("pp-settings-changed", scheduleRefresh);
    started = Math.max(0, started - 1);
    if (!started && refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
  };
}

function rightsOf(requester: ProfileSyncRequester): ProfileClientRight[] {
  const settings = readPersistedSettings();
  return effectiveProfileClientRights(requester, settings.allClientsProfileRights, settings.profileClientRights);
}

function entryOf(store: PublishedStore, id: string): SharedProfileEntry | null {
  const entry = store.profiles[id];
  return entry ? { id, rev: entry.rev, share: entry.share, doc: entry.doc } : null;
}

function queryHead(requester: ProfileSyncRequester, store: PublishedStore) {
  return { hostId: store.hostId, hostName, rev: store.rev, rights: rightsOf(requester), ids: [...store.order] };
}

/** The shared profiles changed after revision `since` (all of them for 0). */
export function querySettingsProfiles(requester: ProfileSyncRequester, since: number): SettingsProfilesQueryResponse {
  refreshPublishedSettingsProfiles();
  const store = readStore();
  const after = since > store.rev ? 0 : since;
  const profiles = store.order.map((id) => entryOf(store, id)).filter((entry): entry is SharedProfileEntry => !!entry && entry.rev > after);
  return { ...queryHead(requester, store), profiles };
}

function querySettingsProfilesManifest(requester: ProfileSyncRequester, since: number): SettingsProfilesManifest {
  const { profiles, ...head } = querySettingsProfiles(requester, since);
  return { ...head, changed: profiles.map(({ id, rev, share }) => ({ id, rev, share })) };
}

function allowedPath(path: string[]): boolean {
  return isSyncedProfilePath(path) && (path[0] !== "settings" || isEligibleProfileKey(path[1]));
}

/** Applies a client's change request. */
export function updateSettingsProfile(requester: ProfileSyncRequester, request: SettingsProfileUpdateRequest): SettingsProfileUpdateResponse {
  refreshPublishedSettingsProfiles();
  const store = readStore();
  if (request.hostId !== store.hostId) return { status: "wrong-host", rev: store.rev };
  const rights = rightsOf(requester);

  if (request.op === "create") {
    if (!rights.includes("create")) return { status: "denied", rev: store.rev };
    const id = newSettingsProfileId();
    mutateSettingsProfiles((state) => ({
      ...state,
      profiles: [
        ...state.profiles,
        {
          id,
          name: uniqueSettingsProfileName(state, request.doc.name),
          color: request.doc.color,
          settings: pickProfileSettings(request.doc.settings as Partial<Settings>, ELIGIBLE_PROFILE_KEYS),
          extras: { ...request.doc.extras },
          share: "edit",
        },
      ],
    }));
    refreshPublishedSettingsProfiles();
    const after = readStore();
    return { status: "ok", rev: after.rev, profile: entryOf(after, id) ?? undefined };
  }

  const entry = entryOf(store, request.id);
  if (!entry) return { status: "not-found", rev: store.rev };
  if (entry.share !== "edit") return { status: "denied", rev: store.rev };

  if (request.op === "delete") {
    if (!rights.includes("delete")) return { status: "denied", rev: store.rev };
    const state = readSettingsProfiles();
    if (state.activeId === request.id) return { status: "denied", rev: store.rev, error: "active-on-host" };
    mutateSettingsProfiles((current) => removeSettingsProfileState(current, request.id));
    refreshPublishedSettingsProfiles();
    return { status: "ok", rev: readStore().rev };
  }

  const patch = filterProfilePatch(request.patch, allowedPath);
  if (profilePatchRequiredRights(patch).some((right) => !rights.includes(right))) return { status: "denied", rev: store.rev };
  if (!isEmptyProfilePatch(patch)) {
    const content = readSettingsProfileContent(request.id);
    if (!content) return { status: "not-found", rev: store.rev };
    // The patch was made against the published document, whose unnamed default
    // profile carries the published name: keep the stored name empty unless renamed.
    const base: SyncedProfileDoc = { ...content, name: content.name || defaultProfileName, settings: content.settings as Record<string, unknown> };
    const next = applyProfilePatch(base, patch);
    const renamed = next.name !== base.name;
    applySettingsProfileContent(request.id, {
      name: renamed ? next.name : content.name,
      color: next.color,
      settings: next.settings,
      extras: next.extras,
    });
    refreshPublishedSettingsProfiles();
  }
  const after = readStore();
  return { status: "ok", rev: after.rev, profile: entryOf(after, request.id) ?? undefined };
}

/** Serves a PPD profile command (manifest, document chunks, updates). */
export function handlePpdSettingsProfilesRequest(requester: ProfileSyncRequester, request: PpdProfilesRequest): PpdProfilesResult {
  if (request.kind === "query") return { kind: "manifest", manifest: querySettingsProfilesManifest(requester, request.since) };
  if (request.kind === "update") return { kind: "update", response: updateSettingsProfile(requester, request.request) };
  const store = readStore();
  const entry = entryOf(store, request.id);
  if (!entry || entry.rev !== request.rev) return { kind: "stale", id: request.id, rev: entry?.rev ?? 0 };
  const chunks = chunkText(JSON.stringify(entry.doc), PPD_PROFILE_CHUNK_SIZE);
  const chunk = Math.min(request.chunk, chunks.length - 1);
  return { kind: "chunk", id: request.id, rev: entry.rev, chunk, count: chunks.length, data: chunks[chunk] };
}

/** Test hook: forget the in-memory snapshot. */
export function resetSettingsProfilesHostForTests(): void {
  cachedStore = null;
  listeners.clear();
  defaultProfileName = "";
  hostName = "";
}
