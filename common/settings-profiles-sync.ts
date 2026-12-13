/**
 * Settings profile synchronization between a host and its clients (and, later,
 * between cloud users and the server). Pure data, wire format and merge logic:
 * no storage, no DOM, no transport, so the host, the clients and the server can
 * share it.
 *
 * A host shares some of its settings profiles (`read` or `edit`). Every shared
 * profile travels as a {@link SyncedProfileDoc}. The host keeps one revision
 * counter: every published change bumps it, and the changed profile records the
 * new value. A client asks for the profiles changed since the revision it knows.
 *
 * A client sends only its changes, as a {@link ProfilePatch} computed against the
 * last document it got from the host. Patches address leaves by path, so two
 * clients changing different keys of one profile do not overwrite each other;
 * on the same key the later arrival wins. `null` is a legal value (some settings
 * use it), so a removal is an explicit `unset` path instead of a null value.
 */
import { isPpdPeerAllowlisted, type PpdPeer } from "./ppd-control";

// ── rights and sharing ───────────────────────────────────────────────────────

/** What a client may do with the host's shared profiles. */
export const PROFILE_CLIENT_RIGHTS = ["edit", "rename", "create", "delete"] as const;
export type ProfileClientRight = (typeof PROFILE_CLIENT_RIGHTS)[number];

/** How a host profile is shared with clients (absent: not shared). */
export type ProfileShareMode = "read" | "edit";

/** Which of a host's shared profiles reach the clients: its device profiles, the signed-in account's profiles or both. */
export const SETTINGS_PROFILES_SHARE_SOURCES = ["device", "account", "both"] as const;
export type SettingsProfilesShareSource = (typeof SETTINGS_PROFILES_SHARE_SOURCES)[number];

/** One row of the host's per-client rights (`client` uses the `Device name@identifier` form of the leader list). */
export interface ProfileClientRightsEntry {
  client: string;
  rights: ProfileClientRight[];
}

export function isProfileClientRight(value: unknown): value is ProfileClientRight {
  return typeof value === "string" && (PROFILE_CLIENT_RIGHTS as readonly string[]).includes(value);
}

export function isProfileShareMode(value: unknown): value is ProfileShareMode {
  return value === "read" || value === "edit";
}

/** A rights list without unknown and repeated entries, in canonical order. */
export function normalizeProfileClientRights(value: unknown): ProfileClientRight[] {
  if (!Array.isArray(value)) return [];
  return PROFILE_CLIENT_RIGHTS.filter((right) => value.includes(right));
}

export function normalizeProfileClientRightsEntries(value: unknown): ProfileClientRightsEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: ProfileClientRightsEntry[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.client !== "string" || !item.client.trim()) continue;
    const rights = normalizeProfileClientRights(item.rights);
    if (rights.length > 0) entries.push({ client: item.client.trim(), rights });
  }
  return entries;
}

/** Who asks the host: the host itself, an HTTP client of its webserver or a PPD peer. */
export type ProfileSyncRequester =
  | { kind: "local" }
  | { kind: "web"; id: string; ip?: string; mac?: string; deviceName?: string }
  | { kind: "ppd"; peer: PpdPeer };

const normalizeMac = (value: string): string => {
  const compact = value.trim().replace(/[:-]/g, "").toUpperCase();
  return /^[0-9A-F]{12}$/.test(compact) ? compact : "";
};

function entryIdentifier(entry: string): string {
  const separator = entry.lastIndexOf("@");
  return (separator >= 0 ? entry.slice(separator + 1) : entry).trim();
}

/** Whether a rights row (or leader list row) names this requester. Same rules as the leader list. */
export function profileRightsEntryMatches(entry: string, requester: ProfileSyncRequester): boolean {
  if (requester.kind === "local") return true;
  if (requester.kind === "ppd") return isPpdPeerAllowlisted(requester.peer, [entry]);
  const identifier = entryIdentifier(entry);
  if (!identifier) return false;
  const savedMac = normalizeMac(identifier);
  if (savedMac && requester.mac && normalizeMac(requester.mac) === savedMac) return true;
  const lower = identifier.toLowerCase();
  return lower === requester.id.trim().toLowerCase() || (!!requester.ip && lower === requester.ip.trim().toLowerCase());
}

