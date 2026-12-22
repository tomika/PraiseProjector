/** The save dialogs' "with the songs' current versions" switch (SchedulePicker), the same in both views. */
import { isPlaylistPlace, type PlaylistPlace, type PlaylistVersionRefresh } from "../../chordpro/playlist-version-refresh";
import type { StringKey } from "../localization/LocalizationContext";
import type { ScheduleVersionRefresh } from "./SchedulePicker";

/** Undefined when the list has no song to refresh. */
export function scheduleVersionRefresh(
  refresh: PlaylistVersionRefresh | null | undefined,
  source: PlaylistPlace | null | undefined,
  leaderId: string,
  t: (key: StringKey) => string
): ScheduleVersionRefresh | undefined {
  if (!refresh?.rows.length) return undefined;
  return {
    label: t("SaveCurrentSongVersions").replace("{count}", () => String(refresh.rows.length)),
    hint: t("SaveCurrentSongVersionsDescription"),
    note: refresh.review.length
      ? t("SaveCurrentSongVersionsReview")
          .replace("{count}", () => String(refresh.review.length))
          .replace("{songs}", () => refresh.review.join(", "))
      : undefined,
    onByDefault: (date) => !isPlaylistPlace(source, leaderId, date),
  };
}
