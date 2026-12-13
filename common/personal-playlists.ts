/**
 * Personal (named, undated) playlists stored in the existing leader-profile
 * format, so that no schema change is needed and older clients keep them.
 *
 * A personal list is an ordinary playlist whose `scheduled` date falls into a
 * reserved range of whole days in the 1980s (one day per personal list) and whose
 * `label` is the user-given name prefixed with "★ ".
 *
 * Why this shape:
 * - Older clients drop or overwrite playlists without a date, but keep every
 *   dated one, so a personal list must have a unique date.
 * - Whole local days survive the midnight normalization some hosts apply.
 * - The timestamps are positive: older code treats 0 or a negative value as
 *   "no date" and falls back to today.
 * - The dates are in the past: the "today's playlist" lookups only look at the
 *   current day and later, so a personal list is never picked up as today's list.
 * - Older clients that list playlists by label sort the "★ " names after the
 *   date labels, so personal lists show up at the end of their lists.
 */

export const PERSONAL_PLAYLIST_PREFIX = "★ ";

/** The symbol the user interface shows before a personal list's name. The
 *  stored label keeps the star prefix older clients know. */
export const PERSONAL_LIST_ICON = "🔒";

/** Every playlist dated before this instant is a personal list. */
export const PERSONAL_RANGE_END = Date.UTC(1990, 0, 1);

/** The first day handed out to a personal list (local midnight). */
const FIRST_PERSONAL_YEAR = 1980;

/** Number of personal-list day slots available per leader. */
const PERSONAL_SLOT_COUNT = 3650;

export const PERSONAL_NAME_MAX_LENGTH = 80;

/** True when a playlist date belongs to the reserved personal list range. */
export function isPersonalScheduleDate(date: Date | number | null | undefined): boolean {
  if (date == null) return false;
  const time = typeof date === "number" ? date : date.getTime();
  return Number.isFinite(time) && time > 0 && time < PERSONAL_RANGE_END;
}

/** True when a playlist (as stored in a profile) is a personal list. */
export function isPersonalPlaylist(playlist: { scheduled?: Date | number | null; label?: string }): boolean {
  if (playlist.scheduled != null) return isPersonalScheduleDate(playlist.scheduled);
  return !!playlist.label?.startsWith(PERSONAL_PLAYLIST_PREFIX.trim());
}

/** True when a label carries the personal list prefix. */
export function hasPersonalLabel(label: string | null | undefined): boolean {
  return !!label && label.startsWith(PERSONAL_PLAYLIST_PREFIX.trim());
}

/** The user-visible name of a personal-list label ("★ Easter" → "Easter"). Returns
 *  an empty string when the label has no personal list prefix (e.g. an older client
 *  replaced it with a date label). */
export function personalNameFromLabel(label: string | null | undefined): string {
  if (!hasPersonalLabel(label)) return "";
  return (label as string).slice(PERSONAL_PLAYLIST_PREFIX.trim().length).trim();
}

/** A stored label as the user interface shows it: a personal list as
 *  "🔒 Easter", any other label as it is. */
export function playlistDisplayLabel(label: string): string {
  return hasPersonalLabel(label) ? `${PERSONAL_LIST_ICON} ${personalNameFromLabel(label)}` : label;
}

/** Personal lists are never shared: neither public nor listed for other people.
 *  Removes them from a profile seen through the group circle or as public. */
export function withoutPersonalPlaylists<T extends { playlists: { scheduled?: Date | number | null; label?: string }[] }>(profile: T): T {
  return profile.playlists.some((playlist) => isPersonalPlaylist(playlist))
    ? { ...profile, playlists: profile.playlists.filter((playlist) => !isPersonalPlaylist(playlist)) }
    : profile;
}

/** The stored label of a personal-list name ("Easter" → "★ Easter"). */
export function personalLabel(name: string): string {
  return PERSONAL_PLAYLIST_PREFIX + name.trim();
}