/** The rights of a requester: everybody's rights plus the ones of its own rows. The host itself may do everything. */
export function effectiveProfileClientRights(
  requester: ProfileSyncRequester,
  allClientsRights: readonly ProfileClientRight[] | undefined,
  entries: readonly ProfileClientRightsEntry[] | undefined
): ProfileClientRight[] {
  if (requester.kind === "local") return [...PROFILE_CLIENT_RIGHTS];
  const granted = new Set<ProfileClientRight>(normalizeProfileClientRights(allClientsRights ?? []));
  for (const entry of entries ?? []) {
    if (profileRightsEntryMatches(entry.client, requester)) for (const right of normalizeProfileClientRights(entry.rights)) granted.add(right);
  }
  return PROFILE_CLIENT_RIGHTS.filter((right) => granted.has(right));
}

/** Whether some client may create a profile on the host (all clients or one of the entries). */
export function profileCreationOffered(
  allClientsRights: readonly ProfileClientRight[] | undefined,
  entries: readonly ProfileClientRightsEntry[] | undefined
): boolean {
  const offers = (rights: unknown) => normalizeProfileClientRights(rights).includes("create");
  return offers(allClientsRights ?? []) || (entries ?? []).some((entry) => offers(entry.rights));
}

// ── documents and wire format ────────────────────────────────────────────────

/** The synchronized part of a settings profile. Bindings, key scopes and the active profile stay on each device. */
export interface SyncedProfileDoc {
  name: string;
  color: string;
  settings: Record<string, unknown>;
  extras: Record<string, unknown>;
}

/** A shared profile as the host publishes it. */
export interface SharedProfileEntry {
  id: string;
  /** The host revision of this profile's last change. */
  rev: number;
  share: ProfileShareMode;
  doc: SyncedProfileDoc;
}

/** A shared profile without its document (the PPD manifest lists these, the documents come in chunks). */
export type SharedProfileHeader = Omit<SharedProfileEntry, "doc">;

/** Answer to "what changed since revision N". */
export interface SettingsProfilesQueryResponse {
  hostId: string;
  hostName: string;
  /** The host's current revision. */
  rev: number;
  /** What the asking client may do. */
  rights: ProfileClientRight[];
  /** Every profile shared now, in the host's order. A known profile missing here was deleted or unshared. */
  ids: string[];
  /** The shared profiles changed after the asked revision. */
  profiles: SharedProfileEntry[];
}

/** The PPD variant of {@link SettingsProfilesQueryResponse}: documents are fetched one by one in chunks. */
export interface SettingsProfilesManifest extends Omit<SettingsProfilesQueryResponse, "profiles"> {
  changed: SharedProfileHeader[];
}

export type ProfilePath = string[];

/** Changes of a document: leaves set by path, keys removed by path. */
export interface ProfilePatch {
  set?: Array<[ProfilePath, unknown]>;
  unset?: ProfilePath[];
}

export type SettingsProfileUpdateRequest =
  | { op: "patch"; hostId: string; id: string; baseRev: number; patch: ProfilePatch }
  | { op: "create"; hostId: string; doc: SyncedProfileDoc }
  | { op: "delete"; hostId: string; id: string };

export type SettingsProfileUpdateStatus = "ok" | "denied" | "invalid" | "not-found" | "wrong-host";

export type SettingsProfileUpdateResponse = {
  status: SettingsProfileUpdateStatus;
  /** The host revision after the update. */
  rev?: number;
  /** The profile as stored now (patch, create). */
  profile?: SharedProfileEntry;
  error?: string;
};

/** PPD payload of a profile `command` and of its `result`. */
export type PpdProfilesRequest =
  | { kind: "query"; since: number }
  | { kind: "get"; id: string; rev: number; chunk: number }
  | { kind: "update"; request: SettingsProfileUpdateRequest };

export type PpdProfilesResult =
  | { kind: "manifest"; manifest: SettingsProfilesManifest }
  | { kind: "chunk"; id: string; rev: number; chunk: number; count: number; data: string }
  | { kind: "stale"; id: string; rev: number }
  | { kind: "update"; response: SettingsProfileUpdateResponse };

/** Chunk size of PPD document transfers (JSON characters). Safe below Nearby's byte payload limit after base64. */
export const PPD_PROFILE_CHUNK_SIZE = 8000;

/**
 * The `Display.settingsProfilesRev` value: host and revision in one comparable
 * string ("" when the host shares nothing and lets no client create a profile).
 */
export function formatSettingsProfilesRev(hostId: string, rev: number, sharedCount: number, offersCreate = false): string {
  return hostId && (sharedCount > 0 || offersCreate) ? `${hostId}:${rev}` : "";
}

