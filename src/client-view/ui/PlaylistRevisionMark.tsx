/**
 * Marks a playlist row whose song is shown in another version than the row was
 * made with (PlaylistEntry.rev), by the kind of the list's version: published,
 * the leader's own, or not available (shared/ListVersionMarkIcon); a warning
 * badge when some of the row's instructions name no section of the shown
 * version, a green frame while the row shows the list's version. Where this
 * view holds the list's version and has one of its own, the mark is a button
 * switching between the two. Same artwork and place (after the title) as the
 * full view's playlist.
 */

import { useSyncExternalStore, type ReactNode } from "react";
import type { PlaylistEntry } from "../api/ClientApi";
import { useClientViewStore, useShowUnreachableVersionMarks } from "../controller/ClientViewContext";
import { isUnreachableListVersionMark } from "../../../common/list-song-version-info";
import { useLocalization } from "../../localization/LocalizationContext";
import { ListVersionMarkIcon, listVersionMarkText } from "../../shared/ListVersionMarkIcon";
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
  const { t, language } = useLocalization();
  // A held version or a choice changed: the mark follows even where the list does not re-render.
  const listVersionsRevision = () => store.getSnapshot().listVersionsRevision;
  useSyncExternalStore(store.subscribe, listVersionsRevision, listVersionsRevision);
  const showUnreachable = useShowUnreachableVersionMarks();
  const mark = store.listVersionMark(entry, listVersions);
  if (!mark || (!showUnreachable && isUnreachableListVersionMark(mark))) return <>{children}</>;
  const text = listVersionMarkText(mark, t, language);
  const switchable = listVersions && mark.state !== "none" && store.canSwitchListSongVersion(entry);
  const className = `cv-revision-mark${mark.state === "shown" ? " cv-revision-mark-list" : ""}`;
  if (!switchable) {
    return (
      <span className="cv-title-with-mark">
        {children}
        <ListVersionMarkIcon mark={mark} src={icon} className={className} alt={text} title={text} tutorialId="cv-playlist-revision-mark" />
      </span>
    );
  }
  const label = `${text}\n${t(mark.state === "shown" ? "CvListVersionTapForCurrent" : "CvListVersionTapForList")}`;
  return (
    <span className="cv-title-with-mark">
      {children}
      <button
        type="button"
        className="cv-revision-mark-btn"
        data-tutorial-id="cv-playlist-list-version-toggle"
        aria-pressed={mark.state === "shown"}
        aria-label={label}
        title={label}
        onClick={(event) => {
          event.stopPropagation();
          void store.toggleListSongVersion(entry);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <ListVersionMarkIcon mark={mark} src={icon} className={className} alt="" />
      </button>
    </span>
  );
}
