import { cloudApi } from "../../common/cloudApi";
import { isPersonalPlaylist } from "../../common/personal-playlists";
import type { PlayList } from "../../common/pp-types";

/** Answer of setStoredPlaylistPublic for a personal list: it never becomes public. */
export const PERSONAL_LIST_NOT_SHARED = "PERSONAL";

/** When a list is only on this device, publish it without replacing a cloud copy. */
export async function setStoredPlaylistPublic(leaderId: string, playlist: PlayList, makePublic: boolean): Promise<string> {
  if (makePublic && isPersonalPlaylist(playlist)) return PERSONAL_LIST_NOT_SHARED;
  const result = await cloudApi.setPlaylistPublic(leaderId, playlist.label, makePublic);
  if (result !== "NOT_FOUND") return result;
  if (!makePublic) return "OK";
  if (!playlist.scheduled) return result;
  return cloudApi.storeList(false, { label: playlist.label, scheduled: playlist.scheduled.getTime(), songs: playlist.songs }, leaderId, {
    makePublic: true,
  });
}
