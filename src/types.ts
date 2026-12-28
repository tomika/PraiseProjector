import type { ProfileClientRight, ProfileClientRightsEntry, SettingsProfilesShareSource } from "../common/settings-profiles-sync";
import type { ChordProStylesSettings } from "../common/chordpro-styles";
import type { ChordTransitionSettings } from "../common/chord-transition-settings";
import type { ClientViewInputProfile } from "../common/client-view-input";
import type { HardwareInputSettings } from "../common/hardware-input";
import type { ScoreDefaults } from "../common/score-settings";
import type { SongMetaLayout } from "../common/meta-layout-setting";
import type { MessageDivision, MessageDocument } from "../common/message-document";
import type { MessageReferenceMode } from "../common/message-reference";
import type { InstructionsColourRailSide } from "../common/instructions-colour-rail-side";
import type { PrintSettings } from "./services/printSettings";

/**
 * Startup session auto-scan preference for the client view. `off` disables the
 * startup scan; `web`/`local`/`both` choose which session sources are probed
 * (cloud/web, nearby PPD/LAN, or both) — mapped to an `ExternalSearchMode` by
 * `autoScanExternalMode` in the client-view `sessionFeatureSettings`.
 */
export type ClientViewAutoScanMode = "off" | "web" | "local" | "both";
export type PerformanceFeatureMode = "off" | "auto" | "on";
export type ProjectionRenderQualityMode = "performance" | "auto" | "quality";

export interface Settings {
  scoreDefaults: ScoreDefaults;
  displayBorderRect: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  // Display/Preview settings
  displayFontName: string;
  displayFontSize: number;
  displayFontAlign: "left" | "center" | "right";
  displayFontBold: boolean;
  displayFontItalic: boolean;
  displayFontUnderline: boolean;
  displayTextShadowEnabled: boolean;
  displayTextShadowOffset: number;
  displayTextShadowBlur: number;
  displayTextShadowColor: string;
  displayTextShadowOpacity: number;
  backgroundColor: string;
  textColor: string;
  textBorderColor: string;
  textBorderWidth: number;
  message: string;
  /** Formatting of `message`; counts only while its text is the same (`formattedMessage`). */
  messageDocument?: MessageDocument;
  /** Absent = "auto". */
  messageDivision?: MessageDivision;
  /** Absent = "whole". */
  messageReference?: MessageReferenceMode;

  useNonSplittingWords: boolean;
  realSectionPreview: boolean;
  previewFontInSections: boolean;
  nonSplittingWordList: string[];
  hideChordsInReadonlyEditor: boolean;
  /** How the read-only full-view editor and the print window arrange the metadata under the title. */
  metaLayoutInReadonlyEditor: SongMetaLayout;
  /** There: the key/time/tempo/capo block in the title's row when it fits. */
  musicBesideTitleInReadonlyEditor: boolean;
  /** There: the descriptive metadata without "Composer:" style labels. */
  hideMetaLabelsInReadonlyEditor: boolean;
  sectionHighlightInEditor: boolean;
  sectionSelByEditorLineSel: boolean;
  sectionSelByEditorDblclk: boolean;
  keepAwake: boolean;
  fullscreen: boolean;
  /** Android: leave the strip beside the camera cutout empty (`hostDevice.setAvoidDisplayCutout`). */
  avoidDisplayCutout: boolean;
  disableHardwareAccelerationOnStartup: boolean;
  suggestTutorialAtStartup: boolean;
  showTooltips: boolean;
  pictureFolder: string;
  selectedBackgroundImageId: string | null;
  backgroundImageFit: "touchInner" | "touchOuter" | "stretch" | "touchInnerMargins" | "touchOuterMargins" | "stretchMargins";
  importImageUseCompression: boolean;
  importImageUseResize: boolean;
  importImageResolutionWidth: number;
  importImageResolutionHeight: number;
  importImageResolutionPreset: string;
  importImageFit: "touchInner" | "touchOuter" | "stretch";
  importImageJpegQuality: number;
  // Search settings
  useTextSimilarities: boolean;

  // Search settings
  searchMaxResults: number; // Maximum number of results (0 = unlimited)
  traditionalSearchCaseSensitive: boolean;
  traditionalSearchWholeWords: boolean;

