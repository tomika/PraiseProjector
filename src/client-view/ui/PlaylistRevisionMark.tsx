/**
 * Marks a playlist row whose song is shown in another version than the row was
 * made with (PlaylistEntry.rev): it changed since, or this viewer sees another
 * version. A warning when some of the row's instructions name no section of the
 * shown version. Same artwork and place (after the title) as the full view's
 * playlist.
 */

import type { ReactNode } from "react";
import type { PlaylistEntry } from "../api/ClientApi";
import { useClientViewStore } from "../controller/ClientViewContext";
import { useLocalization } from "../../localization/LocalizationContext";
import { icon } from "./assets";

/** The row's title (`children`) followed by its mark. A row without a mark keeps
 *  its title alone; one with a mark shortens a long title with an ellipsis, so
 *  the mark stays in view. */
export function TitleWithRevisionMark({ entry, children }: { entry: PlaylistEntry; children: ReactNode }) {
  const store = useClientViewStore();
  const { t } = useLocalization();
  const revision = store.playlistEntryRevision(entry);
  if (!revision) return <>{children}</>;
  const warn = revision.unresolved.length > 0;
  const text = warn ? t("PlaylistSongOtherVersionInstructions").replace("{lines}", revision.unresolved.join(", ")) : t("PlaylistSongOtherVersion");
  return (
    <span className="cv-title-with-mark">
      {children}
      <img
        className="cv-revision-mark"
        src={icon(warn ? "song-other-version-warn.svg" : "song-other-version.svg")}
        data-tutorial-id="cv-playlist-revision-mark"
        alt={text}
        title={text}
      />
    </span>
  );
}
