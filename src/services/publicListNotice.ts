/**
 * What the user is told before a list becomes public, is shared, or is saved over a
 * public one: the songs listed in a version that is not published to those who may
 * open the list (a draft, a rejected proposal, a version of a narrower group).
 * Information only: the list may go out all the same.
 */
import { formatLocalDateLabel } from "../../common/date-only";
import { cloudApi } from "../../common/cloudApi";
import type { StringKey } from "../localization/LocalizationContext";

const CHECK_TIMEOUT_MS = 4000;
const MAX_NAMED = 8;

interface ListedSong {
  songId: string;
  title?: string;
  rev?: string;
}

/** Whether the public list named `label` stays public when the day is saved over: the
 *  saved list takes the day's label, and one stored under another name (an older
 *  client's) loses the flag (Database.schedule). */
export function staysPublicWhenSaved(label: string, date: Date): boolean {
  return label === formatLocalDateLabel(date);
}

/** The titles of those songs. Empty when the cloud cannot tell (offline, an older
 *  server): the check never stands in the way. */
export async function unpublishedListSongs(leaderId: string, entries: readonly ListedSong[]): Promise<string[]> {
  const versions = new Map<string, { songId: string; rev: string }>();
  for (const { songId, rev } of entries) if (rev) versions.set(`${songId}:${rev}`, { songId, rev });
  if (!versions.size) return [];
  try {
    const hidden = await cloudApi.fetchUnpublishedListVersions(leaderId, [...versions.values()], { timeoutMs: CHECK_TIMEOUT_MS });
    const keys = new Set(hidden.map(({ songId, rev }) => `${songId}:${rev}`));
    return [...new Set(entries.filter(({ songId, rev }) => keys.has(`${songId}:${rev}`)).map(({ songId, title }) => title || songId))];
  } catch (error) {
    console.debug("Playlist", "Unpublished song versions of the list not checked", error);
    return [];
  }
}

/** The paragraph naming them, or "" when there is none. */
export function unpublishedListNote(titles: readonly string[], t: (key: StringKey) => string): string {
  if (!titles.length) return "";
  const songs = titles.slice(0, MAX_NAMED).join(", ") + (titles.length > MAX_NAMED ? `, … (+${titles.length - MAX_NAMED})` : "");
  return t("PublicListUnpublishedSongs").replace("{0}", () => songs);
}