  // Search method: "traditional" = word-index + Damerau-Levenshtein, "typesense" = Typesense server
  searchMethod: "traditional" | "typesense";
  // Typesense settings
  typesenseUrl: string; // Typesense server URL (default "http://127.0.0.1:8108")
  typesenseApiKey: string; // Typesense search-only API key

  useFontAwesomeIcons: boolean;
  baseFontSize: number; // Base font size in pixels for UI scaling
  fontSizeMode: "manual" | "auto-resolution" | "auto-resolution-dpi";
  automaticViewSwitch: "none" | "portraitToClient" | "orientation";
  clientViewAutoScanSessions: ClientViewAutoScanMode;
  clientViewChordTransitions: ChordTransitionSettings;
  clientViewUseSongColours: boolean;
  clientViewSessionsFoundPopup: ClientViewAutoScanMode;
  /** Landscape (side-by-side) layout: the hardware open/close command only applies the
   *  selected song and leaves the options panel open. Off closes it as in portrait
   *  layout. Absent means on. */
  clientViewKeepOptionsOpenInLandscape: boolean;
  /** The view turning from the landscape (side-by-side) layout to portrait closes an
   *  open options panel, so the song fills the screen. Absent means on. */
  clientViewCloseOptionsOnPortrait: boolean;
  /** Show playlist actions in More even when the working playlist is hidden. Absent means off. */
  clientViewAlwaysShowPlaylistActions: boolean;
  /** The client view keeps a song view set per zoom sizing mode instead of one for
   *  every zoom mode (see common/song-view-sets.ts). Absent means off. */
  clientViewSongViewPerMode: boolean;
  /** The client view keeps its song view sets per screen orientation. Absent means off. */
  clientViewSongViewPerOrientation: boolean;
  /** The client view's manual zoom font size is kept per screen orientation. Absent means off. */
  clientViewZoomFontSizePerOrientation: boolean;
  /** What a tap on the rolled-up options grip opens: only the button rows, the whole
   *  panel in the landscape layout, or the whole panel always. Absent means the landscape one. */
  clientViewOptionsGripTap: "strip" | "full-landscape" | "full";
  /** Pull-down blind with only its button rows down: they cover the top of the song
   *  (`cover`), the song slides down under them as it is (`shift`, its bottom leaves the
   *  screen) or is laid out again below them (`reflow`). Absent means `cover`, unless the
   *  boolean it replaced (`clientViewOptionsStripCoversSong`) was off: `reflow`. */
  clientViewOptionsStripPlacement: "cover" | "shift" | "reflow";
  /** Background opacity (%) of the options panel's button rows where the panel covers the song. */
  clientViewOptionsBarOpacity: number;
  /** Background opacity (%) of the rest of the options panel where it covers the song. */
  clientViewOptionsPanelOpacity: number;
  /** Opacity (%) of the pull-down blind's grip while idle. */
  clientViewOptionsGripOpacity: number;
  /** Opacity (%) of the grip under the mouse or while dragged. */
  clientViewOptionsGripActiveOpacity: number;
  /** How the client view picks the Transpose and Capo values: the turning wheel or a
   *  plain drop-down list. Absent means the wheel. */
  clientViewPitchPicker: "wheel" | "list";
  /** Client view song list row font size in px (pinch / Ctrl+wheel on the list). */
  clientViewListRowFontSize: number;
  /** Leader pickers (full-view load dialog, client view) arrange the other
   *  leaders by their group tree instead of a flat list. Toggled in the pickers
   *  themselves; absent means off. */
  leaderTreeView?: boolean;
  /** Seconds without a PPD response before a followed local session is considered disconnected. */
  ppdWatchTimeoutSeconds: number;
  /** Legacy (pre-hardware-tab) active client input profile. Migration input only:
   *  once `hardwareInput` is stored, nothing reads or edits this field. */
  clientViewActiveInputProfileId: string;
  /** Legacy client input profiles; migration input only (see `hardwareInput`). */
  clientViewInputProfiles: ClientViewInputProfile[];
  /** Hardware control profiles of both views — the single owner of keyboard/MIDI
   *  bindings. Absent until a migration or a hardware settings save writes it.
   *  A value written by a newer build is kept untouched (see hardware-input-migration). */
  hardwareInput?: HardwareInputSettings;

