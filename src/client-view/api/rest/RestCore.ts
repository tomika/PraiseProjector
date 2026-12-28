/**
 * RestCore — shared state and machinery for the REST-backed ClientApi adapter.
 *
 * Holds the current display, the working playlist, session/auth identity, the
 * event emitters that back every `subscribe*` method, and the "follow" loops
 * (cloud long-poll via {@link cloudApi.fetchDisplayQuery} and local PPD via
 * {@link startHostDeviceWatching}). The sub-port factories in ./restPorts.ts
 * operate on a single shared instance of this class.
 *
 * This module is browser-safe in every context the client view runs in: the
 * host-device PPD helpers it uses degrade to no-ops when `window.hostDevice` is
 * absent (a plain browser served by the cloud), exactly like the legacy client.
 */

import { RestListSongVersions } from "./listSongVersions";
import type { DisplayListVersion } from "../../../../common/display-list-version";
import { CloudApiService, cloudApi, isCloudApiErrorKind } from "../../../../common/cloudApi";
import { parseCompactMessageState } from "../../../../common/message-control";
import { getEmptyDisplay } from "../../../../common/pp-utils";
import type { Display, OnlineSessionEntry, PlaylistEntry, SongData, SongEntry } from "../../../../common/pp-types";
import type { ChordProStylesSettings } from "../../../../chordpro/chordpro_styles";
import type { P2PSessionInfo } from "../../../types/electron";
import {
  getHostDeviceDiscoveredSessions,
  initHostDevicePpd,
  isHostDevicePpdAvailable,
  scanHostDeviceSessions,
  startHostDeviceWatching,
  startHostDevicePpdHosting,
  stopHostDeviceWatching,
  stopHostDevicePpdHosting,
  sendHostDevicePpdDisplayUpdate,
  isHostDevicePpdListSongVersionsAvailable,
  isHostDevicePpdMessageControlAvailable,
  requestHostDevicePpdListSongVersions,
  sendHostDevicePpdHighlight,
  requestHostDevicePpdHighlightPermission,
  requestHostDevicePpdSongData,
} from "../../../services/hostDevicePpd";
import {
  activeHostProfileId,
  connectSettingsProfilesHost,
  type SettingsProfilesHostConnection,
  type SettingsProfilesTransport,
} from "../../../services/settingsProfileSync/clientSync";
import { httpSettingsProfilesTransport } from "../../../services/settingsProfileSync/transports";
import { connectPpdSettingsProfilesHost } from "../../../services/settingsProfileSync/followHost";
import type { PpdRemoteDisplayUpdate, PpdSessionAccess, PpdWatchEndReason } from "../../../../common/ppd-control";
import { isWebServerRuntimeAvailable } from "../../../services/webServerBridge";
import { NO_CAPABILITIES } from "../ClientApi";
import type { ClientCapabilities, ClientConfig, ClientMode, LeaderIdentity, NetworkState, Unsubscribe } from "../ClientApi";
import { deriveCapabilities } from "../capabilities";
import { readSessionToggleSettings } from "../sessionFeatureSettings";
import { loadPpdSongLocalFirst } from "../../../services/ppdSongFallback";

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Minimal multi-listener event source backing the `subscribe*` ports. */
export class Emitter<T> {
  private readonly listeners = new Set<(value: T) => void>();

  add(listener: (value: T) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(value: T): void {
    for (const listener of [...this.listeners]) listener(value);
  }
}

/** What this App's own cloud session is known to show. Every display update sent
 *  to it takes the next number and only the latest one's outcome counts: a reply
 *  to an older update, even one that lands last, says nothing about it. */
export class OwnSessionSong {
  private latest = 0;
  private settled = 0;
  private songId: string | null;
  private released = false;
  private idleWaiters: (() => void)[] = [];

  constructor(songId: string | null = null) {
    this.songId = songId;
  }

  /** Number the display update about to be sent. */
  begin(): number {
    this.released = false;
    return ++this.latest;
  }

  /** The number of the latest update sent so far. */
  mark(): number {
    return this.latest;
  }

  /** The backend says the session shows another song than this client's (another
   *  device took it). Forget the song; until this client sends a song of its own,
   *  a highlight or preference does not take the session back. Ignored when an
   *  update was sent after `mark`. */
  release(mark: number): void {
    if (mark !== this.latest || this.inFlight()) return;
    this.songId = null;
    this.released = true;
  }

  /** Another device took the session ({@link release}). */
  isReleased(): boolean {
    return this.released;
  }

