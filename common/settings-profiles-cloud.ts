/**
 * Settings profiles of a cloud account: the part of `/dbsync` that keeps a
 * signed-in user's profiles the same on every device. Pure data, wire format and
 * decisions, shared by the clients and the server.
 *
 * Every profile is one document ({@link SyncedProfileDoc}) with one timestamp: the
 * time of its last change on the device that made it. The newer change wins as a
 * whole (no per-key merge). A deletion is a change too: the server keeps a
 * tombstone (`deleted`, no document) with the deletion time, so a device that was
 * offline learns about it, and an edit made after the deletion brings the profile
 * back.
 *
 * The server treats the document as opaque JSON (validated only for its shape and
 * size), so the clients can evolve its content. A client builds the document it
 * uploads on top of the last one it received ({@link buildCloudProfileDoc}): the
 * settings it does not manage (keys a newer version knows, keys this device keeps
 * at device level) and the participants it does not know survive its upload.
 *
 * Wire, inside the `/dbsync` body and answer (both optional, so old clients and old
 * servers simply skip it):
 *  - request `settingsProfiles`: {@link CloudProfilesSyncRequest}
 *  - answer `settingsProfiles`: {@link CloudProfilesSyncResponse}
 */
import { isSyncedProfileDoc, type SyncedProfileDoc } from "./settings-profiles-sync";

/** A profile id the server accepts (the clients make `p-<uuid>`). */
export const CLOUD_PROFILE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** Largest stored document (JSON characters). */
export const CLOUD_PROFILE_MAX_DOC_SIZE = 256 * 1024;
/** Most live (not deleted) profiles per account. */
export const CLOUD_PROFILE_MAX_COUNT = 100;
/** Most changes one request may carry. */
export const CLOUD_PROFILE_MAX_CHANGES = 200;

/** One local change: a new or edited document, or a deletion. `modified`: ms since the epoch. */
export interface CloudProfileChange {
  id: string;
  modified: number;
  deleted?: true;
  doc?: SyncedProfileDoc;
}

export interface CloudProfilesSyncRequest {
  /** The `version` of the last answer this device applied (0: everything). */
  since: number;
  changes: CloudProfileChange[];
}

/** A profile as the server holds it now: a document or a tombstone. */
export interface CloudProfileEntry {
  id: string;
  modified: number;
  deleted?: true;
  doc?: SyncedProfileDoc;
}

export interface CloudProfilesSyncResponse {
  /** Send it as `since` next time. */
  version: number;
  /** Every profile changed after `since`, and the present state of every uploaded one. */
  profiles: CloudProfileEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isCloudProfileId(value: unknown): value is string {
  return typeof value === "string" && CLOUD_PROFILE_ID_PATTERN.test(value);
}

function parseEntry(value: unknown): CloudProfileEntry | null {
  if (!isRecord(value) || !isCloudProfileId(value.id) || !isTimestamp(value.modified)) return null;
  if (value.deleted === true) return { id: value.id, modified: value.modified, deleted: true };
  return isSyncedProfileDoc(value.doc) ? { id: value.id, modified: value.modified, doc: value.doc } : null;
}

/** The request part, or null when it is malformed. Changes beyond the limits are dropped by the caller. */
export function parseCloudProfilesSyncRequest(value: unknown): CloudProfilesSyncRequest | null {
  if (!isRecord(value) || !isVersion(value.since) || !Array.isArray(value.changes)) return null;
  const changes: CloudProfileChange[] = [];
  for (const item of value.changes) {
    const change = parseEntry(item);
    if (!change) return null;
    changes.push(change);
  }
  return { since: value.since, changes };
}

/** The answer part, or null when it is missing (an older server) or malformed. */
export function parseCloudProfilesSyncResponse(value: unknown): CloudProfilesSyncResponse | null {
  if (!isRecord(value) || !isVersion(value.version) || !Array.isArray(value.profiles)) return null;
  const profiles: CloudProfileEntry[] = [];
  for (const item of value.profiles) {
    const entry = parseEntry(item);
    if (entry) profiles.push(entry);
  }
  return { version: value.version, profiles };
}

/** The serialized size of a document, as the server limits it. */
export function cloudProfileDocSize(doc: SyncedProfileDoc): number {
  return JSON.stringify(doc).length;
}

// ── server decision ──────────────────────────────────────────────────────────

/**
 * Whether the server stores `change` over `stored` (its present row, if any): the
 * later change wins, a tie keeps the stored one. A change time in the future (a
 * device clock running ahead) counts as `now`, so it cannot win every later
 * conflict. A deletion of a profile the server never had is not stored.
 * Returns the time to store, or null when the change loses.
 */
export function acceptCloudProfileChange(stored: { modified: number } | undefined, change: CloudProfileChange, now: number): number | null {
  const modified = Math.min(change.modified, now);
  if (!stored) return change.deleted ? null : modified;
  return modified > stored.modified ? modified : null;
}

// ── document building ────────────────────────────────────────────────────────

/** Stable text of a JSON value (object keys sorted): equal documents give equal signatures. */
export function cloudProfileSignature(value: unknown): string {
  const normalize = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(normalize);
    if (!isRecord(node)) return node;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(node).sort()) if (node[key] !== undefined) sorted[key] = normalize(node[key]);
    return sorted;
  };
  return JSON.stringify(normalize(value)) ?? "";
}

/**
 * The document a device uploads for a profile. `local` holds this device's view:
 * the values of the `managedKeys` (the keys that are profile level here) and the
 * state of the `managedParticipants` (absent: reset to the defaults). Everything
 * else comes from `base`, the last document received for this profile: settings
 * this device does not manage keep their stored value, participants it does not
 * know keep theirs, and a participant's fields it does not write (a newer
 * version's) stay too.
 */
export function buildCloudProfileDoc(
  local: SyncedProfileDoc,
  base: SyncedProfileDoc | undefined,
  managedKeys: readonly string[],
  managedParticipants: readonly string[]
): SyncedProfileDoc {
  const managed = new Set(managedKeys);
  const settings: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base?.settings ?? {})) if (!managed.has(key) && value !== undefined) settings[key] = value;
  for (const key of managedKeys) if (local.settings[key] !== undefined) settings[key] = local.settings[key];

  const extras: Record<string, unknown> = { ...(base?.extras ?? {}) };
  for (const participant of new Set([...managedParticipants, ...Object.keys(local.extras)])) {
    const value = local.extras[participant];
    const previous = extras[participant];
    if (value === undefined) delete extras[participant];
    else extras[participant] = isRecord(previous) && isRecord(value) ? { ...previous, ...value } : value;
  }

  const rest: Record<string, unknown> = {};
  if (base) for (const [key, value] of Object.entries(base)) if (!["name", "color", "settings", "extras"].includes(key)) rest[key] = value;
  return { ...rest, name: local.name, color: local.color, settings, extras } as SyncedProfileDoc;
}
