/**
 * pp-codecs.ts — Unified io-ts codecs for all cross-boundary communication
 * in PraiseProjector.
 *
 * This is the single source of truth for runtime validators (io-ts codecs)
 * shared between:
 *   - Electron main process  (electron/)
 *   - React/Vite front-end  (src/)
 *   - Browser client bundle  (client/)
 *   - Cloud backend server   (server/)
 *
 * Rules:
 *   • Every type that travels over the wire (HTTP, UDP, BT, IPC) is validated here.
 *   • io-ts codecs are exported so that callers can do runtime validation.
 *   • Plain TypeScript types live in pp-types.ts (derived from these codecs via t.TypeOf<>).
 *   • Utility / parsing functions live in pp-utils.ts.
 */

import * as t from "io-ts";
import { isSongLanguage } from "./song-language";

// ─── Internal helper ──────────────────────────────────────────────────────────

/** Shorthand for `t.intersection([t.type(req), t.partial(opt)])`. */
export function uniType<RP extends t.Props, OP extends t.Props>(reqProps: RP, optProps: OP) {
  return t.intersection([t.type(reqProps), t.partial(optProps)]);
}

// ═══════════════════════════════════════════════════════════════════════════════
//  Primitive / enumeration codecs
// ═══════════════════════════════════════════════════════════════════════════════
// For backward compatibility, these codecs are lenient: they decode unknown / null / undefined
// input to a default value instead of failing.  This allows the app to handle stale
// DB values without breaking, and avoids the need for careful undefined/null checks
// on every field when decoding.
export const chordSystemCodec = new t.Type<"G" | "S", "G" | "S", unknown>(
  "ChordSystem",
  (u): u is "G" | "S" => u === "G" || u === "S",
  (u, c) => {
    if (u === undefined || u === null || u === "") return t.success<"G" | "S">("G");
    if (u === "G" || u === "S") return t.success(u);
    return t.failure(u, c);
  },
  t.identity
);

export const preferenceTypeValues = ["Ignore", "Preferred"] as const;

/** Internal type used only by preferenceTypeCodec — exported type lives in pp-types.ts. */
type PreferenceType = "Ignore" | "Preferred";

/**
 * Lenient PreferenceType codec — unknown / null / undefined input decodes to
 * `undefined` instead of failing, so stale DB values don't break decoding.
 */
export const preferenceTypeCodec = new t.Type<PreferenceType | undefined, string | undefined, unknown>(
  "PreferenceType",
  (u): u is PreferenceType | undefined => u === undefined || u === "Preferred" || u === "Ignore",
  (u, _c) => {
    if (u === undefined || u === null) return t.success(undefined);
    if (typeof u !== "string") return t.success(undefined);
    switch (u) {
      case "Preferred":
      case "Ignore":
        return t.success(u);
      default:
        return t.success(undefined);
    }
  },
  t.identity
);

/** Transition duration in milliseconds for net display crossfade (0..500). */
export const transitionMsCodec = new t.Type<number, number, unknown>(
  "TransitionMs",
  (u): u is number => typeof u === "number" && Number.isFinite(u) && u >= 0 && u <= 500,
  (u, c) => {
    // Backward compatibility with legacy boolean payloads.
    if (typeof u === "boolean") return t.success(u ? 500 : 0);
    if (typeof u !== "number" || !Number.isFinite(u)) return t.failure(u, c);
    return t.success(Math.max(0, Math.min(500, Math.round(u))));
  },
  t.identity
);

// ═══════════════════════════════════════════════════════════════════════════════
//  Song setting & preference
// ═══════════════════════════════════════════════════════════════════════════════

export const songSettingCodec = t.partial({
  transpose: t.number,
  capo: t.number,
  title: t.string,
  instructions: t.string,
});

export const songPreferenceCodec = t.partial({
  transpose: t.number,
  capo: t.number,
  title: t.string,
  instructions: t.string,
  type: preferenceTypeCodec,
});

export const songPreferenceEntryCodec = t.intersection([t.type({ songId: t.string }), songPreferenceCodec]);

// ═══════════════════════════════════════════════════════════════════════════════
//  Song data & entries
// ═══════════════════════════════════════════════════════════════════════════════