  /** No newer display update has been sent since `update`. */
  isLatest(update: number): boolean {
    return update === this.latest;
  }

  /** Record the latest update's outcome: the song the session shows with this
   *  client's values, or null when that is not known. */
  end(update: number, songId: string | null): void {
    if (update !== this.latest) return;
    this.settled = update;
    this.songId = songId;
    this.wakeIdleWaiters();
  }

  /** Resolves once no update is on its way. */
  idle(): Promise<void> {
    if (!this.inFlight()) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private wakeIdleWaiters(): void {
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const wake of waiters) wake();
  }

  /** An update is on its way, so what the session shows is about to change. */
  inFlight(): boolean {
    return this.settled !== this.latest;
  }

  /** The song the session shows with this client's values; null while that is
   *  not known, including while an update is on its way. */
  shownSongId(): string | null {
    return this.inFlight() ? null : this.songId;
  }

  /** Forget the song (another account's session, or one that may have changed
   *  elsewhere), and ignore the replies still on their way. */
  reset(): void {
    this.settled = ++this.latest;
    this.songId = null;
    this.released = false;
    this.wakeIdleWaiters();
  }
}

function toOnlineSessionEntry(info: P2PSessionInfo): OnlineSessionEntry {
  return { id: info.id, name: info.name, localUrl: info.url || undefined };
}

/** Shallow structural equality for two working-playlist snapshots — used to skip
 *  redundant playlist emits when a followed display repeats the same list. */
function samePlaylist(a: PlaylistEntry[], b: PlaylistEntry[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.songId !== y.songId ||
      x.title !== y.title ||
      x.transpose !== y.transpose ||
      x.capo !== y.capo ||
      x.instructions !== y.instructions ||
      x.rev !== y.rev
    ) {
      return false;
    }
  }
  return true;
}

function getChordProStyles(display: Display): ChordProStylesSettings | null {
  const styles = display.chordProStyles;
  if (!styles || typeof styles !== "object") return null;
  const candidate = styles as Partial<ChordProStylesSettings>;
  return candidate.light && candidate.dark ? (styles as ChordProStylesSettings) : null;
}

export class RestCore {
  mode: ClientMode = "App";
  config: ClientConfig = {};
  clientId = "";
  leader: LeaderIdentity | null = null;
  authed = false;

  readonly displayEvents = new Emitter<Display>();
  readonly songListEvents = new Emitter<SongEntry[]>();
  readonly playlistEvents = new Emitter<PlaylistEntry[]>();
  readonly networkEvents = new Emitter<NetworkState>();
  readonly messageStateEvents = new Emitter<string>();
  readonly sessionEvents = new Emitter<OnlineSessionEntry[]>();
  readonly authEvents = new Emitter<boolean>();
  readonly capabilityEvents = new Emitter<ClientCapabilities>();

  /** Discovered local (PPD) sessions, keyed by id, retained so {@link watch}
   *  can recover the transport details a bare OnlineSessionEntry lacks. */
  readonly localSessions = new Map<string, P2PSessionInfo>();

  private display: Display = getEmptyDisplay();
  private playlist: PlaylistEntry[] = [];
  private unpublished = false;
  private unpublishedRevision = 0;
  private pendingPublish: Promise<PlaylistEntry[] | null> | null = null;
  /** What the own cloud session shows (restPorts sendDisplayAndSettle). */
  readonly ownSession = new OwnSessionSong();

