/**
 * ClientApi — the portable contract between the PraiseProjector client view
 * (UI + controller layers) and whatever backend serves it.
 *
 * This is a *port* in the ports-and-adapters sense. The UI and controller layers
 * depend ONLY on this interface and on `@praiseprojector/common` types — never on
 * Electron, Node, the in-process `Database`, `CurrentSongStore`, or
 * `window.hostDevice` directly. That discipline is what lets the exact same
 * client view run in three contexts with only the adapter swapped:
 *
 *   - Electron desktop renderer        → DirectClientApi (in-process, optional)
 *   - Remote browser served by the     → RestClientApi   (HTTP to the embedded
 *     Electron embedded webserver         webserver; the canonical adapter)
 *   - Standalone web / Android client  → RestClientApi   (HTTP to the cloud)
 *
 * Adapters live under ./rest (canonical) and ./direct (optional optimization).
 * The adapter is chosen once, at the bootstrap entry point; nothing above this
 * layer knows or cares which one is in use.
 */

import type { MessageControlAnswer, MessageControlRequest } from "../../../common/message-control";
import type { PlaylistPlace, PlaylistVersionRefresh } from "../../../chordpro/playlist-version-refresh";
import type {
  ChordSystemCode,
  Display,
  LeaderDBProfile,
  OnlineSessionEntry,
  PlayList,
  PlaylistEntry,
  SongData,
  SongEntry,
  SongFound,
} from "../../../common/pp-types";
import type { ListSongVersionInfo } from "../../../common/list-song-version-info";
import type { LicenseSection } from "../../about-licenses";
import type { SyncStatus } from "../../state/syncStatusStore";

// ═══════════════════════════════════════════════════════════════════════════════
//  Shared primitives
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Where the client is getting its data from.
 *  - `App`: a full client — the desktop embed (`DirectClientApi`) or the
 *    standalone website/Android cloud app (`RestClientApi`, not served by a host).
 *    Always in control; it attaches to cloud sessions itself. There is no separate
 *    "cloud client" mode — that role is App.
 *  - `Client`: a host-served LAN follower (`RestClientApi` with `servedByHost`),
 *    bound to one fixed source. View-only unless the server grants leading.
 * The *behaviour* per mode is an adapter concern — the UI branches on capabilities,
 * not on `mode` (the one exception is the follower/netdisplay view; see
 * `isFollowerView`).
 */
export type ClientMode = "App" | "Client";

/**
 * Which DATA WORLD an adapter's state belongs to. It namespaces the persisted
 * client-view snapshot, because two documents on the SAME origin restore each
 * other's ids otherwise: `index.html`'s embedded Direct client runs on the local
 * database, while the standalone `client-view.html` entry (a shared /public.html
 * link, the PWA) runs on the cloud catalogue. A snapshot written by one then
 * makes the other restore a song/leader its own world does not have — the song
 * data resolves to empty and the view renders a blank page with no error. A
 * host-served client is already isolated: it is served from the HOST's origin.
 */
export type ClientStorageScope = "local" | "remote";

/**
 * Host-granted access level for a webserver-served client, as classified by the
 * Electron embedded webserver (`getClientType`) and injected into the served
 * page as `window.__ppAccess`. GUEST is a view-only follower; LEADER/LOCAL may
 * control the display. See {@link ClientConfig.hostAccess}.
 */
export type HostAccessLevel = "GUEST" | "LEADER" | "LOCAL";

/** Disposes a subscription created by one of the `subscribe*` methods. */
export type Unsubscribe = () => void;

/** Identity of the active leader/user, or `null` when not authenticated. */
export interface LeaderIdentity {
  id: string;
  name: string;
}

/** High-level network/session status surfaced to the toolbar indicator. */
export type NetworkStatus = "startup" | "offline" | "online" | "watching" | "leading" | "error";

export interface NetworkState {
  status: NetworkStatus;
  /** Active session transport. PPD is surfaced separately so the toolbar can
   *  distinguish a nearby/local session from a web-hosted connection. */
  transport?: "web" | "ppd";
  /** Human-readable detail for the `error` status. */
  error?: string;
}

