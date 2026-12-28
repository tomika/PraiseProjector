import React, { useContext, useState, useEffect, useCallback, useRef } from "react";
import { hotStableContext } from "../utils/hotStableContext";
import { Settings } from "../types";
import { MCP_DEFAULT_PORT } from "../../common/mcp-bridge";
import { createDefaultChordProStylesSettings, normalizeChordProStyles } from "../../chordpro/chordpro_styles";
import { useLocalization } from "../localization/LocalizationContext";
import { syncSettingsToBackend } from "../services/settingsSync";
import { readPersistedSettings, EXTERNALLY_WRITTEN_BOOLEAN_KEYS } from "../services/settingsStore";
import { DEFAULT_PRINT_SETTINGS, LEGACY_PRINTING_KEYS, resolvePrintSettings } from "../services/printSettings";
import { PERSISTED_SETTINGS_KEY } from "../../common/persisted-settings";
import { CLIENT_VIEW_LIST_ROW_FONT_SIZE_DEFAULT, normalizeClientViewListRowFontSize } from "../shared/listRowFontSize";
import { CLIENT_VIEW_PITCH_PICKER_DEFAULT, normalizeClientViewPitchPicker } from "../shared/pitchPickerSetting";
import { OPTIONS_GRIP_TAP_DEFAULT, normalizeOptionsGripTap } from "../shared/optionsGripTap";
import { LEGACY_STRIP_COVERS_SONG_KEY, OPTIONS_STRIP_PLACEMENT_DEFAULT, normalizeOptionsStripPlacement } from "../shared/optionsStripPlacement";
import {
  normalizeOptionsGripActiveOpacity,
  normalizeOptionsGripOpacity,
  normalizeOptionsPanelOpacity,
  OPTIONS_GRIP_ACTIVE_OPACITY_DEFAULT,
  OPTIONS_GRIP_OPACITY_DEFAULT,
  OPTIONS_PANEL_OPACITY_DEFAULT,
} from "../shared/optionsPanelOpacity";
import {
  SETTINGS_PROFILE_CONTENT_APPLIED_EVENT,
  SETTINGS_PROFILE_SWITCHED_EVENT,
  type SettingsProfileContentAppliedDetail,
} from "../services/settingsProfiles";
import { normalizePerformancePreferences } from "../shared/performanceSettings";
import { PPD_DEFAULT_WATCH_TIMEOUT_SECONDS, normalizePpdWatchTimeoutSeconds } from "../../common/ppd-control";
import { defaultHardwareInputSettings } from "../../common/hardware-input";
import { hardwareInputForLoadedSettings } from "../hardware-input/hardwareInputSettings";
import { createDefaultScoreDefaults, normalizeScoreDefaults } from "../../common/score-settings";
import { DEFAULT_INSTRUCTIONS_COLOUR_RAIL_SIDE, normalizeInstructionsColourRailSide } from "../../common/instructions-colour-rail-side";
import { DEFAULT_TEXT_COLOUR_CONTRAST, normalizeTextColourContrast } from "../../common/text-colour-contrast";
import { normalizeChordTransitionSettings } from "../../common/chord-transition-settings";
import { DEFAULT_SONG_LANGUAGE, DEFAULT_SONG_LANGUAGE_FILTER, normalizeSongLanguage, normalizeSongLanguageFilter } from "../../common/song-language";
import { DEFAULT_MESSAGE_HISTORY_LIMIT } from "../shared/message/messageHistory";

const storeApi = {
  loadSettings: async (): Promise<Settings> => {
    const settings = localStorage.getItem("pp-settings");
    return settings ? JSON.parse(settings) : Promise.reject("No settings found");
  },
  saveSettings: async (settings: Settings): Promise<void> => {
    // Preserve theme and language settings that are managed by other contexts
    const existingSettings = localStorage.getItem("pp-settings");
    const mergedSettings = { ...settings };
    if (existingSettings) {
      try {
        const parsed = JSON.parse(existingSettings);
        if (parsed.theme !== undefined) {
          mergedSettings.theme = parsed.theme;
        }
        if (parsed.language !== undefined) {
          mergedSettings.language = parsed.language;
        }
      } catch {
        // Ignore parse errors
      }
    }
    localStorage.setItem("pp-settings", JSON.stringify(mergedSettings));
  },
};

