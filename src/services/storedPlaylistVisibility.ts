import { cloudApi } from "../../common/cloudApi";
import type { PlayList } from "../../common/pp-types";

/** When a list is only on this device, publish it without replacing a cloud copy. */
export async function setStoredPlaylistPublic(leaderId: string, playlist: PlayList, makePublic: boolean): Promise<string> {
  const result = await cloudApi.setPlaylistPublic(leaderId, playlist.label, makePublic);
  if (result !== "NOT_FOUND") return result;
  if (!makePublic) return "OK";
  if (!playlist.scheduled) return result;
  return cloudApi.storeList(false, { label: playlist.label, scheduled: playlist.scheduled.getTime(), songs: playlist.songs }, leaderId, {
    makePublic: true,
  });
}
