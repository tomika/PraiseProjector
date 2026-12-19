import { useSyncExternalStore } from "react";
import { readSettingsProfiles, subscribeSettingsProfiles } from "../services/settingsProfiles";
import type { SettingsProfilesState } from "../services/settingsProfileModel";
import { getVisibleSettingsProfiles } from "../services/settingsProfileSync/clientSync";
import { useSettingsProfilesSyncInfo } from "../services/settingsProfileSync/useSettingsProfilesSyncInfo";

/** The stored settings profiles, re-rendering on every change (also from other windows). */
export function useSettingsProfiles(): SettingsProfilesState {
  return useSyncExternalStore(subscribeSettingsProfiles, readSettingsProfiles, readSettingsProfiles);
}

/** Profile list for a picker or for the settings draft, updated on host and preference changes. */
export function useVisibleSettingsProfiles(state: SettingsProfilesState, showDisconnected?: boolean, keepVisible?: readonly string[]) {
  const sync = useSettingsProfilesSyncInfo();
  return getVisibleSettingsProfiles(state, showDisconnected ?? sync.showDisconnectedGuests, keepVisible);
}