export function parseSettingsProfilesRev(value: unknown): { hostId: string; rev: number } | null {
  if (typeof value !== "string") return null;
  const separator = value.lastIndexOf(":");
  if (separator <= 0) return null;
  const rev = Number(value.slice(separator + 1));
  return Number.isInteger(rev) && rev >= 0 ? { hostId: value.slice(0, separator), rev } : null;
}

// ── validation ───────────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isSyncedProfileDoc(value: unknown): value is SyncedProfileDoc {
  return isRecord(value) && typeof value.name === "string" && typeof value.color === "string" && isRecord(value.settings) && isRecord(value.extras);
}

function isPath(value: unknown): value is ProfilePath {
  return Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === "string" && part.length > 0);
}

export function isProfilePatch(value: unknown): value is ProfilePatch {
  if (!isRecord(value)) return false;
  if (value.set !== undefined && !(Array.isArray(value.set) && value.set.every((op) => Array.isArray(op) && op.length === 2 && isPath(op[0])))) {
    return false;
  }
  return value.unset === undefined || (Array.isArray(value.unset) && value.unset.every(isPath));
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isSharedProfileHeader(value: unknown): value is SharedProfileHeader {
  return isRecord(value) && typeof value.id === "string" && !!value.id && isNonNegativeInteger(value.rev) && isProfileShareMode(value.share);
}

export function isSharedProfileEntry(value: unknown): value is SharedProfileEntry {
  return isSharedProfileHeader(value) && isSyncedProfileDoc((value as Record<string, unknown>).doc);
}

function hasQueryHead(value: Record<string, unknown>): boolean {
  return (
    typeof value.hostId === "string" &&
    !!value.hostId &&
    typeof value.hostName === "string" &&
    isNonNegativeInteger(value.rev) &&
    Array.isArray(value.rights) &&
    Array.isArray(value.ids) &&
    value.ids.every((id) => typeof id === "string")
  );
}

export function parseSettingsProfilesQueryResponse(value: unknown): SettingsProfilesQueryResponse | null {
  if (!isRecord(value) || !hasQueryHead(value) || !Array.isArray(value.profiles)) return null;
  return {
    hostId: value.hostId as string,
    hostName: value.hostName as string,
    rev: value.rev as number,
    rights: normalizeProfileClientRights(value.rights),
    ids: value.ids as string[],
    profiles: value.profiles.filter(isSharedProfileEntry),
  };
}

export function parseSettingsProfilesManifest(value: unknown): SettingsProfilesManifest | null {
  if (!isRecord(value) || !hasQueryHead(value) || !Array.isArray(value.changed)) return null;
  return {
    hostId: value.hostId as string,
    hostName: value.hostName as string,
    rev: value.rev as number,
    rights: normalizeProfileClientRights(value.rights),
    ids: value.ids as string[],
    changed: value.changed.filter(isSharedProfileHeader).map(({ id, rev, share }) => ({ id, rev, share })),
  };
}

export function parseSettingsProfileUpdateRequest(value: unknown): SettingsProfileUpdateRequest | null {
  if (!isRecord(value) || typeof value.hostId !== "string") return null;
  if (value.op === "patch" && typeof value.id === "string" && isNonNegativeInteger(value.baseRev) && isProfilePatch(value.patch)) {
    return { op: "patch", hostId: value.hostId, id: value.id, baseRev: value.baseRev, patch: value.patch };
  }
  if (value.op === "create" && isSyncedProfileDoc(value.doc)) return { op: "create", hostId: value.hostId, doc: value.doc };
  if (value.op === "delete" && typeof value.id === "string") return { op: "delete", hostId: value.hostId, id: value.id };
  return null;
}

const UPDATE_STATUSES: readonly SettingsProfileUpdateStatus[] = ["ok", "denied", "invalid", "not-found", "wrong-host"];

export function parseSettingsProfileUpdateResponse(value: unknown): SettingsProfileUpdateResponse | null {
  if (!isRecord(value) || !UPDATE_STATUSES.includes(value.status as SettingsProfileUpdateStatus)) return null;
  return {
    status: value.status as SettingsProfileUpdateStatus,
    rev: isNonNegativeInteger(value.rev) ? value.rev : undefined,
    profile: isSharedProfileEntry(value.profile) ? value.profile : undefined,
    error: typeof value.error === "string" ? value.error : undefined,
  };
}

export function parsePpdProfilesRequest(value: unknown): PpdProfilesRequest | null {
  if (!isRecord(value)) return null;
  if (value.kind === "query" && isNonNegativeInteger(value.since)) return { kind: "query", since: value.since };
  if (value.kind === "get" && typeof value.id === "string" && isNonNegativeInteger(value.rev) && isNonNegativeInteger(value.chunk)) {
    return { kind: "get", id: value.id, rev: value.rev, chunk: value.chunk };
  }
  if (value.kind === "update") {
    const request = parseSettingsProfileUpdateRequest(value.request);
    return request ? { kind: "update", request } : null;
  }
  return null;
}

export function parsePpdProfilesResult(value: unknown): PpdProfilesResult | null {
  if (!isRecord(value)) return null;
  if (value.kind === "manifest") {
    const manifest = parseSettingsProfilesManifest(value.manifest);
    return manifest ? { kind: "manifest", manifest } : null;
  }
  if (
    value.kind === "chunk" &&
    typeof value.id === "string" &&
    isNonNegativeInteger(value.rev) &&
    isNonNegativeInteger(value.chunk) &&
    isNonNegativeInteger(value.count) &&
    typeof value.data === "string"
  ) {
    return { kind: "chunk", id: value.id, rev: value.rev, chunk: value.chunk, count: value.count, data: value.data };
  }
  if (value.kind === "stale" && typeof value.id === "string" && isNonNegativeInteger(value.rev))
    return { kind: "stale", id: value.id, rev: value.rev };
  if (value.kind === "update") {
    const response = parseSettingsProfileUpdateResponse(value.response);
    return response ? { kind: "update", response } : null;
  }
  return null;
}

// ── patches ──────────────────────────────────────────────────────────────────

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const aKeys = Object.keys(a).filter((key) => a[key] !== undefined);
  const bKeys = Object.keys(b).filter((key) => b[key] !== undefined);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => deepEqual(a[key], b[key]));
}

