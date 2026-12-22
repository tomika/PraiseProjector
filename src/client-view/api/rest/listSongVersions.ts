/**
 * The REST adapter's list song versions (ListSongVersionApi): fetched with
 * POST /list_song_versions from the backend (the cloud, or the local webserver
 * serving this view, which answers its leaders only) or, for a followed PPD
 * host's list, the same request over the control plane; held for the session.
 * A backend that does not serve them (an older one) answers 404 and is not asked
 * again; signed out, offline or not leading nothing is held.
 */

import { CloudApiError, cloudApi } from "../../../../common/cloudApi";
import type { ListSongVersion, ListSongVersionsRequest, SongData } from "../../../../common/pp-types";
import { songRev } from "../../../../common/song-rev";
import { listSongVersionInfoOf, type ListSongVersionInfo } from "../../../../common/list-song-version-info";
import type { ListSongVersionApi, SongVersionRow, Unsubscribe } from "../ClientApi";

/** Versions asked for in one request (the server takes 300). */
const BATCH = 200;
/** Versions asked for in one PPD control request (each answer is one message). */
const PPD_BATCH = 8;

export interface RestListSongVersionsSources {
  /** The text of the song this view has, if any (the songs loaded so far). */
  known(songId: string): SongData | undefined;
  /** This view is served by a local host's webserver (it answers without a leader). */
  servedByHost(): boolean;
  /** The followed PPD host's answer, when this view follows one and may lead. */
  ppdHost(): ((request: ListSongVersionsRequest) => Promise<ListSongVersion[]>) | null;
}

const keyOf = (songId: string, rev: string) => `${songId}:${rev}`;

export class RestListSongVersions implements ListSongVersionApi {
  private readonly held = new Map<string, SongData>();
  /** What the backend told of each version asked for: its kind, also of the withheld ones. */
  private readonly about = new Map<string, ListSongVersionInfo>();
  private readonly chosen = new Set<string>();
  /** Songs this view asked for and got no text of: it cannot see them. */
  private readonly missing = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private unsupported = false;

  constructor(private readonly sources: RestListSongVersionsSources) {}

  private known(songId: string): SongData | undefined {
    return this.sources.known(songId);
  }

  /** The song's text as a load found it: none means this view cannot see it. */
  noteLoaded(songId: string, data: SongData | undefined): void {
    const missing = !data?.text;
    if (missing === this.missing.has(songId)) return;
    if (missing) this.missing.add(songId);
    else this.missing.delete(songId);
    this.emit();
  }

  get(entry: SongVersionRow): SongData | undefined {
    if (!entry.rev) return undefined;
    const version = this.held.get(keyOf(entry.songId, entry.rev));
    if (!version) return undefined;
    const current = this.known(entry.songId);
    // Another version is shown, or none can be.
    if (current?.text ? songRev(current.text) === entry.rev : !this.missing.has(entry.songId)) return undefined;
    return version;
  }

  info(entry: SongVersionRow): ListSongVersionInfo | undefined {
    if (!entry.rev) return undefined;
    const current = this.known(entry.songId);
    if (current?.text && songRev(current.text) === entry.rev) return undefined;
    return this.about.get(keyOf(entry.songId, entry.rev));
  }

  shown(entry: SongVersionRow): boolean {
    if (!entry.rev || !this.get(entry)) return false;
    return this.missing.has(entry.songId) || this.chosen.has(keyOf(entry.songId, entry.rev));
  }

  canSwitch(entry: SongVersionRow): boolean {
    return !!this.get(entry) && !this.missing.has(entry.songId);
  }

  setShown(entry: SongVersionRow, shown: boolean): void {
    if (!entry.rev || !this.canSwitch(entry)) return;
    const key = keyOf(entry.songId, entry.rev);
    if (this.chosen.has(key) === shown) return;
    if (shown) this.chosen.add(key);
    else this.chosen.delete(key);
    this.emit();
  }

  async refresh(leaderId: string, entries: readonly SongVersionRow[], options?: { workingList?: boolean }): Promise<void> {
    // A followed PPD host's list: from that host.
    const ppdHost = options?.workingList ? this.sources.ppdHost() : null;
    if (!ppdHost && (this.unsupported || (!leaderId && !this.sources.servedByHost()))) return;
    const wanted = new Map<string, { songId: string; rev: string }>();
    for (const { songId, rev } of entries) {
      if (rev && !this.held.has(keyOf(songId, rev)) && !this.about.has(keyOf(songId, rev))) wanted.set(keyOf(songId, rev), { songId, rev });
    }
    const songs = [...wanted.values()];
    let changed = false;
    const batch = ppdHost ? PPD_BATCH : BATCH;
    for (let start = 0; start < songs.length; start += batch) {
      try {
        const request = { leaderId, songs: songs.slice(start, start + batch), kinds: true };
        const answer = ppdHost ? await ppdHost(request) : await cloudApi.fetchListSongVersions(request);
        for (const version of answer) {
          if ("have" in version) continue;
          this.about.set(keyOf(version.songId, version.rev), listSongVersionInfoOf(version));
          changed = true;
          if (!("text" in version)) continue;
          this.held.set(keyOf(version.songId, version.rev), {
            text: version.text,
            system: (version.system || "G") as SongData["system"],
            ...(version.language ? { language: version.language as SongData["language"] } : {}),
          });
          changed = true;
        }
      } catch (error) {
        if (!ppdHost && error instanceof CloudApiError && error.status === 404) this.unsupported = true;
        break;
      }
    }
    if (changed) this.emit();
  }

  subscribe(callback: () => void): Unsubscribe {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}
