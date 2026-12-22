import { PlaylistEntry as PlaylistEntryJSON } from "../common/pp-types";
import type { SongPreference } from "./SongPreference";

export class PlaylistEntry {
  title = "";
  transpose = 0;
  capo = -1;
  instructions = "";
  /** The song's content fingerprint (common/song-rev.ts) when it was added or its
   *  current version was accepted; "" when unknown (older clients, a song not in
   *  the database). A list saved back to its place keeps it: that is how a loaded
   *  list tells the songs that changed since (chordpro/playlist-version-refresh). */
  rev = "";

  constructor(readonly songId: string) {}

  clone(): PlaylistEntry {
    const e = new PlaylistEntry(this.songId);
    e.title = this.title;
    e.transpose = this.transpose;
    e.capo = this.capo;
    e.instructions = this.instructions;
    e.rev = this.rev;
    return e;
  }

  /** An unknown fingerprint ("") matches any: filling one in (Database.schedule,
   *  the cloud for older clients) is no change of the list. */
  equals(entry: PlaylistEntry): boolean {
    return (
      this.songId === entry.songId &&
      (this.instructions || "") === (entry.instructions || "") &&
      (this.title || "") === (entry.title || "") &&
      this.transpose === entry.transpose &&
      this.capo === entry.capo &&
      (!this.rev || !entry.rev || this.rev === entry.rev)
    );
  }

  /** A song added to a playlist as the leader plays it: the leader's own title, transposition,
   *  capo and instructions where the leader has a preference, the song's title otherwise. */
  static forSong(song: { Id: string; Title: string; Rev?: string }, preference?: SongPreference | null): PlaylistEntry {
    const entry = new PlaylistEntry(song.Id);
    entry.title = song.Title;
    entry.rev = song.Rev ?? "";
    if (preference) {
      if ((preference.title || "").trim()) entry.title = preference.title;
      entry.transpose = preference.transpose ?? 0;
      entry.capo = preference.capo ?? -1;
      entry.instructions = preference.instructions ?? "";
    }
    return entry;
  }

  static fromJSON(data: PlaylistEntryJSON): PlaylistEntry {
    const entry = new PlaylistEntry(data.songId);
    entry.title = data.title ?? "";
    entry.transpose = data.transpose ?? 0;
    entry.capo = data.capo ?? -1;
    entry.instructions = data.instructions ?? "";
    entry.rev = data.rev ?? "";
    return entry;
  }

  toJSON(): PlaylistEntryJSON {
    return {
      songId: this.songId,
      title: this.title,
      transpose: this.transpose,
      capo: this.capo,
      instructions: this.instructions,
      ...(this.rev ? { rev: this.rev } : {}),
    };
  }

  // Format line for .ppl file - matching C# PlaylistEntry.FormatLine
  formatLine(): string {
    return JSON.stringify(this.toJSON());
  }

  // Parse line from .ppl file - matching C# PlaylistEntry.ParseLine
  static parseLine(line: string): PlaylistEntry | null {
    const trimmed = line.trim();
    if (!trimmed) return null;

    // Try JSON format first
    if (trimmed.startsWith("{")) {
      try {
        const data = JSON.parse(trimmed) as PlaylistEntryJSON;
        return PlaylistEntry.fromJSON(data);
      } catch {
        console.error("Playlist", "Failed to parse JSON playlist entry", trimmed);
      }
    }

    // Try legacy format: songId@transpose|capo:title
    const rxLine = /([0-9a-f-]+)(?:@(-?[0-9]+))?(?:\|([0-9]+))?(?::(.*))?/i;
    const match = rxLine.exec(trimmed);
    if (!match) {
      console.error("Playlist", "PlaylistEntry.parseLine failed", line);
      return null;
    }

    const entry = new PlaylistEntry(match[1]);
    if (match[2]) entry.transpose = parseInt(match[2]);
    if (match[3]) entry.capo = parseInt(match[3]);
    if (match[4]) entry.title = match[4].trim();
    return entry;
  }

  // Create from sync API response - matching C# PlaylistEntry.FromSynced
  // Uses PlaylistEntryJSON from display.ts for API communication types
  static fromSynced(ple: PlaylistEntryJSON): PlaylistEntry {
    const entry = new PlaylistEntry(ple.songId);
    entry.title = ple.title || "";
    entry.transpose = ple.transpose || 0;
    entry.capo = ple.capo ?? -1;
    entry.instructions = ple.instructions || "";
    entry.rev = ple.rev || "";
    return entry;
  }
}