/**
 * What the active backend + runtime context permit the UI to do. These are
 * adapter-DECLARED, never derived from {@link ClientMode}: the Rest adapter
 * computes them from the host-granted access level (Electron webserver) or the
 * cloud auth state; the Direct adapter declares them statically. The UI gates
 * affordances off these flags, not off the backend identity.
 */
export interface ClientCapabilities {
  /**
   * Client mode only: the host grants the right to lead (served host access ≠
   * GUEST, or the /display_query `leader-available` header), so the leader-mode
   * switch is offered. The switch's on/off state then gates canControlDisplay /
   * canEditWorkingPlaylist. Always `false` in App mode — a full client is always
   * in control, with no follower toggle. Mirrors the legacy leaderModeAvailable.
   * See {@link ClientApi.setLeaderMode}.
   */
  leaderModeAvailable: boolean;
  /** May push display changes (project/highlight/transpose) to the backend. App:
   *  true. Client: leaderModeAvailable && leader-mode-on. */
  canControlDisplay: boolean;
  /** May edit the working playlist that drives the display. Same rule as
   *  canControlDisplay. */
  canEditWorkingPlaylist: boolean;
  /** May project a message or a Bible passage in place of the song: canControlDisplay, with a
   *  projection that supports it (see {@link MessageApi}). */
  canProjectMessage: boolean;
  /**
   * May authenticate against the cloud. True only for the standalone website /
   * Android cloud app (App·Rest). False in the desktop embed (the surrounding
   * Electron app owns login) and in Client mode (host-gated, no login).
   */
  canLogin: boolean;
  /** May choose/create a different leader identity. App·Rest only (see canLogin). */
  canChangeLeader: boolean;
  /** May persist named playlists to a leader/profile target in the active adapter. */
  canPersistPlaylist: boolean;
  /**
   * May host a local PPD session (advertise + serve display to nearby followers).
   * **App mode only**, and only where a native host bridge is present (Android, or
   * the Electron desktop) — a plain browser has no UDP/Nearby transport. False in
   * Client mode and in the desktop embed. See {@link SessionApi.startLocal}.
   */
  canHostLocalSession: boolean;
  /**
   * May host an online (cloud) session — register itself as a leader others can
   * follow. **App mode only**, and only when authenticated (the session row is
   * keyed by the leader id). See {@link SessionApi.createOnline}.
   */
  canHostOnlineSession: boolean;
  /**
   * May navigate to the full multi-panel editor (index.html). True in a real
   * browser/desktop where that editor is usable and reachable; false on native
   * hosts and when this entry is locked to a concrete projection session.
   */
  canOpenFullEditor: boolean;
  /** Running as an installed PWA (standalone display-mode). */
  isPwa: boolean;
  /** A native host bridge (`window.hostDevice` / Android) is present. */
  hasHostBridge: boolean;
  /** The native host bridge can navigate to its launcher/home screen. */
  hasHostHome: boolean;
  /** A local webserver backend is reachable for iWeb-style browser clients. */
  hasWebServerBackend: boolean;
  /**
   * This entry has a meaningful home to return to: an online/cloud session viewer
   * (which leaves through the web start route), or any borrowed entry running
   * inside a native host that exposes `hostDevice.goHome` — a locked session, and
   * a standalone entry whose full-editor switch was withdrawn (a shared link
   * opened in the app). Drives the toolbar home button.
   */
  canReturnHome: boolean;
}

/** Locked-down capability set — the safe default before {@link ClientApi.init}
 *  resolves one (and the baseline a follower/guest sees). */
export const NO_CAPABILITIES: ClientCapabilities = {
  leaderModeAvailable: false,
  canControlDisplay: false,
  canEditWorkingPlaylist: false,
  canProjectMessage: false,
  canLogin: false,
  canChangeLeader: false,
  canPersistPlaylist: false,
  canHostLocalSession: false,
  canHostOnlineSession: false,
  canOpenFullEditor: false,
  isPwa: false,
  hasHostBridge: false,
  hasHostHome: false,
  hasWebServerBackend: false,
  canReturnHome: false,
};