  private followToken = 0;
  private followAbort: AbortController | null = null;
  private followLeaderId: string | undefined;
  private chordProStylesRev = "";
  private pendingChordProStylesRev = "";
  private chordProStyles: ChordProStylesSettings | null = null;
  /** What the active follow is tracking, so {@link reconnect} can restart the
   *  SAME target (the legacy goOnline() re-invoked the current watchDisplay). */
  private lastFollow: { kind: "cloud"; leaderId?: string } | { kind: "ppd"; info: P2PSessionInfo } | null = null;
  private ppdWatching = false;
  private ppdAccess: PpdSessionAccess | null = null;
  /** Settings profile synchronization with the followed host (when it shares profiles). */
  private profilesSync: SettingsProfilesHostConnection | null = null;
  /** `Display.messageState` as the followed host last sent it; undefined from an older one. */
  private messageState: string | undefined;
  /** Its part on show (`Display.messageView`). */
  private messageView: Display["messageView"];
  private readonly ppdSongCache = new Map<string, SongData>();
  /** The songs loaded so far, by id (latest last), for {@link knownSongData}. */
  private readonly knownSongs = new Map<string, SongData>();
  /** The song versions the playlists were made with (SongApi.listVersions). */
  readonly listSongVersions = new RestListSongVersions({
    known: (songId) => this.knownSongs.get(songId),
    servedByHost: () => !!this.config.servedByHost,
    ppdHost: () => (this.isFollowingPpd() && isHostDevicePpdListSongVersionsAvailable() ? requestHostDevicePpdListSongVersions : null),
  });
  /** Which version of its song the projected row shows (sent with the display to a
   *  local host, which projects it), for the song projected last. */
  displayListVersion: { songId: string; value: DisplayListVersion } | null = null;
  /** Local working playlist hidden while this App follows a remote session. */
  private playlistBeforeFollow: PlaylistEntry[] | null = null;
  private capabilities: ClientCapabilities = { ...NO_CAPABILITIES };
  /** The user's leader-mode choice (legacy chkAdmin); gated by the right to lead.
   *  Defaults off — the store restores the persisted choice via setLeaderMode. */
  private leaderMode = false;
  /** Leader-availability as last reported by the backend's /display_query headers
   *  (legacy `leader-available`), or undefined before any header is seen. When set
   *  it overrides the context-derived right, so the server can grant or revoke
   *  leading dynamically. */
  private headerLeaderAvailable: boolean | undefined;
  private readonly handleSessionStorage = (event: StorageEvent): void => {
    if (event.key !== cloudApi.getSessionStateKey() || event.newValue !== "signed-out") return;
    if (!this.authed || cloudApi.isSessionEnabled()) return;
    cloudApi.setSessionEnabled(false);
    cloudApi.setFixedHeader("X-PP-Expected-User", "");
    this.setAuthed(false, null);
  };

  // ── lifecycle ──────────────────────────────────────────────────────────────

  async init(config: ClientConfig): Promise<void> {
    window.addEventListener("storage", this.handleSessionStorage);
    this.config = config;
    // Two modes: a host-served LAN bundle is a Client (follower); everything else
    // (the standalone website / Android cloud app) is a full App that attaches to
    // cloud sessions itself. There is no separate "cloud client" mode.
    this.mode = config.servedByHost ? "Client" : "App";
    if (config.baseUrl) cloudApi.setBaseUrl(config.baseUrl);
    this.clientId = this.resolveClientId();
    cloudApi.setClientId(this.clientId);
    // Advertise a device name so the host/webserver registers us in its connected
    // clients list (used by the settings page for leader-mode selection). The
    // backend only calls registerClient when an X-PP-Device-Name header is present
    // on /display_query (see webserver.ts registerAndidentifyClient); without it
    // the list stays permanently empty. Mirrors the legacy client (praiseprojector.ts).
    await this.advertiseDeviceName();
    if (isHostDevicePpdAvailable()) {
      try {
        await initHostDevicePpd();
      } catch {
        /* PPD is optional; absence is non-fatal */
      }
    }
    this.setNetworkState({ status: "startup" });

    // Served-follower context: immediately follow the backend's current display
    // (the local webserver, or a cloud session) so the view mirrors the leader
    // without the user picking a session. Uses the existing /display_query loop.
    //
    // The first query is FORCED so the server replies at once (rather than holding
    // the long-poll open for its full timeout): the toolbar indicator therefore
    // confirms the connection promptly instead of sitting at "startup". The status
    // is NOT set to "watching" optimistically here — the follow loop sets it only
    // once a response actually lands, so the dot reflects the real link state.
    if (config.follow) {
      this.startCloudFollow(config.leaderId, true);
    }
    this.emitCapabilities();
  }

  dispose(): void {
    window.removeEventListener("storage", this.handleSessionStorage);
    this.stopFollow();
    void stopHostDevicePpdHosting();
  }

  /** Resolve a human-readable device name and pin it as a fixed cloudApi header so
   *  the host registers this client. Prefers the native host name/model, then the
   *  browser UA, mirroring the legacy client's logic (praiseprojector.ts). */
  private async advertiseDeviceName(): Promise<void> {
    let name = "";
    try {
      const hostDevice = window.hostDevice;
      if (hostDevice?.getName) name = (await Promise.resolve(hostDevice.getName())) || "";
      if (!name.trim() && hostDevice?.getModel) name = (await Promise.resolve(hostDevice.getModel())) || "";
    } catch {
      /* host bridge name lookup is best-effort */
    }
    if (!name.trim()) {
      const nav = typeof navigator !== "undefined" ? navigator : undefined;
      name = nav?.userAgent || nav?.appVersion || nav?.platform || "";
    }
    cloudApi.setFixedHeader("X-PP-Device-Name", name.trim() || "Unknown Device");
  }