  /** The full view's playlist shows its toolbar; hidden, Load and Save move to its context menu. Absent means on. */
  fullViewPlaylistShowButtons: boolean;
  /** The full view's playlist shows a key column (the entry's transposition applied, estimated keys dimmed). Absent means off. */
  fullViewPlaylistShowKey: boolean;
  /** Playlists (both views) mark a song whose list version this reader cannot see or nobody can
   *  (common/list-song-version-info.ts `isUnreachableListVersionMark`). Absent means off. */
  playlistShowUnreachableVersionMarks: boolean;

  // Renderer-local performance and animation preferences.
  fullViewChordProPageTurnMode: PerformanceFeatureMode;
  clientViewPageTurnMode: PerformanceFeatureMode;
  clientViewLivePitchPreviewMode: PerformanceFeatureMode;
  uiAnimationMode: PerformanceFeatureMode;
  /** A row dragged to its place in a list follows the pointer, and the others slide aside. */
  animateRowDrag: boolean;
  playlistProjectionCheckMode: PerformanceFeatureMode;
  projectionRenderQualityMode: ProjectionRenderQualityMode;
  projectedImageCacheMode: PerformanceFeatureMode;

  iWebEnabled: boolean;
  ppdSessionEnabled: boolean;
  webServerPort: number;
  webServerPath: string;
  webServerDomainName: string;
  webServerAcceptLanClientsOnly: boolean;
  externalWebDisplayEnabled: boolean;
  registerLocalServer: boolean;
  longPollTimeout: number;
  netDisplayResolution: string; // "640x480" | "854x480" | "1280x720" | "1920x1080" | "3840x2160"
  netDisplayTransitionType: string; // "linear" | "ease" | "ease-in" | "ease-out" | "ease-in-out"
  netDisplayUseJpegCompression: boolean;
  netDisplayJpegQuality: number;
  netDisplayImageScale: number;
  netDisplayTransient: number;

  useSectionColoring: boolean;
  verseSectionColor: string;
  chorusSectionColor: string;
  bridgeSectionColor: string;
  checkSectionsProjectable: boolean;
  contentBasedSections: boolean; // Use content-based section splitting
  projectInstructions: boolean; // Use instructions from playlist items for section generation
  projectionUseSongColours: boolean;
  remoteHighlightControlEnabled: boolean; // Allow authorized remote /highlight requests to change the projected section
  remoteHighlightActivityTimeoutSeconds: number; // Hide transient direct /highlight activity after this many seconds
  displayFaultThreshold: number; // Tolerance for text overflow in pixels
  displayCroppedTextBgColor: string;
  displayAllowFontSizeReduction: boolean;
  displayMinimumFontSize: number;
  displayMinimumFontSizePercent: number;
  displayShowFontSizeReduction: "NONE" | "SECTIONS" | "PLAYLIST" | "BOTH";
  displayShrinkedTextBgColor: string;
  displayPlaylistUpdateInterval: number;

  /** The print window's own settings (paper, sizing, columns, chords, song view); see services/printSettings. */
  printSettings: PrintSettings;

  allClientsCanUseLeaderMode: boolean;
  selectedLeader?: string;
  leaderModeClients: string[];
  /** Host: what every client may do with the shared settings profiles. */
  allClientsProfileRights: ProfileClientRight[];
  /** Host: extra settings profile rights per client (`Device name@identifier`, like the leader list). */
  profileClientRights: ProfileClientRightsEntry[];
  /** Client: mirror and update the settings profiles the followed host shares. */
  syncSettingsProfilesWithHost: boolean;
  /** Client: list the saved mirrors of hosts not followed now (the active profile always shows). Absent means off. */
  showDisconnectedGuestProfiles: boolean;
  /** Host: which shared profiles reach the clients: the device profiles, the signed-in account's or both. */
  settingsProfilesShareSource: SettingsProfilesShareSource;
  minWebRenderSize: { width: number; height: number };

