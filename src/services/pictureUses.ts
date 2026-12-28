/**
 * What would miss a background picture deleted from the image library: the songs and messages it is
 * planned for (chordpro/instruction-pictures.ts, common/message-pictures.ts). Information only.
 */
import { picturesOfInstructions } from "../../chordpro/instruction-pictures";
import { messagePictures } from "../../common/message-pictures";
import { isPersonalScheduleDate } from "../../common/personal-playlists";
import { Database } from "../../db-common/Database";
import type { Leader } from "../../db-common/Leader";
import { messageCategories } from "../shared/message/messageCategories";
import { historyDocument, readMessageHistory, type MessageHistoryEntry } from "../shared/message/messageHistory";
import type { StringKey } from "../localization/LocalizationContext";
import { referencesLostWithout } from "./plannedPictures";
import { readPersistedSettings } from "./settingsStore";

const MAX_NAMED = 8;
const MAX_MESSAGE_NAME = 40;

interface ListedSong {
  readonly songId: string;
  readonly title?: string;
  readonly instructions?: string;
}

export interface PictureUseSources {
  /** The current playlist. */
  readonly playlist: readonly ListedSong[];
  readonly leaders: readonly Pick<Leader, "getSchedule" | "getPlaylist" | "forAllSongPreference">[];
  readonly messages: readonly MessageHistoryEntry[];
  /** Lists of earlier days are told apart; the personal ones have no day. */
  readonly from: Date;
  readonly titleOf: (songId: string) => string | undefined;
}

export interface UsedPicture {
  readonly reference: string;
  /** past = a song in a list of an earlier day. */
  readonly kind: "song" | "past" | "message";
  /** The song's title or the beginning of the message. */
  readonly name: string;
}

export function picturesInUse({ playlist, leaders, messages, from, titleOf }: PictureUseSources): UsedPicture[] {
  const used: UsedPicture[] = [];
  const addSong = ({ songId, title, instructions }: ListedSong, kind: UsedPicture["kind"] = "song") => {
    for (const { picture } of picturesOfInstructions(instructions))
      used.push({ reference: picture.reference, kind, name: titleOf(songId) || title || songId });
  };
  playlist.forEach((entry) => addSong(entry));
  for (const leader of leaders) {
    leader.forAllSongPreference((songId, { title, instructions }) => {
      addSong({ songId, title, instructions });
      return true;
    });
    for (const date of leader.getSchedule()) {
      const kind = date >= from || isPersonalScheduleDate(date) ? "song" : "past";
      leader.getPlaylist(date)?.items.forEach((entry) => addSong(entry, kind));
    }
  }
  for (const entry of messages) {
    const text = entry.message.trim().replace(/\s+/g, " ");
    const name = text.length > MAX_MESSAGE_NAME ? `${text.slice(0, MAX_MESSAGE_NAME).trimEnd()}…` : text;
    for (const { reference } of messagePictures(historyDocument(entry))) used.push({ reference, kind: "message", name });
  }
  return used;
}

function readSources(): PictureUseSources {
  const database = Database.getInstance();
  const { message, messageDocument } = readPersistedSettings();
  const stored = JSON.parse(localStorage.getItem("pp-playlist") ?? "null") as { songs?: ListedSong[] } | null;
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  return {
    playlist: Array.isArray(stored?.songs) ? stored.songs : [],
    leaders: [...database.getAllLeaders(), ...database.getPublicLeaders()],
    messages: [
      ...readMessageHistory(),
      ...messageCategories().flatMap(({ entries }) => entries),
      ...(message ? [{ message, document: messageDocument, at: 0 }] : []),
    ],
    from,
    titleOf: (songId) => database.getSongById(songId)?.Title,
  };
}

function named(names: readonly string[]): string {
  const different = [...new Set(names)];
  return different.slice(0, MAX_NAMED).join(", ") + (different.length > MAX_NAMED ? `, … (+${different.length - MAX_NAMED})` : "");
}

/** The paragraph naming the songs and messages that lose their picture with these images, or "" when none does. */
export async function deletedPicturesNote(deleted: ReadonlySet<string>, t: (key: StringKey) => string): Promise<string> {
  try {
    const used = picturesInUse(readSources());
    const lost = await referencesLostWithout([...new Set(used.map(({ reference }) => reference))], deleted);
    const namesOf = (kind: UsedPicture["kind"]) => used.filter((use) => use.kind === kind && lost.has(use.reference)).map(({ name }) => name);
    const [songs, messages] = [namesOf("song"), namesOf("message")];
    const past = namesOf("past").filter((name) => !songs.includes(name));
    if (!songs.length && !messages.length && !past.length) return "";
    return [
      t("DeletePlannedPictures"),
      ...(songs.length ? [t("DeletePlannedSongs").replace("{names}", () => named(songs))] : []),
      ...(messages.length ? [t("DeletePlannedMessages").replace("{names}", () => named(messages))] : []),
      ...(past.length ? [t("DeletePlannedPast").replace("{names}", () => named(past))] : []),
    ].join("\n");
  } catch (error) {
    // It never stands in the way of the deletion
    console.warn("PictureUses", "The uses of the images were not checked", error);
    return "";
  }
}