  private resolveClientId(): string {
    const key = "pp-client-id";
    try {
      const existing = window.localStorage?.getItem(key);
      if (existing) return existing;
      const id = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
      window.localStorage?.setItem(key, id);
      return id;
    } catch {
      return Math.random().toString(36).slice(2);
    }
  }

  // ── display / playlist state ─────────────────────────────────────────────────

  getDisplay(): Display {
    return this.display;
  }

  setDisplay(next: Display): void {
    const prev = this.display;
    this.display = next;
    this.displayEvents.emit(next);
    // While following, the server embeds the leader's playlist in each display
    // (sent to non-GUEST clients only — guests get it stripped server-side). Fold
    // it into the working/current playlist so it mirrors the leader, exactly like
    // the legacy applyDisplay(). Without this the list stays empty in client mode.
    // Guard on playlist_id / content so we don't re-emit on every long-poll tick
    // (and avoid a feedback loop with local edits, which call setPlaylist before
    // patchDisplay → setDisplay with the same list).
    if (next.playlist && (prev.playlist_id !== next.playlist_id || !samePlaylist(this.playlist, next.playlist))) {
      this.setPlaylist(next.playlist);
    }
  }

  patchDisplay(patch: Partial<Display>): void {
    this.setDisplay({ ...this.display, ...patch });
  }

  private resetChordProStyles(clearDisplay = false): void {
    this.pendingChordProStylesRev = "";
    this.chordProStylesRev = "";
    this.chordProStyles = null;
    if (clearDisplay && (this.display.chordProStyles !== undefined || this.display.chordProStylesRev !== undefined)) {
      this.patchDisplay({ chordProStyles: undefined, chordProStylesRev: undefined });
    }
  }

  /** Port of the legacy client's style sync: display_query carries only the
   * revision, while the actual style object comes from display_styles_query. */
  private async syncChordProStyles(
    stylesRev: string | undefined,
    followToken: number,
    signal: AbortSignal,
    api: CloudApiService = cloudApi,
    leaderId?: string,
    // A PPD host may use a transport-local hash rather than the HTTP server's
    // response rev. Cache under the announced hash to avoid a fetch every tick.
    cacheRev?: string
  ): Promise<void> {
    if (!stylesRev) {
      this.resetChordProStyles();
      return;
    }
    if (this.chordProStylesRev === stylesRev || this.pendingChordProStylesRev === stylesRev) return;

    this.pendingChordProStylesRev = stylesRev;
    try {
      // PPD revisions are transport-local hashes, not the server's MD5. Request
      // the full payload once and cache it under cacheRev; a conditional rev
      // query could therefore never produce changed:false on this path.
      const response = await api.fetchDisplayStylesQuery({
        leaderId,
        rev: cacheRev ? undefined : this.chordProStylesRev,
        signal,
      });
      if (signal.aborted || followToken !== this.followToken || this.pendingChordProStylesRev !== stylesRev) return;
      const appliedRev = response.rev ? (cacheRev ?? response.rev) : "";
      this.chordProStylesRev = appliedRev;
      if (response.styles) {
        this.chordProStyles = response.styles as ChordProStylesSettings;
      } else if (!response.rev) {
        this.chordProStyles = null;
      }
      this.patchDisplay({
        chordProStylesRev: appliedRev || undefined,
        chordProStyles: this.chordProStyles ?? undefined,
      });
    } catch (error) {
      if (!signal.aborted && followToken === this.followToken) console.warn("ClientView", "Display styles query failed", error);
    } finally {
      if (this.pendingChordProStylesRev === stylesRev) this.pendingChordProStylesRev = "";
    }
  }

  getPlaylist(): PlaylistEntry[] {
    return this.playlist;
  }

  setPlaylist(entries: PlaylistEntry[]): void {
    this.playlist = entries;
    this.playlistEvents.emit(entries);
  }

  /** A `publish: false` write left this client's working list and display ahead of
   *  the backend. The next published push sends both in full first (restPorts). */
  markUnpublished(): void {
    this.unpublished = true;
    this.unpublishedRevision++;
  }

  hasUnpublishedState(): boolean {
    return this.unpublished;
  }

