import React from "react";
import { Song } from "../../../db-common/Song";
import type { AbcRange, ChordSystemCode } from "../../../common/pp-types";
import { convertChordProNotation, type ChordNotationIssue } from "../../../chordpro/chord-system-conversion";
import { Icon, IconType } from "../../services/IconService";
import { ensureChordProAssets } from "../../utils/loadChordProAssets";
import { Settings } from "../../types";
import { useLocalization, StringKey, Language } from "../../localization/LocalizationContext";
import { useTooltips, TooltipKey } from "../../localization/TooltipContext";
import { useMessageBox } from "../../contexts/MessageBoxContext";
import { Database } from "../../../db-common/Database";
import { setMidiSoundfontUrl } from "../../../chordpro/midi";
import { chordProAPI } from "../../../chordpro/chordProApi";
import { PageFlip } from "../../../chordpro/pageFlip";
import { getClientPerformanceSnapshot, recordChordProRenderDuration, subscribeClientPerformance } from "../../shared/clientPerformanceProfile";
import "./ChordProEditor.css";
import type { ChordProEditorEventHandlers, ChordProEditorOptions, ChordProFlowOptions } from "../../../chordpro/chordpro_editor";
import type { CommentDisplayMode } from "../../../chordpro/render/display-plan";
import { resolvePerformanceFeature } from "../../shared/performanceSettings";
import { metaLayoutOptions } from "../../shared/metaLayoutSetting";
import type { PerformanceFeatureMode } from "../../types";
import SongLanguageSelect from "../SongLanguageSelect";
import {
  frequentSongLanguagesOf,
  matchesSongLanguage,
  normalizeSongLanguageFilter,
  songLanguageName,
  toggleSongLanguageFilter,
} from "../../../common/song-language";
import { readSongLanguageSettings } from "../../../common/song-language-settings";
import { useSettings } from "../../hooks/useSettings";
import { localizeChordSelectorLabels } from "../../shared/chordSelectorLabels";

export type ChordProEditorTab = "wysiwyg" | "meta" | "chordpro";

const EDITOR_TABS: { id: ChordProEditorTab; labelKey: StringKey; iconClass: string }[] = [
  { id: "wysiwyg", labelKey: "WYSWYGEditor", iconClass: "fa fa-music" },
  { id: "meta", labelKey: "MetaDataTab", iconClass: "fa fa-info-circle" },
  { id: "chordpro", labelKey: "ChordProCodeEditor", iconClass: "fa fa-code" },
];
const EDITOR_TABS_ICON_MODE_HYSTERESIS_PX = 24;
/** The editor's own double-click window: a chord's dialog waits it out when a double click selects sections. */
const CHORD_DIALOG_DOUBLE_CLICK_WAIT_MS = 500;