/** One-time configuration passed to {@link ClientApi.init}. */
export interface ClientConfig {
  /**
   * Base URL of the REST backend (the serving webserver origin, or the cloud).
   * Ignored by the in-process Direct adapter. When omitted, the Rest adapter
   * derives it from `window.location.origin` (see src/config.ts).
   */
  baseUrl?: string;
  /** Leader id of the source this client binds to — the session to follow (Client)
   *  or host (App). Used for the follow loop and the follower netdisplay URL. */
  leaderId?: string;
  /** Song to open on launch (parsed from the entry URL), if any. */
  initialSongId?: string;
  /** Playlist to open on launch (parsed from the entry URL), if any. An App with
   *  an empty working list of its own opens it AS that list (a shared list link);
   *  otherwise it is shown as a leader list to browse. */
  initialPlaylistId?: string;
  /** Optional zero-based row index inside the initial playlist. */
  initialPlaylistIndex?: number;
  /**
   * How the client view was entered. The embedded full-view switch uses this to
   * prefer the working playlist, while a direct client-view.html entry keeps the
   * standalone database default unless URL parameters say otherwise.
   */
  entryMode?: "embedded" | "standalone" | "session";
  /**
   * The embedded client view was already active when the full renderer reloaded.
   * In that case its persisted client-view snapshot is the startup source of
   * truth. Absent/false means a fresh full-view → client-view switch, where the
   * live host selection remains authoritative.
   */
  restorePersistedViewOnEntry?: boolean;
  /**
   * One-shot embedded-entry hint: when the full view explicitly switches into the
   * client view on a wide viewport, open the options split even if the persisted
   * client-view state had it closed. Standalone launches and in-client rotation
   * do not set this.
   */
  openOptionsOnWideEmbeddedEntry?: boolean;
  /**
   * Auto-follow the backend's current display on startup — the served-follower
   * use case. The adapter begins long-polling /display_query immediately so the
   * view mirrors whatever the leader is projecting, without the user choosing a
   * session.
   */
  follow?: boolean;
  /**
   * This entry is bound to one concrete projection session. The view may still
   * follow via the normal REST long-poll, but UI affordances that leave or manage
   * sessions are hidden; a dedicated toolbar home button is shown instead.
   */
  lockedToSession?: boolean;
  /**
   * The bundle is served by a host that gates access itself (the Electron
   * embedded webserver, by IP allowlist). Drives the capability model: control
   * is host-granted and login does not apply. Absent for the cloud-backed
   * client, where capabilities follow the authenticated leader identity.
   */
  servedByHost?: boolean;
  /**
   * The host-granted access level for a served client, injected by the Electron
   * webserver as `window.__ppAccess`. Drives the served-context capability model
   * so a GUEST viewer is not offered display control. Absent for the cloud-backed
   * client and for older hosts that don't inject it — in that case the served
   * client stays optimistically controllable, which is safe because the server
   * still ENFORCES control on `/display_update`.
   */
  hostAccess?: HostAccessLevel;
  /**
   * Where the "open full editor" affordance navigates (the multi-panel
   * index.html). Defaults to "index.html" relative to the current page; the
   * standalone entry may override it from `window.__ppEditorUrl`.
   */
  fullEditorUrl?: string;
  /**
   * Set false to withdraw the full-editor switch for this entry (`?ui=client`).
   * Used by the /public.html showcase, where the editor would open on the empty
   * local database instead of the cloud catalogue this page demonstrates.
   * Defaults to true. See CapabilityInputs.fullEditorReachable.
   */
  allowFullEditor?: boolean;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  Sub-port: songs & search
// ═══════════════════════════════════════════════════════════════════════════════

export interface SearchOptions {
  /** Maximum number of results to return. */
  limit?: number;
  /** Restrict the search to these song IDs. Used by playlist-local search. */
  songIds?: string[];
  /**
   * Force a local-database filter instead of a server search. Defaults to true
   * in App mode and false in Client mode; set explicitly to override the mode
   * default.
   */
  localOnly?: boolean;
}

/**
 * Two-way binding to the host app's song-list filter text — the desktop embed's
 * main-UI LeftPanel search box. Present ONLY on the in-process Direct adapter
 * (App mode in the Electron renderer); the Rest adapter omits it, since a
 * served/cloud client has no host LeftPanel to mirror. It lets the embedded
 * client view's database filter box and the desktop song tree share one filter
 * value (see {@link SongApi.hostFilter} and ClientViewStore.setSearchText).
 */
export interface HostFilterApi {
  /** The host's current filter text. */
  get(): string;
  /** Push the filter text to the host (updates the LeftPanel search box). */
  set(text: string): void;
  /** Subscribe to host filter changes; fires once with the current value. */
  subscribe(callback: (text: string) => void): Unsubscribe;
}

/**
 * Optional bridge to the surrounding full view. Present only on the in-process
 * Direct adapter; REST-backed clients have no mounted host UI to synchronize.
 */
export interface HostViewApi {
  /** The full-view editor/song-tree song at the moment the embedded view opens. */
  getLoadedSongId(): string | null;
  /** Copy the embedded view's loaded song back to the host UI. */
  syncLoadedSong(loadedSongId: string | null): void;
}

/** Title order of the database song list — the same comparison the desktop song
 *  tree uses (`SongOrder.Alphabetical`). Neither the local DB nor `/songs`
 *  guarantees any order, so every {@link SongApi} adapter sorts with this. */
export function sortSongEntriesByTitle<T extends SongEntry>(songs: T[]): T[] {
  return songs.sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * The version of a playlist row's song the row was made with (PlaylistEntry.rev),
 * held beside the lists, never as a song (POST /list_song_versions: what the
 * user may read of the leader's lists). A row can show and project it instead
 * of the version this view has; App·Direct shares the choice with the full
 * view's playlist.
 */
/** A playlist row as far as its song's version goes. */
export interface SongVersionRow {
  songId: string;
  rev?: string;
}

export interface ListSongVersionApi {
  /** The row's list version, when this view holds it and shows another version
   *  of the song, or none (a song it cannot see). */
  get(entry: SongVersionRow): SongData | undefined;
  /** What this view knows of the row's version besides its text (its kind),
   *  when it shows another version of the song or none. */
  info(entry: SongVersionRow): ListSongVersionInfo | undefined;
  /** The row shows its list version: chosen, or the only one this view has. */
  shown(entry: SongVersionRow): boolean;
  /** The row can switch between its list version and the current one. */
  canSwitch(entry: SongVersionRow): boolean;
  /** Switches the row to its list version or back. */
  setShown(entry: SongVersionRow, shown: boolean): void;
  /** Fetches the versions the rows of a leader's list name; offline, signed
   *  out or on a backend without them it keeps what it holds. `workingList`:
   *  the rows are the working list, a followed host's while following one (asked
   *  from that host, held for the session); `leaderId` may then be empty. */
  refresh(leaderId: string, entries: readonly SongVersionRow[], options?: { workingList?: boolean }): Promise<void>;
  /** Emits when a held version or a choice changes. */
  subscribe(callback: () => void): Unsubscribe;
}

export interface SongApi {
  /** App mode: filter the local database. Client: server-side search. */
  searchSongs(text: string, options?: SearchOptions): Promise<SongFound[]>;
  /** The full song catalogue available to the current backend, sorted by title
   *  (see {@link sortSongEntriesByTitle}). */
  listAllSongs(): Promise<SongEntry[]>;
  /** Full ChordPro text + chord system for a single song. */
  getSongData(songId: string): Promise<SongData>;
  /** The song's text when this view already has it, without a request: the
   *  database (App·Direct) or the songs loaded so far. Playlist rows compare it
   *  with the version they were made with (PlaylistEntry.rev). */
  knownSongData?(songId: string): SongData | undefined;
  /** The song versions the playlists were made with, as this view holds them
   *  (absent where none can be had). */
  listVersions?: ListSongVersionApi;
  /** Emits whenever the available song list changes (sync, DB switch, …); the
   *  list is sorted by title like {@link listAllSongs}. */
  subscribeSongList(callback: (songs: SongEntry[]) => void): Unsubscribe;

  /** Optional two-way binding to the host app's LeftPanel filter; present only on
   *  the desktop embed (App·Direct). See {@link HostFilterApi}. */
  hostFilter?: HostFilterApi;

  // — leader / editor extras (mode- and permission-gated) —
  /** Whether the current user may edit the given song. */
  checkEditable(songId: string): Promise<boolean>;
  /** Submit an edited ChordPro body for review/approval. */
  suggestSong(songId: string, version: number, chordPro: string): Promise<void>;
  /** Count of songs awaiting the current user's review (the "todo" badge). */
  fetchPendingCount(): Promise<number>;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  Sub-port: playlist
// ═══════════════════════════════════════════════════════════════════════════════

export interface UploadListOptions {
  label?: string;
  /** Schedule the list for a specific date (leader feature). */
  scheduled?: Date;
  /** Overwrite an existing list with the same label/date without prompting. */
  forced?: boolean;
  /** Save as the personal list of this name (`scheduled` is its reserved day,
   *  see common/personal-playlists); the label comes from the name. */
  personalName?: string;
  /** The rows to store with the songs' current versions; once stored, the
   *  working playlist takes them too (chordpro/playlist-version-refresh). */
  versionRows?: PlaylistVersionRefresh["rows"];
}

/** The leader a save of the working playlist goes to (see PlaylistApi.saveTarget). */
export interface PlaylistSaveTarget {
  leaderId: string;
  leaderName: string;
}

export type StoredPlaylistChange = { kind: "visibility"; makePublic: boolean } | { kind: "rename"; name: string } | { kind: "delete" };

export interface PlaylistApi {
  /** The current working playlist (synchronous snapshot). */
  getPlaylist(): PlaylistEntry[];
  /** Replace the working playlist — covers reorder, add, remove and trash. */
  setPlaylist(entries: PlaylistEntry[], options?: PublishOptions): Promise<void>;
  /** Update one working-list row without replacing the list or selecting the song.
   *  `row`: the row meant, when known (one song may be listed more than once). */
  setEntryInstructions(songId: string, instructions: string, isCurrent: () => boolean, row?: number): Promise<void>;
  /** Empty the working playlist. */
  clear(): Promise<void>;
  /** Leader playlists available from the backend, for the leader/date pickers
   *  (each profile carries that leader's dated playlists). Profiles may be
   *  tagged with `access` ("own" = the user's synced leaders, "public" = other
   *  leaders' read-only lists); an untagged profile counts as public. */
  getLeaderPlaylists(): Promise<LeaderDBProfile[]>;
  /** Re-fetch the public-leader mirror behind getLeaderPlaylists from the cloud
   *  (the full-view 🔄 equivalent). Optional: the Direct embed refreshes the
   *  host Database's mirror; REST omits it — its GET /leaders reads whatever
   *  the backend already has (live data on the cloud, the host's stored mirror
   *  on the embedded webserver). */
  refreshLeaderPlaylists?(): Promise<void>;
  /** Changes a saved playlist of a leader the user owns. Host-served viewers have read-only access. */
  changeStoredPlaylist?(profile: LeaderDBProfile, playlist: PlayList, change: StoredPlaylistChange): Promise<string>;
  /** Load a leader playlist's entries (does not replace the working list). When
   *  `label` is given the matching dated playlist is returned, else the first. */
  selectLeaderPlaylist(leaderId: string, label?: string): Promise<PlaylistEntry[]>;
  /** Replace the working playlist with the selected leader playlist (a specific
   *  dated `label`, or the leader's first when omitted). */
  replaceCurrentWithSelected(leaderId: string, label?: string): Promise<void>;
  /**
   * Persist the working playlist to the backend (optionally scheduled). Returns
   * the backend result: "OK" on success, "OVERWRITE" when a list already exists
   * for that label/date (the caller confirms, then retries with `forced`), or an
   * error string. The in-process Direct adapter has no remote store and returns
   * "OK".
   */
  upload(options?: UploadListOptions): Promise<string>;
  /** The leader `upload` stores to: the host app's selected leader (Direct) or
   *  the signed-in account's leader (cloud). Null when there is none, and on
   *  adapters that cannot save. */
  saveTarget?(): PlaylistSaveTarget | null;
  /** The stored list the working playlist came from, where the host app keeps it
   *  (Direct). Absent: the store keeps it itself. */
  playlistSource?(): PlaylistPlace | null;
  setPlaylistSource?(source: PlaylistPlace & { label: string }): void;
  /** Emits whenever the working playlist changes. */
  subscribePlaylist(callback: (entries: PlaylistEntry[]) => void): Unsubscribe;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  Sub-port: display / projection (the heart of the app)
// ═══════════════════════════════════════════════════════════════════════════════

/** A request to project a song at a given position. Unifies legacy
 *  `App.requestSong` / `loadSong` call sites. */
export interface ProjectRequest {
  songId: string;
  /** The working-playlist row picked (one song may be listed more than once);
   *  absent when the song does not come from the working playlist. */
  playlistIndex?: number;
  from?: number;
  to?: number;
  section?: number;
  abcRange?: Display["abcRange"];
  transpose?: number;
  capo?: number;
  instructions?: string;
  /** The version of the song the row was made with (PlaylistEntry.rev). */
  rev?: string;
  /** The text to project instead of the song's own: the row's list version
   *  (ListSongVersionApi). */
  song?: SongData;
}

/** How far a working-list or display write reaches. */
export interface PublishOptions {
  /**
   * `false`: a remote-backed adapter (Rest) applies the change on this client only
   * and sends nothing to the backend or to a session; its next published push
   * (song, highlight, preference or list change) sends the full working list and
   * current song first. Used where opening something must not take over a live
   * session of the signed-in account. The in-process Direct adapter's display and
   * working list ARE its host's, so it applies the change normally. Default true.
   */
  publish?: boolean;
}

export interface ProjectOptions extends PublishOptions {
  /** Checked right before the display changes (after any loading): false drops a
   *  projection that a newer one superseded, so a slow request never lands last. */
  isCurrent?: () => boolean;
}

export interface DisplayApi {
  /** The current display snapshot (song + position + transpose/capo/…). */
  getCurrent(): Display;
  /** Project a song at a position. The canonical "show this" operation. */
  project(request: ProjectRequest, options?: ProjectOptions): Promise<void>;
  /** Highlight a lyric range / section within the current song. */
  highlight(from: number, to: number, section?: number, abcRange?: Display["abcRange"]): Promise<void>;
  /** Apply a transpose value. `commit` false = local visual preview only (per
   *  WheelPicker detent); `commit` true = finalize and push the value to the
   *  backend (a minimal id+transpose /display_update, controllers only). */
  setTranspose(value: number, commit: boolean): Promise<void>;
  /** Apply a capo value. `commit` false = local visual preview only; `commit`
   *  true = finalize and push (controllers only). Capo stays a per-client local
   *  preference — followers preview locally and never push. */
  setCapo(value: number, commit: boolean): Promise<void>;
  setInstructions(instructions: string | undefined): Promise<void>;
  /**
   * When LEADING: push the given display to followers (cloud session + PPD
   * peers + the embedded webserver). No-op when not leading.
   */
  pushToFollowers(display: Display): Promise<void>;
  /**
   * When FOLLOWING: receive remote display updates (cloud long-poll and/or PPD
   * `display` op). The callback fires for every accepted remote change.
   */
  subscribeDisplay(callback: (display: Display) => void): Unsubscribe;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  Sub-port: sessions & network discovery
// ═══════════════════════════════════════════════════════════════════════════════

export type ExternalSearchMode = "NEARBY" | "WEB" | "BOTH";
export type SessionFeatureKey = "externalWebDisplayEnabled" | "iWebEnabled" | "ppdSessionEnabled";

export interface SessionApi {
  /** Scan the LAN for local PraiseProjector servers (UDP/PPD). `broad` widens the
   *  round to every candidate broadcast target and every PPD port — worth the extra
   *  frames when a dialog has just opened, wasteful as a steady state. */
  scanLocalServers(address?: string, options?: { broad?: boolean }): Promise<OnlineSessionEntry[]>;
  /** Local IPv4 addresses suitable for links shared with another LAN device. */
  localNetworkAddresses(): Promise<string[]>;
  /**
   * Candidate scan-address options for the picker ({ value, label } per active NIC,
   * label = interface name + broadcast), plus the preferred default value. Sourced
   * from the host bridge (Electron multi-NIC lister / Android getNetworkInterfaces).
   * Empty where there is no local transport (a plain browser).
   */
  scanAddresses(): Promise<{ options: { value: string; label: string }[]; default?: string }>;
  /** Discover external sessions via nearby transports and/or the cloud. */
  searchExternal(mode: ExternalSearchMode): Promise<OnlineSessionEntry[]>;
  /** Begin hosting a local PPD broadcast session. */
  startLocal(): Promise<void>;
  /** Stop hosting the local PPD session. */
  stopLocal(): Promise<void>;
  /** Persist a session feature toggle and let the active adapter sync its backend. */
  setFeatureEnabled(key: SessionFeatureKey, enabled: boolean): Promise<void>;
  /** Create (and switch into) a cloud-hosted online session. */
  createOnline(leaderId?: string): Promise<void>;
  /** Follow a session — drives {@link DisplayApi.subscribeDisplay}. */
  watch(session: OnlineSessionEntry): Promise<void>;
  /**
   * Attach to a session picked from the discovery list, dispatching by its type
   * (the legacy found-session selector, praiseprojector.ts:4934-4980): a LAN server
   * (an `http(s)://` localUrl that is not a discovered PPD peer) opens its URL in a
   * browser; a PPD/nearby or cloud session is followed via {@link watch}.
   */
  attach(session: OnlineSessionEntry): Promise<void>;
  /** Stop following the current session. */
  stopWatching(): Promise<void>;
  /**
   * Immediately (re)establish the follow connection — the new-interface analog of
   * the legacy `goOnline()`. Aborts any in-flight long-poll / retry backoff and
   * re-issues a FORCED query so the toolbar indicator confirms (or fails) the link
   * at once, instead of waiting out a long-poll timeout. No-op when nothing is
   * being followed (e.g. standalone App mode or while leading).
   */
  reconnect(): Promise<void>;
  /**
   * The serving host's net-display URL for the follower's "open netdisplay" button
   * (legacy `${webRoot}/netdisplay?leader=${leaderId}`). Returns an empty string
   * where there is no host route (App mode / the Direct embed) — the button is
   * only shown in Client follower view, so this is only meaningfully called there.
   */
  netDisplayUrl(): string;
  /** Emits whenever the network/session status changes. */
  subscribeNetworkState(callback: (state: NetworkState) => void): Unsubscribe;
  /** Emits whether this application currently has a connected PPD or projecting
   *  web client. Fires immediately with the current best-known value. */
  subscribeConnectedClients(callback: (connected: boolean) => void): Unsubscribe;
  /** Emits whenever the set of discovered sessions changes. */
  subscribeSessions(callback: (sessions: OnlineSessionEntry[]) => void): Unsubscribe;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  Sub-port: authentication & identity
// ═══════════════════════════════════════════════════════════════════════════════

export interface AuthApi {
  /** Whether a leader/user is currently authenticated. */
  isAuthed(): boolean;
  /** The active leader identity, or `null` when not authenticated. */
  currentLeader(): LeaderIdentity | null;
  login(user: string, password: string, keepLoggedIn: boolean): Promise<void>;
  logout(): Promise<void>;
  /** Restore a persisted session token on startup, if present. */
  restoreSession(): Promise<void>;
  /**
   * Ask the leader's device for permission to control highlighting.
   * `verifyOnly` checks an existing grant without prompting.
   */
  requestHighlightPermission(verifyOnly?: boolean): Promise<boolean>;
  /** Emits whenever the authentication state changes. */
  subscribeAuth(callback: (authed: boolean) => void): Unsubscribe;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  Sub-port: device / host bridge
// ═══════════════════════════════════════════════════════════════════════════════

/** Device details exposed by the native host's legacy `info(-1)` bridge. Hosts
 * may add further string fields, which the About dialog displays as well. */
export interface DeviceInfo {
  [key: string]: string | number | undefined;
  deviceName?: string;
  modelName?: string;
  versionName?: string;
  totalMemory?: number;
  freeMemory?: number;
  ipAddress?: string;
  gateway?: string;
  broadcast?: string;
  /** Browser fallback used when the host does not report byte-level memory. */
  deviceMemory?: number;
}

/**
 * Wraps native host capabilities (`window.hostDevice` in the legacy client,
 * Electron preload APIs in the desktop app). Rest-served browser clients
 * implement the unsupported members as no-ops, exactly as the legacy client
 * degrades when `window.hostDevice` is absent.
 */
export interface DeviceApi {
  isFullScreen(): boolean;
  toggleFullScreen(): Promise<boolean>;
  keepScreenOn(enabled: boolean): void;
  getPreference(key: string): string | undefined;
  setPreference(key: string, value: string): void;
  /** Returns false when sharing is unsupported on the host. */
  share(url: string, title?: string, text?: string): boolean;
  openExternal(url: string): void;
  /** Third-party license sections supplied by a native host shell, if present. */
  getThirdPartyLicenseSections(): Promise<LicenseSection[]>;
  /** Native device details, with the browser's approximate memory as fallback. */
  getDeviceInfo(): Promise<DeviceInfo | null>;
  /** Present when the host can terminate the app (native shells only). */
  exit?(): Promise<void>;
  /** Navigate back to the host home/launcher. */
  goHome(): void;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  Aggregate port
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * The complete backend surface required by the client view. Implemented by the
 * Rest adapter (canonical) and, optionally, the Direct in-process adapter.
 */
/** The projected message: a text or Bible passage shown in place of the song (common/message-control.ts). */
export interface MessageApi {
  /** `Display.messageState` of the projection this view controls; "" without message control. */
  getState(): string;
  /** `Display.messageView` that belongs to {@link getState}: the part on show, unless it is too long. */
  getView(): Display["messageView"];
  /** Emits on every change of {@link getState}. */
  subscribeState(callback: (state: string) => void): Unsubscribe;
  /** Rejects when the projection does not answer or refuses. */
  request(request: MessageControlRequest): Promise<MessageControlAnswer>;
  /** Whose Bibles and earlier messages can be chosen from: those of this device ("own": it projects
   *  itself), those of the host, or both. */
  content(): MessageContent;
  /** The longest document (JSON bytes) the way to the projection carries. */
  maxDocumentBytes(): number;
  /** Opens the message window of the app around this page, which has Bibles and messages the page
   *  cannot see. False: there is none, the page shows its own window. */
  openAppWindow(): boolean;
}

export type MessageContent = "own" | "host" | "both";

export interface ClientApi {
  /** Which data source the active backend represents. */
  readonly mode: ClientMode;

  /** The data world this adapter's persisted state belongs to (see
   *  {@link ClientStorageScope}). */
  readonly storageScope: ClientStorageScope;

  /** One-time startup. Resolves once the backend is ready to serve requests. */
  init(config: ClientConfig): Promise<void>;
  /** Tear down subscriptions, timers and transports. */
  dispose(): void;

  /** The current capability snapshot (adapter-declared). */
  getCapabilities(): ClientCapabilities;
  /** Emits whenever the capability set changes (login, access change, …);
   *  fires once with the current value on subscribe. */
  subscribeCapabilities(callback: (capabilities: ClientCapabilities) => void): Unsubscribe;
  /**
   * Set the user's leader-mode choice (the legacy chkAdmin toggle). Only takes
   * effect where {@link ClientCapabilities.leaderModeAvailable} is true; the
   * adapter folds it into canControlDisplay / canEditWorkingPlaylist /
   * canPersistPlaylist and re-emits capabilities. A no-op on adapters that don't
   * offer the toggle (the desktop embed). The choice is persisted by the caller
   * and re-applied on startup; the backend may still revoke the right.
   */
  setLeaderMode(enabled: boolean): void;
  /**
   * Current full-view "todo" status (unsynced changes, pending songs, update, cloud
   * failure). Implemented ONLY by the in-process Direct adapter, which mirrors the
   * full view's UserPanel via the shared syncStatusStore. Undefined on the Rest
   * adapter (no local full view) — the client view then shows no attention badges.
   */
  getSyncStatus?(): SyncStatus;
  /** Subscribe to {@link getSyncStatus} changes; fires with the current value on
   *  subscribe. Direct adapter only. */
  subscribeSyncStatus?(callback: (status: SyncStatus) => void): Unsubscribe;

  readonly hostView?: HostViewApi;
  readonly song: SongApi;
  readonly playlist: PlaylistApi;
  readonly display: DisplayApi;
  readonly session: SessionApi;
  readonly auth: AuthApi;
  readonly device: DeviceApi;
  readonly message: MessageApi;
}

/** Re-exported wire types so layers above import view DTOs from one module. */
export type { ChordSystemCode, Display, LeaderDBProfile, OnlineSessionEntry, PlaylistEntry, SongData, SongEntry, SongFound };