  /** Run the pending-state publish once for all concurrent callers, so the pushes
   *  waiting on it go out in their original order. `send` returns the list the
   *  backend took (null when it did not); only then — and only if no newer
   *  unpublished write landed meanwhile — is it no longer pending. Every caller
   *  gets that list, to tell whether its own, maybe newer, list went out with it. */
  publishPending(send: () => Promise<PlaylistEntry[] | null>): Promise<PlaylistEntry[] | null> {
    const revision = this.unpublishedRevision;
    this.pendingPublish ??= send()
      .then((published) => {
        if (published && revision === this.unpublishedRevision) this.unpublished = false;
        return published;
      })
      .finally(() => {
        this.pendingPublish = null;
      });
    return this.pendingPublish;
  }

  /** Watching a cloud or PPD session: the display and working list mirror it. */
  isFollowing(): boolean {
    return this.lastFollow !== null;
  }

  getCapabilities(): ClientCapabilities {
    return this.capabilities;
  }

  /** Whether display pushes are permitted in the current context. Replaces the
   *  old `isLeading()` gate — see {@link computeCapabilities}. */
  canControlDisplay(): boolean {
    return this.capabilities.canControlDisplay;
  }

  private computeCapabilities(): ClientCapabilities {
    const isPwa =
      typeof window !== "undefined" &&
      (window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true);
    // The capability RULES live in one place (deriveCapabilities); RestCore only
    // supplies its context. servedByHost ⇒ a host-served LAN follower (Client);
    // otherwise the standalone website / Android cloud app (App·Rest), which is a
    // full client unless the entry is locked to a followed session. The host
    // access level / leader-available
    // header are folded into the `leaderRight` input below: a GUEST (or an older
    // host that injects nothing) gets no right; the server still ENFORCES control
    // on /display_update regardless, so an unauthorized push no-ops server-side.
    const lockedCloudFollower = !!this.config.lockedToSession && !this.config.servedByHost;
    const ppdFollower = this.isFollowingPpd();
    const hasHostHome = typeof window !== "undefined" && typeof window.hostDevice?.goHome === "function";
    return deriveCapabilities({
      role: this.config.servedByHost || lockedCloudFollower || ppdFollower ? "ClientServed" : "AppRest",
      hasHostBridge: isHostDevicePpdAvailable(),
      hasHostHome,
      hasWebServerBackend: isWebServerRuntimeAvailable(),
      isPwa,
      onlineSession: lockedCloudFollower,
      authed: this.authed,
      hasDefaultLeader: !!this.leader?.id,
      // The auth bridge, host-selected leader and external-display toggle drive
      // the in-process Direct embed only; the Rest roles don't use them.
      hasAuthBridge: false,
      hasSelectedLeader: false,
      externalWebDisplayEnabled: false,
      ppdSessionEnabled: readSessionToggleSettings().ppdSessionEnabled,
      leaderRight: ppdFollower
        ? (this.ppdAccess?.leaderModeAvailable ?? false)
        : (this.headerLeaderAvailable ?? (!lockedCloudFollower && this.config.hostAccess !== "GUEST")),
      leaderMode: this.leaderMode,
      messageControl: ppdFollower ? isHostDevicePpdMessageControlAvailable() : !!parseCompactMessageState(this.messageState),
      lockedToSession: !!this.config.lockedToSession,
      fullEditorReachable: this.config.allowFullEditor !== false,
      standaloneDocument: this.config.entryMode !== "embedded",
    });
  }

  /** Apply the user's leader-mode choice (legacy chkAdmin) and re-emit. The
   *  effective control flags follow only where the right to lead exists. */
  setLeaderMode(enabled: boolean): void {
    if (this.leaderMode === enabled) return;
    this.leaderMode = enabled;
    this.emitCapabilities();
  }

  /** The serving host's net-display URL for the Client follower button.
   *
   *  Points at the webapp's OWN static netdisplay.html — never the retired
   *  /app surfaces (legacy app/projector.html on the cloud, app/image.html on a
   *  host). That page is not server-rendered, so it needs its API base handed to
   *  it: pass the host's base when we have one, otherwise it defaults to the
   *  cloud's /praiseprojector/. The legacy `/netdisplay?leader=` URL still
   *  redirects here for older links. */
  netDisplayUrl(): string {
    const origin = (this.config.baseUrl ?? (typeof window !== "undefined" ? window.location.origin : "")).replace(/\/$/, "");
    const leaderId = this.config.leaderId ?? this.leader?.id ?? "";
    const apiBase = (this.config.baseUrl ?? "").replace(/\/$/, "");
    const api = apiBase ? `&api=${encodeURIComponent(`${apiBase}/`)}` : "";
    return `${origin}/webapp/netdisplay.html?leader=${encodeURIComponent(leaderId)}${api}`;
  }