  // Chord system for new songs (G = German/Hungarian, S = Standard/English)
  editorChordSystem: "G" | "S";
  /** The instructions editor's colour rail: none (default), or on the left or right edge of Preview. */
  instructionsColourRailSide: InstructionsColourRailSide;
  /** The instructions editor offers background pictures for the song and its sections. */
  instructionsPictureEditing: boolean;
  /** Contrast ratio (3–12) song and instruction text colours are moved to against their background, in every view. */
  textColourContrast: number;
  /** Projection: opacity (0–1) of the band behind the text over a background picture. */
  textBandOpacity: number;
  /** A background chosen while the message is projected belongs to the message and is kept with it in the history. */
  keepMessagePicture: boolean;
  /** A background chosen while a playlist song is projected is kept for its section in the item's instructions. */
  keepSectionPicture: boolean;
  /** How many messages the history of this device keeps beside the pinned ones. */
  messageHistoryLimit: number;

  // Projector/Display settings
  displayMonitorId: string; // ID of selected monitor for projection
  previewPanelCollapseMode: "expanded" | "tabsCollapsed" | "tabsAndPreviewCollapsed" | "previewCollapsed";

  // Last sync date for "old sync" warning when entering edit mode
  lastSyncDate?: string; // ISO date string, null if never synced

  // Cooldown after declining the old-sync prompt before asking again
  syncDeclineTimeoutMinutes: number;

  // Interval of automatic /peek calls (minutes)
  serverPeekIntervalMinutes: number;

  // Show the user's own changes held back on their way to the public list
  showHeldSongs: boolean;

  // Show toast notifications when cloud network calls fail
  showCloudNetworkErrorToasts: boolean;

  // Log level for console output (0=Debug, 1=Info, 2=Warn, 3=Error, 4=None)
  logLevel: number;

  // Auto-expand object parameters when expanding a log entry in the log viewer
  logAutoExpandParams: boolean;

  // Theme setting: 'light', 'dark', or 'auto' (follows system preference)
  theme: "light" | "dark" | "auto";

  // Language setting: 'en', 'hu', or 'auto' (follows system preference)
  language: "en" | "hu" | "auto";
  defaultSongLanguage: string;
  songLanguageFilter: string[] | null;

  // Leader profile update mode: controls when leader preferences are updated
  leaderProfileUpdateMode: "leaderPageOnly" | "uiChangesAlso" | "allSources";

  // Preference filter mode for the song list
  preferenceFilter: "all" | "preferred-only" | "show-ignored";
  // Content filters and ordering of the song list (its context menu)
  songListShowMarked: boolean;
  songListShowSongs: boolean; // Songs with chords
  songListShowTextOnly: boolean;
  songListShowScoreOnly: boolean;
  songListOrder: "alphabetical" | "recent" | "cost";

  // QR Code settings
  qrCodeInPreview: boolean;
  qrCodeX: number; // X position as percentage of image width (0–100), left edge of QR
  qrCodeY: number; // Y position as percentage of image height (0–100), top edge of QR
  qrCodeSizePercent: number; // Size as percentage of image height (5–50)
  warningFlashInPreview: boolean;
  showTextInPreview: boolean;
  showImageInPreview: boolean;

  // Built-in MCP server (Electron): lets an AI assistant of the user read the app and,
  // when allowed, change things. Off by default; see src/services/mcp.
  mcpEnabled: boolean;
  mcpPort: number;
  mcpAllowChanges: boolean;
  mcpAllowLiveControl: boolean;
  mcpConfirmChanges: boolean;

  // pp-conv conversion service (song sheet / sheet music pictures, PDFs, recordings → songs).
  // An empty address turns pp-conv import off; see src/services/ppConv.
  ppConvUrl: string;
  /** Only when the service runs with PPCONV_TOKEN. */
  ppConvToken: string;
  /** Desktop app: start the installed service without asking when it is needed, stop it at exit. */
  ppConvAutoStart?: boolean;

  // Update channel: "stable" uses latest.yml, "testing" uses the testing subfolder
  updateChannel: "stable" | "testing";

  // Customizable ChordPro editor styles for light and dark themes
  chordProStyles: ChordProStylesSettings;

  // If false, style revisions/settings are not advertised to clients.
  stylesToClients: boolean;
}