export const songLanguageCodec = new t.Type<string, string, unknown>(
  "SongLanguage",
  isSongLanguage,
  (value, context) => {
    const code = typeof value === "string" ? value.trim().toLowerCase() : value;
    return isSongLanguage(code) ? t.success(code) : t.failure(value, context);
  },
  t.identity
);

// Keep language optional on the wire: old clients must preserve server metadata.
export const songDataCodec = uniType({ text: t.string, system: chordSystemCodec }, { language: songLanguageCodec });

export const songEntryCodec = uniType(
  { songId: t.string, title: t.string },
  { transpose: t.number, capo: t.number, instructions: t.string, songdata: songDataCodec, language: songLanguageCodec }
);

export const songDBEntryCodec = t.intersection([songEntryCodec, uniType({ version: t.number }, { groupId: t.string })]);

export const songDBEntryWithDataCodec = t.intersection([songDBEntryCodec, t.type({ songdata: songDataCodec })]);

export const songsResponseCodec = t.array(songDBEntryWithDataCodec);

/** HELD: the user's own version held back on the way to the public list (sent
 *  only for pending_songs?non_public=1; old clients never receive it). */
export const pendingSongStateCodec = t.union([
  t.literal("PENDING"),
  t.literal("REJECTED"),
  t.literal("KEPT"),
  t.literal("UPSTREAM"),
  t.literal("HELD"),
]);

export const songDBPendingEntryCodec = t.intersection([
  songDBEntryWithDataCodec,
  // heldIn: for HELD only, the group the version stays in. The moderator is never named (login name).
  t.partial({ currentLanguage: songLanguageCodec, canRevoke: t.boolean, heldIn: t.string }),
  t.type({
    current: t.string,
    state: pendingSongStateCodec,
    uploader: t.string,
    created: t.string,
  }),
]);

export const pendingSongsResponseCodec = t.array(songDBPendingEntryCodec);

// ═══════════════════════════════════════════════════════════════════════════════
//  Playlist
// ═══════════════════════════════════════════════════════════════════════════════

/** Decodes a `string | number | Date` into a `Date`; encodes back to ISO string.
 *  Accepts Date objects directly so that data round-tripped through IndexedDB
 *  (structured clone preserves Date as Date, not string) decodes without error.
 */
export const scheduleCodec = new t.Type<Date, string | number, unknown>(
  "Schedule",
  (u): u is Date => u instanceof Date,
  (u, c) => {
    if (u instanceof Date) return isNaN(u.getTime()) ? t.failure(u, c) : t.success(u);
    if (typeof u !== "string" && typeof u !== "number") return t.failure(u, c);
    const d = new Date(u);
    return isNaN(d.getTime()) ? t.failure(u, c) : t.success(d);
  },
  (d) => d.toISOString()
);

/** `rev`: the song's content fingerprint when it was added to the list
 *  (common/song-rev.ts); absent from older clients and for unknown songs. */
export const playlistEntryCodec = uniType(
  { songId: t.string, title: t.string },
  { transpose: t.number, capo: t.number, instructions: t.string, rev: t.string }
);

export const playlistEntryListCodec = t.array(playlistEntryCodec);

/** POST /list_song_versions: the versions of a leader's list songs (`rev`) the
 *  device wants; `have`: it holds the text and asks only whether it may keep it.
 *  `kinds`: the device understands withheld answers (listSongVersionWithheldCodec),
 *  which an older one would refuse; without it those are left out. */
export const listSongVersionsRequestCodec = uniType(
  {
    leaderId: t.string,
    songs: t.array(uniType({ songId: t.string, rev: t.string }, { have: t.boolean })),
  },
  { kinds: t.boolean }
);

/** Answer of POST /unpublished_list_versions (the request is the one above): the
 *  versions that whoever may open the leader's public lists does not see. */
export const unpublishedListVersionsResponseCodec = t.array(t.type({ songId: t.string, rev: t.string }));

/** What a list's version of a song is for the reader (common/list-song-version-info.ts):
 *  published in a group the reader knows, the leader's own (not published there:
 *  a draft or proposal, a rejected or held version, or one of a group the reader
 *  does not know), or not available to anybody. */
export const listSongVersionKindCodec = t.keyof({ published: null, private: null, unavailable: null });
/** Which of the leader's own versions it is; told only to those who may read it. */
export const listSongVersionDetailCodec = t.keyof({ draft: null, rejected: null, held: null, group: null });