  /** Fold the /display_query `leader-available` header into the capability model
   *  (legacy applyLeaderModeRestrictions on header change). Absent header → no
   *  change, so the context-derived right stands. Re-emits only on a real flip. */
  private applyLeaderHeaders(ppHeaders: Record<string, string> | undefined): void {
    if (!ppHeaders || ppHeaders["leader-available"] === undefined) return;
    const available = ppHeaders["leader-available"] === "true";
    if (this.headerLeaderAvailable === available) return;
    this.headerLeaderAvailable = available;
    this.emitCapabilities();
  }

  private emitCapabilities(): void {
    this.capabilities = this.computeCapabilities();
    this.capabilityEvents.emit(this.capabilities);
  }

  refreshCapabilities(): void {
    this.emitCapabilities();
  }

  getMessageState(): string {
    return this.messageState ?? "";
  }

  getMessageView(): Display["messageView"] {
    return this.messageView;
  }

  /** What the followed host says of its projected message; nothing from an older one and from the cloud. */
  private setMessageState({ messageState: state, messageView: view }: Pick<Display, "messageState" | "messageView">): void {
    this.messageView = view;
    if (state === this.messageState) return;
    const supported = !!parseCompactMessageState(this.messageState);
    this.messageState = state;
    if (supported !== !!parseCompactMessageState(state)) this.emitCapabilities();
    this.messageStateEvents.emit(this.getMessageState());
  }

  isFollowingPpd(): boolean {
    return this.lastFollow?.kind === "ppd" && this.ppdWatching;
  }

  sendPpdDisplayUpdate(update: PpdRemoteDisplayUpdate): Promise<void> {
    return sendHostDevicePpdDisplayUpdate(update);
  }

  sendPpdHighlight(from: number, to: number, section?: number, abcRange?: Display["abcRange"]): Promise<void> {
    return sendHostDevicePpdHighlight({ from, to, section, abcRange });
  }

  requestPpdHighlightPermission(verifyOnly = false): Promise<boolean> {
    return requestHostDevicePpdHighlightPermission(verifyOnly);
  }

  setNetworkState(state: NetworkState): void {
    this.networkEvents.emit(state);
  }

  setAuthed(authed: boolean, leader: LeaderIdentity | null): void {
    // Another account's session: what the previous one showed says nothing about it.
    if (authed !== this.authed || leader?.id !== this.leader?.id) this.ownSession.reset();
    this.authed = authed;
    this.leader = leader;
    this.authEvents.emit(authed);
    this.emitCapabilities();
  }

  async loadSongData(songId: string): Promise<SongData> {
    const data = await loadPpdSongLocalFirst({
      songId,
      followingPpd: this.isFollowingPpd(),
      cache: this.ppdSongCache,
      loadLocal: async () => (await cloudApi.fetchSongsById([songId]))[0]?.songdata,
      loadRemote: requestHostDevicePpdSongData,
    });
    if (data?.text) {
      this.knownSongs.delete(songId);
      this.knownSongs.set(songId, data);
      if (this.knownSongs.size > 200) this.knownSongs.delete(this.knownSongs.keys().next().value!);
    }
    this.listSongVersions.noteLoaded(songId, data);
    return data ?? { text: "", system: getEmptyDisplay().system };
  }

  knownSongData(songId: string): SongData | undefined {
    return this.knownSongs.get(songId);
  }

  // ── session discovery ────────────────────────────────────────────────────────

  async scanLocal(address?: string, options?: { broad?: boolean }): Promise<OnlineSessionEntry[]> {
    if (isHostDevicePpdAvailable()) {
      try {
        await scanHostDeviceSessions(address, options);
      } catch {
        /* scan failures are non-fatal — return whatever is already known */
      }
    }
    return this.collectLocalSessions();
  }

  collectLocalSessions(): OnlineSessionEntry[] {
    const infos = getHostDeviceDiscoveredSessions();
    this.localSessions.clear();
    for (const info of infos) this.localSessions.set(info.id, info);
    const sessions = infos.map(toOnlineSessionEntry);
    this.sessionEvents.emit(sessions);
    return sessions;
  }

  // ── hosting a session ──────────────────────────────────────────────────────────

  /** Begin hosting a local PPD session (legacy startPpdSession). The host loop pushes
   *  THIS client's current display to followers — see {@link getDisplay}. */
  async startLocalHost(): Promise<void> {
    const started = await startHostDevicePpdHosting(
      () => this.getDisplay(),
      (songId) => this.loadSongData(songId)
    );
    if (started) this.setNetworkState({ status: "leading", transport: "ppd" });
  }