function diffInto(base: unknown, current: unknown, path: string[], patch: Required<ProfilePatch>): void {
  if (isRecord(base) && isRecord(current)) {
    for (const key of Object.keys(base)) {
      if (base[key] !== undefined && current[key] === undefined) patch.unset.push([...path, key]);
    }
    for (const [key, value] of Object.entries(current)) {
      if (value === undefined) continue;
      if (base[key] === undefined) patch.set.push([[...path, key], clone(value)]);
      else diffInto(base[key], value, [...path, key], patch);
    }
    return;
  }
  if (!deepEqual(base, current)) patch.set.push([path, clone(current)]);
}

/** The changes turning `base` into `current` (objects compared key by key, arrays and values as a whole). */
export function diffProfileDoc(base: unknown, current: unknown): ProfilePatch {
  const patch: Required<ProfilePatch> = { set: [], unset: [] };
  diffInto(base, current, [], patch);
  const result: ProfilePatch = {};
  if (patch.set.length) result.set = patch.set;
  if (patch.unset.length) result.unset = patch.unset;
  return result;
}

export function isEmptyProfilePatch(patch: ProfilePatch): boolean {
  return !patch.set?.length && !patch.unset?.length;
}

/** A copy of `doc` with `patch` applied. Missing or non-object parents along a set path become objects. */
export function applyProfilePatch<T>(doc: T, patch: ProfilePatch): T {
  const root = clone(doc) as unknown as Record<string, unknown>;
  for (const path of patch.unset ?? []) {
    let node: unknown = root;
    for (const part of path.slice(0, -1)) node = isRecord(node) ? node[part] : undefined;
    if (isRecord(node)) delete node[path[path.length - 1]];
  }
  for (const [path, value] of patch.set ?? []) {
    let node: Record<string, unknown> = root;
    for (const part of path.slice(0, -1)) {
      if (!isRecord(node[part])) node[part] = {};
      node = node[part] as Record<string, unknown>;
    }
    node[path[path.length - 1]] = clone(value);
  }
  return root as unknown as T;
}

function overlaps(a: ProfilePath, b: ProfilePath): boolean {
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index++) if (a[index] !== b[index]) return false;
  return true;
}

function patchPaths(patch: ProfilePatch): ProfilePath[] {
  return [...(patch.set ?? []).map(([path]) => path), ...(patch.unset ?? [])];
}

/** `patch` without the changes whose path overlaps one of `paths`. */
export function withoutOverlapping(patch: ProfilePatch, paths: readonly ProfilePath[]): ProfilePatch {
  const keep = (path: ProfilePath) => !paths.some((other) => overlaps(path, other));
  const result: ProfilePatch = {};
  const set = (patch.set ?? []).filter(([path]) => keep(path));
  const unset = (patch.unset ?? []).filter(keep);
  if (set.length) result.set = set;
  if (unset.length) result.unset = unset;
  return result;
}

