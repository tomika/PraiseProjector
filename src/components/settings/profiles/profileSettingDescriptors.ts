import type { StringKey } from "../../../localization/LocalizationContext";
import { ELIGIBLE_PROFILE_KEYS, type SettingsProfileKey } from "../../../services/settingsProfileModel";
import { SONG_META_LAYOUT_CHOICES } from "../../../shared/metaLayoutSetting";
import { TEXT_COLOUR_CONTRAST_MAX, TEXT_COLOUR_CONTRAST_MIN, TEXT_COLOUR_CONTRAST_STEP } from "../../../../common/text-colour-contrast";
import { OPTIONS_GRIP_OPACITY_MIN, OPTIONS_PANEL_OPACITY_MAX, OPTIONS_PANEL_OPACITY_MIN } from "../../../shared/optionsPanelOpacity";

/**
 * How the Profiles settings page shows and edits each profile-eligible setting.
 * Complex values (style sets, bindings, filters) are not edited in the table: the
 * page opens the profile in the other settings tabs for them.
 */

export type ProfileSettingGroup = "ui" | "editor" | "songs" | "printing" | "control" | "client-view" | "projection";

/** A label is a string key, or several joined with ": ". An option may carry raw text (a language's own name). */
export type ProfileSettingLabel = StringKey | readonly StringKey[];
export interface ProfileSettingOption {
  value: string | number | boolean;
  label?: ProfileSettingLabel;
  text?: string;
}

export type ProfileSettingKind =
  | { kind: "boolean" }
  | { kind: "select"; options: readonly ProfileSettingOption[] }
  | { kind: "number"; min: number; max: number; step?: number }
  | { kind: "color" }
  | { kind: "text" }
  | { kind: "complex" };

export type ProfileSettingDescriptor = { key: SettingsProfileKey; group: ProfileSettingGroup; label: ProfileSettingLabel } & ProfileSettingKind;

export const PROFILE_SETTING_GROUP_LABELS: Record<ProfileSettingGroup, StringKey> = {
  ui: "ProfileSettingGroupUi",
  editor: "ProfileSettingGroupEditor",
  songs: "ProfileSettingGroupSongs",
  printing: "ProfileSettingGroupPrinting",
  control: "SettingsPageHardwareControl",
  "client-view": "SettingsPageClientView",
  projection: "ProfileSettingGroupProjection",
};

const bool = (key: SettingsProfileKey, group: ProfileSettingGroup, label: ProfileSettingLabel): ProfileSettingDescriptor => ({
  key,
  group,
  label,
  kind: "boolean",
});
const complex = (key: SettingsProfileKey, group: ProfileSettingGroup, label: ProfileSettingLabel): ProfileSettingDescriptor => ({
  key,
  group,
  label,
  kind: "complex",
});
const color = (key: SettingsProfileKey, group: ProfileSettingGroup, label: ProfileSettingLabel): ProfileSettingDescriptor => ({
  key,
  group,
  label,
  kind: "color",
});