/** Of a served version: its kind (absent from older servers), its detail, when its
 *  row was created (ISO), and whether it is the reader's own. */
const listSongVersionAbout = {
  kind: t.keyof({ published: null, private: null }),
  detail: listSongVersionDetailCodec,
  created: t.string,
  own: t.boolean,
};

/** A served version with its text. */
export const listSongVersionTextCodec = uniType(
  { songId: t.string, rev: t.string, title: t.string, text: t.string, system: t.string, language: t.string },
  listSongVersionAbout
);

/** A version the reader may not get (answered only to a request with `kinds`). */
export const listSongVersionWithheldCodec = uniType(
  { songId: t.string, rev: t.string, kind: t.keyof({ private: null, unavailable: null }) },
  { detail: listSongVersionDetailCodec }
);

/** One answered version: its text, only `have` when the device holds it, or why
 *  it is withheld. A requested version left out of the answer may not be held
 *  (any more). */
export const listSongVersionCodec = t.union([
  listSongVersionTextCodec,
  uniType({ songId: t.string, rev: t.string, have: t.literal(true) }, listSongVersionAbout),
  listSongVersionWithheldCodec,
]);

export const listSongVersionsResponseCodec = t.array(listSongVersionCodec);

/**
 * Wire codec for PlayList.  `scheduled` is a string over the wire; call
 * `verifyPlaylist()` after decoding to convert it to a `Date`.
 * `public` is server-side state the cloud reports on the lists it sends: the
 * list is readable by people without access to the leader's profile (within
 * the leader's nearest private group, if any). Uploads never change it.
 */
export const playListCodec = uniType({ label: t.string, songs: t.array(playlistEntryCodec) }, { scheduled: scheduleCodec, public: t.boolean });

// ═══════════════════════════════════════════════════════════════════════════════
//  Leader profile
// ═══════════════════════════════════════════════════════════════════════════════

export const profileDataCodec = t.type({
  preferences: t.array(songPreferenceEntryCodec),
  playlists: t.array(playListCodec),
});

export const leaderProfileCodec = t.intersection([t.type({ leaderId: t.string, leaderName: t.string }), profileDataCodec]);

/** Marks whether a profile belongs to the requesting user ("own") or is another
 *  leader's publicly readable profile ("public"). Optional on the wire: the
 *  cloud marks only the whole (synchronized) profiles of a /leaders listing
 *  "own" (older servers send nothing), so an absent value must be treated as
 *  "public" by consumers that care about the distinction. */
export const leaderAccessCodec = t.union([t.literal("own"), t.literal("public")]);

type LeaderVisibility = "group" | "public";

/**
 * Why the cloud lists another leader's lists (absent: a whole, synchronized
 * profile): "group" — the leader is in the requester's group or below it, or
 * below a group the requester administers: every list, read-only; "public" —
 * only the leader's public lists. Lenient: an unknown value decodes to
 * `undefined`, so a later server can add values without breaking this client.
 */
export const leaderVisibilityCodec = new t.Type<LeaderVisibility | undefined, string | undefined, unknown>(
  "LeaderVisibility",
  (u): u is LeaderVisibility | undefined => u === undefined || u === "group" || u === "public",
  (u) => t.success(u === "group" || u === "public" ? u : undefined),
  t.identity
);

type LeaderGroupRef = { id: string; name: string };

const isLeaderGroupRef = (u: unknown): u is LeaderGroupRef =>
  !!u && typeof u === "object" && typeof (u as LeaderGroupRef).id === "string" && typeof (u as LeaderGroupRef).name === "string";

/**
 * The groups of a listed leader from the root down to the leader's own group,
 * which the cloud sends with "group" and "public" entries so that pickers can
 * arrange the leaders by the group tree. Lenient: anything malformed decodes
 * to `undefined` (the leader is then shown outside the tree).
 */
export const leaderGroupPathCodec = new t.Type<LeaderGroupRef[] | undefined, LeaderGroupRef[] | undefined, unknown>(
  "LeaderGroupPath",
  (u): u is LeaderGroupRef[] | undefined => u === undefined || (Array.isArray(u) && u.every(isLeaderGroupRef)),
  (u) => t.success(Array.isArray(u) && u.every(isLeaderGroupRef) ? u.map(({ id, name }) => ({ id, name })) : undefined),
  t.identity
);

