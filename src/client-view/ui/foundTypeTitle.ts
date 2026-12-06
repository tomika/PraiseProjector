import type { SongFoundType } from "../../../common/pp-types";
import type { StringKey } from "../../localization/LocalizationContext";

const FOUND_TYPE_LABEL: Record<Exclude<SongFoundType, "NONE">, StringKey> = {
  TITLE: "CvFoundTITLE",
  HEAD: "CvFoundHEAD",
  LYRICS: "CvFoundLYRICS",
  WORDS: "CvFoundWORDS",
  META: "CvFoundMETA",
};

/** Tooltip of a search hit's marker cell: where the match was found, in the UI language. */
export function foundTypeTitle(t: (key: StringKey) => string, type: SongFoundType | undefined): string | undefined {
  return type && type !== "NONE" ? t(FOUND_TYPE_LABEL[type]) : undefined;
}