  /** Stop hosting the local PPD session (legacy stopPpdSession). */
  async stopLocalHost(): Promise<void> {
    await stopHostDevicePpdHosting();
    this.setNetworkState({ status: "online" });
  }

  // ── following a session ──────────────────────────────────────────────────────

  async watch(session: OnlineSessionEntry): Promise<void> {
    this.stopFollow();
    const info = this.localSessions.get(session.id);
    if (info && info.address && isHostDevicePpdAvailable()) {
      await this.startPpdFollow(info);
    } else {
      // Forced first query: confirm the link immediately rather than optimistically
      // showing "watching" before any response (see startCloudFollow).
      this.startCloudFollow(session.id, true);
    }
  }

  /**
   * Immediately re-establish the follow connection — the new-interface analog of
   * the legacy goOnline(). Aborts the in-flight long-poll / backoff and restarts
   * the SAME follow target with a forced first query, so the indicator reports the
   * real state at once. No-op when nothing is being followed.
   */
  async reconnect(): Promise<void> {
    const target = this.lastFollow;
    if (!target) return;
    this.stopFollow();
    // Instant feedback: show "connecting" the moment the user taps the indicator.
    this.setNetworkState({ status: "startup", transport: target.kind === "ppd" ? "ppd" : "web" });
    if (target.kind === "ppd" && isHostDevicePpdAvailable()) {
      await this.startPpdFollow(target.info, true);
    } else {
      this.startCloudFollow(target.kind === "cloud" ? target.leaderId : undefined, true);
    }
  }

  private snapshotPlaylistBeforeFollow(): void {
    if (this.lastFollow || this.playlistBeforeFollow) return;
    this.playlistBeforeFollow = this.playlist.map((entry) => ({ ...entry }));
  }

  private connectProfilesSync(transport: SettingsProfilesTransport | null, fallbackName: string): void {
    this.profilesSync?.disconnect();
    this.profilesSync = transport ? connectSettingsProfilesHost(transport, fallbackName) : null;
  }

  private async startPpdFollow(info: P2PSessionInfo, waitForResponse = false): Promise<void> {
    this.snapshotPlaylistBeforeFollow();
    this.ppdSongCache.clear();
    this.resetChordProStyles(true);
    this.lastFollow = { kind: "ppd", info };
    this.followLeaderId = undefined;
    const token = ++this.followToken;
    const controller = new AbortController();
    this.followAbort = controller;
    const stylesApi = /^https?:\/\//i.test(info.url) ? new CloudApiService() : null;
    stylesApi?.setBaseUrl(info.url.replace(/\/+$/, ""));
    // Over the PPD control plane on every transport: the host's webserver may be
    // unreachable from here (Electron's proxy and the Android cloud transport refuse LAN hosts).
    this.profilesSync?.disconnect();
    this.profilesSync = connectPpdSettingsProfilesHost(info.name ?? "");
    this.setNetworkState({ status: "startup", transport: "ppd" });
    this.ppdWatching = await startHostDeviceWatching(
      info.id,
      { address: info.address ?? "", port: info.port ?? 0, hostId: info.hostId },
      (display) => {
        // "watching" before the display, as DirectClientApi does: the store accepts
        // a display of another song only while it knows it is following, so the
        // first display after connecting was dropped.
        this.setNetworkState({ status: "watching", transport: "ppd" });
        const inlineStyles = getChordProStyles(display);
        const stylesRev = display.chordProStylesRev;
        if (inlineStyles) {
          this.pendingChordProStylesRev = "";
          this.chordProStylesRev = stylesRev ?? "";
          this.chordProStyles = inlineStyles;
          this.setDisplay({ ...display, chordProStyles: inlineStyles });
        } else if (!stylesRev) {
          this.resetChordProStyles();
          this.setDisplay({ ...display, chordProStyles: undefined });
        } else {
          this.setDisplay({
            ...display,
            chordProStyles: this.chordProStylesRev === stylesRev ? (this.chordProStyles ?? undefined) : undefined,
          });
          if (stylesApi) void this.syncChordProStyles(stylesRev, token, controller.signal, stylesApi, undefined, stylesRev);
        }
        this.profilesSync?.announce(display.settingsProfilesRev);
        this.setMessageState(display);
      },
      (reason: PpdWatchEndReason) => {
        this.ppdWatching = false;
        this.ppdAccess = null;
        this.emitCapabilities();
        this.resetChordProStyles(true);
        if (reason === "remote-off") {
          this.stopWatching();
          return;
        }
        this.setNetworkState({ status: "offline", transport: "ppd" });
      },
      (access) => {
        this.ppdAccess = access;
        this.emitCapabilities();
        this.profilesSync?.retry();
      },
      { waitForResponse }
    );
    if (this.ppdWatching) {
      this.emitCapabilities();
    } else {
      this.setNetworkState({ status: "offline", transport: "ppd" });
    }
  }