export const PROFILE_SETTING_DESCRIPTORS: readonly ProfileSettingDescriptor[] = [
  // UI
  {
    key: "theme",
    group: "ui",
    label: "Theme",
    kind: "select",
    options: [
      { value: "auto", label: "ThemeAuto" },
      { value: "light", label: "ThemeLight" },
      { value: "dark", label: "ThemeDark" },
    ],
  },
  {
    key: "language",
    group: "ui",
    label: "Language",
    kind: "select",
    options: [
      { value: "auto", label: "LanguageAuto" },
      { value: "en", text: "English" },
      { value: "hu", text: "Magyar" },
    ],
  },
  {
    key: "fontSizeMode",
    group: "ui",
    label: "SettingsUIFontSizeMode",
    kind: "select",
    options: [
      { value: "manual", label: "SettingsUIFontSizeModeManual" },
      { value: "auto-resolution", label: "SettingsUIFontSizeModeAutoResolution" },
      { value: "auto-resolution-dpi", label: "SettingsUIFontSizeModeAutoResolutionDpi" },
    ],
  },
  {
    key: "baseFontSize",
    group: "ui",
    label: "SettingsUIFontSize",
    kind: "select",
    options: [
      { value: 10, label: "SettingsFontSizeExtraSmall" },
      { value: 12, label: "SettingsFontSizeSmall" },
      { value: 14, label: "SettingsFontSizeMedium" },
      { value: 16, label: "SettingsFontSizeNormal" },
      { value: 18, label: "SettingsFontSizeLarge" },
      { value: 20, label: "SettingsFontSizeExtraLarge" },
      { value: 22, label: "SettingsFontSizeXXLarge" },
    ],
  },
  bool("useFontAwesomeIcons", "ui", "SettingsUseFontAwesomeIcons"),
  bool("showTooltips", "ui", "SettingsShowTooltips"),
  bool("suggestTutorialAtStartup", "ui", "TutorialStartupSuggestCheckbox"),
  bool("showCloudNetworkErrorToasts", "ui", "SettingsShowCloudNetworkErrorToasts"),
  {
    key: "automaticViewSwitch",
    group: "ui",
    label: "SettingsAutomaticViewSwitch",
    kind: "select",
    options: [
      { value: "none", label: "SettingsAutomaticViewSwitchNone" },
      { value: "portraitToClient", label: "SettingsAutomaticViewSwitchPortraitToClient" },
      { value: "orientation", label: "SettingsAutomaticViewSwitchOrientation" },
    ],
  },
  {
    key: "previewPanelCollapseMode",
    group: "ui",
    label: "ProfileSettingPreviewPanelCollapseMode",
    kind: "select",
    options: [
      { value: "expanded", label: "ProfileSettingPanelExpanded" },
      { value: "tabsCollapsed", label: "ProfileSettingPanelTabsCollapsed" },
      { value: "tabsAndPreviewCollapsed", label: "ProfileSettingPanelTabsAndPreviewCollapsed" },
      { value: "previewCollapsed", label: "ProfileSettingPanelPreviewCollapsed" },
    ],
  },
  // Editor
  {
    key: "editorChordSystem",
    group: "editor",
    label: "SettingsEditorChordSystem",
    kind: "select",
    options: [
      { value: "G", label: "SettingsChordSystemGerman" },
      { value: "S", label: "SettingsChordSystemStandard" },
    ],
  },
  {
    key: "instructionsColourRailSide",
    group: "editor",
    label: "SettingsInstructionsColourRailSide",
    kind: "select",
    options: [
      { value: "none", label: "SettingsInstructionsColourRailNone" },
      { value: "left", label: "SettingsInstructionsColourRailLeft" },
      { value: "right", label: "SettingsInstructionsColourRailRight" },
    ],
  },
  bool("instructionsPictureEditing", "editor", "SettingsInstructionsPictureEditing"),
  bool("hideChordsInReadonlyEditor", "editor", "SettingsHideChordsInEditor"),
  {
    key: "metaLayoutInReadonlyEditor",
    group: "editor",
    label: "SettingsReadonlyMetaLayout",
    kind: "select",
    options: SONG_META_LAYOUT_CHOICES.map((choice) => ({ value: choice.value, label: choice.label })),
  },
  bool("musicBesideTitleInReadonlyEditor", "editor", ["SettingsReadonlyMetaLayout", "MetaMusicBesideTitle"]),
  bool("hideMetaLabelsInReadonlyEditor", "editor", ["SettingsReadonlyMetaLayout", "MetaHideLabels"]),
  bool("sectionHighlightInEditor", "editor", "HighlightCurrentSection"),
  bool("sectionSelByEditorLineSel", "editor", "ProfileSettingSectionSelByClick"),
  bool("sectionSelByEditorDblclk", "editor", "ProfileSettingSectionSelByDoubleClick"),
  bool("realSectionPreview", "editor", "UseRealSlidePreview"),
  bool("previewFontInSections", "editor", "UsePreviewFormat"),
  bool("useSectionColoring", "editor", "UseSectionColoring"),
  color("verseSectionColor", "editor", ["SectionColors", "Verse"]),
  color("chorusSectionColor", "editor", ["SectionColors", "Chorus"]),
  color("bridgeSectionColor", "editor", ["SectionColors", "Bridge"]),
  complex("chordProStyles", "editor", "SettingsPageChordProStyles"),
  complex("scoreDefaults", "editor", "SettingsPageScore"),
  // Songs and search
  { key: "defaultSongLanguage", group: "songs", label: "DefaultSongLanguage", kind: "text" },
  complex("songLanguageFilter", "songs", "SongLanguageFilter"),
  {
    key: "preferenceFilter",
    group: "songs",
    label: "ProfileSettingPreferenceFilter",
    kind: "select",
    options: [
      { value: "all", label: "ProfileSettingPreferenceAll" },
      { value: "preferred-only", label: "ProfileSettingPreferencePreferredOnly" },
      { value: "show-ignored", label: "ProfileSettingPreferenceShowIgnored" },
    ],
  },
  bool("songListShowMarked", "songs", ["SongListFilterMenu", "SongListShowMarkedItems"]),
  bool("songListShowSongs", "songs", ["SongListFilterMenu", "SongListShowSongItems"]),
  bool("songListShowTextOnly", "songs", ["SongListFilterMenu", "SongListShowTextOnlyItems"]),
  bool("songListShowScoreOnly", "songs", ["SongListFilterMenu", "SongListShowScoreOnlyItems"]),
  {
    key: "songListOrder",
    group: "songs",
    label: "SongListOrdering",
    kind: "select",
    options: [
      { value: "alphabetical", label: "SongListOrderAlphabetical" },
      { value: "recent", label: "SongListOrderMoreRecent" },
      { value: "cost", label: "SongListOrderMatchingValue" },
    ],
  },
  bool("showHeldSongs", "songs", "SettingsShowHeldSongs"),
  bool("leaderTreeView", "songs", "LeaderTreeView"),
  bool("fullViewPlaylistShowButtons", "songs", "PlaylistShowButtons"),
  bool("fullViewPlaylistShowKey", "songs", "PlaylistShowKey"),
  bool("playlistShowUnreachableVersionMarks", "songs", "SettingsPlaylistShowUnreachableVersionMarks"),
  { key: "searchMaxResults", group: "songs", label: "MaximumResults", kind: "number", min: 0, max: 100000 },
  bool("traditionalSearchCaseSensitive", "songs", "CaseSensitiveSearch"),
  bool("traditionalSearchWholeWords", "songs", "MatchWholeWordsOnly"),
  // Printing
  complex("printSettings", "printing", "ProfileSettingPrintSettings"),
  // Hardware control
  complex("hardwareInput", "control", "ProfileSettingHardwareBindings"),
  // Client view
  complex("clientViewChordTransitions", "client-view", "ProfileSettingChordTransitions"),
  bool("clientViewUseSongColours", "client-view", "UseSongTextColours"),
  bool("clientViewKeepOptionsOpenInLandscape", "client-view", "SettingsClientViewKeepOptionsOpenInLandscape"),
  bool("clientViewCloseOptionsOnPortrait", "client-view", "SettingsClientViewCloseOptionsOnPortrait"),
  bool("clientViewAlwaysShowPlaylistActions", "client-view", "SettingsClientViewAlwaysShowPlaylistActions"),
  bool("clientViewSongViewPerMode", "client-view", "SettingsClientViewSongViewPerMode"),
  bool("clientViewSongViewPerOrientation", "client-view", "SettingsClientViewSongViewPerOrientation"),
  bool("clientViewZoomFontSizePerOrientation", "client-view", "SettingsClientViewZoomFontSizePerOrientation"),
  {
    key: "clientViewOptionsGripTap",
    group: "client-view",
    label: "SettingsClientViewOptionsGripTap",
    kind: "select",
    options: [
      { value: "strip", label: "SettingsClientViewOptionsGripTapStrip" },
      { value: "full-landscape", label: "SettingsClientViewOptionsGripTapFullLandscape" },
      { value: "full", label: "SettingsClientViewOptionsGripTapFull" },
    ],
  },
  {
    key: "clientViewOptionsStripPlacement",
    group: "client-view",
    label: "SettingsClientViewOptionsStripPlacement",
    kind: "select",
    options: [
      { value: "cover", label: "SettingsClientViewOptionsStripPlacementCover" },
      { value: "shift", label: "SettingsClientViewOptionsStripPlacementShift" },
      { value: "reflow", label: "SettingsClientViewOptionsStripPlacementReflow" },
    ],
  },
  {
    key: "clientViewOptionsBarOpacity",
    group: "client-view",
    label: "SettingsClientViewOptionsBarOpacity",
    kind: "number",
    min: OPTIONS_PANEL_OPACITY_MIN,
    max: OPTIONS_PANEL_OPACITY_MAX,
  },
  {
    key: "clientViewOptionsPanelOpacity",
    group: "client-view",
    label: "SettingsClientViewOptionsPanelOpacity",
    kind: "number",
    min: OPTIONS_PANEL_OPACITY_MIN,
    max: OPTIONS_PANEL_OPACITY_MAX,
  },
  {
    key: "clientViewOptionsGripOpacity",
    group: "client-view",
    label: "SettingsClientViewOptionsGripOpacity",
    kind: "number",
    min: OPTIONS_GRIP_OPACITY_MIN,
    max: OPTIONS_PANEL_OPACITY_MAX,
  },
  {
    key: "clientViewOptionsGripActiveOpacity",
    group: "client-view",
    label: "SettingsClientViewOptionsGripActiveOpacity",
    kind: "number",
    min: OPTIONS_GRIP_OPACITY_MIN,
    max: OPTIONS_PANEL_OPACITY_MAX,
  },
  {
    key: "clientViewPitchPicker",
    group: "client-view",
    label: "SettingsClientViewPitchPicker",
    kind: "select",
    options: [
      { value: "wheel", label: "SettingsClientViewPitchPickerWheel" },
      { value: "list", label: "SettingsClientViewPitchPickerList" },
    ],
  },
  { key: "clientViewListRowFontSize", group: "client-view", label: "ProfileSettingListRowFontSize", kind: "number", min: 12, max: 30 },
  // Projection look (device level unless moved)
  { key: "displayFontName", group: "projection", label: "Font", kind: "text" },
  { key: "displayFontSize", group: "projection", label: "FontSize", kind: "number", min: 4, max: 400 },
  {
    key: "displayFontAlign",
    group: "projection",
    label: "ProfileSettingFontAlign",
    kind: "select",
    options: [
      { value: "left", label: "ProfileSettingAlignLeft" },
      { value: "center", label: "ProfileSettingAlignCenter" },
      { value: "right", label: "ProfileSettingAlignRight" },
    ],
  },
  bool("displayFontBold", "projection", "Bold"),
  bool("displayFontItalic", "projection", "Italic"),
  bool("displayFontUnderline", "projection", "Underline"),
  color("textColor", "projection", "ProfileSettingTextColor"),
  color("backgroundColor", "projection", "ProfileSettingBackgroundColor"),
  color("textBorderColor", "projection", "ProfileSettingTextBorderColor"),
  { key: "textBorderWidth", group: "projection", label: "ProfileSettingTextBorderWidth", kind: "number", min: 0, max: 50 },
  bool("displayTextShadowEnabled", "projection", "SettingsTextShadowEnabled"),
  {
    key: "textColourContrast",
    group: "projection",
    label: "SettingsTextColourContrast",
    kind: "number",
    min: TEXT_COLOUR_CONTRAST_MIN,
    max: TEXT_COLOUR_CONTRAST_MAX,
    step: TEXT_COLOUR_CONTRAST_STEP,
  },
  bool("projectionUseSongColours", "projection", "UseSongTextColours"),
  bool("keepMessagePicture", "projection", "SettingsKeepMessagePicture"),
  bool("keepSectionPicture", "projection", "SettingsKeepSectionPicture"),
  { key: "textBandOpacity", group: "projection", label: "SettingsTextBandOpacity", kind: "number", min: 0, max: 1, step: 0.05 },
  { key: "displayTextShadowOffset", group: "projection", label: "SettingsTextShadowOffset", kind: "number", min: 0, max: 50 },
  { key: "displayTextShadowBlur", group: "projection", label: "SettingsTextShadowBlur", kind: "number", min: 0, max: 50 },
  color("displayTextShadowColor", "projection", "SettingsTextShadowColor"),
  { key: "displayTextShadowOpacity", group: "projection", label: "SettingsTextShadowOpacity", kind: "number", min: 0, max: 1, step: 0.05 },
  complex("selectedBackgroundImageId", "projection", "ProfileSettingBackgroundImage"),
  {
    key: "backgroundImageFit",
    group: "projection",
    label: "BackgroundImageFit",
    kind: "select",
    options: [
      { value: "touchInner", label: "BackgroundImageFitTouchInner" },
      { value: "touchOuter", label: "BackgroundImageFitTouchOuter" },
      { value: "stretch", label: "BackgroundImageFitStretch" },
      { value: "touchInnerMargins", label: "BackgroundImageFitTouchInnerMargins" },
      { value: "touchOuterMargins", label: "BackgroundImageFitTouchOuterMargins" },
      { value: "stretchMargins", label: "BackgroundImageFitStretchMargins" },
    ],
  },
];

/** Every eligible key has exactly one descriptor (checked by the unit tests). */
export function missingProfileSettingDescriptors(): SettingsProfileKey[] {
  const described = new Set(PROFILE_SETTING_DESCRIPTORS.map((descriptor) => descriptor.key));
  return ELIGIBLE_PROFILE_KEYS.filter((key) => !described.has(key));
}