export const leaderDBProfileCodec = t.intersection([
  leaderProfileCodec,
  t.type({ version: t.number }),
  t.partial({ access: leaderAccessCodec, updateable: t.boolean, visibility: leaderVisibilityCodec, groupPath: leaderGroupPathCodec }),
]);

export const leadersResponseCodec = t.array(leaderDBProfileCodec);

/** Half-open row range in one score's canonical ChordPro expansion. `source`
 * is the original ChordPro source line, never an expanded-document offset. */
export const abcRangeCodec = t.type({ source: t.number, from: t.number, to: t.number });

export const sectionRepeatCountCodec = uniType(
  {
    section: t.number,
    from: t.number,
    to: t.number,
    multiplier: t.number,
  },
  { abcRange: abcRangeCodec }
);

// ═══════════════════════════════════════════════════════════════════════════════
//  Display
// ═══════════════════════════════════════════════════════════════════════════════

export const displayCodec = uniType(
  {
    song: t.string,
    system: chordSystemCodec,
    songId: t.string,
    from: t.number,
    to: t.number,
    transpose: t.number,
  },
  {
    section: t.number,
    abcRange: abcRangeCodec,
    sectionRepeatNonce: t.number,
    capo: t.number,
    playlist: t.array(playlistEntryCodec),
    playlist_id: t.string,
    /** The row of `playlist` shown, when the song was picked from it: one song
     *  may be listed more than once. Absent from older peers (see playlist-position.ts). */
    playlistIndex: t.number,
    version: t.number,
    instructions: t.string,
    message: t.string,
    sectionRepeatCounts: t.array(sectionRepeatCountCodec),
    chordProStylesRev: t.string,
    chordProStyles: t.UnknownRecord,
    /** The host's shared settings profiles revision ("" when it shares none; absent from older hosts). */
    settingsProfilesRev: t.string,
    /** The projected message in short (message-control.ts); "" where none can be projected, absent from older hosts. */
    messageState: t.string,
    /** The part of the message on show (`MessageView`), changing with `messageState`; absent when it is too long. */
    messageView: t.UnknownRecord,
    /** The song's language: where the client may split its words into syllables. */
    language: t.string,
  }
);

export const displayStylesQueryResponseCodec = uniType(
  {
    rev: t.string,
  },
  {
    changed: t.boolean,
    styles: t.UnknownRecord,
  }
);

// ═══════════════════════════════════════════════════════════════════════════════
//  Netdisplay data
// ═══════════════════════════════════════════════════════════════════════════════

export const netDisplayDataCodec = uniType(
  {
    id: t.string,
  },
  {
    transient: transitionMsCodec,
    transitionType: t.string,
    bgColor: t.string,
  }
);

// ═══════════════════════════════════════════════════════════════════════════════
//  Session / host codecs
// ═══════════════════════════════════════════════════════════════════════════════

export const onlineSessionEntryCodec = uniType({ id: t.string, name: t.string }, { lastUpdate: t.string, localUrl: t.string });
export const onlineSessionEntryListCodec = t.array(onlineSessionEntryCodec);

// ═══════════════════════════════════════════════════════════════════════════════
//  HTTP response codecs
// ═══════════════════════════════════════════════════════════════════════════════

export const structuredErrorCodec = t.type({ code: t.string, message: t.string, ref: t.string });
export const errorResponseCodec = t.type({
  error: t.union([t.string, structuredErrorCodec]),
});

/**
 * SessionResponse codec.
 *
 * NOTE: `leaderId` is optional here (matching observed server behaviour) even
 * though the legacy type declared it required.  Callers should guard before use.
 */
export const sessionResponseCodec = uniType({ token: t.string, login: t.string }, { leaderId: t.string });

export const peekResponseCodec = t.intersection([
  t.type({
    dbVersion: t.number,
    pendingSongCount: t.number,
  }),
  // Only for peek?non_public=1: the user's held versions (see pendingSongStateCodec),
  // by `created`, which a version renumbering keeps and a new upload changes.
  t.partial({ heldSongs: t.array(t.type({ songId: t.string, created: t.string })) }),
]);

export const editSongResponseCodec = uniType({ version: t.number, song: t.string, system: chordSystemCodec }, { language: songLanguageCodec });

