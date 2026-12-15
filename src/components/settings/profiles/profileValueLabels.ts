import instrumentIndexToName from "abcjs/src/synth/instrument-index-to-name.js";
import { FACTORY_PROFILE_ID, type HardwareBinding, type HardwareView } from "../../../../common/hardware-input";
import { UnicodeSymbol } from "../../../../common/symbols";
import { CHORDFORMAT_ROMAN, CHORDFORMAT_ROMAN_MAJOR } from "../../../../chordpro/render/chord-visual";
import type { StringKey } from "../../../localization/LocalizationContext";
import type { ProfileValueNaming } from "../../../services/settingsProfileCloud/profileDocDiff";
import { humanizeProfileKey } from "../../../services/settingsProfileCloud/profileDocDiff";
import { SONG_META_LAYOUT_CHOICES } from "../../../shared/metaLayoutSetting";
import { songViewSlotLabel } from "../../../shared/songViewSetLabel";
import { bindingChipLabel, bindingDetails, commandLabel } from "../hardware/hardwareSettingsModel";
import { PROFILE_FIELD_LABELS } from "./profileFieldLabels";

/**
 * Readable names for the values inside the complex profile values, for the profile
 * comparison window: the choices of the client view, print and chord transition
 * settings, MIDI instruments, and hardware commands and bindings (shown whole,
 * as the Hardware control tab names them).
 */

type Translate = (key: StringKey) => string;

const CHORD_BOX_LABELS: Record<string, StringKey> = {
  "": "CvChordsInline",
  GUITAR: "CvChordsGuitar",
  PIANO: "CvChordsPiano",
  NO_CHORDS: "CvChordsNone",
};

/** Choice labels by field key (`parent.key` where the key alone is ambiguous). */
const VALUE_LABELS: Readonly<Record<string, Readonly<Record<string, StringKey>>>> = {
  chordBoxType: CHORD_BOX_LABELS,
  lastVisibleChordMode: CHORD_BOX_LABELS,
  lastDiagramType: CHORD_BOX_LABELS,
  zoomSizingMode: { FIT_PAGE: "CvFitPage", FIT_WIDTH: "CvFitWidth", MANUAL: "CvManualFontSize" },
  metaLayout: Object.fromEntries(SONG_META_LAYOUT_CHOICES.map((choice) => [choice.value, choice.label])),
  wrapMode: { NONE: "CvWrapNone", WRAP: "CvWrapLong", REFLOW: "CvWrapReflow" },
  tagMode: { VISIBLE: "CvTagFull", ABBREV: "CvTagShort", HIDDEN: "CvTagNone" },
  columnBreak: { SECTION: "ProfileValueColumnBreakSection", LINE: "CvColumnBreakLine" },
  abcMode: { NOTATION: "PrintAbcNotation", CHORDS: "CvAbcChordsToggle" },
  instructions: { off: "None", comments: "PrintInstructionsComments", instructions: "PrintInstructionsApply" },
  "columns.mode": { auto: "PrintColumnsAuto", fixed: "PrintColumnsFixed" },
  "sizing.mode": { fitPage: "PrintSizingFitPage", fixed: "PrintSizingFixed" },
  orientation: { portrait: "PrintPortrait", landscape: "PrintLandscape" },
  styles: { pop: "ChordTransitionsPop", cadential: "ChordTransitionsCadential" },
  order: { quality: "ChordTransitionsByQuality", steps: "ChordTransitionsBySteps" },
  placement: { next: "ChordTransitionsNext", previous: "ChordTransitionsPrevious" },
  capo: {
    skip: "ChordTransitionsCapoSkip",
    none: "ChordTransitionsCapoIgnore",
    previous: "ChordTransitionsCapoPreviousSong",
    next: "ChordTransitionsCapoNextSong",
  },
};

const CHORD_MODE_TEXT: Readonly<Record<string, string>> = {
  0: "Am",
  1: "am",
  3: "a",
  [CHORDFORMAT_ROMAN]: "VI",
  [CHORDFORMAT_ROMAN_MAJOR]: `${UnicodeSymbol.flat}VI`,
};

const INSTRUMENT_KEYS = new Set(["program", "bassprog", "chordprog"]);
/** Fractions shown as percent. */
const FRACTION_KEYS = new Set(["highlightOpacity"]);
/** Whole percent values. */
const PERCENT_KEYS = new Set(["miniOpacity"]);

const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isBinding = (value: unknown): value is HardwareBinding =>
  isRecord(value) && typeof value.rowId === "string" && (value.kind === "keyboard" || value.kind === "midi");

const isActionRow = (value: unknown): value is { id: string; command: object } =>
  isRecord(value) && typeof value.id === "string" && isRecord(value.command) && typeof value.command.action === "string";

/** The hardware view a path inside the hardware settings belongs to. */
const hardwareView = (path: readonly string[]): HardwareView | undefined =>
  path.find((segment): segment is HardwareView => segment === "client-view" || segment === "full-view");