/** `patch` restricted to the paths `allow` accepts. */
export function filterProfilePatch(patch: ProfilePatch, allow: (path: ProfilePath) => boolean): ProfilePatch {
  const result: ProfilePatch = {};
  const set = (patch.set ?? []).filter(([path]) => allow(path));
  const unset = (patch.unset ?? []).filter(allow);
  if (set.length) result.set = set;
  if (unset.length) result.unset = unset;
  return result;
}

/**
 * Three-way merge of a document changed both locally and on the host since
 * `base`. Local changes survive unless the host changed the same place (the host
 * wins there). Returns the merged document and the local changes still pending
 * on top of `remote`.
 */
export function mergeProfileDocs<T>(base: T, local: T, remote: T): { doc: T; localPatch: ProfilePatch } {
  const remotePaths = patchPaths(diffProfileDoc(base, remote));
  const localPatch = withoutOverlapping(diffProfileDoc(base, local), remotePaths);
  return { doc: applyProfilePatch(remote, localPatch), localPatch };
}

/** The rights a patch needs: the name and the color are a rename, everything else an edit. */
export function profilePatchRequiredRights(patch: ProfilePatch): ProfileClientRight[] {
  const rights = new Set<ProfileClientRight>();
  for (const path of patchPaths(patch)) rights.add(path[0] === "name" || path[0] === "color" ? "rename" : "edit");
  return PROFILE_CLIENT_RIGHTS.filter((right) => rights.has(right));
}

/** Whether a path may appear in a client patch at all (the document's own fields only). */
export function isSyncedProfilePath(path: ProfilePath): boolean {
  if (path[0] === "name" || path[0] === "color") return path.length === 1;
  return (path[0] === "settings" || path[0] === "extras") && path.length >= 2;
}

function opSize(op: [ProfilePath, unknown] | ProfilePath, isSet: boolean): number {
  return JSON.stringify(isSet ? op : [op]).length + 1;
}

/**
 * Splits a patch into smaller ones that, applied one after the other, give the
 * same result. An oversized object value is replaced by removing it and setting
 * its members one by one; an oversized array or value stays one (big) patch.
 */
export function splitProfilePatch(patch: ProfilePatch, maxSize: number): ProfilePatch[] {
  type Op = { kind: "set"; path: ProfilePath; value: unknown } | { kind: "unset"; path: ProfilePath };
  const expand = (op: Op): Op[] => {
    if (op.kind === "unset" || opSize([op.path, op.value], true) <= maxSize || !isRecord(op.value)) return [op];
    const members = Object.entries(op.value).filter(([, value]) => value !== undefined);
    return [
      { kind: "unset", path: op.path },
      { kind: "set", path: op.path, value: {} },
      ...members.flatMap(([key, value]) => expand({ kind: "set", path: [...op.path, key], value })),
    ];
  };
  // Removals first: within one applied patch unsets also run before sets.
  const ops: Op[] = [
    ...(patch.unset ?? []).map((path): Op => ({ kind: "unset", path })),
    ...(patch.set ?? []).flatMap(([path, value]) => expand({ kind: "set", path, value })),
  ];
  const parts: ProfilePatch[] = [];
  let current: Required<ProfilePatch> = { set: [], unset: [] };
  let size = 0;
  const flush = () => {
    if (!current.set.length && !current.unset.length) return;
    const part: ProfilePatch = {};
    if (current.set.length) part.set = current.set;
    if (current.unset.length) part.unset = current.unset;
    parts.push(part);
    current = { set: [], unset: [] };
    size = 0;
  };
  for (const op of ops) {
    const cost = op.kind === "set" ? opSize([op.path, op.value], true) : opSize(op.path, false);
    // A set after an unset of an overlapping path must not share its patch (unsets run first).
    const reordersBadly = op.kind === "unset" && current.set.some(([path]) => overlaps(path, op.path));
    if (size > 0 && (size + cost > maxSize || reordersBadly)) flush();
    if (op.kind === "set") current.set.push([op.path, op.value]);
    else current.unset.push(op.path);
    size += cost;
  }
  flush();
  return parts;
}

/** Splits a text into pieces of at most `size` characters (at least one piece). */
export function chunkText(text: string, size: number): string[] {
  if (text.length <= size) return [text];
  const chunks: string[] = [];
  for (let index = 0; index < text.length; index += size) chunks.push(text.slice(index, index + size));
  return chunks;
}
