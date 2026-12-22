/**
 * React binding for the Layer-2 {@link ClientViewStore}.
 *
 * The store is created and initialised at the bootstrap entry point (where the
 * ClientApi adapter is chosen), then handed to this provider. UI components read
 * reactive state with {@link useClientViewState} and dispatch actions through the
 * store returned by {@link useClientViewStore}.
 */

import { useContext, useMemo, useSyncExternalStore } from "react";
import { readPersistedSettings, watchPersistedBoolean } from "../../services/settingsStore";
import { hotStableContext } from "../../utils/hotStableContext";
import type { ReactNode } from "react";
import { ClientViewStore, type ClientViewState } from "./ClientViewStore";
import { getClientPerformanceSnapshot, subscribeClientPerformance, type ClientPerformanceSnapshot } from "../../shared/clientPerformanceProfile";
import { normalizePerformancePreferences, type PerformancePreferences } from "../../shared/performanceSettings";
import { normalizeOptionsGripActiveOpacity, normalizeOptionsGripOpacity, normalizeOptionsPanelOpacity } from "../../shared/optionsPanelOpacity";
import { normalizeClientViewPitchPicker, type ClientViewPitchPicker } from "../../shared/pitchPickerSetting";
import { normalizeOptionsStripPlacement, type OptionsStripPlacement } from "../../shared/optionsStripPlacement";

const subscribeSongColours = (listener: () => void) => watchPersistedBoolean("clientViewUseSongColours", listener);
const getSongColours = () => readPersistedSettings().clientViewUseSongColours === true;

export function useClientSongColours(): boolean {
  return useSyncExternalStore(subscribeSongColours, getSongColours, getSongColours);
}

const ClientViewContext = hotStableContext<ClientViewStore | null>(import.meta.hot, "clientViewContext", null);

export function ClientViewProvider({ store, children }: { store: ClientViewStore; children: ReactNode }) {
  return <ClientViewContext.Provider value={store}>{children}</ClientViewContext.Provider>;
}

export function useClientViewStore(): ClientViewStore {
  const store = useContext(ClientViewContext);
  if (!store) throw new Error("useClientViewStore must be used within a ClientViewProvider");
  return store;
}

export function useClientViewState(): ClientViewState {
  const store = useClientViewStore();
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/** Runtime-local profile shared by embedded and standalone/PWA client views. */
export function useClientPerformanceProfile(): ClientPerformanceSnapshot {
  return useSyncExternalStore(subscribeClientPerformance, getClientPerformanceSnapshot, getClientPerformanceSnapshot);
}

function subscribePersistedSettings(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === "pp-settings") listener();
  };
  window.addEventListener("pp-settings-changed", listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("pp-settings-changed", listener);
    window.removeEventListener("storage", onStorage);
  };
}

const getAlwaysShowPlaylistActions = () => readPersistedSettings().clientViewAlwaysShowPlaylistActions === true;

const getShowUnreachableVersionMarks = () => readPersistedSettings().playlistShowUnreachableVersionMarks === true;

/** Settings → Playlist: whether a row gets a mark the user can do nothing with. */
export function useShowUnreachableVersionMarks(): boolean {
  return useSyncExternalStore(subscribePersistedSettings, getShowUnreachableVersionMarks, getShowUnreachableVersionMarks);
}

export function useAlwaysShowPlaylistActions(): boolean {
  return useSyncExternalStore(subscribePersistedSettings, getAlwaysShowPlaylistActions, getAlwaysShowPlaylistActions);
}

function getPerformancePreferencesRevision(): string {
  try {
    return window.localStorage?.getItem("pp-settings") ?? "";
  } catch {
    return "";
  }
}

/** User policies shared by embedded and standalone client views. */
export function useClientPerformancePreferences(): PerformancePreferences {
  const revision = useSyncExternalStore(subscribePersistedSettings, getPerformancePreferencesRevision, getPerformancePreferencesRevision);
  return useMemo(() => {
    try {
      return normalizePerformancePreferences(revision ? JSON.parse(revision) : {});
    } catch {
      return normalizePerformancePreferences({});
    }
  }, [revision]);
}

export interface OptionsPanelPreferences {
  /** While only the blind's button rows are down: they cover the song's top, the song slides
   *  down under them as it is, or it is laid out again below them. */
  stripPlacement: OptionsStripPlacement;
  /** Background opacity (%) of the button rows and of the rest of the panel over the song. */
  barOpacity: number;
  panelOpacity: number;
  /** Opacity (%) of the blind's grip while idle, and under the mouse or while dragged. */
  gripOpacity: number;
  gripActiveOpacity: number;
}

/** How the options panel opens, read from `pp-settings` (the standalone client view has no SettingsContext). */
export function useOptionsPanelPreferences(): OptionsPanelPreferences {
  const revision = useSyncExternalStore(subscribePersistedSettings, getPerformancePreferencesRevision, getPerformancePreferencesRevision);
  return useMemo(() => {
    let stored: Record<string, unknown> = {};
    try {
      const parsed: unknown = revision ? JSON.parse(revision) : {};
      if (parsed && typeof parsed === "object") stored = parsed as Record<string, unknown>;
    } catch {
      // Unreadable settings: the defaults below.
    }
    return {
      stripPlacement: normalizeOptionsStripPlacement(stored.clientViewOptionsStripPlacement, stored.clientViewOptionsStripCoversSong),
      barOpacity: normalizeOptionsPanelOpacity(stored.clientViewOptionsBarOpacity),
      panelOpacity: normalizeOptionsPanelOpacity(stored.clientViewOptionsPanelOpacity),
      gripOpacity: normalizeOptionsGripOpacity(stored.clientViewOptionsGripOpacity),
      gripActiveOpacity: normalizeOptionsGripActiveOpacity(stored.clientViewOptionsGripActiveOpacity),
    };
  }, [revision]);
}

/** Wheel or drop-down list for the Transpose and Capo values, read from `pp-settings` like the options panel's preferences. */
export function useClientViewPitchPicker(): ClientViewPitchPicker {
  const revision = useSyncExternalStore(subscribePersistedSettings, getPerformancePreferencesRevision, getPerformancePreferencesRevision);
  return useMemo(() => {
    try {
      const parsed: unknown = revision ? JSON.parse(revision) : {};
      return normalizeClientViewPitchPicker(
        parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>).clientViewPitchPicker : undefined
      );
    } catch {
      return normalizeClientViewPitchPicker(undefined);
    }
  }, [revision]);
}