interface SettingsContextType {
  settings: Settings | null;
  initialSettings: Settings | null;
  updateSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  updateSettingWithAutoSave: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  resetSettingsToDefaults: () => void;
  /** Replaces the whole draft (the settings dialog editing another settings profile). */
  replaceSettings: (next: Settings) => void;
  /** A fresh copy of the default settings. */
  getDefaultSettings: () => Settings;
  /** Saves the draft, or `override` (which then becomes the draft). */
  saveSettings: (override?: Settings) => Promise<void>;
  revertSettings: () => Promise<void>;
  syncToBackend: () => void;
}

const SettingsContext = hotStableContext<SettingsContextType | undefined>(import.meta.hot, "settingsContext", undefined);

export const SettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useLocalization();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [initialSettings, setInitialSettings] = useState<Settings | null>(null);
  const initializedRef = useRef(false);

  const createDefaultSettings = useCallback((): Settings => {
    return {
      scoreDefaults: createDefaultScoreDefaults(),
      displayBorderRect: { left: 0, top: 0, width: 0, height: 0 },
      // Display/Preview settings (matching C# Settings.settings defaults)
      displayFontName: "Times New Roman",
      displayFontSize: 16,
      displayFontAlign: "center",
      displayFontBold: false,
      displayFontItalic: false,
      displayFontUnderline: false,
      displayTextShadowEnabled: true,
      displayTextShadowOffset: 2,
      displayTextShadowBlur: 4,
      displayTextShadowColor: "#000000",
      displayTextShadowOpacity: 0.8,
      backgroundColor: "#000000", // Black
      textColor: "#ffffff", // White
      textBorderColor: "#000000", // Empty in C# = black
      textBorderWidth: 0,
      message: "",

      useNonSplittingWords: true, // C# default: True
      realSectionPreview: false,
      previewFontInSections: false,
      nonSplittingWordList: ["Isten", "Jézus", "Krisztus", "Úr", "Ur", "Fiú", "Bárány"], // C# defaults
      hideChordsInReadonlyEditor: false,
      metaLayoutInReadonlyEditor: "STACKED",
      musicBesideTitleInReadonlyEditor: false,
      hideMetaLabelsInReadonlyEditor: false,
      sectionHighlightInEditor: false,
      sectionSelByEditorLineSel: false,
      sectionSelByEditorDblclk: false,
      keepAwake: false,
      fullscreen: false,
      avoidDisplayCutout: false,
      disableHardwareAccelerationOnStartup: false,
      suggestTutorialAtStartup: true,
      showTooltips: true,
      pictureFolder: "",
      selectedBackgroundImageId: null,
      backgroundImageFit: "touchInner",
      importImageUseCompression: false,
      importImageUseResize: false,
      importImageResolutionWidth: 1920,
      importImageResolutionHeight: 1080,
      importImageResolutionPreset: "1920x1080",
      importImageFit: "touchInner",
      importImageJpegQuality: 85,
      baseFontSize: 16, // Base font size for UI scaling
      webServerPath: "/",
      webServerPort: 19740,
      webServerDomainName: "",
      webServerAcceptLanClientsOnly: true,
      iWebEnabled: true,
      ppdSessionEnabled: true,
      externalWebDisplayEnabled: false,
      registerLocalServer: true, // C# default: True
      longPollTimeout: 120, // C# default: 120, not 30
      netDisplayResolution: "1920x1080",
      netDisplayTransitionType: "linear",
      netDisplayUseJpegCompression: true,
      netDisplayJpegQuality: 70,
      netDisplayImageScale: 1,
      netDisplayTransient: 0,
      useTextSimilarities: true, // C# default: True

      // Search settings
      searchMaxResults: 0, // 0 = unlimited results
      traditionalSearchCaseSensitive: false,
      traditionalSearchWholeWords: false,

      // Search method and Typesense settings
      searchMethod: "traditional",
      typesenseUrl: "http://127.0.0.1:8108",
      typesenseApiKey: "",

      useFontAwesomeIcons: false,
      fontSizeMode: "auto-resolution-dpi", // Default to auto-resolution-dpi for better scaling on high-DPI displays
      automaticViewSwitch: "none",
      clientViewAutoScanSessions: "both",
      clientViewChordTransitions: normalizeChordTransitionSettings(),
      clientViewUseSongColours: false,
      clientViewSessionsFoundPopup: "local",
      clientViewKeepOptionsOpenInLandscape: true,
      clientViewCloseOptionsOnPortrait: true,
      clientViewAlwaysShowPlaylistActions: false,
      clientViewSongViewPerMode: false,
      clientViewSongViewPerOrientation: false,
      clientViewZoomFontSizePerOrientation: false,
      clientViewOptionsGripTap: OPTIONS_GRIP_TAP_DEFAULT,
      clientViewOptionsStripPlacement: OPTIONS_STRIP_PLACEMENT_DEFAULT,
      clientViewOptionsBarOpacity: OPTIONS_PANEL_OPACITY_DEFAULT,
      clientViewOptionsPanelOpacity: OPTIONS_PANEL_OPACITY_DEFAULT,
      clientViewOptionsGripOpacity: OPTIONS_GRIP_OPACITY_DEFAULT,
      clientViewOptionsGripActiveOpacity: OPTIONS_GRIP_ACTIVE_OPACITY_DEFAULT,
      clientViewPitchPicker: CLIENT_VIEW_PITCH_PICKER_DEFAULT,
      clientViewListRowFontSize: CLIENT_VIEW_LIST_ROW_FONT_SIZE_DEFAULT,
      ppdWatchTimeoutSeconds: PPD_DEFAULT_WATCH_TIMEOUT_SECONDS,
      clientViewActiveInputProfileId: "factory",
      clientViewInputProfiles: [],
      hardwareInput: defaultHardwareInputSettings(),
      fullViewPlaylistShowButtons: true,
      fullViewPlaylistShowKey: false,
      playlistShowUnreachableVersionMarks: false,
      fullViewChordProPageTurnMode: "auto",
      clientViewPageTurnMode: "auto",
      clientViewLivePitchPreviewMode: "auto",
      uiAnimationMode: "auto",
      animateRowDrag: true,
      playlistProjectionCheckMode: "auto",
      projectionRenderQualityMode: "auto",
      projectedImageCacheMode: "auto",
      allClientsCanUseLeaderMode: true, // C# default: True
      leaderModeClients: [],
      allClientsProfileRights: [],
      profileClientRights: [],
      syncSettingsProfilesWithHost: true,
      showDisconnectedGuestProfiles: false,
      settingsProfilesShareSource: "both",
      printSettings: DEFAULT_PRINT_SETTINGS,
      minWebRenderSize: { width: 768, height: 576 }, // C# default: 768, 576
      useSectionColoring: true,
      verseSectionColor: "#b4feb6", // RGB(180, 254, 182)
      chorusSectionColor: "#fcafaf", // RGB(252, 175, 175)
      bridgeSectionColor: "#ffffbc", // RGB(255, 255, 188)
      checkSectionsProjectable: true,
      contentBasedSections: true, // C# default: true
      projectInstructions: false, // Default to false (don't use instructions by default)
      projectionUseSongColours: true,
      remoteHighlightControlEnabled: true,
      remoteHighlightActivityTimeoutSeconds: 120,
      displayFaultThreshold: 10, // C# default: 10 pixels tolerance
      displayAllowFontSizeReduction: true,
      displayCroppedTextBgColor: "#de9191", // RGB(222, 145, 145)
      displayShrinkedTextBgColor: "#fffa9e", // RGB(255, 250, 158)
      displayMinimumFontSize: 0, // C# default: 0, not 12
      displayMinimumFontSizePercent: 50, // C# default: 70, but 50 for better testing
      displayPlaylistUpdateInterval: 100,
      displayShowFontSizeReduction: "BOTH",
      selectedLeader: undefined,
      editorChordSystem: "G",
      instructionsColourRailSide: DEFAULT_INSTRUCTIONS_COLOUR_RAIL_SIDE,
      instructionsPictureEditing: false,
      textColourContrast: DEFAULT_TEXT_COLOUR_CONTRAST,
      textBandOpacity: 0,
      keepMessagePicture: false,
      keepSectionPicture: false,
      messageHistoryLimit: DEFAULT_MESSAGE_HISTORY_LIMIT,
      displayMonitorId: "",
      previewPanelCollapseMode: "expanded",
      syncDeclineTimeoutMinutes: 15,
      serverPeekIntervalMinutes: 60,
      showHeldSongs: false,
      showCloudNetworkErrorToasts: true,
      logLevel: 3, // Error level by default (0=Debug, 1=Info, 2=Warn, 3=Error, 4=None)
      logAutoExpandParams: true, // Auto-expand object params when expanding a log entry
      theme: "auto", // Auto-detect from system
      language: "auto", // Auto-detect from system
      defaultSongLanguage: DEFAULT_SONG_LANGUAGE,
      songLanguageFilter: DEFAULT_SONG_LANGUAGE_FILTER,
      leaderProfileUpdateMode: "allSources", // Allow profile updates from all sources by default
      preferenceFilter: "all" as const, // Show all songs (excluding ignored) by default
      songListShowMarked: true,
      songListShowSongs: true,
      songListShowTextOnly: true,
      songListShowScoreOnly: true,
      songListOrder: "cost" as const,
      // QR Code settings
      qrCodeInPreview: false, // Show QR code in preview by default
      qrCodeX: 85, // QR code X position (% of image width)
      qrCodeY: 82, // QR code Y position (% of image height)
      qrCodeSizePercent: 15, // QR code size (% of image height)
      warningFlashInPreview: true,
      showTextInPreview: true,
      showImageInPreview: true,
      updateChannel: "stable",
      mcpEnabled: false,
      mcpPort: MCP_DEFAULT_PORT,
      mcpAllowChanges: false,
      mcpAllowLiveControl: false,
      mcpConfirmChanges: true,
      ppConvUrl: "",
      ppConvToken: "",
      ppConvAutoStart: false,
      chordProStyles: createDefaultChordProStylesSettings((key) => t(key as never)),
      stylesToClients: false,
    };
  }, [t]);

  const loadFromStorage = useCallback(() => {
    const defaultSettings = createDefaultSettings();

    storeApi
      .loadSettings()
      .then((loadedSettings) => {
        // Merge defaults with loaded settings so new settings get their default values
        const loaded = loadedSettings as Partial<Settings>;
        const merged = { ...defaultSettings, ...loaded };
        // The default was misspelt up to 2.0.115
        if (merged.displayFontName === "Time New Roman") merged.displayFontName = "Times New Roman";
        merged.editorChordSystem = loaded.editorChordSystem === "S" ? "S" : "G";
        merged.instructionsColourRailSide = normalizeInstructionsColourRailSide(loaded.instructionsColourRailSide);
        merged.textColourContrast = normalizeTextColourContrast(loaded.textColourContrast);
        merged.defaultSongLanguage = normalizeSongLanguage(loaded.defaultSongLanguage);
        merged.songLanguageFilter = normalizeSongLanguageFilter(loaded.songLanguageFilter);
        merged.scoreDefaults = normalizeScoreDefaults(loaded.scoreDefaults);
        // The six former printing* settings carry over once; the next save drops them.
        merged.printSettings = resolvePrintSettings(loaded as Record<string, unknown>);
        for (const key of LEGACY_PRINTING_KEYS) delete (merged as Record<string, unknown>)[key];
        merged.clientViewChordTransitions = normalizeChordTransitionSettings(loaded.clientViewChordTransitions);
        merged.clientViewListRowFontSize = normalizeClientViewListRowFontSize(loaded.clientViewListRowFontSize);
        merged.clientViewPitchPicker = normalizeClientViewPitchPicker(loaded.clientViewPitchPicker);
        merged.clientViewOptionsGripTap = normalizeOptionsGripTap(loaded.clientViewOptionsGripTap);
        // The boolean it replaced carries over once; the next save drops it.
        const legacyCoversSong = (loaded as Record<string, unknown>)[LEGACY_STRIP_COVERS_SONG_KEY];
        merged.clientViewOptionsStripPlacement = normalizeOptionsStripPlacement(loaded.clientViewOptionsStripPlacement, legacyCoversSong);
        delete (merged as Record<string, unknown>)[LEGACY_STRIP_COVERS_SONG_KEY];
        merged.clientViewOptionsBarOpacity = normalizeOptionsPanelOpacity(loaded.clientViewOptionsBarOpacity);
        merged.clientViewOptionsPanelOpacity = normalizeOptionsPanelOpacity(loaded.clientViewOptionsPanelOpacity);
        merged.clientViewOptionsGripOpacity = normalizeOptionsGripOpacity(loaded.clientViewOptionsGripOpacity);
        merged.clientViewOptionsGripActiveOpacity = normalizeOptionsGripActiveOpacity(loaded.clientViewOptionsGripActiveOpacity);
        merged.ppdWatchTimeoutSeconds = normalizePpdWatchTimeoutSeconds(loaded.ppdWatchTimeoutSeconds);
        merged.chordProStyles = normalizeChordProStyles(loaded.chordProStyles, (key) => t(key as never));
        // Hardware profiles migrate from the RAW object: the default value merged in
        // above must never hide saved legacy profiles.
        merged.hardwareInput = hardwareInputForLoadedSettings(loaded as Record<string, unknown>);
        if (merged.searchMethod !== "typesense") merged.searchMethod = "traditional";
        // Migrate old showPreferredOnly boolean to preferenceFilter string
        const raw = loadedSettings as unknown as Record<string, unknown>;
        if (!raw.preferenceFilter && raw.showPreferredOnly === true) {
          merged.preferenceFilter = "preferred-only";
        }
        if (!raw.playlistProjectionCheckMode && raw.displayPlaylistUpdateInterval === -1) {
          merged.playlistProjectionCheckMode = "off";
        }
        Object.assign(merged, normalizePerformancePreferences(merged));
        setSettings(merged);
        setInitialSettings(merged);
        // Push the persisted settings to the backend at startup — they otherwise only
        // reach main on Save. Critical for the webserver on/off toggle: the server boots
        // ENABLED by default, so a persisted "disabled" must be applied now to stop it.
        syncSettingsToBackend(merged);
      })
      .catch(() => {
        setSettings(defaultSettings);
        setInitialSettings(defaultSettings);
      });
  }, [createDefaultSettings, t]);

  useEffect(() => {
    if (initializedRef.current) {
      return;
    }
    initializedRef.current = true;
    loadFromStorage();
  }, [loadFromStorage]);

  // A settings profile switch rewrote pp-settings: reload everything (the
  // profile-level keys changed, the device-level ones stayed) and push it to the
  // backends like at startup.
  useEffect(() => {
    window.addEventListener(SETTINGS_PROFILE_SWITCHED_EVENT, loadFromStorage);
    return () => window.removeEventListener(SETTINGS_PROFILE_SWITCHED_EVENT, loadFromStorage);
  }, [loadFromStorage]);

  // Synchronization replaced some values of the active profile (another device
  // changed a shared profile): take over only those keys, in the live copy and in
  // the dialog's revert point, so an open settings dialog keeps its other edits.
  useEffect(() => {
    const onContentApplied = (event: Event) => {
      const keys = (event as CustomEvent<SettingsProfileContentAppliedDetail>).detail?.keys ?? [];
      if (keys.length === 0) return;
      const persisted = readPersistedSettings() as Record<string, unknown>;
      const defaults = createDefaultSettings() as unknown as Record<string, unknown>;
      const merge = (prev: Settings | null): Settings | null => {
        if (!prev) return prev;
        const next = { ...prev } as unknown as Record<string, unknown>;
        for (const key of keys) next[key] = persisted[key] !== undefined ? persisted[key] : defaults[key];
        return next as unknown as Settings;
      };
      setSettings(merge);
      setInitialSettings(merge);
      syncSettingsToBackend({ ...defaults, ...persisted } as unknown as Settings);
    };
    window.addEventListener(SETTINGS_PROFILE_CONTENT_APPLIED_EVENT, onContentApplied);
    return () => window.removeEventListener(SETTINGS_PROFILE_CONTENT_APPLIED_EVENT, onContentApplied);
  }, [createDefaultSettings]);

  // Stay in sync when the session feature toggles (and the leader pickers'
  // group-tree switch) are written from OUTSIDE this context — the client view's
  // saveSessionFeatureSetting (which has no SettingsContext when booted
  // standalone) and useLeaderTreeView write pp-settings directly. Re-read
  // only those keys so an in-progress SettingsForm draft of other fields is kept,
  // and so a later full-view save doesn't clobber a client-view toggle.
  useEffect(() => {
    let savedGuestVisibility = readPersistedSettings().showDisconnectedGuestProfiles === true;
    const onExternalChange = () => {
      const persisted = readPersistedSettings();
      const guestVisibility = persisted.showDisconnectedGuestProfiles === true;
      const guestVisibilityChanged = guestVisibility !== savedGuestVisibility;
      savedGuestVisibility = guestVisibility;
      const mergeToggles = (prev: Settings | null): Settings | null => {
        if (!prev) return prev;
        let changed = false;
        const nextSettings = { ...prev };
        for (const key of EXTERNALLY_WRITTEN_BOOLEAN_KEYS) {
          const value = persisted[key];
          if (typeof value === "boolean" && value !== prev[key]) {
            nextSettings[key] = value;
            changed = true;
          }
        }
        // Keep the Profiles page's pending checkbox value through unrelated storage writes.
        if (guestVisibilityChanged && guestVisibility !== prev.showDisconnectedGuestProfiles) {
          nextSettings.showDisconnectedGuestProfiles = guestVisibility;
          changed = true;
        }
        // The client view's chord transition dialog writes its minimized mode.
        const minimized = persisted.clientViewChordTransitions?.minimized;
        if (typeof minimized === "boolean" && minimized !== prev.clientViewChordTransitions.minimized) {
          nextSettings.clientViewChordTransitions = { ...prev.clientViewChordTransitions, minimized };
          changed = true;
        }
        // The client view's song list pinch / Ctrl+wheel writes its row font size.
        const rowFontSize = normalizeClientViewListRowFontSize(persisted.clientViewListRowFontSize);
        if (rowFontSize !== prev.clientViewListRowFontSize) {
          nextSettings.clientViewListRowFontSize = rowFontSize;
          changed = true;
        }
        // The print window (a window of its own) saves its print defaults.
        if (persisted.printSettings !== undefined) {
          const printSettings = resolvePrintSettings(persisted as Record<string, unknown>);
          if (JSON.stringify(printSettings) !== JSON.stringify(prev.printSettings)) {
            nextSettings.printSettings = printSettings;
            changed = true;
          }
        }
        return changed ? nextSettings : prev;
      };
      setSettings(mergeToggles);
      setInitialSettings(mergeToggles);
    };
    // Another window of the app (the print window) writes the same storage: only `storage` reports that.
    const onStorage = (event: StorageEvent) => {
      if (event.key === PERSISTED_SETTINGS_KEY) onExternalChange();
    };
    window.addEventListener("pp-settings-changed", onExternalChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("pp-settings-changed", onExternalChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Listen for theme and language changes from other contexts and update our settings
  useEffect(() => {
    const handleThemeChange = (event: CustomEvent) => {
      const { themeSetting } = event.detail;
      setSettings((prev) => (prev ? { ...prev, theme: themeSetting } : null));
    };

    const handleLanguageChange = (event: CustomEvent) => {
      const { languageSetting } = event.detail;
      setSettings((prev) => (prev ? { ...prev, language: languageSetting } : null));
    };

    window.addEventListener("pp-theme-changed", handleThemeChange as EventListener);
    window.addEventListener("pp-language-changed", handleLanguageChange as EventListener);

    return () => {
      window.removeEventListener("pp-theme-changed", handleThemeChange as EventListener);
      window.removeEventListener("pp-language-changed", handleLanguageChange as EventListener);
    };
  }, []);

  const saveSettings = async (override?: Settings) => {
    const toSave = override ?? settings;
    if (toSave) {
      await storeApi.saveSettings(toSave);
      if (override) setSettings(override);
      setInitialSettings(toSave);
      // Dispatch custom event to notify components
      window.dispatchEvent(new CustomEvent("pp-settings-changed"));
      // Sync to backend after saving
      syncSettingsToBackend(toSave);
    }
  };

  const replaceSettings = useCallback((next: Settings) => setSettings(next), []);

  const revertSettings = async () => {
    if (initialSettings) {
      const selectedLeader = settings?.selectedLeader;
      const nextSettings = {
        ...initialSettings,
        selectedLeader,
      };
      setSettings(nextSettings);
      // Also save the reverted settings to localStorage
      await storeApi.saveSettings(nextSettings);
    }
  };

  // The selected leader is the app's working state, not a setting (Cancel keeps it too).
  const resetSettingsToDefaults = useCallback(() => {
    setSettings((prev) => ({ ...createDefaultSettings(), selectedLeader: prev?.selectedLeader }));
  }, [createDefaultSettings]);

  // Sync current settings to the backend through the webserver bridge.
  const syncToBackend = () => {
    if (settings) syncSettingsToBackend(settings);
  };

  // Update setting without auto-save (for SettingsForm - save only on Save button click)
  const updateSetting = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => {
    setSettings((prev) => (prev ? { ...prev, [key]: value } : null));
  }, []);

  // Update setting with immediate auto-save (for Format panel and similar UI controls)
  const updateSettingWithAutoSave = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => {
    // React may run the updater again for the same change (rebasing it over other pending updates).
    // Saving again would announce the change again, which can cause the next run: an endless loop.
    let saved: string | undefined;
    setSettings((prev) => {
      if (!prev) return null;
      const newSettings = { ...prev, [key]: value };
      const content = JSON.stringify(newSettings);
      if (content === saved) return newSettings;
      saved = content;
      // Sync immediately so main process reacts to channel changes without waiting for disk persistence.
      syncSettingsToBackend(newSettings);
      // Auto-save settings immediately (matching C# behavior for format panel)
      storeApi
        .saveSettings(newSettings)
        .then(() => {
          // Keep cancel baseline aligned with the latest persisted settings.
          setInitialSettings(newSettings);
          // Dispatch custom event to notify components
          window.dispatchEvent(new CustomEvent("pp-settings-changed"));
        })
        .catch((error) => {
          console.error("General", `Failed to auto-save setting '${key}'`, error);
        });
      return newSettings;
    });
  }, []);

  return (
    <SettingsContext.Provider
      value={{
        settings,
        initialSettings,
        updateSetting,
        updateSettingWithAutoSave,
        resetSettingsToDefaults,
        replaceSettings,
        getDefaultSettings: createDefaultSettings,
        saveSettings,
        revertSettings,
        syncToBackend,
      }}
    >
      {children}
    </SettingsContext.Provider>
  );
};

export const useSettings = () => {
  const context = useContext(SettingsContext);
  if (context === undefined) {
    throw new Error("useSettings must be used within a SettingsProvider");
  }
  return context;
};