  /**
   * Long-poll the backend's /display_query and fold each response into the local
   * display, driving the network indicator honestly: "startup" until a response
   * lands, "watching" on each success, "error" (with a short backoff) on failure.
   * @param forceFirst force the FIRST query so the server replies immediately
   *   (used on startup and reconnect to avoid sitting through a long-poll timeout).
   */
  private startCloudFollow(leaderId?: string, forceFirst = false): void {
    // This common entry also covers fixed-source Client-mode boot, so leaving a
    // followed session can restore the local working list without a page reload.
    this.snapshotPlaylistBeforeFollow();
    this.resetChordProStyles(true);
    this.lastFollow = { kind: "cloud", leaderId };
    this.followLeaderId = leaderId;
    const token = ++this.followToken;
    const controller = new AbortController();
    this.followAbort = controller;
    // Connecting until the first response confirms (or fails) the link.
    this.setNetworkState({ status: "startup", transport: "web" });
    // Only a LAN host announces shared profiles; a cloud follow never triggers a query.
    this.connectProfilesSync(httpSettingsProfilesTransport(cloudApi), hostNameOf(cloudApi.getBaseUrl()));

    const loop = async (): Promise<void> => {
      let forced = forceFirst;
      while (token === this.followToken && !controller.signal.aborted) {
        try {
          const { display, ppHeaders } = await cloudApi.fetchDisplayQuery(
            { ...this.display, messageState: this.messageState },
            {
              leaderId: this.followLeaderId,
              signal: controller.signal,
              forced,
              settingsProfileId: activeHostProfileId(),
            }
          );
          forced = false;
          if (token !== this.followToken) return;
          this.applyLeaderHeaders(ppHeaders);
          // Before the display: see the PPD follow.
          this.setNetworkState({ status: "watching", transport: "web" });
          this.setDisplay({
            ...display,
            chordProStyles: display.chordProStylesRev ? (this.chordProStyles ?? undefined) : undefined,
          });
          void this.syncChordProStyles(display.chordProStylesRev, token, controller.signal, cloudApi, this.followLeaderId);
          this.profilesSync?.announce(display.settingsProfilesRev);
          this.setMessageState(display);
        } catch (error) {
          if (controller.signal.aborted || token !== this.followToken) return;
          // An auth reset cancels the request, but following remains active.
          if (isCloudApiErrorKind(error, "aborted") || (error instanceof Error && error.name === "AbortError")) continue;
          this.setNetworkState({ status: "error", transport: "web", error: error instanceof Error ? error.message : String(error) });
          await delay(2000);
        }
      }
    };
    void loop();
  }

  stopFollow(): void {
    const stoppedPpdFollow = this.ppdWatching || this.ppdAccess !== null;
    this.followToken++;
    if (this.followAbort) {
      try {
        this.followAbort.abort();
      } catch {
        /* ignore abort errors */
      }
      this.followAbort = null;
    }
    if (this.ppdWatching) {
      stopHostDeviceWatching();
      this.ppdWatching = false;
    }
    this.ppdAccess = null;
    this.ppdSongCache.clear();
    if (stoppedPpdFollow) this.emitCapabilities();
    this.resetChordProStyles(true);
    this.connectProfilesSync(null, "");
    this.setMessageState({});
  }

  /** Exit follow mode and restore the local client state without a page reload. */
  stopWatching(): void {
    this.stopFollow();
    const playlist = this.playlistBeforeFollow ?? [];
    this.playlistBeforeFollow = null;
    this.lastFollow = null;
    // Other devices of the account may have moved the own session meanwhile.
    this.ownSession.reset();
    this.setDisplay({ ...getEmptyDisplay(), playlist });
    this.setNetworkState({ status: "online" });
  }
}

/** The host part of a base URL, as a fallback name of a host that sends none. */
function hostNameOf(baseUrl: string): string {
  try {
    return baseUrl ? new URL(baseUrl).hostname : typeof location !== "undefined" ? location.hostname : "";
  } catch {
    return "";
  }
}
