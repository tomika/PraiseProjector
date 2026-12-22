/**
 * The mark of a playlist row whose song is shown in another version than the
 * row was made with (common/list-song-version-info.ts): the kind of the list's
 * version (published, the leader's own, not available) as its picture, green
 * framed while the row shows it, with a warning badge when some of the row's
 * instructions name no section of the version shown. Shared by the full view's
 * playlist and the client view's lists; the hosts give the asset URLs.
 */

import type { ListVersionMark } from "../../common/list-song-version-info";
import type { StringKey } from "../localization/LocalizationContext";
import "./ListVersionMarkIcon.css";

/** Whether this device has the list's version of the row to compare or show
 *  (otherwise there is nothing to do with the mark but read it). */
export function listVersionMarkHasText(mark: ListVersionMark): boolean {
  return mark.state !== "none";
}

/** The picture of a mark (a file of public/images). The reader's own version is
 *  no hidden one: it takes the picture of a version the reader can see; a
 *  private version withheld from the reader is hidden (nothing to do with it). */
export function listVersionMarkIcon(mark: ListVersionMark): string {
  if (mark.kind === "private" && !mark.own && mark.state === "none") return "song-hidden-version.svg";
  if (mark.kind === "private" && !mark.own) return mark.state === "shown" ? "song-private-version-shown.svg" : "song-private-version.svg";
  if (mark.kind === "unavailable") return "song-unavailable-version.svg";
  return mark.state === "shown" ? "song-other-version-shown.svg" : "song-other-version.svg";
}

/** The warning badge's picture. */
export const LIST_VERSION_WARN_ICON = "song-version-warn.svg";

/** The sentence saying what the list's version is. */
function kindText(mark: ListVersionMark, t: (key: StringKey) => string): string {
  if (mark.kind === "published") return t("ListVersionPublished");
  if (mark.kind === "unavailable") return t(mark.unknown ? "ListVersionUnknown" : "ListVersionUnavailable");
  if (mark.own) return t("ListVersionPrivateOwn");
  switch (mark.detail) {
    case "draft":
      return t("ListVersionPrivateDraft");
    case "rejected":
      return t("ListVersionPrivateRejected");
    case "held":
      return t("ListVersionPrivateHeld");
    case "group":
      return t("ListVersionPrivateGroup");
    default:
      return t("ListVersionPrivateWithheld");
  }
}

/** The mark's text (its tooltip and accessible name), one sentence a line. */
export function listVersionMarkText(mark: ListVersionMark, t: (key: StringKey) => string, language: string): string {
  const lines = [mark.state === "shown" ? `${t("ListVersionShownNow")} ${kindText(mark, t)}` : kindText(mark, t)];
  if (mark.created) {
    const date = new Date(mark.created);
    if (Number.isFinite(date.getTime())) lines.push(t("ListVersionDate").replace("{date}", date.toLocaleDateString(language)));
  }
  if (mark.unresolved.length) lines.push(t("ListVersionUnresolved").replace("{lines}", mark.unresolved.join(", ")));
  return lines.join("\n");
}

/** The mark's picture with its badge; `src` turns a file name into its URL. */
export function ListVersionMarkIcon({
  mark,
  src,
  className,
  alt,
  title,
  tutorialId,
}: {
  mark: ListVersionMark;
  src: (file: string) => string;
  className: string;
  /** Empty inside a button that carries the name. */
  alt: string;
  title?: string;
  tutorialId?: string;
}) {
  return (
    <span
      className={`${className} list-version-mark list-version-mark-${mark.kind}${mark.state === "shown" ? " list-version-mark-shown" : ""}`}
      title={title}
      data-tutorial-id={tutorialId}
      data-list-version-kind={mark.kind}
      data-list-version-state={mark.state}
    >
      <img className="list-version-mark-icon" src={src(listVersionMarkIcon(mark))} alt={alt} />
      {mark.unresolved.length > 0 && <img className="list-version-mark-badge" src={src(LIST_VERSION_WARN_ICON)} alt="" />}
    </span>
  );
}