export interface ProfileValueLabels {
  /** A field of a complex value: its localized label, else its key as words. */
  fieldLabel(key: string): string;
  /** How the comparison splits and names the value of the setting or participant field `rootKey`. */
  naming(rootKey: string): ProfileValueNaming;
  /**
   * A leaf value as text, or undefined when it has no special name (the window then
   * shows it plainly). `path` leads from the root value (`root`, one side's) to the leaf.
   */
  valueText(rootKey: string, path: readonly string[], value: unknown, root: unknown): string | undefined;
}

export function createProfileValueLabels(t: Translate): ProfileValueLabels {
  const translate = t as (key: string) => string;

  const fieldLabel = (key: string): string => {
    const labelKey = own(PROFILE_FIELD_LABELS, key);
    return labelKey ? t(labelKey) : (songViewSlotLabel(key, t) ?? humanizeProfileKey(key));
  };

  /** The custom profiles of one hardware view in one side's settings. */
  const hardwareProfiles = (root: unknown, view: HardwareView): Record<string, unknown>[] => {
    const views = isRecord(root) && isRecord(root.views) ? root.views : undefined;
    const settings = views && isRecord(views[view]) ? views[view] : undefined;
    return settings && Array.isArray(settings.customProfiles) ? settings.customProfiles.filter(isRecord) : [];
  };

  /** What a binding's row does: a base row by its id, an added row by its command. */
  const rowText = (view: HardwareView, rowId: string, root: unknown): string => {
    const base = /^base:(?:cv|fv):(.+)$/.exec(rowId);
    if (base) return commandLabel(view, { action: base[1] }, translate);
    for (const profile of hardwareProfiles(root, view)) {
      const row = Array.isArray(profile.extraRows) ? profile.extraRows.find((item) => isActionRow(item) && item.id === rowId) : undefined;
      if (isActionRow(row)) return commandLabel(view, row.command, translate);
    }
    return rowId;
  };

  const hardwareText = (path: readonly string[], value: unknown, root: unknown): string | undefined => {
    const view = hardwareView(path);
    if (!view) return undefined;
    if (isBinding(value)) return `${bindingDetails(value, translate)} → ${rowText(view, value.rowId, root)}`;
    if (isActionRow(value)) return commandLabel(view, value.command, translate);
    const key = path.at(-1);
    if (key === "removedBaseRows" && Array.isArray(value)) {
      return value.map((rowId) => (typeof rowId === "string" ? rowText(view, rowId, root) : String(rowId))).join(", ");
    }
    if (key === "activeProfileId" && typeof value === "string") {
      if (value === FACTORY_PROFILE_ID) return t("ClientViewInputFactoryProfile");
      const profile = hardwareProfiles(root, view).find((item) => item.id === value);
      return typeof profile?.name === "string" ? profile.name : value;
    }
    return undefined;
  };

  const choiceText = (path: readonly string[], value: unknown): string | undefined => {
    const key = path.at(-1);
    if (key === undefined) return undefined;
    if (key === "chordMode" && (typeof value === "number" || typeof value === "string")) return own(CHORD_MODE_TEXT, String(value));
    if (INSTRUMENT_KEYS.has(key) && typeof value === "number") {
      const name = instrumentIndexToName[value];
      return name ? `${value}: ${name.replace(/_/g, " ")}` : undefined;
    }
    if (FRACTION_KEYS.has(key) && typeof value === "number") return `${Math.round(value * 100)} %`;
    if (PERCENT_KEYS.has(key) && typeof value === "number") return `${value} %`;
    const labels = own(VALUE_LABELS, `${path.at(-2)}.${key}`) ?? own(VALUE_LABELS, key);
    if (!labels) return undefined;
    const one = (item: unknown) => {
      const labelKey = typeof item === "string" || typeof item === "number" ? own(labels, String(item)) : undefined;
      return labelKey ? t(labelKey) : String(item);
    };
    if (Array.isArray(value)) return value.length > 0 ? value.map(one).join(", ") : undefined;
    return typeof value === "string" || typeof value === "number" ? one(value) : undefined;
  };

  return {
    fieldLabel,
    naming(rootKey) {
      if (rootKey !== "hardwareInput") return { fieldLabel };
      return {
        fieldLabel,
        isAtomic: (value, path) => !!hardwareView(path) && (isBinding(value) || isActionRow(value)),
        itemLabel: (item, _index, path) => {
          const view = hardwareView(path);
          if (!view) return undefined;
          if (isBinding(item)) return bindingChipLabel(item, translate);
          if (isActionRow(item)) return commandLabel(view, item.command, translate);
          return undefined;
        },
      };
    },
    valueText(rootKey, path, value, root) {
      if (value === undefined) return undefined;
      return (rootKey === "hardwareInput" ? hardwareText(path, value, root) : undefined) ?? choiceText(path, value);
    },
  };
}
