import { useSyncExternalStore } from "react";
import { readSettingsProfiles, subscribeSettingsProfiles } from "../services/settingsProfiles";
import type { SettingsProfilesState } from "../services/settingsProfileModel";

/** The stored settings profiles, re-rendering on every change (also from other windows). */
export function useSettingsProfiles(): SettingsProfilesState {
  return useSyncExternalStore(subscribeSettingsProfiles, readSettingsProfiles, readSettingsProfiles);
}
