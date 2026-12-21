/**
 * Marks a playlist row whose song is shown in another version than the row was
 * made with (PlaylistEntry.rev): it changed since, or this viewer sees another
 * version. A warning when some of the row's instructions name no section of the
 * shown version. A green check when the row shows the list's own version of
 * the song. Where this view holds the list's version and has one of its own,
 * the mark is a button switching between the two. Same artwork and place
 * (after the title) as the full view's playlist.
 */

import { useSyncExternalStore, type ReactNode } from "react";
import type { PlaylistEntry } from "../api/ClientApi";
import { useClientViewStore } from "../controller/ClientViewContext";
import { useLocalization } from "../../localization/LocalizationContext";
import { icon } from "./assets";

/** The row's title (`children`) followed by its mark. A row without a mark keeps
 *  its title alone; one with a mark shortens a long title with an ellipsis, so
 *  the mark stays in view. `listVersions`: whether the row may show the list's
 *  version (not in a followed list: what it shows is the host's choice). */
export function TitleWithRevisionMark({
  entry,
  children,
  listVersions = true,
}: {
  entry: PlaylistEntry;
  children: ReactNode;
  listVersions?: boolean;
}) {
  const store = useClientViewStore();
  const { t } = useLocalization();
  // A held version or a choice changed: the mark follows even where the list does not re-render.
  const listVersionsRevision = () => store.getSnapshot().listVersionsRevision;
  useSyncExternalStore(store.subscribe, listVersionsRevision, listVersionsRevision);
  const listState = listVersions ? store.listSongVersionState(entry) : null;
  const revision = listState === "shown" ? null : store.playlistEntryRevision(entry);
  if (listState !== "shown" && !revision) return <>{children}</>;
  const warn = !!revision && revision.unresolved.length > 0;
  const src = listState === "shown" ? "song-list-version.svg" : warn ? "song-other-version-warn.svg" : "song-other-version.svg";
  const text =
    listState === "shown"
      ? t("PlaylistSongListVersionShown")
      : warn
        ? t("PlaylistSongOtherVersionInstructions").replace("{lines}", revision.unresolved.join(", "))
        : t("PlaylistSongOtherVersion");
  const switchable = listState !== null && store.canSwitchListSongVersion(entry);
  if (!switchable) {
    return (
      <span className="cv-title-with-mark">
        {children}
        <img
          className={`cv-revision-mark${listState === "shown" ? " cv-revision-mark-list" : ""}`}
          src={icon(src)}
          data-tutorial-id="cv-playlist-revision-mark"
          alt={text}
          title={text}
        />
      </span>
    );
  }
  const label = `${text} ${t(listState === "shown" ? "CvListVersionTapForCurrent" : "CvListVersionTapForList")}`;
  return (
    <span className="cv-title-with-mark">
      {children}
      <button
        type="button"
        className="cv-revision-mark-btn"
        data-tutorial-id="cv-playlist-list-version-toggle"
        aria-pressed={listState === "shown"}
        aria-label={label}
        title={label}
        onClick={(event) => {
          event.stopPropagation();
          void store.toggleListSongVersion(entry);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <img className={`cv-revision-mark${listState === "shown" ? " cv-revision-mark-list" : ""}`} src={icon(src)} alt="" />
      </button>
    </span>
  );
}