// ═══════════════════════════════════════════════════════════════════════════════
//  PPD protocol message codecs
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * The internal (pre-send / post-receive) PPD message shape — no transport fields.
 * `device` is omitted since it's a transport-level field added by the sender.
 */
export const ppdMessageInternalCodec = uniType(
  { op: t.string },
  {
    id: t.string,
    url: t.string,
    name: t.string,
    display: displayCodec,
    songId: t.string,
    songData: songDataCodec,
    stylesRev: t.string,
    version: t.number,
    requestId: t.string,
    watchId: t.string,
    reason: t.string,
    token: t.string,
    capabilities: t.array(t.string),
    leaderModeAvailable: t.boolean,
    access: t.string,
    mode: t.string,
    granted: t.boolean,
    status: t.string,
    error: t.string,
    command: t.string,
    update: t.unknown,
    highlight: t.unknown,
  }
);

/**
 * Full PPD message with required `device` field (always set by the sender).
 * All producers (UDP, Bluetooth, ppd-protocol.ts) always set `device`; it is
 * never absent on the wire.
 */
export const ppdMessageCodec = uniType(
  { op: t.string, device: t.string },
  {
    id: t.string,
    url: t.string,
    name: t.string,
    display: displayCodec,
    songId: t.string,
    songData: songDataCodec,
    port: t.number,
    stylesRev: t.string,
    version: t.number,
    requestId: t.string,
    watchId: t.string,
    reason: t.string,
    token: t.string,
    capabilities: t.array(t.string),
    leaderModeAvailable: t.boolean,
    access: t.string,
    mode: t.string,
    granted: t.boolean,
    status: t.string,
    error: t.string,
    command: t.string,
    update: t.unknown,
    highlight: t.unknown,
  }
);

// ── Song history ──────────────────────────────────────────────────────────────
// /history endpoint returns an array of these entries

export const songHistoryEntryCodec = t.type({
  created: t.string,
  uploader: t.string,
  songdata: songDataCodec,
});

export const songHistoryResponseCodec = t.array(songHistoryEntryCodec);

// ═══════════════════════════════════════════════════════════════════════════════
//  API request body codecs (client → server)
// ═══════════════════════════════════════════════════════════════════════════════

export const songUpdateCodec = uniType({ songId: t.string, songdata: songDataCodec }, { groupId: t.string });

export const syncRequestCodec = t.type({
  version: t.number,
  clientId: t.string,
  songs: t.array(songUpdateCodec),
  profiles: t.array(leaderProfileCodec),
});

// Old clients send this field in uploads. Treat it as an assertion about the
// text they sent. The database and legacy projection clients read G notation.
export const legacyUploadSystemCodec = t.union([t.literal("G"), t.literal(""), t.null]);
export const syncUploadRequestCodec = t.type({
  ...syncRequestCodec.props,
  songs: t.array(
    uniType(
      { songId: t.string, songdata: uniType({ text: t.string }, { system: legacyUploadSystemCodec, language: songLanguageCodec }) },
      { groupId: t.string }
    )
  ),
});

export const sessionRequestCodec = uniType({ clientId: t.string }, { logout: t.boolean });

export const editSongRequestCodec = t.type({ id: t.string });

export const suggestRequestCodec = uniType(
  { id: t.string, version: t.number, song: t.string },
  { system: legacyUploadSystemCodec, leaderId: t.string, language: songLanguageCodec }
);

// ── Sync ──────────────────────────────────────────────────────────────────────
export const syncedLeaderEntryCodec = t.intersection([
  t.type({
    leaderId: t.string,
    leaderName: t.string,
    updateable: t.boolean,
  }),
  t.partial({
    version: t.number,
    preferences: t.array(songPreferenceEntryCodec),
    playlists: t.array(playListCodec),
  }),
]);

export const syncResponseCodec = t.intersection([
  t.type({
    upload_enabled: t.boolean,
    version: t.number,
    songs: t.array(t.union([songDBEntryWithDataCodec, uniType({ songId: t.string }, { version: t.number })])),
    leaders: t.array(t.union([syncedLeaderEntryCodec, t.type({ leaderId: t.string, updateable: t.boolean, version: t.undefined })])),
  }),
  t.partial({
    token: t.string,
    /** The account's settings profiles (settings-profiles-cloud.ts), only when the request asked for them. */
    settingsProfiles: t.unknown,
  }),
]);