function EditorTabs({
  activeTab,
  onTabChange,
  t,
}: {
  activeTab: ChordProEditorTab;
  onTabChange: (tab: ChordProEditorTab) => void;
  t: (key: StringKey) => string;
}) {
  const navRef = React.useRef<HTMLUListElement>(null);
  const measureRef = React.useRef<HTMLUListElement>(null);
  const [isIconMode, setIsIconMode] = React.useState(false);

  React.useLayoutEffect(() => {
    const nav = navRef.current;
    const measure = measureRef.current;
    if (!nav || !measure) return;

    const updateTabMode = () => {
      const availableWidth = Math.floor(nav.clientWidth);
      const requiredTextWidth = Math.ceil(measure.scrollWidth);
      setIsIconMode((previous) => requiredTextWidth > availableWidth - (previous ? EDITOR_TABS_ICON_MODE_HYSTERESIS_PX : 0));
    };

    updateTabMode();
    const observer = new ResizeObserver(updateTabMode);
    observer.observe(nav);
    observer.observe(measure);
    return () => observer.disconnect();
  }, [t]);

  return (
    <>
      <ul className="nav nav-tabs editor-tabs-measure" ref={measureRef} aria-hidden="true">
        {EDITOR_TABS.map((tab) => (
          <li className="nav-item" key={tab.id}>
            <span className="nav-link">{t(tab.labelKey)}</span>
          </li>
        ))}
      </ul>
      <ul className={`nav nav-tabs${isIconMode ? " editor-tabs-icons" : ""}`} ref={navRef}>
        {EDITOR_TABS.map((tab) => (
          <li className="nav-item" key={tab.id}>
            <a
              data-tutorial-id={`full-editor-tab-${tab.id}`}
              className={`nav-link${activeTab === tab.id ? " active" : ""}`}
              href="#"
              aria-label={t(tab.labelKey)}
              title={t(tab.labelKey)}
              onClick={(event) => {
                event.preventDefault();
                onTabChange(tab.id);
              }}
            >
              {isIconMode && <i className={`editor-tab-icon ${tab.iconClass}`} aria-hidden="true" />}
              <span className="editor-tab-label">{t(tab.labelKey)}</span>
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

interface ChordProEditorProps {
  song: Song | null;
  onLineSelect?: (lineNumber: number) => void;
  onEditModeChange?: (isEditing: boolean) => void;
  settings?: Settings | null;
  setProjectedSongText?: (newLyrics: string) => void;
  onTextChange?: (newText: string) => void; // For import wizard
  onNotationErrorChange?: (invalid: boolean) => void;
  onChordNotationPasteError?: (issue: ChordNotationIssue) => void;
  editorChordSystem?: ChordSystemCode;
  /** Opens the setting that chooses editorChordSystem (from the notation badge). */
  onOpenChordSystemSettings?: () => void;
  onSongLanguageChange?: (language: string) => void;
  frequentSongLanguages?: readonly string[] | null;
  hasUnsavedChanges?: boolean;
  initialEditMode?: boolean; // Start in edit mode
  editMode?: boolean; // Controlled edit mode used by the full-view editor
  /** Why the song cannot be edited (a list's version of it): the edit button is
   *  disabled and tells it. Undefined when it can be edited. */
  editLocked?: string;
  activeTab?: ChordProEditorTab;
  onActiveTabChange?: (tab: ChordProEditorTab) => void;
  compareBase?: string; // For diff view - pass the base song text to compare against
  previewOnly?: boolean; // Hide tabs and toolbar, like C# PreviewOnly()
  forceThemeMode?: "light" | "dark"; // Optional forced theme for embedded previews
  inlineTags?: boolean; // Read-only only: section labels above their rows (the styles preview shows that placement)
  /** Read-only only: arrange the metadata as the reading view's settings say (`metaLayoutInReadonlyEditor`). */
  readingMetaLayout?: boolean;
  // Called before entering edit mode - return Promise<boolean> to allow/cancel, or just await for sync confirmation
  onBeforeEnterEditMode?: () => Promise<boolean>;
  // Called after leaving edit mode with the current text - parent can decide to prompt save.
  // Return false to cancel exit and stay in edit mode (e.g. title is missing).
  onAfterLeaveEditMode?: (currentText: string, originalText: string) => Promise<boolean | void>;
  // Original song text for comparison (to detect changes)
  originalText?: string;
  t?: (key: StringKey) => string; // Localization function injected by HOC
  tt?: (key: TooltipKey) => string | undefined; // Tooltip function injected by HOC
  language?: Language; // Active UI language injected by HOC (for ABC editor locale)
  onSwipePrev?: () => void; // Called when user swipes right (go to previous song)
  onSwipeNext?: () => void; // Called when user swipes left (go to next song)
  prevSong?: Song | null; // Previous song, pre-rendered behind for the page-turn reveal
  nextSong?: Song | null; // Next song, pre-rendered behind for the page-turn reveal
  /** Full-view opt-in: measure the current page and omit neighbour editors on slow devices. */
  performanceAdaptivePaging?: boolean;
  /** Explicit user policy for full-view page-turn animation and neighbour preloading. */
  pageTurnMode?: PerformanceFeatureMode;
  /** Injected by the functional wrapper from the shared runtime-local profile. */
  chordProSlow?: boolean;
  confirmDiscardChordChanges?: (discard: () => void) => void;
  /** Readonly comments without instructions; the full view previews section references. */
  commentDisplay?: CommentDisplayMode;
}

interface ChordProEditorState {
  activeTab: ChordProEditorTab;
  chordProText: string;
  rawDraft?: string;
  notationIssue?: ChordNotationIssue;
  notationFallback?: ChordNotationIssue;
  metaData: Map<string, string>;
  /** Raw text of the meta fields being typed into. The song text always stores
   *  the trimmed value; a draft is shown only while it still trims to it. */
  metaDrafts: ReadonlyMap<string, string>;
  commentBlocked: boolean;
}

type ChordProAPIBound = {
  load: (
    chp: string,
    editable?: boolean,
    compareBase?: string,
    eventHandlers?: ChordProEditorEventHandlers,
    suppressDraw?: boolean,
    internalOptions?: ChordProEditorOptions
  ) => void;
  getText: () => string;
  setDisplay: (
    title: boolean,
    meta: boolean,
    superscript: boolean,
    bb: boolean,
    mollMode: string,
    tagMode: string,
    scale: number,
    noChords: boolean
  ) => void;
  transpose: (shift: number) => void;
  enableEdit: (enable: boolean, multiChordChangeEnabled?: boolean) => void;
  tagSelection: (tagName: string, tagValue?: string) => void;
  toggleCommentType: () => void;
  insertAbcAtCursor: () => boolean;
  makeSelectionTitle: () => void;
  highlight: ReturnType<typeof chordProAPI.bind>["highlight"];
  updateDocument: (chp: string) => void;
  getAllKnownChordModifier: () => string;
  getChordFindAndSplitPattern: () => string;
  getUnknownChords: () => string;
  dispose: () => void;
  installLocaleHandler: (handler: (s: string) => string) => void;
  installTooltipHandler: (handler: (key: string) => string | undefined) => void;
  setAbcLocale: (locale: Language) => void;
  setSongLanguage: (language: string | undefined, draw?: boolean) => void;
  darkMode: (dark: boolean) => void;
  refreshDisplayProps: () => void;
  setStyles: (styles: Settings["chordProStyles"] | null, draw?: boolean) => void;
  setFlowOptions: (options: ChordProFlowOptions, draw?: boolean) => void;
  handleExternalChordBoxTouch: (event: MouseEvent, down: boolean, showChordDialog?: boolean) => boolean;
  isReadOnly: () => boolean;
  isInMarkingState: () => boolean;
  hasChordSelectorOpen: () => boolean;
  setChordSelectorDiscardHandler: (handler: ((discard: () => void) => void) | undefined) => void;
  getSelectedText: () => string;
  getLayoutSnapshot: () => { revision: number; settled: boolean };
  whenLayoutSettled: (afterRevision?: number) => Promise<unknown>;
};

const CHORD_PRO_MARKUP = `
    <div style="outline: none; position: relative;"></div>
    <div id="chordsel" class="chordSelector" style="display: none;">
        <div class="chordSelector-titlebar">
            <span class="chordSelector-title-edit" data-pp-label="ChordSelectorTitle">Chord editor</span>
            <span class="chordSelector-title-view" data-pp-label="ChordSelectorViewTitle">Chord</span>
            <button type="button" id="closeSelector" class="chordSelector-close" data-pp-label-aria="Close"><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M1.5 1.5l9 9m0-9l-9 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg></button>
        </div>
        <table style="width: 100%">
            <tr>
                <td data-pp-label="ChordSelectorBaseNote">Base&nbsp;note</td>
                <td>
                    <select id="baseNoteSel"></select>
                </td>
                <td data-pp-label="ChordSelectorBassNote" style="padding-left: 0.5em">Bass&nbsp;note</td>
                <td>
                    <select id="bassNoteSel"></select>
                </td>
            </tr>
            <tr>
                <td data-pp-label="ChordSelectorChord">Chord</td>
                <td colspan="3">
                    <div>
                        <label id="customSpan" for="modifier"></label>
                        <select id="modifier"></select>
                    </div>
                </td>
            </tr>
            <tr>
                <td data-pp-label="ChordSelectorSymbol">Symbol</td>
                <td colspan="3">
                    <input id="subscript" type="text" />
                </td>
            </tr>
            <tr>
                <td data-pp-label="ChordSelectorSteps">Steps</td>
                <td colspan="3">
                    <div>
                        <label for="steps">1-</label>
                        <input id="steps" type="text" />
                    </div>
                </td>
            </tr>
            <tr>
                <td data-pp-label="ChordSelectorNotes">Notes</td>
                <td colspan="3">
                    <div>
                        <label id="baseNoteSpan"></label>
                        <input id="notes" type="text" />
                    </div>
                </td>
            </tr>
        </table>
        <table style="width: 100%;">
            <tr>
                <td style="height: 100px; width: 30%;">
                    <div id="musicChordBox" style="max-width:100px; display: block;"></div>
                </td>
                <td style="height: 100px; width: 42%;">
                    <canvas id="pianoChordBox"></canvas>
                </td>
                <td style="height: 100px; width: 28%;">
                    <canvas id="guitarChordBox"></canvas>
                </td>
            </tr>
            <tr>
                <td><input type="button" id="applySelector" class="chordSelector-action" value="OK"></td>
                <td class="chordSelector-play-cell">
                    <input type="button" id="pianoPlay" class="chordSelector-action chordSelector-play" data-pp-label-aria="ChordSelectorPlayPiano" value="&#9654;&#xFE0E;">
                </td>
                <td class="chordSelector-play-cell">
                    <input type="button" id="guitarPlay" class="chordSelector-action chordSelector-play" data-pp-label-aria="ChordSelectorPlayGuitar" value="&#9654;&#xFE0E;">
                </td>
            </tr>
        </table>
    </div>
    <div id="instructionsEditor" class="instructions-editor-panes hidden" style="height: calc(100vh - 26px);">
        <div class="song-editor" id="ies-song"></div>
        <div class="instructions-editor-separator" id="ies-left">&nbsp;</div>
        <div class="instructions-editor" id="ies-list"></div>
        <div class="instructions-editor-separator" id="ies-right">&nbsp;</div>
        <div class="song-editor" id="ies-preview"></div>
    </div>
`;

class ChordProEditor extends React.Component<ChordProEditorProps, ChordProEditorState> {
  private chordProHost: HTMLDivElement | null = null;
  private hasLoadedDocument = false;
  private workingSystem: ChordSystemCode = "G";
  private rawAbcSystem: ChordSystemCode = "S";
  private wysiwygLoaded = false;
  private wysiwygInitialized = false;
  private pendingExternalSongReload = false;
  private isEditable = false;
  private initializingChordPro = false;
  private skipNextWysiwygSync = false;
  private pendingHighlight: { from: number; to: number; abcRange?: AbcRange } | null = null;
  private themeObserver: MutationObserver | null = null;
  private fontSizeObserver: MutationObserver | null = null;
  private lastObservedFontSize: string | null = null;
  private titleInputRef: HTMLInputElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private resizeAnimationFrame: number | null = null;
  private swipePointerId: number | null = null;
  private swipeSelectionGuardActive = false;
  private pinchState: { startDistance: number; lastRatio: number } | null = null;
  private swipeContainerRef: HTMLDivElement | null = null;
  // Three stacked pages mirroring praiseprojector.ts: prev/next are pre-rendered
  // behind the current page and revealed as the current page rotates away.
  private currentPageRef: HTMLDivElement | null = null;
  private prevPageRef: HTMLDivElement | null = null;
  private nextPageRef: HTMLDivElement | null = null;
  private prevHost: HTMLDivElement | null = null;
  private nextHost: HTMLDivElement | null = null;
  private loadedPrevKey: string | null = null;
  private loadedNextKey: string | null = null;
  private pinchTouchHandler: ((e: TouchEvent) => void) | null = null;
  private renderMeasurementGeneration = 0;

  // The page-turn itself is the shared, framework-agnostic controller; this
  // component only owns the DOM, the neighbour content loading and the input
  // plumbing. (Same controller the servable client's SongView drives.)
  private flip = new PageFlip({
    container: () => this.swipeContainerRef,
    currentPage: () => this.currentPageRef,
    prevPage: () => this.prevPageRef,
    nextPage: () => this.nextPageRef,
    hasNeighbour: (next) => !this.performancePagingDisabled && (next ? !!this.props.nextSong : !!this.props.prevSong),
    onAdvance: (next) => {
      if (next) this.props.onSwipeNext?.();
      else this.props.onSwipePrev?.();
    },
    // The desktop editor keeps its `display`-based neighbour visibility.
    setNeighbourVisible: (page, visible) => {
      const want = visible ? "block" : "none";
      if (page.style.display !== want) page.style.display = want;
    },
    // Stop un-clipping at the editor container so the flip does not spill into the
    // adjacent panels.
    isFlipBoundary: (el) => el.classList.contains("chordpro-editor-container"),
    canFlip: () => !this.performancePagingDisabled && !this.isEditable && (!!this.props.onSwipePrev || !!this.props.onSwipeNext),
    isInteractive: () => !this.getBoundChordProAPI()?.isInMarkingState(),
    isChordSelectorOpen: () => !!this.getBoundChordProAPI()?.hasChordSelectorOpen(),
    handleChordBoxTouch: (e, down) => {
      const settings = this.props.settings;
      // A click selects the section: a chord takes no click.
      if (settings?.sectionSelByEditorLineSel) return false;
      const api = this.chordProHost ? this.getBoundChordProAPI() : undefined;
      if (!api) return false;
      if (!settings?.sectionSelByEditorDblclk) return api.handleExternalChordBoxTouch(e as MouseEvent, down, true);
      // A double click selects the section, so a click on a chord opens its
      // dialog only once no second click followed: an open dialog would take
      // that second click from the song.
      if (down) {
        // A press while the first click's dialog still waits is the double
        // click's second one: its release opens nothing either.
        this.secondChordClick = this.pendingChordDialog !== null;
        this.cancelPendingChordDialog();
        return api.handleExternalChordBoxTouch(e as MouseEvent, true);
      }
      if (api.handleExternalChordBoxTouch(e as MouseEvent, false)) return true;
      if (this.secondChordClick) {
        this.secondChordClick = false;
        return false;
      }
      const release = e as MouseEvent;
      this.pendingChordDialog = window.setTimeout(() => {
        this.cancelPendingChordDialog();
        this.getBoundChordProAPI()?.handleExternalChordBoxTouch(release, false, true);
      }, CHORD_DIALOG_DOUBLE_CLICK_WAIT_MS);
      // The release's coordinates hold only while the song stays put.
      window.addEventListener("scroll", this.cancelPendingChordDialog, { capture: true, passive: true });
      return false;
    },
  });
  private pendingChordDialog: number | null = null;
  /** The press just made was the second click of a double click on a chord. */
  private secondChordClick = false;

  private readonly cancelPendingChordDialog = () => {
    window.removeEventListener("scroll", this.cancelPendingChordDialog, { capture: true });
    if (this.pendingChordDialog === null) return;
    window.clearTimeout(this.pendingChordDialog);
    this.pendingChordDialog = null;
  };

  constructor(props: ChordProEditorProps) {
    super(props);
    this.state = {
      activeTab: props.activeTab ?? "wysiwyg",
      chordProText: "",
      metaData: new Map(),
      metaDrafts: new Map(),
      commentBlocked: false,
    };
    this.isEditable = props.editMode ?? props.initialEditMode ?? false;
  }

  private get performancePagingDisabled() {
    const mode = this.props.pageTurnMode ?? (this.props.performanceAdaptivePaging ? "auto" : "on");
    return !resolvePerformanceFeature(mode, !!this.props.chordProSlow);
  }

  private get hasSwipeNavigation() {
    return !!(this.props.onSwipePrev || this.props.onSwipeNext);
  }

  private get routeEditorTouchInteractions() {
    return this.isEditable || !!this.props.onLineSelect || this.hasSwipeNavigation;
  }

  componentDidMount() {
    const baseUrl = import.meta.env.BASE_URL || "/";
    const soundfontUrl = `${baseUrl}soundfont/`;
    setMidiSoundfontUrl(soundfontUrl);

    this.loadSong();
    this.prepareWysiwygHost();
    this.setupThemeObserver();
    this.setupFontSizeObserver();
  }

  componentDidUpdate(prevProps: ChordProEditorProps) {
    this.prepareWysiwygHost();
    if (prevProps.language !== this.props.language) this.localizeChordSelector();

    if (
      !this.state.notationIssue &&
      prevProps.activeTab !== this.props.activeTab &&
      this.props.activeTab &&
      this.props.activeTab !== this.state.activeTab
    ) {
      this.setState({ activeTab: this.props.activeTab });
    }

    if (
      prevProps.performanceAdaptivePaging !== this.props.performanceAdaptivePaging ||
      prevProps.pageTurnMode !== this.props.pageTurnMode ||
      prevProps.chordProSlow !== this.props.chordProSlow
    ) {
      this.flip.cancel();
      this.loadedPrevKey = null;
      this.loadedNextKey = null;
      this.loadNeighborPages();
    }

    const controlledEditModeChanged =
      this.props.editMode !== undefined && prevProps.editMode !== this.props.editMode && this.props.editMode !== this.isEditable;

    // Check if song changed (different object or different text content)
    const songChanged = prevProps.song !== this.props.song || prevProps.song?.Text !== this.props.song?.Text;
    const compareBaseChanged = prevProps.compareBase !== this.props.compareBase;

    if (songChanged || compareBaseChanged) {
      // While editing, keep the current document stable and defer loading
      // incoming song/compareBase changes until edit mode exits.
      if (
        this.isEditable &&
        !controlledEditModeChanged &&
        prevProps.song?.Id === this.props.song?.Id &&
        prevProps.song?.System === this.props.song?.System
      ) {
        this.pendingExternalSongReload = true;
      } else {
        this.applyIncomingSongProps();
      }
    }

    if (!songChanged && prevProps.editorChordSystem !== this.props.editorChordSystem && !this.state.notationIssue) {
      this.resetNotation(this.state.chordProText);
      this.hasLoadedDocument = false;
      this.loadSongToWysiwyg();
    }

    if (controlledEditModeChanged) {
      this.applyControlledEditMode(this.props.editMode!);
    }

    // The song's language decides where its words split; the Song object may change it in place.
    const songLanguage = this.props.song?.Language;
    if (songLanguage !== this.appliedSongLanguage) {
      this.appliedSongLanguage = songLanguage;
      this.getBoundChordProAPI()?.setSongLanguage?.(songLanguage);
    }

    // Check if hideChordsInReadonlyEditor setting changed
    const hideChordsSetting = prevProps.settings?.hideChordsInReadonlyEditor !== this.props.settings?.hideChordsInReadonlyEditor;
    const metaSetting = this.readingMetaChanged(prevProps.settings);
    if ((hideChordsSetting || metaSetting || prevProps.inlineTags !== this.props.inlineTags) && !this.isEditable) {
      // Only update if we're in readonly mode (edit mode always shows chords)
      this.updateDisplay();
    }

    if (prevProps.settings?.chordProStyles !== this.props.settings?.chordProStyles) {
      this.applyStylesToEditor();
    }

    if (prevProps.forceThemeMode !== this.props.forceThemeMode) {
      this.applyDarkModeToEditor();
    }

    if (prevProps.language !== this.props.language && this.props.language) {
      this.getBoundChordProAPI()?.setAbcLocale?.(this.props.language);
    }

    // Keep the pre-rendered prev/next pages in sync. Force a re-render of the
    // neighbours when display-affecting settings change.
    if (
      prevProps.settings?.chordProStyles !== this.props.settings?.chordProStyles ||
      prevProps.settings?.hideChordsInReadonlyEditor !== this.props.settings?.hideChordsInReadonlyEditor ||
      this.readingMetaChanged(prevProps.settings) ||
      prevProps.forceThemeMode !== this.props.forceThemeMode
    ) {
      this.loadedPrevKey = null;
      this.loadedNextKey = null;
    }
    if (
      !this.performancePagingDisabled &&
      (prevProps.prevSong !== this.props.prevSong ||
        prevProps.nextSong !== this.props.nextSong ||
        prevProps.prevSong?.Text !== this.props.prevSong?.Text ||
        prevProps.nextSong?.Text !== this.props.nextSong?.Text ||
        this.loadedPrevKey === null ||
        this.loadedNextKey === null)
    ) {
      this.loadNeighborPages();
    }

    const hadSwipeNavigation = !!(prevProps.onSwipePrev || prevProps.onSwipeNext);
    if (hadSwipeNavigation !== this.hasSwipeNavigation && this.swipeContainerRef) {
      this.setSwipeContainerRef(this.swipeContainerRef);
    }
  }

  componentWillUnmount() {
    this.cancelPendingChordDialog();
    this.renderMeasurementGeneration += 1;
    this.cleanupResizeObserver();
    this.cancelScheduledRefresh();
    this.cleanupThemeObserver();
    this.cleanupFontSizeObserver();
    this.setSwipeContainerRef(null);
    this.flip.dispose();
    if (this.prevHost) this.getBoundChordProAPI(this.prevHost)?.dispose?.();
    if (this.nextHost) this.getBoundChordProAPI(this.nextHost)?.dispose?.();
    this.getBoundChordProAPI()?.dispose?.();
  }

  private setupThemeObserver() {
    // Watch for theme changes on the document element
    this.themeObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "attributes" && mutation.attributeName === "data-theme") {
          this.applyDarkModeToEditor();
        }
      }
    });
    this.themeObserver.observe(document.documentElement, { attributes: true });
    // Apply initial dark mode state
    this.applyDarkModeToEditor();
  }

  private cleanupThemeObserver() {
    if (this.themeObserver) {
      this.themeObserver.disconnect();
      this.themeObserver = null;
    }
  }

  private setupFontSizeObserver() {
    this.lastObservedFontSize = document.documentElement.style.fontSize;
    this.fontSizeObserver = new MutationObserver(() => {
      const current = document.documentElement.style.fontSize;
      if (current !== this.lastObservedFontSize) {
        this.lastObservedFontSize = current;
        const api = this.getBoundChordProAPI();
        api?.refreshDisplayProps?.();
      }
    });
    this.fontSizeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  }

  private cleanupFontSizeObserver() {
    if (this.fontSizeObserver) {
      this.fontSizeObserver.disconnect();
      this.fontSizeObserver = null;
    }
  }

  private applyDarkModeToEditor() {
    const forcedMode = this.props.forceThemeMode;
    const isDark = forcedMode ? forcedMode === "dark" : document.documentElement.getAttribute("data-theme") === "dark";
    const applyToApi = (api: ChordProAPIBound | undefined) => {
      if (!api?.darkMode) return;
      api.darkMode(isDark);
      // On mobile, the editor may need an additional call after a microtask
      // to ensure the dark mode is applied after all pending DOM updates
      queueMicrotask(() => {
        const stillDark = forcedMode ? forcedMode === "dark" : document.documentElement.getAttribute("data-theme") === "dark";
        if (stillDark !== isDark && api.darkMode) {
          // Theme changed during microtask, reapply
          api.darkMode(stillDark);
        }
      });
    };
    applyToApi(this.getBoundChordProAPI());
    applyToApi(this.prevHost ? this.getBoundChordProAPI(this.prevHost) : undefined);
    applyToApi(this.nextHost ? this.getBoundChordProAPI(this.nextHost) : undefined);
    // Restore the current page as the active editor — invoking a bound method on
    // prev/next makes that neighbour active inside the shared chordProAPI bridge.
    if (this.chordProHost) this.getBoundChordProAPI(this.chordProHost)?.isReadOnly();
  }

  private applyStylesToEditor() {
    const api = this.getBoundChordProAPI();
    api?.setStyles?.(this.props.settings?.chordProStyles ?? null);
  }

  private async prepareWysiwygHost() {
    if (this.initializingChordPro || !this.chordProHost) {
      return;
    }

    this.initializingChordPro = true;
    try {
      this.initializeChordProMarkup(this.chordProHost);
      await ensureChordProAssets();
      await this.handleWysiwygLoad();
    } catch (error) {
      console.error("Editor", "Failed to prepare ChordPro editor host", error);
    } finally {
      this.initializingChordPro = false;
    }
  }

  private initializeChordProMarkup(container: HTMLDivElement) {
    if (container.dataset.initialised === "true") {
      return;
    }

    container.innerHTML = CHORD_PRO_MARKUP;
    container.dataset.initialised = "true";
    this.localizeChordSelector(container);
  }

  /** The chord selector comes from static markup: fill its labels in the UI language. */
  private localizeChordSelector(root: HTMLElement | null = this.chordProHost) {
    if (this.props.t && root) localizeChordSelectorLabels(root, this.props.t);
  }

  private setChordProHostRef = (element: HTMLDivElement | null) => {
    this.cleanupResizeObserver();
    this.chordProHost = element;
    if (element) {
      this.setupResizeObserver(element);
      this.prepareWysiwygHost();
    }
  };

  private setCurrentPageRef = (el: HTMLDivElement | null) => {
    this.currentPageRef = el;
  };

  private setPrevPageRef = (el: HTMLDivElement | null) => {
    this.prevPageRef = el;
  };

  private setNextPageRef = (el: HTMLDivElement | null) => {
    this.nextPageRef = el;
  };

  private setPrevHostRef = (el: HTMLDivElement | null) => {
    if (this.prevHost && this.prevHost !== el) this.getBoundChordProAPI(this.prevHost)?.dispose?.();
    this.prevHost = el;
    this.loadedPrevKey = null;
    if (el) this.loadNeighborPages();
  };

  private setNextHostRef = (el: HTMLDivElement | null) => {
    if (this.nextHost && this.nextHost !== el) this.getBoundChordProAPI(this.nextHost)?.dispose?.();
    this.nextHost = el;
    this.loadedNextKey = null;
    if (el) this.loadNeighborPages();
  };

  private getBoundChordProAPI(editorDiv: HTMLDivElement | null = this.chordProHost): ChordProAPIBound | undefined {
    if (!editorDiv) return undefined;
    const api = chordProAPI.bind(editorDiv) as ChordProAPIBound;
    api.setChordSelectorDiscardHandler(this.props.confirmDiscardChordChanges);
    return api;
  }

  private cancelScheduledRefresh() {
    if (this.resizeAnimationFrame !== null) {
      cancelAnimationFrame(this.resizeAnimationFrame);
      this.resizeAnimationFrame = null;
    }
  }

  private scheduleEditorRefresh = () => {
    if (!this.wysiwygLoaded) return;
    this.cancelScheduledRefresh();
    this.resizeAnimationFrame = requestAnimationFrame(() => {
      this.resizeAnimationFrame = null;
      this.getBoundChordProAPI()?.refreshDisplayProps?.();
    });
  };

  private setupResizeObserver(element: HTMLDivElement) {
    if (typeof ResizeObserver === "undefined") return;
    this.resizeObserver = new ResizeObserver(() => {
      this.scheduleEditorRefresh();
    });
    this.resizeObserver.observe(element);
  }

  private cleanupResizeObserver() {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
  }

  private setSwipeContainerRef = (el: HTMLDivElement | null) => {
    if (this.swipeContainerRef) {
      if (this.pinchTouchHandler) {
        const opts: AddEventListenerOptions = { capture: true };
        this.swipeContainerRef.removeEventListener("touchstart", this.pinchTouchHandler, opts);
        this.swipeContainerRef.removeEventListener("touchmove", this.pinchTouchHandler, opts);
        this.swipeContainerRef.removeEventListener("touchend", this.pinchTouchHandler, opts);
        this.swipeContainerRef.removeEventListener("touchcancel", this.pinchTouchHandler, opts);
      }
      this.swipeContainerRef.onpointerdown = null;
      this.swipeContainerRef.style.touchAction = "";
      window.removeEventListener("pointermove", this.handleSwipePointerMove);
      window.removeEventListener("pointerup", this.handleSwipePointerEnd);
      window.removeEventListener("pointercancel", this.handleSwipePointerCancel);
      this.swipeContainerRef.onmousedown = null;
      this.swipeContainerRef.onmousemove = null;
      this.swipeContainerRef.onmouseup = null;
      this.swipeContainerRef.onmouseleave = null;
    }
    this.swipeContainerRef = el;
    this.flip.cancel();
    this.pinchState = null;
    this.pinchTouchHandler = null;
    if (el && this.hasSwipeNavigation) {
      this.installPinchScrollModeHandler(el);
      this.installSwipeInputHandlers(el);
    }
  };

  private installPinchScrollModeHandler(element: HTMLElement) {
    const distance = (touches: TouchList) => {
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      return Math.hypot(dx, dy);
    };
    const finishPinch = () => {
      if (!this.pinchState) return;
      this.pinchState = null;
      this.flip.cancel();
    };
    this.pinchTouchHandler = (e: TouchEvent) => {
      if (e.type === "touchstart") {
        if (this.pinchState && e.touches.length < 2) finishPinch();
        if (e.touches.length >= 2 && !this.pinchState) {
          const d = distance(e.touches);
          if (d > 0) {
            this.pinchState = { startDistance: d, lastRatio: 1 };
            this.flip.cancel();
            e.stopImmediatePropagation();
            e.preventDefault();
          }
        }
      } else if (e.type === "touchmove" && this.pinchState) {
        if (e.touches.length < 2) {
          finishPinch();
          return;
        }
        e.stopImmediatePropagation();
        e.preventDefault();
      } else if ((e.type === "touchend" || e.type === "touchcancel") && this.pinchState) {
        e.stopImmediatePropagation();
        e.preventDefault();
        if (e.touches.length < 2) finishPinch();
      }
    };
    const opts: AddEventListenerOptions = { capture: true, passive: false };
    element.addEventListener("touchstart", this.pinchTouchHandler, opts);
    element.addEventListener("touchmove", this.pinchTouchHandler, opts);
    element.addEventListener("touchend", this.pinchTouchHandler, opts);
    element.addEventListener("touchcancel", this.pinchTouchHandler, opts);
  }

  private installSwipeInputHandlers(element: HTMLElement) {
    if (typeof PointerEvent !== "undefined") {
      element.style.touchAction = "none";
      element.onpointerdown = (e) => {
        if (!e.isPrimary) return;
        this.swipePointerId = e.pointerId;
        if (!this.isEditable) this.startSwipeSelectionGuard();
        this.flip.handlePointer("down", e);
        window.addEventListener("pointermove", this.handleSwipePointerMove);
        window.addEventListener("pointerup", this.handleSwipePointerEnd);
        window.addEventListener("pointercancel", this.handleSwipePointerCancel);
      };
      element.onmousedown = null;
      element.onmousemove = null;
      element.onmouseup = null;
      element.onmouseleave = null;
      return;
    }
    element.onmousedown = (e) => this.flip.handlePointer("down", e);
    element.onmousemove = (e) => this.flip.handlePointer("move", e);
    element.onmouseup = (e) => this.flip.handlePointer("up", e);
    element.onmouseleave = (e) => this.flip.handlePointer("up", e);
  }

  private stopSwipePointerTracking() {
    window.removeEventListener("pointermove", this.handleSwipePointerMove);
    window.removeEventListener("pointerup", this.handleSwipePointerEnd);
    window.removeEventListener("pointercancel", this.handleSwipePointerCancel);
    this.stopSwipeSelectionGuard();
  }

  private clearSelection() {
    window.getSelection()?.removeAllRanges();
  }

  private startSwipeSelectionGuard() {
    this.swipeSelectionGuardActive = true;
    document.documentElement.classList.add(PageFlip.SELECTION_GUARD_CLASS);
    this.clearSelection();
  }

  private stopSwipeSelectionGuard() {
    if (!this.swipeSelectionGuardActive) return;
    this.swipeSelectionGuardActive = false;
    document.documentElement.classList.remove(PageFlip.SELECTION_GUARD_CLASS);
    this.clearSelection();
  }

  private handleSwipePointerMove = (e: PointerEvent) => {
    if (!e.isPrimary || this.swipePointerId !== e.pointerId) return;
    if (this.swipeSelectionGuardActive) {
      e.preventDefault();
      this.clearSelection();
    }
    this.flip.handlePointer("move", e);
  };

  private handleSwipePointerEnd = (e: PointerEvent) => {
    if (!e.isPrimary || this.swipePointerId !== e.pointerId) return;
    this.swipePointerId = null;
    this.stopSwipePointerTracking();
    this.flip.handlePointer("up", e);
  };

  private handleSwipePointerCancel = (e: PointerEvent) => {
    if (!e.isPrimary || this.swipePointerId !== e.pointerId) return;
    this.swipePointerId = null;
    this.stopSwipePointerTracking();
    this.flip.cancel();
  };

  // Render the prev/next songs into their own read-only editor instances behind
  // the current page so they are already visible during the flip.
  private loadNeighborPages() {
    if (!this.wysiwygLoaded || this.performancePagingDisabled) return;
    const flipEnabled = !this.isEditable && (!!this.props.onSwipePrev || !!this.props.onSwipeNext);
    this.loadNeighborPage("prev", this.prevHost, flipEnabled ? (this.props.prevSong ?? null) : null);
    this.loadNeighborPage("next", this.nextHost, flipEnabled ? (this.props.nextSong ?? null) : null);
  }

  private loadNeighborPage(which: "prev" | "next", host: HTMLDivElement | null, song: Song | null) {
    if (!host) return;
    const key = song ? `${song.Id} ${song.System} ${song.Language} ${song.Text}` : null;
    const loadedKey = which === "prev" ? this.loadedPrevKey : this.loadedNextKey;
    if (key === loadedKey) return;
    if (which === "prev") this.loadedPrevKey = key;
    else this.loadedNextKey = key;

    const api = this.getBoundChordProAPI(host);
    if (!api) return;
    if (!song) {
      api.load("", false, undefined, undefined, undefined, this.editorOptions);
      return;
    }
    api.load(song.Text, false, undefined, undefined, undefined, { ...this.editorOptions, language: song.Language, system: song.System });
    const shouldHideChords = this.props.settings?.hideChordsInReadonlyEditor ?? false;
    api.setDisplay(true, true, false, false, "Am", "Full", 1.0, shouldHideChords);
    api.setFlowOptions({ inlineTags: !!this.props.inlineTags, ...this.readingMetaOptions() }, false);
    api.setStyles?.(this.props.settings?.chordProStyles ?? null);
    const isDark = this.props.forceThemeMode ? this.props.forceThemeMode === "dark" : document.documentElement.getAttribute("data-theme") === "dark";
    api.darkMode?.(isDark);
    // Restore the current page as the active editor — load() makes the neighbour
    // active, and invoking a bound method re-selects the current host.
    if (this.chordProHost) this.getBoundChordProAPI(this.chordProHost)?.isReadOnly();
  }

  loadSong() {
    const { song } = this.props;

    // If we have a song prop, use it directly (e.g., for import wizard)
    const chordProText = song?.Text ?? "";
    this.resetNotation(chordProText);

    this.skipNextWysiwygSync = false;
    this.setState({
      chordProText,
    });
    return chordProText;
  }

  private get storedSystem(): ChordSystemCode {
    return this.props.song?.System ?? "G";
  }

  private resetNotation(text: string) {
    const stored = this.storedSystem;
    const requested = this.props.editorChordSystem ?? stored;
    const issue = convertChordProNotation(text, stored, requested, "S", "S", { exact: true }).issues[0];
    this.workingSystem = issue ? stored : requested;
    const rawAbc = this.props.editorChordSystem ? this.workingSystem : "S";
    const abcIssue = convertChordProNotation(text, stored, stored, "S", rawAbc, { exact: true }).issues[0];
    this.rawAbcSystem = abcIssue ? "S" : rawAbc;
    this.setState({
      rawDraft: undefined,
      notationIssue: undefined,
      notationFallback: issue ?? abcIssue,
      metaData: this.extractMetaData(this.visualText(text)),
      metaDrafts: new Map(),
    });
    this.props.onNotationErrorChange?.(false);
  }

  private visualText(source: string) {
    return convertChordProNotation(source, this.storedSystem, this.workingSystem).text;
  }

  extractMetaData(text: string): Map<string, string> {
    const metaData = new Map<string, string>();
    const rxMetaData = /^[ \t]*{([^\n:]+)[:]([^\n}]*)}[ \t\r]*$/gm;

    let match;
    while ((match = rxMetaData.exec(text)) !== null) {
      const key = match[1].trim();
      const value = match[2].trim();
      metaData.set(key, value);
    }

    return metaData;
  }

  handleWysiwygLoad = async () => {
    if (this.wysiwygLoaded) {
      if (this.skipNextWysiwygSync) {
        this.skipNextWysiwygSync = false;
        return;
      }
      this.loadSongToWysiwyg();
      this.skipNextWysiwygSync = false;
      return;
    }

    this.wysiwygLoaded = true;

    // Initialize database with known chord modifiers from editor
    try {
      const boundChordApi = this.getBoundChordProAPI();
      if (boundChordApi) {
        const chordPattern = boundChordApi.getChordFindAndSplitPattern?.();
        const modifiersList = boundChordApi.getAllKnownChordModifier?.();

        console.debug("Editor", "Chord pattern:", chordPattern);
        console.debug("Editor", "Known modifiers count:", modifiersList ? modifiersList.split("\n").length : 0);

        // Database initialization would happen here
        // For now just log that we have the data
        const _db = Database.getInstance();
        // _db.loadKnownChordModifiers(chordPattern, modifiersList.split('\n'));
        console.debug("Editor", "Database ready with editor chord data");

        // Install locale handler for context menu strings — reads this.props.t
        // on each call so it picks up language changes without reinstalling.
        boundChordApi.installLocaleHandler?.((s: string) => {
          const key = s.replace(/ /g, "") as StringKey;
          return this.props.t?.(key) ?? s;
        });

        // Install tooltip handler for ABC editor toolbar
        boundChordApi.installTooltipHandler?.((key: string) => {
          return this.props.tt?.(key as TooltipKey);
        });

        // Propagate active UI language to the ABC editor so it renders in hu/en.
        if (this.props.language) {
          boundChordApi.setAbcLocale?.(this.props.language);
        }
      }
    } catch (error) {
      console.error("Editor", "Error initializing database with editor data", error);
    }

    this.loadSongToWysiwyg();
    this.skipNextWysiwygSync = false;
  };

  private appliedSongLanguage: string | undefined = undefined;

  /** The full view's song surface; the client view has its own options. */
  private get editorOptions(): ChordProEditorOptions {
    return {
      viewportAlignedTitle: true,
      commentDisplay: this.props.commentDisplay ?? "PREVIEW",
      language: this.props.song?.Language,
      system: this.workingSystem,
    };
  }

  private getEditorEventHandlers(): ChordProEditorEventHandlers {
    return {
      OnChordNotationPasteError: this.props.onChordNotationPasteError,
      OnLineSel: (lineNumber: number) => {
        console.debug("Editor", "OnLineSel called with line:", lineNumber);
        const { settings } = this.props;
        if (settings?.sectionSelByEditorLineSel && this.props.onLineSelect) {
          this.props.onLineSelect(lineNumber);
        }
      },
      UpdateChordProData: (newText: string) => {
        console.debug("Editor", "UpdateChordProData called, text length:", newText?.length);
        this.skipNextWysiwygSync = true;
        const updated = convertChordProNotation(newText ?? "", this.workingSystem, this.storedSystem);
        if (updated.issues.length) {
          const draft = convertChordProNotation(newText, this.workingSystem, this.workingSystem, "S", this.rawAbcSystem);
          this.setState({ rawDraft: draft.text, activeTab: "chordpro", notationIssue: updated.issues[0] });
          this.props.onActiveTabChange?.("chordpro");
          this.props.onNotationErrorChange?.(true);
        } else this.applyChordProText(updated.text, { syncEditor: false });
      },
      LogFromWebEditor: (message: string) => {
        console.debug("Editor", "WYSIWYG Editor:", message);
      },
      OnLineDblclk: (lineNumber: number) => {
        console.debug("Editor", "OnLineDblclk called with line:", lineNumber);
        const { settings } = this.props;
        if (settings?.sectionSelByEditorDblclk && this.props.onLineSelect) {
          this.props.onLineSelect(lineNumber);
        }
      },
      OnCopy: () => {
        console.debug("Editor", "OnCopy called");
      },
      OnSelectionChange: ({ commentBlocked }) => {
        if (this.state.commentBlocked !== commentBlocked) this.setState({ commentBlocked });
      },
    };
  }

  loadSongToWysiwyg(chordProText?: string) {
    if (!this.wysiwygLoaded || !this.chordProHost) return;

    const source = chordProText ?? this.state.chordProText;
    const textToLoad = this.visualText(source);
    const { compareBase } = this.props;

    try {
      const chordApi = this.getBoundChordProAPI();
      if (chordApi) {
        const measurementGeneration = ++this.renderMeasurementGeneration;
        const currentPerformanceProfile = getClientPerformanceSnapshot();
        const participatesInPerformanceProfile = this.props.pageTurnMode !== undefined || !!this.props.performanceAdaptivePaging;
        const shouldMeasure =
          participatesInPerformanceProfile && !currentPerformanceProfile.chordProSlow && currentPerformanceProfile.chordProSampleCount < 5;
        const measurementStartedAt = shouldMeasure ? performance.now() : null;
        const previousLayoutRevision = measurementStartedAt === null ? undefined : chordApi.getLayoutSnapshot().revision;
        // In diff mode, updateDocument would not rebuild the differential document,
        // so we always reload for a correct recompute.
        if (!this.hasLoadedDocument || !!compareBase) {
          // When compareBase is provided, show diff view (non-editable)
          chordApi.load(textToLoad, compareBase ? false : this.isEditable, compareBase, this.getEditorEventHandlers(), undefined, {
            ...this.editorOptions,
            routeTouch: this.routeEditorTouchInteractions,
          });
          this.hasLoadedDocument = true;
          // Mark as initialized after load completes
          this.wysiwygInitialized = true;

          // Apply any pending highlight
          if (this.pendingHighlight && !this.isEditable) {
            const { from, to, abcRange } = this.pendingHighlight;
            this.pendingHighlight = null;
            this.highlightSectionInEditor(from, to, abcRange);
          }

          // Apply dark mode after loading
          this.applyStylesToEditor();
          this.applyDarkModeToEditor();
          requestAnimationFrame(() => requestAnimationFrame(this.scheduleEditorRefresh));
        } else if (chordApi.updateDocument) {
          // The document is already loaded, so just update it
          chordApi.updateDocument(textToLoad);
        }

        this.updateDisplay();
        if (measurementStartedAt !== null) {
          const measuredHost = this.chordProHost;
          void chordApi
            .whenLayoutSettled(previousLayoutRevision)
            .then(() => {
              if (measurementGeneration !== this.renderMeasurementGeneration || measuredHost !== this.chordProHost) return;
              recordChordProRenderDuration(performance.now() - measurementStartedAt);
            })
            .catch(() => {
              /* The editor was replaced/disposed before this passive measurement settled. */
            });
        }
      }
      // The new current song is now in place — if this load completed a page
      // turn, reset the rotated page on top of the revealed neighbour, then
      // (re)render the prev/next pages for the new position.
      this.flip.finishPending();
      this.loadNeighborPages();
    } catch (error) {
      console.error("Editor", "Error loading song to WYSIWYG editor", error);
    }
  }

  callWysiwygAPI<K extends keyof ChordProAPIBound>(method: K, ...args: Parameters<ChordProAPIBound[K]>) {
    if (!this.wysiwygLoaded) return;

    try {
      const api = this.getBoundChordProAPI();
      if (!api) {
        console.warn("Editor", `WYSIWYG API not available for method ${method}`);
        return;
      }
      const fn = api[method as keyof ChordProAPIBound];
      if (typeof fn === "function") {
        (fn as (...fnArgs: unknown[]) => void)(...args);
      } else {
        console.warn("Editor", `WYSIWYG API method ${method} not found`);
      }
    } catch (error) {
      console.error("Editor", `Error calling WYSIWYG API method ${method}`, error);
    }
  }

  // Update display settings based on current state and settings
  private updateDisplay() {
    if (!this.wysiwygLoaded) return;

    const api = this.getBoundChordProAPI();
    if (!api) return;

    // Hide chords in readonly mode if setting is enabled
    // Always show chords in edit mode (you need to see them to edit them)
    const shouldHideChords = !this.isEditable && (this.props.settings?.hideChordsInReadonlyEditor ?? false);

    api.setDisplay(true, true, false, false, "Am", "Full", 1.0, shouldHideChords);
    api.setFlowOptions({ inlineTags: !!this.props.inlineTags, ...this.readingMetaOptions() });
  }

  /**
   * The reading view's metadata layout (`metaLayoutInReadonlyEditor`), for the
   * hosts that opt in (`readingMetaLayout`). The default keeps every value on a
   * row of its own, as the editor shows them; any other choice puts the key,
   * time, tempo and capo in one block in the top right corner.
   */
  private readingMetaOptions(): Pick<ChordProFlowOptions, "musicMeta" | "metaLayout"> {
    const settings = this.props.settings;
    if (!this.props.readingMetaLayout || !settings) return {};
    const layout = settings.metaLayoutInReadonlyEditor ?? "STACKED";
    const besideTitle = !!settings.musicBesideTitleInReadonlyEditor;
    const hideLabels = !!settings.hideMetaLabelsInReadonlyEditor;
    if (layout === "STACKED" && !besideTitle && !hideLabels) return {};
    return { musicMeta: "corner", metaLayout: metaLayoutOptions(layout, besideTitle, hideLabels) };
  }

  /** Whether a settings change touches what `readingMetaOptions` gives. */
  private readingMetaChanged(previous: Settings | null | undefined) {
    const settings = this.props.settings;
    return (
      previous?.metaLayoutInReadonlyEditor !== settings?.metaLayoutInReadonlyEditor ||
      previous?.musicBesideTitleInReadonlyEditor !== settings?.musicBesideTitleInReadonlyEditor ||
      previous?.hideMetaLabelsInReadonlyEditor !== settings?.hideMetaLabelsInReadonlyEditor
    );
  }

  private applyControlledEditMode(enable: boolean) {
    this.isEditable = enable;
    if (!enable && this.pendingExternalSongReload) {
      this.applyIncomingSongProps();
    }
    if (enable) {
      this.pendingHighlight = null;
      this.callWysiwygAPI("highlight", 0, 0);
    }
    this.callWysiwygAPI("enableEdit", enable, true);
    this.updateDisplay();
    if (enable) this.forceUpdate();
    else this.finishLeavingEditModeVisuals();
  }

  private finishLeavingEditModeVisuals() {
    setTimeout(() => {
      this.applyDarkModeToEditor();
    }, 0);
    this.forceUpdate(() => {
      requestAnimationFrame(() => {
        this.applyDarkModeToEditor();
      });
    });
  }

  private applyChordProText(newText: string, options: { syncEditor?: boolean; rawDraft?: string } = {}) {
    const { syncEditor = true, rawDraft } = options;
    const visualText = this.visualText(newText);
    const metaData = this.extractMetaData(visualText);
    const hadNotationIssue = !!this.state.notationIssue;
    this.setState({
      chordProText: newText,
      metaData,
      rawDraft,
      notationIssue: undefined,
    });
    if (hadNotationIssue) this.props.onNotationErrorChange?.(false);

    if (syncEditor && this.wysiwygLoaded) {
      const api = this.getBoundChordProAPI();
      if (api?.updateDocument) {
        this.skipNextWysiwygSync = true;
        api.updateDocument(visualText);
      }
    }

    this.props.setProjectedSongText?.(newText);
    this.props.onTextChange?.(newText); // Notify parent of text changes
  }

  private updateChordProMeta(text: string, tag: string, value: string) {
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    const lines = text.split(/\r?\n/);
    const trimmedValue = value.trim();
    const tagRegex = new RegExp(`^\\s*{${tag}\\s*:[^}]*}\\s*$`, "i");
    let replaced = false;
    const result: string[] = [];

    for (const line of lines) {
      if (tagRegex.test(line)) {
        if (trimmedValue) {
          result.push(`{${tag}: ${trimmedValue}}`);
          replaced = true;
        }
      } else {
        result.push(line);
      }
    }

    if (!replaced && trimmedValue) {
      const metaLineRegex = /^[ \t]*{[^:]+:[^}]*}[ \t]*$/;
      let insertIndex = 0;
      while (insertIndex < result.length && (result[insertIndex].trim() === "" || metaLineRegex.test(result[insertIndex]))) {
        insertIndex++;
      }
      result.splice(insertIndex, 0, `{${tag}: ${trimmedValue}}`);
    }

    return result.join(newline);
  }

  private handleChordProTextareaChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (!this.isEditable) return;
    const rawDraft = event.target.value;
    const result = convertChordProNotation(rawDraft, this.workingSystem, this.storedSystem, this.rawAbcSystem, "S", { validateStandard: true });
    const notationIssue = result.issues[0];
    if (notationIssue) {
      if (!this.state.notationIssue) this.props.onNotationErrorChange?.(true);
      this.setState({ rawDraft, notationIssue });
    } else this.applyChordProText(result.text, { rawDraft });
  };

  private handleMetaChange = (tag: string, value: string) => {
    if (!this.isEditable) return;
    // Trimming the field on every keystroke would swallow a space typed before
    // the next word. Keep the raw draft in the field until it loses focus.
    this.setState((state) => ({ metaDrafts: new Map(state.metaDrafts).set(tag, value) }));
    if (tag === "key" && this.storedSystem !== this.workingSystem) {
      const working = this.updateChordProMeta(this.visualText(this.state.chordProText), tag, value);
      const result = convertChordProNotation(working, this.workingSystem, this.storedSystem);
      const notationIssue = result.issues[0];
      if (notationIssue) {
        if (!this.state.notationIssue) this.props.onNotationErrorChange?.(true);
        this.setState({ notationIssue });
      } else this.applyChordProText(result.text);
      return;
    }
    const updatedText = this.updateChordProMeta(this.state.chordProText, tag, value);
    this.applyChordProText(updatedText);
  };

  private handleMetaBlur = (tag: string) => {
    if (!this.state.metaDrafts.has(tag) || this.state.notationIssue) return;
    this.setState((state) => {
      const metaDrafts = new Map(state.metaDrafts);
      metaDrafts.delete(tag);
      return { metaDrafts };
    });
  };

  public async enterEditMode() {
    if (this.isEditable || this.props.editLocked) return;

    console.debug("Editor", "enterEditMode called:", {
      hasOnBeforeEnterEditMode: !!this.props.onBeforeEnterEditMode,
    });

    // Call onBeforeEnterEditMode if provided - allows parent to do sync check, etc.
    if (this.props.onBeforeEnterEditMode) {
      console.debug("Editor", "Calling onBeforeEnterEditMode");
      const canProceed = await this.props.onBeforeEnterEditMode();
      console.debug("Editor", "onBeforeEnterEditMode returned:", canProceed);
      if (!canProceed) return;
    }

    this.isEditable = true;
    // Clear any pending highlight when entering edit mode
    this.pendingHighlight = null;
    // Clear existing highlight in the editor (0, 0 clears the selection)
    this.callWysiwygAPI("highlight", 0, 0);
    this.callWysiwygAPI("enableEdit", true, true);
    // Update display to show chords in edit mode
    this.updateDisplay();
    this.props.onEditModeChange?.(true);
    this.forceUpdate();
  }

  public async leaveEditMode(skipPrompt = false) {
    if (!this.isEditable) return;
    if (!skipPrompt && this.state.notationIssue) return;
    if (skipPrompt && this.state.notationIssue) this.resetNotation(this.state.chordProText);

    const currentText = this.state.chordProText.trim();
    const originalText = (this.props.originalText ?? this.props.song?.Text ?? "").trim();

    console.debug("Editor", "leaveEditMode called:", {
      skipPrompt,
      currentTextLength: currentText.length,
      originalTextLength: originalText.length,
      hasOnAfterLeaveEditMode: !!this.props.onAfterLeaveEditMode,
      textsMatch: currentText === originalText,
      propsOriginalText: this.props.originalText?.substring(0, 50),
      songText: this.props.song?.Text?.substring(0, 50),
    });

    // Ask the parent (e.g. save prompt / title check) BEFORE visually leaving edit mode.
    // If the callback returns false the exit is cancelled and we stay editable.
    // skipPrompt bypasses this (e.g. when reloading a song after user already confirmed discard).
    if (!skipPrompt && this.props.onAfterLeaveEditMode && currentText !== "" && (currentText !== originalText || this.props.hasUnsavedChanges)) {
      console.debug("Editor", "Calling onAfterLeaveEditMode");
      const result = await this.props.onAfterLeaveEditMode(this.state.chordProText, this.props.originalText ?? this.props.song?.Text ?? "");
      if (result === false) {
        console.debug("Editor", "onAfterLeaveEditMode returned false — staying in edit mode");
        return;
      }
    }

    this.isEditable = false;
    this.callWysiwygAPI("enableEdit", false, true);
    // Update display to hide/show chords based on settings
    this.updateDisplay();

    // Tell the parent that edit mode is done.
    this.props.onEditModeChange?.(false);

    // Apply any deferred external song change now that edit mode is off.
    if (this.pendingExternalSongReload) {
      this.pendingExternalSongReload = false;
      this.applyIncomingSongProps();
    }

    // Re-render and re-apply dark mode after the editor completes its internal
    // state update. The controlled exit path uses the same mobile fix.
    this.finishLeavingEditModeVisuals();
  }

  private applyIncomingSongProps() {
    this.pendingExternalSongReload = false;
    this.hasLoadedDocument = false; // Reset for new song
    this.wysiwygInitialized = false; // Reset initialization flag
    const chordProText = this.loadSong();
    // Only try to load to WYSIWYG if it's loaded and we have a host element
    if (this.wysiwygLoaded && this.chordProHost) {
      this.loadSongToWysiwyg(chordProText);
    }
  }

  public highlightSectionInEditor(from: number, to: number, abcRange?: AbcRange) {
    // Only highlight if the WYSIWYG editor is loaded and initialized
    if (!this.wysiwygLoaded || !this.wysiwygInitialized) {
      // Store the highlight request to apply after initialization
      this.pendingHighlight = { from, to, abcRange };
      return;
    }
    // Call the highlight method exposed by the ChordPro editor bridge if not in edit mode
    this.callWysiwygAPI("highlight", from, to, undefined, 0, true, abcRange);
  }

  public getCurrentLyrics() {
    return this.state.chordProText;
  }

  /**
   * Switch to the Meta tab and focus the title input field.
   */
  public focusMetaTitle() {
    this.setState({ activeTab: "meta" }, () => {
      this.props.onActiveTabChange?.("meta");
      // Allow React to render the meta tab, then focus the title input
      requestAnimationFrame(() => {
        this.titleInputRef?.focus();
      });
    });
  }

  /**
   * Refresh the display when the editor becomes visible after being hidden.
   * Forces a full document reload to ensure dark mode colors are correctly applied.
   */
  public refreshDisplay() {
    if (this.wysiwygLoaded && this.chordProHost) {
      // Force a full reload - this is what fixes dark mode when switching tabs
      this.hasLoadedDocument = false;
      this.loadSongToWysiwyg();
    }
  }

  /**
   * Recompute layout-dependent drawing without reloading the document.
   * Useful for container resize scenarios (e.g. dedicated print window).
   */
  public refreshLayout() {
    this.scheduleEditorRefresh();
  }

  handleEditToggle = () => {
    if (this.isEditable) {
      this.leaveEditMode();
    } else {
      this.enterEditMode();
    }
  };

  handleMakeTitleClick = () => {
    this.callWysiwygAPI("makeSelectionTitle");
  };

  handleVerseClick = () => {
    this.callWysiwygAPI("tagSelection", "start_of_verse");
  };

  handleChorusClick = () => {
    this.callWysiwygAPI("tagSelection", "start_of_chorus");
  };

  handleBridgeClick = () => {
    this.callWysiwygAPI("tagSelection", "start_of_bridge");
  };

  handleGridClick = () => {
    this.callWysiwygAPI("tagSelection", "start_of_grid");
  };

  handleCommentClick = () => {
    this.callWysiwygAPI("toggleCommentType");
  };

  handleNotationClick = () => {
    this.callWysiwygAPI("insertAbcAtCursor");
  };

  private handleTabChange = (tab: ChordProEditorTab) => {
    if (this.state.notationIssue && tab !== this.state.activeTab) return;
    if (this.state.activeTab === tab) {
      if (tab === "wysiwyg" && this.wysiwygLoaded) {
        this.hasLoadedDocument = false; // Force full reload
        this.loadSongToWysiwyg();
      }
      return;
    }

    this.setState({ activeTab: tab }, () => {
      this.props.onActiveTabChange?.(tab);
      if (tab === "wysiwyg" && this.wysiwygLoaded) {
        this.hasLoadedDocument = false; // Force full reload when switching back to WYSIWYG
        this.loadSongToWysiwyg();
      }
    });
  };

  renderWysiwygTab = () => {
    const { compareBase, previewOnly } = this.props;
    const isCompareMode = !!compareBase;
    const hideToolbar = isCompareMode || previewOnly;
    const renderNeighborPages = !this.performancePagingDisabled;

    return (
      <div className="wysiwyg-tab-content">
        {/* Hide toolbar in compare/diff mode or previewOnly like C# EnableEditMode(false) collapses Panel1 */}
        {!hideToolbar && (
          <div className="editor-toolbar">
            <button
              type="button"
              className="btn btn-light btn-wide ms-1"
              title={this.props.tt?.("editor_set_title")}
              data-tutorial-id="full-editor-title"
              disabled={!this.isEditable}
              onClick={this.handleMakeTitleClick}
            >
              <Icon type={IconType.TITLE} />
            </button>
            <button
              type="button"
              data-tutorial-id="full-editor-verse"
              className="btn btn-light ms-1"
              title={this.props.tt?.("editor_set_verse")}
              disabled={!this.isEditable}
              onClick={this.handleVerseClick}
            >
              <Icon type={IconType.VERSE} />
            </button>
            <button
              type="button"
              data-tutorial-id="full-editor-chorus"
              className="btn btn-light ms-1"
              title={this.props.tt?.("editor_set_chorus")}
              disabled={!this.isEditable}
              onClick={this.handleChorusClick}
            >
              <Icon type={IconType.CHORUS} />
            </button>
            <button
              type="button"
              data-tutorial-id="full-editor-bridge"
              className="btn btn-light ms-1"
              title={this.props.tt?.("editor_set_bridge")}
              disabled={!this.isEditable}
              onClick={this.handleBridgeClick}
            >
              <Icon type={IconType.BRIDGE} />
            </button>
            <button
              type="button"
              data-tutorial-id="full-editor-grid"
              className="btn btn-light ms-1"
              title={this.props.tt?.("editor_set_grid")}
              disabled={!this.isEditable}
              onClick={this.handleGridClick}
            >
              <Icon type={IconType.GRID} />
            </button>
            <button
              type="button"
              className="btn btn-light"
              title={this.props.tt?.("editor_set_comment")}
              data-tutorial-id="full-editor-comment"
              disabled={!this.isEditable || this.state.commentBlocked}
              onClick={this.handleCommentClick}
            >
              <Icon type={IconType.COMMENT} />
            </button>
            <button
              type="button"
              className="btn btn-light ms-1"
              title={this.props.tt?.("editor_insert_abc")}
              data-tutorial-id="full-editor-abc"
              disabled={!this.isEditable}
              onClick={this.handleNotationClick}
            >
              <Icon type={IconType.NOTATION} />
            </button>
          </div>
        )}
        <div className="editor-iframe-container pp-flip-perspective" ref={this.setSwipeContainerRef}>
          {/* Prev/next pages sit behind the current page and are revealed as it
              rotates away during a page turn (mirrors praiseprojector.ts). */}
          {renderNeighborPages && (
            <div className="wysiwyg-page wysiwyg-page-prev" ref={this.setPrevPageRef}>
              <div className="wysiwyg-host" ref={this.setPrevHostRef} role="presentation" />
            </div>
          )}
          {renderNeighborPages && (
            <div className="wysiwyg-page wysiwyg-page-next" ref={this.setNextPageRef}>
              <div className="wysiwyg-host" ref={this.setNextHostRef} role="presentation" />
            </div>
          )}
          <div className="wysiwyg-page wysiwyg-page-current" ref={this.setCurrentPageRef}>
            <div className="wysiwyg-host" ref={this.setChordProHostRef} role="presentation" />
          </div>
        </div>
      </div>
    );
  };

  renderChordProTab = () => {
    const { chordProText, rawDraft, notationIssue } = this.state;
    return (
      <textarea
        className="editor-textarea"
        value={rawDraft ?? convertChordProNotation(chordProText, this.storedSystem, this.workingSystem, "S", this.rawAbcSystem).text}
        onChange={this.handleChordProTextareaChange}
        aria-label={this.props.t?.("ChordProCodeEditor")}
        aria-invalid={!!notationIssue}
        readOnly={!this.isEditable}
      />
    );
  };

  renderMetaTab = () => {
    const { metaData, metaDrafts, notationIssue } = this.state;
    const t = this.props.t || ((key: string) => key);

    // Common ChordPro metadata tags in order with their localization keys
    const metaTags: Array<{ tag: string; labelKey: StringKey }> = [
      { tag: "title", labelKey: "MetaTitle" },
      { tag: "subtitle", labelKey: "MetaSubtitle" },
      { tag: "artist", labelKey: "MetaArtist" },
      { tag: "composer", labelKey: "MetaComposer" },
      { tag: "lyricist", labelKey: "MetaLyricist" },
      { tag: "copyright", labelKey: "MetaCopyright" },
      { tag: "album", labelKey: "MetaAlbum" },
      { tag: "year", labelKey: "MetaYear" },
      { tag: "key", labelKey: "MetaKey" },
      { tag: "time", labelKey: "MetaTime" },
      { tag: "tempo", labelKey: "MetaTempo" },
      { tag: "duration", labelKey: "MetaDuration" },
      { tag: "capo", labelKey: "MetaCapo" },
    ];

    return (
      <div className="meta-table-container">
        <table className="table table-striped table-bordered table-sm">
          <thead>
            <tr>
              <th>{t("MetaDataName")}</th>
              <th>{t("MetaDataValue")}</th>
            </tr>
          </thead>
          <tbody>
            <tr data-tutorial-id="full-editor-song-language">
              <td>{t("SongLanguage")}</td>
              <td>
                <SongLanguageSelect
                  value={this.props.song?.Language ?? "hu"}
                  frequent={this.props.frequentSongLanguages}
                  disabled={!this.isEditable || !this.props.onSongLanguageChange}
                  onChange={(code) => this.props.onSongLanguageChange?.(code)}
                />
              </td>
            </tr>
            {metaTags.map(({ tag, labelKey }) => {
              const stored = metaData.get(tag) || "";
              const draft = metaDrafts.get(tag);
              // An edit made elsewhere (song text, WYSIWYG) replaces the draft.
              const invalidKey = tag === "key" && !!notationIssue;
              const value = draft != null && (invalidKey || draft.trim() === stored) ? draft : stored;
              return (
                <tr key={tag}>
                  <td>{t(labelKey)}</td>
                  <td>
                    <input
                      type="text"
                      className="form-control form-control-sm"
                      value={value}
                      onChange={(e) => this.handleMetaChange(tag, e.target.value)}
                      onBlur={() => this.handleMetaBlur(tag)}
                      readOnly={!this.isEditable || (!!notationIssue && !invalidKey)}
                      aria-invalid={invalidKey}
                      aria-label={t(labelKey)}
                      data-meta-tag={tag}
                      ref={
                        tag === "title"
                          ? (el) => {
                              this.titleInputRef = el;
                            }
                          : undefined
                      }
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  /** Corner badge on the edit button: the notation the editor works in. Absolutely positioned, so the tabs keep their place. */
  private renderNotationBadge(t: (key: StringKey) => string) {
    const german = this.workingSystem === "G";
    const fallback = this.workingSystem !== this.props.editorChordSystem;
    const label = t(german ? "ChordNotationGermanLabel" : "ChordNotationStandardLabel");
    const open = this.props.onOpenChordSystemSettings;
    const title = open ? [label, t("ChordNotationBadgeOpenSettings")].join("\n") : label;
    const className = `editor-notation-badge${fallback ? " editor-notation-badge-fallback" : ""}`;
    const text = german ? "H" : "B";
    return open ? (
      <button type="button" className={className} title={title} aria-label={title} data-tutorial-id="full-editor-notation" onClick={open}>
        {text}
      </button>
    ) : (
      <span className={className} title={title} aria-label={title} role="img" data-tutorial-id="full-editor-notation">
        {text}
      </span>
    );
  }

  render() {
    const { activeTab, notationIssue, notationFallback } = this.state;
    const { song, compareBase, previewOnly } = this.props;
    const t = this.props.t || ((key: string) => key);
    const isCompareMode = !!compareBase;
    const hideTabs = isCompareMode || previewOnly;
    const editLocked = !this.isEditable ? this.props.editLocked : undefined;
    const editButtonTitle = editLocked ?? t(this.isEditable ? "ExitEditMode" : "Edit");
    const editButtonClass = this.isEditable ? "btn btn-light btn-active" : "btn btn-light";
    const hasContent = !!song;
    const notice = notationIssue ?? notationFallback;

    return (
      <div className="chordpro-editor-container">
        {/* Hide tabs in compare/diff mode or previewOnly like C# hides editorTab with Size(0,1) */}
        {!hideTabs && (
          <div className="editor-tabs-header">
            <button
              type="button"
              className={`${editButtonClass} edit-toggle-button`}
              title={editButtonTitle}
              disabled={(!hasContent && !this.isEditable) || !!editLocked}
              onClick={this.handleEditToggle}
            >
              <Icon type={IconType.EDIT} />
            </button>
            {song && this.props.editorChordSystem && this.renderNotationBadge(t)}
            <EditorTabs activeTab={activeTab} onTabChange={this.handleTabChange} t={t} />
          </div>
        )}
        {notice && (
          <div className="alert alert-warning py-1 mb-0" role={notationIssue ? "alert" : "status"}>
            {t(notationIssue ? "ChordNotationConversionError" : "ChordNotationFallback")
              .replace("{line}", String(notice.line))
              .replace("{token}", notice.token.trim())}
          </div>
        )}
        <div className="tab-content flex-grow-1">
          {!song && !hideTabs && (
            <div className="empty-state">
              <p className="text-muted">{t("NoSongSelected")}</p>
            </div>
          )}
          {song && activeTab === "wysiwyg" && this.renderWysiwygTab()}
          {song && !hideTabs && activeTab === "meta" && this.renderMetaTab()}
          {song && !hideTabs && activeTab === "chordpro" && this.renderChordProTab()}
        </div>
      </div>
    );
  }
}

// HOC to inject localization into class component
const ChordProEditorWithLocalization = React.forwardRef<ChordProEditor, Omit<ChordProEditorProps, "t" | "tt" | "language" | "chordProSlow">>(
  (props, ref) => {
    const { t, language } = useLocalization();
    const { tt } = useTooltips();
    const { showConfirm, showMessage } = useMessageBox();
    const { settings, updateSettingWithAutoSave } = useSettings();
    const getAdaptiveChordProSlow = React.useCallback(
      () =>
        (props.pageTurnMode === "auto" || (props.pageTurnMode === undefined && !!props.performanceAdaptivePaging)) &&
        getClientPerformanceSnapshot().chordProSlow,
      [props.pageTurnMode, props.performanceAdaptivePaging]
    );
    const chordProSlow = React.useSyncExternalStore(subscribeClientPerformance, getAdaptiveChordProSlow, getAdaptiveChordProSlow);
    return (
      <ChordProEditor
        {...props}
        editorChordSystem={props.onTextChange ? ((props.settings ?? settings)?.editorChordSystem ?? "G") : undefined}
        onChordNotationPasteError={(issue) =>
          showMessage(
            t("SettingsEditorChordSystem"),
            t("ChordNotationPasteError").replace("{line}", String(issue.line)).replace("{token}", issue.token.trim())
          )
        }
        frequentSongLanguages={
          props.frequentSongLanguages === undefined ? frequentSongLanguagesOf(props.settings ?? settings) : props.frequentSongLanguages
        }
        onSongLanguageChange={
          props.onSongLanguageChange
            ? (code) => {
                props.onSongLanguageChange?.(code);
                const filter = normalizeSongLanguageFilter((props.settings ?? settings)?.songLanguageFilter);
                if (!matchesSongLanguage(code, filter)) {
                  showConfirm(
                    t("SongLanguageFilter"),
                    t("AddSongLanguageToFilterMessage").replace("{0}", songLanguageName(code, language)),
                    () => {
                      const current = readSongLanguageSettings().songLanguageFilter;
                      if (current !== null && !current.includes(code))
                        updateSettingWithAutoSave("songLanguageFilter", toggleSongLanguageFilter(current, code));
                    },
                    undefined,
                    { confirmText: t("Add"), cancelText: t("No") }
                  );
                }
              }
            : undefined
        }
        t={t}
        tt={tt}
        language={language}
        chordProSlow={chordProSlow}
        confirmDiscardChordChanges={(discard) =>
          showConfirm(t("Confirm"), t("AskDiscardChanges"), discard, undefined, { confirmText: t("DiscardChanges"), confirmDanger: true })
        }
        ref={ref as React.Ref<ChordProEditor>}
      />
    );
  }
);

ChordProEditorWithLocalization.displayName = "ChordProEditorWithLocalization";

export default ChordProEditorWithLocalization;
export { ChordProEditor };