export type PersonalNameError = "empty" | "slash" | "tooLong";

/** Validates a personal-list name typed by the user. A "/" is rejected because the
 *  label is part of the playlist preview id (`leaderId/label`). */
export function validatePersonalName(name: string): PersonalNameError | null {
  const trimmed = name.trim();
  if (!trimmed) return "empty";
  if (trimmed.includes("/")) return "slash";
  if (trimmed.length > PERSONAL_NAME_MAX_LENGTH) return "tooLong";
  return null;
}

/** Case- and accent-insensitive equality of two personal list names. */
export function samePersonalName(a: string, b: string): boolean {
  return a.trim().localeCompare(b.trim(), undefined, { sensitivity: "base" }) === 0;
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/**
 * A free personal-list day (local midnight, 1980–1989) that none of the given dates
 * occupies. Playlists are keyed by their date, so every personal list needs a day of
 * its own. The search starts at a random day, so that personal lists created on two
 * devices before they sync are unlikely to get the same date (the same date
 * would make them one playlist in the merge). Days without a local midnight (a
 * daylight saving change at 0:00, e.g. Hungary 1980–1983) are skipped. Throws
 * when every slot is taken.
 */
export function allocatePersonalDate(existing: Iterable<Date>, random: () => number = Math.random): Date {
  const used = new Set<string>();
  for (const date of existing) {
    if (isPersonalScheduleDate(date)) used.add(localDayKey(date));
  }
  const start = Math.min(PERSONAL_SLOT_COUNT - 1, Math.max(0, Math.floor(random() * PERSONAL_SLOT_COUNT)));
  for (let step = 0; step < PERSONAL_SLOT_COUNT; step++) {
    const candidate = new Date(FIRST_PERSONAL_YEAR, 0, 1 + ((start + step) % PERSONAL_SLOT_COUNT));
    if (candidate.getHours() !== 0 || candidate.getMinutes() !== 0) continue;
    if (isPersonalScheduleDate(candidate) && !used.has(localDayKey(candidate))) return candidate;
  }
  throw new Error("No free personal playlist slot");
}

/** Half a day: two personal lists are a whole day apart, so a stored personal list within
 *  this distance of an incoming one is the same personal list even when an older
 *  client re-sent the date in a different time zone. */
const SAME_PERSONAL_TOLERANCE_MS = 12 * 60 * 60 * 1000;

/** True for a personal-list-dated playlist whose label lost its personal list name. */
export function needsPersonalLabel(playlist: { scheduled?: Date; label: string }): boolean {
  return !!playlist.scheduled && isPersonalScheduleDate(playlist.scheduled) && !hasPersonalLabel(playlist.label);
}

/**
 * Restores personal-list names that an older client replaced while uploading a
 * profile. Older desktop clients send every playlist with a label generated
 * from its date, which would turn "★ Easter" into "1980.01.03". For each
 * incoming personal list without a personal-list label, the label and exact date of the
 * stored personal list on the same day are kept. Returns the number of restored
 * playlists; the incoming playlists are updated in place.
 */
export function restorePersonalLabels(
  incoming: { scheduled?: Date; label: string }[],
  stored: readonly { scheduled?: Date; label: string }[]
): number {
  const storedPersonalLists = stored.filter((pl) => pl.scheduled && isPersonalScheduleDate(pl.scheduled) && hasPersonalLabel(pl.label));
  let restored = 0;
  for (const playlist of incoming) {
    if (!needsPersonalLabel(playlist)) continue;
    const time = (playlist.scheduled as Date).getTime();
    let best: { scheduled?: Date; label: string } | undefined;
    let bestDistance = SAME_PERSONAL_TOLERANCE_MS;
    for (const candidate of storedPersonalLists) {
      const distance = Math.abs((candidate.scheduled as Date).getTime() - time);
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
    if (best) {
      playlist.label = best.label;
      playlist.scheduled = new Date((best.scheduled as Date).getTime());
      restored++;
    }
  }
  return restored;
}
