import React, { useState, useCallback, useMemo, useRef, useEffect, Suspense, lazy } from "react";
import { DocumentImporter } from "../../services/DocumentImporter";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import { ChordProConverter } from "../../services/ChordProConverter";
import { ImportLines } from "../../../db-common/ImportLine";
import { ChordMap, ChordDetectionMode, ChordNormalizer } from "../../../db-common/ChordMap";
import { Song } from "../../../db-common/Song";
import { ChordProDocument, getChordSystem } from "../../../chordpro/chordpro_base";
import { abcToChordProSong, looksLikeAbc, mapOutsideAbcBlocks } from "../../../chordpro/abc-import";
import { importMusicXml } from "../../services/musicXmlImport";
import { ChordSelector } from "../../../chordpro/chord_selector";
import { ChordDetails } from "../../../chordpro/note_system";
import { Database } from "../../../db-common/Database";
import ChordProEditorComponent from "../ChordProEditor/ChordProEditor";
import { ChordProEditor } from "../ChordProEditor/ChordProEditor";
import { setEditedSong } from "../../state/CurrentSongStore";
import MessageBox from "../MessageBox";
import { ContextMenu, ContextMenuItem } from "../ContextMenu/ContextMenu";
import { useLocalization, StringKey } from "../../localization/LocalizationContext";
import { ensureChordProAssets } from "../../utils/loadChordProAssets";
import type { ImportDecision } from "../CompareDialog";
import "./SongImporterWizard.css";
import ImportSourcePreview, { importSourceKind } from "./ImportSourcePreview";
import { ChordBoxType, ChordDrawer } from "../../../chordpro/chord_drawer";
import { defaultDisplayProperties } from "../../../chordpro/chordpro_styles";
import { NoteHitBox } from "../../../chordpro/ui_base";
import { readSongLanguageSettings } from "../../../common/song-language-settings";
import { isSongLanguage } from "../../../common/song-language";
import { PP_CONV_AUDIO_OPERATION, PP_CONV_MAX_UPLOAD_BYTES } from "../../../common/pp-conv";
import { useSettings } from "../../contexts/SettingsContext";
import { usePpConvService, type PpConvStatus } from "../../hooks/usePpConvService";
import { isAbortError, PpConvError, type PpConvJob } from "../../services/ppConv/ppConvClient";
import {
  isPictureFile,
  PDF_TEXT_METHOD,
  ppConvImportMethods,
  ppConvInputSuffixes,
  ppConvRecordingAccept,
  ppConvResultFiles,
  recordingKind,
  RemainingTimeEstimator,
} from "../../services/ppConv/ppConvImport";
import { ppConvErrorText, ppConvStatusText } from "../../services/ppConv/ppConvStatusText";
import { formatInstallerDuration, PP_CONV_PHASE_KEYS } from "../../services/ppConv/ppConvLocalService";
import { usePpConvServiceFlow, type ServicePrompt, type ServicePromptAnswer } from "./usePpConvServiceFlow";
import { useFitWizardHeader } from "./useFitWizardHeader";
import { useBackLayer } from "../../utils/useBackLayer";

const CompareDialog = lazy(() => import("../CompareDialog"));

const IMPORT_CHORD_SELECTOR_IDS = {
  baseNoteSelector: "song-import-baseNoteSel",
  bassNoteSelector: "song-import-bassNoteSel",
  modifierSelector: "song-import-modifier",
  customSpan: "song-import-customSpan",
  subscript: "song-import-subscript",
  baseNoteSpan: "song-import-baseNoteSpan",
  steps: "song-import-steps",
  notes: "song-import-notes",
  guitarChordBox: "song-import-guitarChordBox",
  pianoChordBox: "song-import-pianoChordBox",
  musicChordBox: "song-import-musicChordBox",
  applySelector: "song-import-applySelector",
} as const;

/** Imported songs are created in this chord system (see handleSaveAndRestart). */
const IMPORT_CHORD_SYSTEM = "G";

/** The wizard's steps, as the header names them ("1. …": the number is drawn apart). */
const WIZARD_STEPS: StringKey[] = [
  "SongImportTabFileSelection",
  "SongImportTabLineClassification",
  "SongImportTabChordNormalization",
  "SongImportTabChordProEditor",
];

/** Files loaded straight into the ChordPro editor without line classification. */
const DIRECT_EXTENSIONS = [".chp", ".abc", ".musicxml", ".xml", ".mxl"];

function fileExtension(name: string) {
  return name.substring(name.lastIndexOf(".")).toLowerCase();
}

function mayUsePpConv(file: File): boolean {
  return !DocumentImporter.isSupportedFile(file.name) || fileExtension(file.name) === ".pdf";
}

/** A file pp-conv may read before its operations are known: a PDF, a picture or a recording. */
function isPpConvCandidate(file: File): boolean {
  return fileExtension(file.name) === ".pdf" || isPictureFile(file.name) || !!recordingKind(file.name, file.type);
}

const IMPORT_METHOD_LABELS: Record<string, StringKey> = {
  [PDF_TEXT_METHOD]: "SongImportMethodText",
  auto: "SongImportMethodAuto",
  chords: "SongImportMethodChords",
  "chords-split": "SongImportMethodChordsSplit",
  score: "SongImportMethodScore",
  [PP_CONV_AUDIO_OPERATION]: "SongImportMethodAudio",
};

/** The progress stages pp-conv reports, as the importer names them. */
function conversionStageKey(stage: string): StringKey | null {
  if (stage.startsWith("audiveris")) return "SongImportStageScore";
  switch (stage) {
    case "queued":
      return "SongImportStageQueued";
    case "starting":
    case "plan":
      return "SongImportStageStarting";
    case "detect":
      return "SongImportStageDetect";
    case "download-model":
      return "SongImportStageDownloadModel";
    case "load-model":
      return "SongImportStageLoadModel";
    case "download-audio-model":
      return "SongImportStageDownloadModel";
    case "import-audio-model":
    case "transfer-lyric-model":
      return "SongImportStageCopyModel";
    case "load-whisper":
    case "load-lyric-model":
      return "SongImportStageLoadModel";
    case "decode-audio":
    case "read-audio-tags":
    case "prepare-vocals":
    case "resample-vocals":
    case "prepare-vocal-clips":
      return "SongImportStagePrepareAudio";
    case "recognize-audio-chords":
      return "SongImportStageAudioChords";
    case "detect-beats":
      return "SongImportStageAudioBeats";
    case "separate-vocals":
      return "SongImportStageSeparateVocals";
    case "recognize-singing":
    case "recognize-vocals":
    case "recognize-vocal-clips":
      return "SongImportStageTranscribe";
    case "prepare-lyric-review":
    case "review-lyrics":
      return "SongImportStageReviewLyrics";
    case "align-lyrics":
      return "SongImportStageAlignLyrics";
    case "render-pdf":
      return "SongImportStageRenderPdf";
    case "prepare-image":
    case "preparing":
      return "SongImportStagePrepare";
    case "prompt":
    case "generate":
      return "SongImportStageReading";
    case "process-result":
    case "align-chords":
      return "SongImportStageAlignChords";
    case "write":
    case "done":
      return "SongImportStageWrite";
    default:
      return null;
  }
}

function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function conversionRouteKey(route: string | null): StringKey | undefined {
  switch (route) {
    case "score":
      return "SongImportDetectedScore";
    case "chords-auto":
      return "SongImportDetectedChords";
    case PP_CONV_AUDIO_OPERATION:
      return "SongImportDetectedAudio";
  }
}

interface FileConversion {
  fileName: string;
  job: PpConvJob | null;
  started: number;
  /** The estimated seconds still needed, counted down every second; null while there is too little progress to tell. */
  remaining: number | null;
}

/** Songs produced by a conversion and imported one after the other. */
interface ConvertedImport {
  source: File;
  method: string;
  songs: File[];
  /** The song being imported. */
  index: number;
  /** The route chosen by automatic recognition. */
  route: string | null;
}

interface SourceViewPreference {
  visible: boolean;
  /** The source panel's share of the editor area, in percent. */
  width: number;
}

const SOURCE_VIEW_KEY = "pp-import-source-view";

function readSourceViewPreference(): SourceViewPreference {
  try {
    const stored = JSON.parse(localStorage.getItem(SOURCE_VIEW_KEY) ?? "null") as Partial<SourceViewPreference> | null;
    const width = typeof stored?.width === "number" && stored.width >= 20 && stored.width <= 75 ? stored.width : 40;
    return { visible: stored?.visible === true, width };
  } catch {
    return { visible: false, width: 40 };
  }
}

function writeSourceViewPreference(preference: SourceViewPreference) {
  try {
    localStorage.setItem(SOURCE_VIEW_KEY, JSON.stringify(preference));
  } catch {
    // Not kept: the view still works for this import.
  }
}

function looksLikeChordPro(text: string): boolean {
  const doc = new ChordProDocument(getChordSystem("G"), text);
  for (const key of ChordProDocument.metaDataDirectives) {
    if (doc.getMeta(key)) return true;
  }
  for (const line of doc.lines) {
    if (line.chords.length) return true;
  }
  return false;
}

interface SongImporterWizardProps {
  database: Database;
  onClose: () => void;
  onSongImported?: (song: Song) => void;
  initialFiles?: File[];
  /** Closes the importer and opens Settings → New songs and importing. */
  onOpenImportSettings?: () => void;
}

/**
 * Complete port of C# SongImporterForm to React/TypeScript
 * 4-step wizard for importing songs from documents
 */
export const SongImporterWizard: React.FC<SongImporterWizardProps> = ({ database, onClose, onSongImported, initialFiles, onOpenImportSettings }) => {
  useUnsavedChanges(true);
  const { t } = useLocalization();
  const normalizedChordSystem = getChordSystem("G");

  const format = useCallback((key: StringKey, ...args: string[]) => args.reduce((text, arg, index) => text.replace(`{${index}}`, arg), t(key)), [t]);

  const getLineTypeLabel = useCallback(
    (lineType?: string | null) => {
      switch (lineType) {
        case "title":
          return t("SongImportLineTypeTitle");
        case "chord":
          return t("SongImportLineTypeChord");
        case "lyrics":
          return t("SongImportLineTypeLyrics");
        case "comment":
          return t("SongImportLineTypeComment");
        default:
          return t("SongImportLineTypeUnset");
      }
    },
    [t]
  );
  // Wizard state
  const [currentTab, setCurrentTab] = useState(0);

  // File selection state (Tab 0)
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isReadingScore, setIsReadingScore] = useState(false);
  const importControllerRef = useRef<AbortController | null>(null);
  const [importedFiles, setImportedFiles] = useState<File[]>([]);

  // Pictures, recordings and optionally PDFs are read by pp-conv.
  const { settings, updateSettingWithAutoSave } = useSettings();
  const ppConvUrl = settings?.ppConvUrl ?? "";
  const {
    client: ppConvClient,
    status: ppConvStatus,
    check: checkPpConv,
    ensure: ensurePpConv,
  } = usePpConvService(ppConvUrl, settings?.ppConvToken ?? "");
  // Starting, updating and checking the service when the importer opens; its questions have their own dialog.
  const [servicePrompt, setServicePrompt] = useState<(ServicePrompt & { resolve: (answer: ServicePromptAnswer) => void }) | null>(null);
  const askService = useCallback(
    (prompt: ServicePrompt, signal?: AbortSignal) =>
      new Promise<ServicePromptAnswer>((resolve) => {
        if (signal?.aborted) {
          resolve("cancel");
          return;
        }
        const finish = (answer: ServicePromptAnswer) => {
          signal?.removeEventListener("abort", cancel);
          setServicePrompt((current) => (current?.resolve === finish ? null : current));
          resolve(answer);
        };
        const cancel = () => finish("cancel");
        signal?.addEventListener("abort", cancel, { once: true });
        setServicePrompt({ ...prompt, resolve: finish });
      }),
    []
  );
  const serviceFlow = usePpConvServiceFlow({
    client: ppConvClient,
    status: ppConvStatus,
    check: checkPpConv,
    autoStart: settings?.ppConvAutoStart === true,
    enableAutoStart: () => updateSettingWithAutoSave("ppConvAutoStart", true),
    ask: askService,
  });
  const { pending: servicePending, checkVisionModel } = serviceFlow;
  const ppConvOperations = ppConvStatus.state === "ready" ? ppConvStatus.service.operations : null;
  const [importMethod, setImportMethod] = useState("");
  const [conversion, setConversion] = useState<FileConversion | null>(null);
  const [conversionNow, setConversionNow] = useState(0);
  const [conversionError, setConversionError] = useState<string | null>(null);
  // The result of the last conversion; the source stays selected, so going back
  // to the first step can send it again with another method.
  const [converted, setConverted] = useState<ConvertedImport | null>(null);
  const importMethods = useMemo(
    () =>
      selectedFile && ppConvOperations && mayUsePpConv(selectedFile)
        ? ppConvImportMethods(selectedFile.name, ppConvOperations, selectedFile.type)
        : [],
    [ppConvOperations, selectedFile]
  );
  const effectiveImportMethod = importMethods.includes(importMethod) ? importMethod : (importMethods[0] ?? "");
  const pictureSuffixes = ppConvOperations ? ppConvInputSuffixes(ppConvOperations).filter(isPictureFile) : [];
  const recordingAccept = ppConvOperations ? ppConvRecordingAccept(ppConvOperations) : [];

  // Line classification state (Tab 1)
  const [allLines, setAllLines] = useState<ImportLines>(new ImportLines());
  const [selectedLines, setSelectedLines] = useState<Set<number>>(new Set());
  const [filteredLines, setFilteredLines] = useState<ImportLines>(new ImportLines());

  // Long press tracking
  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isLongPressRef = useRef(false);

  // Chord normalization state (Tab 2)
  const [chordMap, setChordMap] = useState<ChordMap>(new ChordMap());
  const [autoChordMap, setAutoChordMap] = useState<ChordMap>(new ChordMap());
  const [manualEditedChords, setManualEditedChords] = useState<Set<string>>(new Set());
  const [flashingChords, setFlashingChords] = useState<Set<string>>(new Set());
  const [useHMode, setUseHMode] = useState<ChordDetectionMode>(-1);
  const [lcMollMode, setLcMollMode] = useState<ChordDetectionMode>(-1);
  const [selectedChord] = useState<string | null>(null);

  // ChordPro editor state (Tab 3)
  const [generatedChordPro, setGeneratedChordPro] = useState("");
  const [isChordProDirectFlow, setIsChordProDirectFlow] = useState(false);
  const [editorSong, setEditorSong] = useState<Song | null>(null);
  const [importLanguage, setImportLanguage] = useState(() => readSongLanguageSettings().defaultSongLanguage);
  // The original file beside the editor: shown or not, and its width, kept for the next import.
  const [sourceView, setSourceView] = useState(readSourceViewPreference);
  const sourceSplitRef = useRef<HTMLDivElement>(null);
  const headerRef = useFitWizardHeader();
  const sourceFile = converted?.source ?? selectedFile;
  const sourceKind = sourceFile ? importSourceKind(sourceFile, converted?.method === PP_CONV_AUDIO_OPERATION) : null;
  const sourceVisible = sourceView.visible && !!sourceKind;
  // While the splitter is dragged the width is not stored: only when the drag ends.
  const updateSourceView = useCallback((change: Partial<SourceViewPreference>, keep = true) => {
    setSourceView((current) => {
      const next = { ...current, ...change };
      if (keep) writeSourceViewPreference(next);
      return next;
    });
  }, []);
  const keepSourceView = useCallback(() => updateSourceView({}), [updateSourceView]);

  // MessageBox state
  const [messageBox, setMessageBox] = useState<{
    title?: string;
    message: React.ReactNode;
    onConfirm: () => void;
    onCancel: () => void;
    confirmText?: string;
    showCancel?: boolean;
  } | null>(null);

  // ContextMenu state
  const [contextMenu, setContextMenu] = useState<{
    items: ContextMenuItem[];
    position: { x: number; y: number };
    onSelect: (value: string) => void;
  } | null>(null);

  // CompareDialog state for similarity check when saving imported songs
  const [compareDialogState, setCompareDialogState] = useState<{
    song: Song;
    similarSongs: Song[];
    onDecision: (decision: ImportDecision) => void;
  } | null>(null);

  // Refs
  const chordProEditorRef = useRef<ChordProEditor>(null);
  const [invalidChordDraft, setInvalidChordDraft] = useState(false);
  const useHInputRef = useRef<HTMLInputElement>(null);
  const lcMollInputRef = useRef<HTMLInputElement>(null);
  const chordFlashTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const chordSelectorHostRef = useRef<HTMLDivElement>(null);
  const chordSelectorRef = useRef<ChordSelector | null>(null);
  const chordDrawerRef = useRef<ChordDrawer | null>(null);
  const activeChordSelectorTargetRef = useRef<string | null>(null);
  const processedInitialFilesKeyRef = useRef<string | null>(null);
  const beginImport = useCallback(() => {
    importControllerRef.current?.abort();
    const controller = new AbortController();
    importControllerRef.current = controller;
    setIsReadingScore(false);
    setConversion(null);
    setConversionError(null);
    setMessageBox(null);
    return controller.signal;
  }, []);
  useEffect(
    () => () => {
      importControllerRef.current?.abort();
      // React StrictMode replays mount effects; let that replay restart the
      // initial batch after cancelling the first worker.
      processedInitialFilesKeyRef.current = null;
    },
    []
  );

  // Services
  const documentImporter = useRef(new DocumentImporter());

  // ABC blocks write note chords and inline fields in brackets ([CEG], [K:G]):
  // neither collected nor rewritten as ChordPro chords.
  const collectChordsFromChordPro = useCallback((text: string): Set<string> => {
    const chords = new Set<string>();
    mapOutsideAbcBlocks(text, (chordPro) => {
      for (const match of chordPro.matchAll(/\[([^\]\r\n]+)\]/g)) {
        const chord = (match[1] || "").trim();
        if (chord) chords.add(chord);
      }
      return chordPro;
    });
    return chords;
  }, []);

  const normalizeChordProChords = useCallback((text: string, map: ChordMap): string => {
    return mapOutsideAbcBlocks(text, (chordPro) =>
      chordPro.replace(/\[([^\]\r\n]+)\]/g, (full, rawChord: string) => {
        const chord = (rawChord || "").trim();
        // An emptied field deletes the chord (the automatic map keeps unreadable ones as written).
        const normalized = map.get(chord);
        return normalized !== undefined && !normalized.trim() ? "" : `[${normalized ?? chord}]`;
      })
    );
  }, []);

  const triggerChordFlash = useCallback((changedKeys: Iterable<string>) => {
    const next = new Set(changedKeys);
    if (next.size === 0) return;

    setFlashingChords(next);
    if (chordFlashTimeoutRef.current) {
      clearTimeout(chordFlashTimeoutRef.current);
    }
    chordFlashTimeoutRef.current = setTimeout(() => {
      setFlashingChords(new Set());
      chordFlashTimeoutRef.current = null;
    }, 700);
  }, []);

  const getUnknownNormalizedChords = useCallback(() => {
    return chordMap
      .getEntries()
      .filter(([, normalized]) => {
        const value = normalized.trim();
        return value.length > 0 && normalizedChordSystem.identifyChord(value) == null;
      })
      .map(([original, normalized]) => ({ original, normalized: normalized.trim() }));
  }, [chordMap, normalizedChordSystem]);

  const buildChordNormalizationState = useCallback(
    (
      chords: Set<string>,
      requestedHMode: ChordDetectionMode,
      requestedLcMollMode: ChordDetectionMode,
      preserveExistingValues: boolean,
      flashChanges: boolean
    ) => {
      const result = ChordNormalizer.createChordMap(chords, requestedHMode, requestedLcMollMode);

      setUseHMode(result.hMode);
      setLcMollMode(result.lcMollMode);
      const nextAutoMap = result.map ?? new ChordMap();
      const nextManuals = preserveExistingValues
        ? new Set(Array.from(manualEditedChords).filter((key) => nextAutoMap.get(key) !== undefined))
        : new Set<string>();
      const nextChordMap = new ChordMap();
      const preservedValues = preserveExistingValues ? new Map(chordMap.getEntries()) : new Map<string, string>();

      for (const [key, value] of nextAutoMap.getEntries()) {
        nextChordMap.set(key, nextManuals.has(key) ? (preservedValues.get(key) ?? value) : value);
      }

      setAutoChordMap(nextAutoMap);
      setManualEditedChords(nextManuals);
      setChordMap(nextChordMap);

      if (flashChanges) {
        const changedKeys = new Set<string>();
        for (const [key, value] of nextChordMap.getEntries()) {
          if ((chordMap.get(key) ?? "") !== value) {
            changedKeys.add(key);
          }
        }

        triggerChordFlash(changedKeys);
      }
    },
    [chordMap, manualEditedChords, triggerChordFlash]
  );

  const getCurrentChordSet = useCallback(() => {
    return isChordProDirectFlow ? collectChordsFromChordPro(generatedChordPro) : ChordProConverter.collectChords(filteredLines);
  }, [collectChordsFromChordPro, filteredLines, generatedChordPro, isChordProDirectFlow]);

  const startChordProNormalizationFlow = useCallback(
    (rawChordPro: string, fromRecording = false) => {
      const chords = collectChordsFromChordPro(rawChordPro);
      setGeneratedChordPro(rawChordPro);
      setIsChordProDirectFlow(true);
      buildChordNormalizationState(chords, fromRecording ? 1 : -1, fromRecording ? 0 : -1, false, false);
      setCurrentTab(2);
    },
    [buildChordNormalizationState, collectChordsFromChordPro]
  );

  /** ABC text: header metadata moves into the song, the notation becomes a score block. */
  const startAbcImportFlow = useCallback(
    (abcText: string) => startChordProNormalizationFlow(abcToChordProSong(abcText, IMPORT_CHORD_SYSTEM)),
    [startChordProNormalizationFlow]
  );

  /** Score/ChordPro files use the notation path for selection, drop and batches. */
  const startDirectFlow = useCallback(
    async (file: File, signal: AbortSignal, fromRecording = false) => {
      if (signal.aborted) return true;
      const ext = fileExtension(file.name);
      if (!DIRECT_EXTENSIONS.includes(ext)) {
        setIsReadingScore(false);
        return false;
      }
      // A failed import must not leave a previous file's editor reachable.
      setCurrentTab(0);
      setIsChordProDirectFlow(false);
      setGeneratedChordPro("");
      setEditorSong(null);
      setIsReadingScore(true);
      try {
        if ([".musicxml", ".xml", ".mxl"].includes(ext)) {
          const result = await importMusicXml(file, signal);
          if (signal.aborted) return true;
          startAbcImportFlow(result.abc);
          if (result.warnings.length)
            setMessageBox({
              title: t("SongImportMusicXmlWarningsTitle"),
              message: format("SongImportMusicXmlWarningsMessage", String(result.warnings.length)) + "\n\n" + result.warnings.slice(0, 8).join("\n"),
              onConfirm: () => setMessageBox(null),
              onCancel: () => setMessageBox(null),
            });
        } else {
          const text = await file.text();
          if (signal.aborted) return true;
          if (ext === ".abc") startAbcImportFlow(text);
          else {
            if (fromRecording) {
              const language = /^\{language: *([a-z]{2}) *\}\r?$/m.exec(text)?.[1];
              setImportLanguage(isSongLanguage(language) ? language : readSongLanguageSettings().defaultSongLanguage);
            }
            startChordProNormalizationFlow(text, fromRecording);
          }
        }
      } catch (error) {
        if (!signal.aborted)
          setMessageBox({
            title: t("SongImportErrorTitle"),
            message: format("SongImportParseErrorWithDetails", error instanceof Error ? error.message : String(error)),
            onConfirm: () => setMessageBox(null),
            onCancel: () => setMessageBox(null),
          });
      } finally {
        if (!signal.aborted) setIsReadingScore(false);
      }
      return true;
    },
    [format, startAbcImportFlow, startChordProNormalizationFlow, t]
  );

  /** A message linking to the import settings when the host can open that page. */
  const withPpConvSettingsLink = useCallback(
    (key: StringKey): React.ReactNode => {
      const page = `${t("Settings")} → ${t("SettingsGroupDatabase")} → ${t("SettingsPageImport")}`;
      const [before, after = ""] = t(key).split("{0}");
      if (!onOpenImportSettings) return `${before}${page}${after}`;
      return (
        <>
          {before}
          <button type="button" className="btn btn-link song-importer-settings-link" onClick={onOpenImportSettings}>
            {page}
          </button>
          {after}
        </>
      );
    },
    [onOpenImportSettings, t]
  );

  const showUnsupportedFile = useCallback(
    (file: File | undefined, status: PpConvStatus) => {
      const isRecording = !!file && !!recordingKind(file.name, file.type);
      const usesService = !!file && (isPictureFile(file.name) || isRecording);
      const fileName = file?.name ?? "";
      const message =
        !usesService || status.state === "ready"
          ? format(isRecording ? "SongImportAudioUnsupportedByService" : "SongImportUnsupportedFormatMessage", fileName)
          : status.state === "off" || status.state === "invalid-url"
            ? withPpConvSettingsLink("SongImportPpConvNotConfigured")
            : format("SongImportPpConvUnavailableMessage", ppConvStatusText(status, t, ppConvClient?.baseUrl ?? ppConvUrl).text);
      setMessageBox({
        title: t(usesService ? "SongImportPpConvUnavailableTitle" : "SongImportUnsupportedFormatTitle"),
        message,
        onConfirm: () => setMessageBox(null),
        onCancel: () => setMessageBox(null),
      });
    },
    [format, ppConvClient, ppConvUrl, t, withPpConvSettingsLink]
  );

  /** The service's result continues through the normal ChordPro or MusicXML importer. */
  const convertFileAndAdvance = useCallback(
    async (file: File, operation: string) => {
      const client = ppConvClient;
      if (!client) return;
      const signal = beginImport();
      const started = Date.now();
      setConverted(null);
      setConversion({ fileName: file.name, job: null, started, remaining: null });
      setConversionNow(started);
      // Progress reports come now and then, the estimate counts down every second in between.
      // A newer service sends its own estimate (it knows the stages ahead); otherwise the
      // estimate is extrapolated from the progress.
      const estimator = new RemainingTimeEstimator();
      const timer = window.setInterval(() => {
        const now = Date.now();
        const remaining = estimator.advance(now);
        setConversionNow(now);
        setConversion((current) => (current && current.remaining !== remaining ? { ...current, remaining } : current));
      }, 1000);
      try {
        if (!file.size) throw new Error(t("SongImportEmptyFile"));
        if (file.size > PP_CONV_MAX_UPLOAD_BYTES) throw new PpConvError("too-large", "The file is too large");
        if (["auto", "chords", "chords-split"].includes(operation) && !(await checkVisionModel(signal))) return;
        const data = await file.arrayBuffer();
        if (signal.aborted) return;
        const result = await client.convert(
          { data, name: file.name, mediaType: file.type, operation },
          {
            signal,
            onUpdate: (job) => {
              if (signal.aborted) return;
              const now = Date.now();
              const remaining =
                job.state === "running"
                  ? estimator.observe(now, job.percent, job.eta?.seconds ?? null)
                  : job.state === "queued" && job.eta
                    ? estimator.follow(now, job.eta.seconds)
                    : estimator.advance(now);
              setConversion((current) => current && { ...current, job, remaining });
            },
          }
        );
        if (signal.aborted) return;
        let files: File[];
        try {
          files = ppConvResultFiles(result, file.name);
        } catch (error) {
          console.error("Import", "Unusable conversion result", error);
          throw new Error(t("SongImportConversionInvalidOutput"));
        }
        setConversion(null);
        // The source stays in the batch; its songs are imported one by one.
        setConverted({ source: file, method: operation, songs: files, index: 0, route: result.job.detected ? result.job.route : null });
        setImportMethod(operation);
        await startDirectFlow(files[0], signal, operation === PP_CONV_AUDIO_OPERATION);
      } catch (error) {
        if (signal.aborted || isAbortError(error)) return;
        console.error("Import", "Conversion failed", error);
        const reason =
          error instanceof PpConvError && error.kind !== "failed" && error.kind !== "cancelled"
            ? ppConvErrorText(error, t, client.baseUrl)
            : error instanceof Error
              ? error.message
              : String(error);
        setConversionError(format("SongImportConversionFailed", reason));
      } finally {
        window.clearInterval(timer);
        if (!signal.aborted) setConversion(null);
      }
    },
    [beginImport, checkVisionModel, format, ppConvClient, startDirectFlow, t]
  );

  // A converted file can go back to the first step.
  const minTabIndex = isChordProDirectFlow && !converted ? 2 : 0;
  const chordModesResolved = useHMode >= 0 && lcMollMode >= 0;

  useEffect(() => {
    if (useHInputRef.current) {
      useHInputRef.current.indeterminate = useHMode < 0;
    }
  }, [useHMode]);

  useEffect(() => {
    if (lcMollInputRef.current) {
      lcMollInputRef.current.indeterminate = lcMollMode < 0;
    }
  }, [lcMollMode]);

  useEffect(() => {
    return () => {
      if (chordFlashTimeoutRef.current) {
        clearTimeout(chordFlashTimeoutRef.current);
      }
    };
  }, []);

  // === Tab 0: File Selection ===

  const handleFileSelect = useCallback(
    async (file: File) => {
      const signal = beginImport();
      if (!DocumentImporter.isSupportedFile(file.name)) {
        if (servicePending) {
          // The service is still starting or being checked: only a file it may read waits for Next.
          if (!isPpConvCandidate(file)) {
            showUnsupportedFile(file, ppConvStatus);
            return;
          }
        } else {
          const status = await ensurePpConv();
          if (signal.aborted) return;
          if (status.state !== "ready" || !ppConvImportMethods(file.name, status.service.operations, file.type).length) {
            showUnsupportedFile(file, status);
            return;
          }
        }
      }

      setSelectedFile(file);
      setImportedFiles([file]);
      setImportMethod("");
      if (converted?.method === PP_CONV_AUDIO_OPERATION) setImportLanguage(readSongLanguageSettings().defaultSongLanguage);
      setConverted(null);
      setIsChordProDirectFlow(false);

      // Auto-load ChordPro and ABC files
      await startDirectFlow(file, signal);
    },
    [beginImport, converted?.method, ensurePpConv, ppConvStatus, servicePending, showUnsupportedFile, startDirectFlow]
  );

  const parseFileAndAdvance = useCallback(
    async (file: File) => {
      const signal = beginImport();
      const reportError = (error: unknown) => {
        if (signal.aborted) return;
        console.error("Import", "Failed to parse document", error);
        let errorMessage = t("SongImportParseUnknownError");
        if (error instanceof Error) {
          const message = error.message.toLowerCase();
          if (message.includes("pdf") || message.includes("worker")) errorMessage = t("SongImportParsePdfError");
          else if (message.includes("unsupported file format")) errorMessage = t("SongImportParseUnsupportedError");
          else if (message.includes("network") || message.includes("fetch")) errorMessage = t("SongImportParseNetworkError");
          else if (message.includes("encoding") || message.includes("charset")) errorMessage = t("SongImportParseEncodingError");
          else errorMessage = format("SongImportParseErrorWithDetails", error.message);
        }
        setMessageBox({
          title: t("SongImportErrorTitle"),
          message: errorMessage,
          onConfirm: () => {
            if (!signal.aborted) setMessageBox(null);
          },
          onCancel: () => {
            if (!signal.aborted) setMessageBox(null);
          },
        });
      };
      const proceedToTab1 = async () => {
        if (signal.aborted) return;
        try {
          setIsChordProDirectFlow(false);
          const lines = await documentImporter.current.parseDocument(file, signal);
          if (signal.aborted) return;
          ChordProConverter.autoDetectLineTypes(lines);
          setAllLines(lines);
          setSelectedLines(new Set(Array.from({ length: lines.count }, (_, i) => i)));
          setCurrentTab(1);
        } catch (error) {
          reportError(error);
        }
      };

      try {
        // The same request covers direct scores, document extraction, format
        // detection and any later answer to a format-detection prompt.
        if ((await startDirectFlow(file, signal)) || signal.aborted) return;
        const ext = fileExtension(file.name);
        if ([".txt", ".html", ".htm"].includes(ext)) {
          const plainText = await documentImporter.current.readPlainText(file, signal);
          if (signal.aborted) return;
          // ABC goes first because its note chords also look like ChordPro.
          if (looksLikeAbc(plainText)) {
            setMessageBox({
              title: t("SongImportDetectedAbcTitle"),
              message: t("SongImportDetectedAbcMessage"),
              onConfirm: () => {
                if (signal.aborted) return;
                setMessageBox(null);
                startAbcImportFlow(plainText);
              },
              onCancel: () => {
                if (signal.aborted) return;
                setMessageBox(null);
                void proceedToTab1();
              },
            });
            return;
          }
          if (looksLikeChordPro(plainText)) {
            setMessageBox({
              title: t("SongImportDetectedChordProTitle"),
              message: t("SongImportDetectedChordProMessage"),
              onConfirm: () => {
                if (signal.aborted) return;
                setMessageBox(null);
                startChordProNormalizationFlow(plainText);
              },
              onCancel: () => {
                if (signal.aborted) return;
                setMessageBox(null);
                void proceedToTab1();
              },
            });
            return;
          }
        }
        await proceedToTab1();
      } catch (error) {
        reportError(error);
      }
    },
    [beginImport, format, startAbcImportFlow, startChordProNormalizationFlow, startDirectFlow, t]
  );

  const initialFilesKey = initialFiles?.map((file) => `${file.name}:${file.size}:${file.lastModified}`).join("|");

  const handleFileUpload = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files;
      if (files && files.length > 0) {
        // A dropped file may still be waiting for the service check: the chosen file wins.
        processedInitialFilesKeyRef.current = initialFilesKey ?? null;
        handleFileSelect(files[0]);
      }
    },
    [handleFileSelect, initialFilesKey]
  );

  const handleNextFromFileSelection = useCallback(async () => {
    if (!selectedFile) {
      setMessageBox({
        title: t("SongImportNoFileSelectedTitle"),
        message: t("SongImportNoFileSelectedMessage"),
        onConfirm: () => setMessageBox(null),
        onCancel: () => setMessageBox(null),
      });
      return;
    }

    // Another file chosen while the service is asked (which can take a while) wins.
    const signal = beginImport();
    let methods = importMethods;
    if (!DocumentImporter.isSupportedFile(selectedFile.name)) {
      const status = await ensurePpConv();
      if (signal.aborted) return;
      methods = status.state === "ready" ? ppConvImportMethods(selectedFile.name, status.service.operations, selectedFile.type) : [];
      if (!methods.length) {
        showUnsupportedFile(selectedFile, status);
        return;
      }
    } else if (!methods.length && ppConvClient && fileExtension(selectedFile.name) === ".pdf") {
      // A PDF chosen before the service answered: its methods come from the service (else its text is read).
      const status = await ensurePpConv();
      if (signal.aborted) return;
      if (status.state === "ready") methods = ppConvImportMethods(selectedFile.name, status.service.operations, selectedFile.type);
    }
    const method = methods.includes(importMethod) ? importMethod : (methods[0] ?? "");
    if (!method || method === PDF_TEXT_METHOD) {
      setConverted(null);
      await parseFileAndAdvance(selectedFile);
    } else if (converted && converted.source === selectedFile && converted.method === method) {
      // Back from a later step without changing the method: the result is still here.
      await startDirectFlow(converted.songs[converted.index], beginImport(), method === PP_CONV_AUDIO_OPERATION);
    } else {
      await convertFileAndAdvance(selectedFile, method);
    }
  }, [
    beginImport,
    converted,
    convertFileAndAdvance,
    ensurePpConv,
    importMethod,
    importMethods,
    parseFileAndAdvance,
    ppConvClient,
    selectedFile,
    showUnsupportedFile,
    startDirectFlow,
    t,
  ]);

  useEffect(() => {
    if (!initialFiles || !initialFilesKey) return;
    // Dropped or pasted files that may use pp-conv wait until it has answered (and was started
    // or updated if the user wanted): it decides the methods offered.
    const mayUseService = initialFiles.some(isPpConvCandidate);
    if (mayUseService && (ppConvStatus.state === "checking" || servicePending)) return;

    // Guard against effect re-runs caused by callback dependency identity changes.
    // Re-process only when the incoming initial file batch actually changes.
    if (processedInitialFilesKeyRef.current === initialFilesKey) return;
    processedInitialFilesKeyRef.current = initialFilesKey;

    const operations = ppConvStatus.state === "ready" ? ppConvStatus.service.operations : [];
    const supportedFiles = initialFiles.filter(
      (file) => DocumentImporter.isSupportedFile(file.name) || ppConvImportMethods(file.name, operations, file.type).length > 0
    );
    if (supportedFiles.length === 0) {
      beginImport();
      showUnsupportedFile(initialFiles[0], ppConvStatus);
      return;
    }

    const firstFile = supportedFiles[0];
    setImportedFiles(supportedFiles);
    setSelectedFile(firstFile);
    setImportMethod("");
    if (converted?.method === PP_CONV_AUDIO_OPERATION) setImportLanguage(readSongLanguageSettings().defaultSongLanguage);
    setConverted(null);
    setIsChordProDirectFlow(false);
    // A file the service can read waits on the first step, where its method is chosen (automatic by default).
    if (mayUsePpConv(firstFile) && ppConvImportMethods(firstFile.name, operations, firstFile.type).length) {
      beginImport();
      setCurrentTab(0);
    } else void parseFileAndAdvance(firstFile);
  }, [beginImport, converted?.method, initialFiles, initialFilesKey, parseFileAndAdvance, ppConvStatus, servicePending, showUnsupportedFile]);

  // === Tab 1: Line Classification ===

  const handleLineCheckToggle = useCallback((index: number) => {
    setSelectedLines((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(index)) {
        newSet.delete(index);
      } else {
        newSet.add(index);
      }
      return newSet;
    });
  }, []);

  const handleLineTypeBadgeClick = useCallback(
    (index: number) => {
      const line = allLines.get(index);
      if (!line) return;

      // Toggle between 'lyrics' and 'chord'
      if (line.line_type === "lyrics") {
        line.line_type = "chord";
      } else {
        line.line_type = "lyrics";
      }

      setAllLines(new ImportLines(allLines.getAll())); // Trigger re-render
    },
    [allLines]
  );

  const handleLineTypeBadgeLongPress = useCallback(
    (index: number, event: React.MouseEvent | React.TouchEvent) => {
      event.preventDefault();
      const line = allLines.get(index);
      if (!line) return;

      // Get position for context menu
      const rect = (event.target as HTMLElement).getBoundingClientRect();
      const position = {
        x: rect.left,
        y: rect.bottom + 5,
      };

      // Show context menu with all options
      const items: ContextMenuItem[] = [
        { label: t("SongImportLineTypeTitle"), value: "title" },
        { label: t("SongImportLineTypeChord"), value: "chord" },
        { label: t("SongImportLineTypeLyrics"), value: "lyrics" },
        { label: t("SongImportLineTypeComment"), value: "comment" },
      ];

      setContextMenu({
        items,
        position,
        onSelect: (value: string) => {
          line.line_type = value;
          setAllLines(new ImportLines(allLines.getAll())); // Trigger re-render
        },
      });
    },
    [allLines, setContextMenu, t]
  );

  const _handleLineTypeChange = useCallback(
    (lineType: string) => {
      // Apply to selected lines
      for (const index of selectedLines) {
        const line = allLines.get(index);
        if (line) {
          line.line_type = lineType;
        }
      }
      setAllLines(new ImportLines(allLines.getAll())); // Trigger re-render
    },
    [selectedLines, allLines]
  );

  const handleSelectAll = useCallback(() => {
    const newSet = new Set<number>();
    for (let i = 0; i < allLines.count; i++) {
      newSet.add(i);
    }
    setSelectedLines(newSet);
  }, [allLines]);

  const handleSelectNone = useCallback(() => {
    setSelectedLines(new Set());
  }, []);

  const handleSelectInvert = useCallback(() => {
    const newSet = new Set<number>();
    for (let i = 0; i < allLines.count; i++) {
      if (!selectedLines.has(i)) {
        newSet.add(i);
      }
    }
    setSelectedLines(newSet);
  }, [selectedLines, allLines]);

  const handleLyricsOnly = useCallback(() => {
    // Select all lines with 'lyrics' type, deselect others
    const newSet = new Set<number>();
    for (let i = 0; i < allLines.count; i++) {
      const line = allLines.get(i);
      if (line && line.line_type === "lyrics") {
        newSet.add(i);
      }
    }
    setSelectedLines(newSet);
  }, [allLines]);

  const handleNextFromLineClassification = useCallback(() => {
    // Filter only selected lines
    const selectedLinesArray = allLines.getAll().filter((_, index) => selectedLines.has(index));
    const filtered = new ImportLines(selectedLinesArray);
    setFilteredLines(filtered);

    // Collect chords and auto-detect normalization modes from selected lines only
    const chords = ChordProConverter.collectChords(filtered);
    buildChordNormalizationState(chords, -1, -1, false, false);
    setCurrentTab(2);
  }, [allLines, buildChordNormalizationState, selectedLines]);

  // === Tab 2: Chord Normalization ===

  const handleUseHChange = useCallback(
    (checked: boolean) => {
      buildChordNormalizationState(getCurrentChordSet(), checked ? 1 : 0, lcMollMode, true, true);
    },
    [buildChordNormalizationState, getCurrentChordSet, lcMollMode]
  );

  const handleLcMollChange = useCallback(
    (checked: boolean) => {
      buildChordNormalizationState(getCurrentChordSet(), useHMode, checked ? 1 : 0, true, true);
    },
    [buildChordNormalizationState, getCurrentChordSet, useHMode]
  );

  const handleChordEdit = useCallback(
    (original: string, newValue: string) => {
      const automaticValue = autoChordMap.get(original) ?? original;

      setManualEditedChords((prev) => {
        const next = new Set(prev);
        if (newValue === automaticValue) next.delete(original);
        else next.add(original);
        return next;
      });

      setChordMap((prev) => {
        const updated = new ChordMap();
        for (const [k, v] of prev.getEntries()) {
          updated.set(k, v);
        }
        updated.set(original, newValue);
        return updated;
      });
    },
    [autoChordMap]
  );

  const handleResetChordNormalization = useCallback(() => {
    const reset = new ChordMap();
    const changedKeys = new Set<string>();
    for (const [key, value] of autoChordMap.getEntries()) {
      reset.set(key, value);
      if ((chordMap.get(key) ?? "") !== value) {
        changedKeys.add(key);
      }
    }

    setManualEditedChords(new Set());
    setChordMap(reset);
    triggerChordFlash(changedKeys);
  }, [autoChordMap, chordMap, triggerChordFlash]);

  const handleOpenChordSelector = useCallback(
    (original: string) => {
      const selector = chordSelectorRef.current;
      if (!selector) return;

      activeChordSelectorTargetRef.current = original;
      selector.setNoteSystem(normalizedChordSystem);
      selector.showDialog(chordMap.get(original) ?? original, false, false);
    },
    [chordMap, normalizedChordSystem]
  );

  useEffect(() => {
    let disposed = false;

    void ensureChordProAssets().then(() => {
      if (disposed || chordSelectorRef.current || !chordSelectorHostRef.current) return;

      const hostStyle = getComputedStyle(chordSelectorHostRef.current);
      const darkMode = document.documentElement.getAttribute("data-theme") === "dark";
      const displayProps = defaultDisplayProperties(darkMode);
      displayProps.backgroundColor = hostStyle.backgroundColor;
      displayProps.chordBoxColor = hostStyle.color;
      displayProps.lineColor = hostStyle.color;
      displayProps.tagColor = hostStyle.color;
      displayProps.cursorColor = hostStyle.color;

      const selector = new ChordSelector(
        normalizedChordSystem,
        chordSelectorHostRef.current,
        {
          onClose: (chord?: string) => {
            const target = activeChordSelectorTargetRef.current;
            activeChordSelectorTargetRef.current = null;
            if (target && chord) handleChordEdit(target, chord);
          },
          baseNoteSelector: IMPORT_CHORD_SELECTOR_IDS.baseNoteSelector,
          bassNoteSelector: IMPORT_CHORD_SELECTOR_IDS.bassNoteSelector,
          modifierSelector: IMPORT_CHORD_SELECTOR_IDS.modifierSelector,
          customSpan: IMPORT_CHORD_SELECTOR_IDS.customSpan,
          subscript: IMPORT_CHORD_SELECTOR_IDS.subscript,
          baseNoteSpan: IMPORT_CHORD_SELECTOR_IDS.baseNoteSpan,
          steps: IMPORT_CHORD_SELECTOR_IDS.steps,
          notes: IMPORT_CHORD_SELECTOR_IDS.notes,
          guitarChordBox: IMPORT_CHORD_SELECTOR_IDS.guitarChordBox,
          pianoChordBox: IMPORT_CHORD_SELECTOR_IDS.pianoChordBox,
          musicChordBox: IMPORT_CHORD_SELECTOR_IDS.musicChordBox,
          applySelector: IMPORT_CHORD_SELECTOR_IDS.applySelector,
        },
        (type: ChordBoxType, chord: string | ChordDetails, canvas: HTMLCanvasElement, variant: number) => {
          const drawer = chordDrawerRef.current;
          if (!drawer) return [];
          const hits: NoteHitBox[] = [];
          drawer.chordBoxDraw(type, chord, canvas, variant, undefined, hits);
          return hits;
        }
      );
      chordSelectorRef.current = selector;
      chordDrawerRef.current = new ChordDrawer(normalizedChordSystem, selector, false, displayProps);
    });

    return () => {
      disposed = true;
      if (chordSelectorRef.current?.inModal) chordSelectorRef.current.closeDialog();
      chordSelectorRef.current = null;
      chordDrawerRef.current = null;
    };
  }, [handleChordEdit, normalizedChordSystem]);

  const handleNextFromChordNormalization = useCallback(() => {
    if (!chordModesResolved) return;

    const unknownChords = getUnknownNormalizedChords();

    const proceedToEditor = () => {
      if (isChordProDirectFlow) {
        const normalizedChordPro = normalizeChordProChords(generatedChordPro, chordMap);
        setGeneratedChordPro(normalizedChordPro);
        setEditorSong(new Song(normalizedChordPro, "G", undefined, importLanguage));
        setCurrentTab(3);
        return;
      }

      const chordPro = ChordProConverter.convertToChordPro(filteredLines, chordMap);
      setGeneratedChordPro(chordPro);
      setEditorSong(new Song(chordPro, "G", undefined, importLanguage));
      setCurrentTab(3);
    };

    if (unknownChords.length > 0) {
      setMessageBox({
        title: t("SongImportUnknownChordConfirmTitle"),
        message: format("SongImportUnknownChordConfirmMessage", unknownChords.map(({ normalized }) => normalized).join(", ")),
        confirmText: t("Continue"),
        showCancel: true,
        onConfirm: () => {
          setMessageBox(null);
          proceedToEditor();
        },
        onCancel: () => setMessageBox(null),
      });
      return;
    }

    proceedToEditor();
  }, [
    chordMap,
    chordModesResolved,
    filteredLines,
    format,
    generatedChordPro,
    getUnknownNormalizedChords,
    isChordProDirectFlow,
    importLanguage,
    normalizeChordProChords,
    t,
  ]);

  // === Tab 3: ChordPro Editor ===

  const handleChordProChange = useCallback((value: string) => {
    setGeneratedChordPro(value);
  }, []);

  const handleSaveAndRestart = useCallback(async () => {
    try {
      // Parse ChordPro and create song
      const song = new Song(generatedChordPro, "G", undefined, importLanguage);

      if (!song.Title || !song.Title.trim()) {
        // force user to set title before saving
        setMessageBox({
          title: t("SongImportMissingTitleTitle"),
          message: t("SongImportMissingTitleMessage"),
          onConfirm: () => {
            setMessageBox(null);
            // Navigate to meta tab and focus the title input
            chordProEditorRef.current?.focusMetaTitle();
          },
          onCancel: () => setMessageBox(null),
        });
        return;
      }

      // The next song of a converted page, the next file, or the end of the import.
      const advance = () => {
        // A converted page of several songs continues with its next song.
        if (converted && converted.index + 1 < converted.songs.length) {
          const next = converted.index + 1;
          setConverted({ ...converted, index: next });
          void startDirectFlow(converted.songs[next], beginImport(), converted.method === PP_CONV_AUDIO_OPERATION);
          return;
        }
        setConverted(null);

        // Reset wizard for next file
        if (importedFiles.length > 1) {
          // Remove current file from list
          const remainingFiles = importedFiles.filter((f) => f !== selectedFile);
          setImportedFiles(remainingFiles);

          if (remainingFiles.length > 0) {
            // Load next file
            setSelectedFile(remainingFiles[0]);
            if (converted?.method === PP_CONV_AUDIO_OPERATION) setImportLanguage(readSongLanguageSettings().defaultSongLanguage);
            setImportMethod("");
            setCurrentTab(0);
          } else {
            onClose();
          }
        } else {
          onClose();
        }
      };

      const completeSave = (groupWithSong?: Song) => {
        setEditedSong(song);

        // Add to database
        database.addSong(song);

        // If user chose to group with an existing song, create the group
        if (groupWithSong) {
          database.MakeGroup(song, groupWithSong);
        }

        // Notify parent
        if (onSongImported) {
          onSongImported(song);
        }
        advance();
      };

      // Check for similar songs in the database before saving: the same song (or one very like it)
      // is imported only if the user wants it, as a song of its own or grouped with the existing one.
      const similarSongs = database.findSimilarSongs(song, true);
      if (similarSongs.length > 0) {
        // Show CompareDialog in Import mode so user can decide
        setCompareDialogState({
          song,
          similarSongs,
          onDecision: (decision) => {
            setCompareDialogState(null);
            if (decision.action === "skip") {
              advance();
            } else if (decision.action === "import-and-group" && decision.groupWithSong) {
              completeSave(decision.groupWithSong);
            } else {
              // "import" — save as independent song
              completeSave();
            }
          },
        });
        return;
      }

      completeSave();
    } catch (error) {
      console.error("Import", "Failed to save song", error);
      setMessageBox({
        title: t("SongImportSaveErrorTitle"),
        message: format("SongImportSaveErrorMessage", error instanceof Error ? error.message : t("SongImportSaveErrorUnknown")),
        onConfirm: () => setMessageBox(null),
        onCancel: () => setMessageBox(null),
      });
    }
  }, [
    beginImport,
    converted,
    database,
    format,
    generatedChordPro,
    importLanguage,
    importedFiles,
    onClose,
    onSongImported,
    selectedFile,
    setCompareDialogState,
    startDirectFlow,
    t,
  ]);

  // === Navigation ===

  const handlePrevious = useCallback(() => {
    if (currentTab > minTabIndex) {
      // A directly loaded file has no line classification step: back from the chords goes to the file.
      const target = currentTab === 2 && isChordProDirectFlow ? 0 : currentTab - 1;
      setCurrentTab(Math.max(minTabIndex, target));
    }
  }, [currentTab, isChordProDirectFlow, minTabIndex]);

  // Step by step, so that a converted song is not lost at once
  useBackLayer(() => (currentTab > minTabIndex ? handlePrevious() : onClose()));

  const waitsForService = servicePending && currentTab === 0 && !!selectedFile && mayUsePpConv(selectedFile);

  const handleNext = useCallback(() => {
    if (isReadingScore || conversion || waitsForService) return;
    switch (currentTab) {
      case 0:
        handleNextFromFileSelection();
        break;
      case 1:
        handleNextFromLineClassification();
        break;
      case 2:
        handleNextFromChordNormalization();
        break;
      case 3:
        handleSaveAndRestart();
        break;
    }
  }, [
    currentTab,
    isReadingScore,
    conversion,
    waitsForService,
    handleNextFromFileSelection,
    handleNextFromLineClassification,
    handleNextFromChordNormalization,
    handleSaveAndRestart,
  ]);

  // === Render ===

  const importBusy = isReadingScore || !!conversion;

  const conversionStageText = (job: PpConvJob | null): string => {
    if (!job) return t("SongImportStageStarting");
    if (job.state === "queued" && job.position) return format("SongImportStageQueuedAt", String(job.position));
    const key = conversionStageKey(job.stage);
    return key ? t(key) : job.stage;
  };

  /**
   * A running task in fixed rows, none of which breaks in the middle: title and Cancel, the bar
   * with its percentage (none: still running, amount unknown), what happens, the times, the last
   * output line.
   */
  const renderProgress = (panel: { title: string; percent: number | null; activity: string; times: string; log?: string; onCancel: () => void }) => (
    <div className="song-importer-conversion" role="status">
      <div className="song-importer-conversion-head">
        <span className="song-importer-conversion-title" title={panel.title}>
          {panel.title}
        </span>
        <button type="button" onClick={panel.onCancel}>
          {t("Cancel")}
        </button>
      </div>
      <div className="song-importer-conversion-bar">
        {panel.percent === null ? <progress /> : <progress max={100} value={panel.percent} />}
        {panel.percent !== null && <span className="song-importer-conversion-percent">{Math.floor(panel.percent)}%</span>}
      </div>
      <div className="song-importer-conversion-line">{panel.activity}</div>
      <div className="song-importer-conversion-line song-importer-conversion-times">{panel.times}</div>
      {panel.log && <div className="song-importer-service-log">{panel.log}</div>}
    </div>
  );

  const renderConversion = (current: FileConversion) => {
    const job = current.job;
    const detected = job?.detected ? conversionRouteKey(job.route) : undefined;
    // A waiting job has a remaining time only when the service estimates it (with the jobs ahead of it).
    const remaining = job?.state === "running" || (job?.state === "queued" && job.eta) ? current.remaining : null;
    return renderProgress({
      title: format("SongImportConversionRunning", current.fileName),
      percent: job?.percent ?? null,
      activity: [conversionStageText(job), detected && t(detected)].filter(Boolean).join(" · "),
      times: [
        format("SongImportConversionElapsed", formatDuration((conversionNow - current.started) / 1000)),
        remaining !== null ? format("SongImportConversionRemaining", formatDuration(remaining)) : "",
      ]
        .filter(Boolean)
        .join(" · "),
      log: job?.stageDetail,
      onCancel: () => beginImport(),
    });
  };

  /** The service being started, updated or checked. */
  const renderServiceTask = () => {
    const task = serviceFlow.task;
    if (!task) {
      return waitsForService && ppConvStatus.state !== "checking" && !servicePrompt ? <p role="status">{t("SongImportServiceChecking")}</p> : null;
    }
    return renderProgress({
      title: t(task.kind === "start" ? "SongImportServiceStarting" : "SongImportServiceUpdating"),
      percent: null,
      activity: serviceFlow.phase ? t(PP_CONV_PHASE_KEYS[serviceFlow.phase]) : t("PpConvInstallDetecting"),
      times: format("SongImportConversionElapsed", formatInstallerDuration(serviceFlow.elapsedMs)),
      log: serviceFlow.log[serviceFlow.log.length - 1],
      onCancel: serviceFlow.cancel,
    });
  };

  const convertedSummary = (current: ConvertedImport) => {
    const detected = conversionRouteKey(current.route);
    return [
      IMPORT_METHOD_LABELS[current.method] ? t(IMPORT_METHOD_LABELS[current.method]) : current.method,
      detected && t(detected),
      current.songs.length > 1 ? format("SongImportConvertedSong", String(current.index + 1), String(current.songs.length)) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const renderConvertedNote = () =>
    converted && (
      <div className="song-importer-converted-note" role="note">
        {format("SongImportConvertedWith", convertedSummary(converted))} {importMethods.length > 1 && t("SongImportConvertedBackHint")}
      </div>
    );

  const renderTab0 = () => (
    <div className="wizard-tab file-selection-tab" aria-label={t("SongImportSelectInputFileTitle")}>
      <div className="file-input-container">
        <input
          type="file"
          accept={[...new Set([...DocumentImporter.getSupportedExtensions(), ...pictureSuffixes, ...recordingAccept])].join(",")}
          onChange={handleFileUpload}
          className="file-input"
          aria-label={t("SongImportSelectFileAria")}
          disabled={!!conversion}
        />
        {selectedFile && (
          <div className="selected-file-info">
            <strong>{t("SongImportSelectedLabel")}</strong> {selectedFile.name}
          </div>
        )}
        {importMethods.length > 1 ? (
          <label className="song-importer-method">
            {t("SongImportMethod")}
            <select
              value={effectiveImportMethod}
              disabled={importBusy}
              onChange={(event) => {
                setImportMethod(event.target.value);
                setConversionError(null);
              }}
            >
              {importMethods.map((method) => (
                <option key={method} value={method}>
                  {IMPORT_METHOD_LABELS[method] ? t(IMPORT_METHOD_LABELS[method]) : method}
                </option>
              ))}
            </select>
          </label>
        ) : effectiveImportMethod === PP_CONV_AUDIO_OPERATION ? (
          <p className="song-importer-method">{t("SongImportMethodAudio")}</p>
        ) : null}
        {conversionError && (
          <p role="alert" className="song-importer-conversion-error">
            {conversionError}
          </p>
        )}
        {converted && converted.source === selectedFile && !conversion && (
          <div className="song-importer-converted-note" role="note">
            {format("SongImportConvertedWith", convertedSummary(converted))} {importMethods.length > 1 && t("SongImportConvertedRetryHint")}
          </div>
        )}
        {conversion && renderConversion(conversion)}
        {renderServiceTask()}
      </div>
      <div className="supported-formats">
        {isReadingScore && !conversion && <p role="status">{t("SongImportConvertingScore")}</p>}
        <p>
          <strong>{t("SongImportSupportedFormatsTitle")}</strong>
        </p>
        <ul>
          <li>{t("SongImportFormatChp")}</li>
          <li>{t("SongImportFormatAbc")}</li>
          <li>{t("SongImportFormatMusicXml")}</li>
          <li>{t("SongImportFormatTxt")}</li>
          <li>{t("SongImportFormatDocx")}</li>
          <li>{t("SongImportFormatPdf")}</li>
          <li>{t("SongImportFormatHtml")}</li>
          {ppConvStatus.state === "ready" ? (
            <>
              {pictureSuffixes.length > 0 && <li>{format("SongImportFormatPictures", pictureSuffixes.join(", "))}</li>}
              {recordingAccept.length > 0 && <li>{t("SongImportFormatRecordings")}</li>}
            </>
          ) : (
            <li className="supported-formats-note">
              {ppConvStatus.state === "off" || ppConvStatus.state === "invalid-url"
                ? withPpConvSettingsLink("SongImportFormatPpConvOff")
                : format("SongImportFormatPpConvUnavailable", ppConvStatusText(ppConvStatus, t, ppConvClient?.baseUrl ?? ppConvUrl).text)}
            </li>
          )}
        </ul>
      </div>
    </div>
  );

  const renderTab1 = () => {
    const handleBadgeMouseDown = (index: number, event: React.MouseEvent) => {
      isLongPressRef.current = false;
      longPressTimerRef.current = setTimeout(() => {
        isLongPressRef.current = true;
        handleLineTypeBadgeLongPress(index, event);
      }, 500); // 500ms for long press
    };

    const handleBadgeTouchStart = (index: number, event: React.TouchEvent) => {
      isLongPressRef.current = false;
      longPressTimerRef.current = setTimeout(() => {
        isLongPressRef.current = true;
        handleLineTypeBadgeLongPress(index, event);
      }, 500); // 500ms for long press
    };

    const handleBadgeMouseUp = (index: number) => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }

      if (!isLongPressRef.current) {
        handleLineTypeBadgeClick(index);
      }
    };

    const handleBadgeTouchEnd = (index: number) => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }

      if (!isLongPressRef.current) {
        handleLineTypeBadgeClick(index);
      }
    };

    return (
      <div className="wizard-tab line-classification-tab" aria-label={t("SongImportClassifyLinesTitle")}>
        <div className="line-controls">
          <button onClick={handleSelectAll}>{t("SongImportSelectAll")}</button>
          <button onClick={handleSelectNone}>{t("SongImportSelectNone")}</button>
          <button onClick={handleSelectInvert}>{t("SongImportInvertSelection")}</button>
          <button onClick={handleLyricsOnly}>{t("SongImportLyricsOnly")}</button>
        </div>
        <div className="line-list">
          {Array.from({ length: allLines.count }, (_, i) => {
            const line = allLines.get(i);
            if (!line) return null;

            return (
              <div key={i} className={`line-item ${selectedLines.has(i) ? "selected" : ""}`}>
                <input
                  type="checkbox"
                  checked={selectedLines.has(i)}
                  onChange={() => handleLineCheckToggle(i)}
                  aria-label={format("SongImportSelectLineAria", String(i + 1))}
                />
                <span
                  className={`line-type-badge line-type-badge-clickable ${line.line_type || "unset"}`}
                  onMouseDown={(e) => handleBadgeMouseDown(i, e)}
                  onMouseUp={() => handleBadgeMouseUp(i)}
                  onMouseLeave={() => {
                    if (longPressTimerRef.current) {
                      clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                  }}
                  onTouchStart={(e) => handleBadgeTouchStart(i, e)}
                  onTouchEnd={() => handleBadgeTouchEnd(i)}
                  onTouchCancel={() => {
                    if (longPressTimerRef.current) {
                      clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                  }}
                  title={t("SongImportLineTypeToggleTitle")}
                >
                  {getLineTypeLabel(line.line_type)}
                </span>
                <span className="line-text">{line.text}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderTab2 = () => (
    <div className="wizard-tab chord-normalization-tab" aria-label={t("SongImportNormalizeChordsTitle")}>
      {renderConvertedNote()}
      <div className="chord-options">
        <label>
          <input ref={useHInputRef} type="checkbox" checked={useHMode > 0} onChange={(e) => handleUseHChange(e.target.checked)} />
          {t("SongImportUseH")}
        </label>
        <label>
          <input ref={lcMollInputRef} type="checkbox" checked={lcMollMode > 0} onChange={(e) => handleLcMollChange(e.target.checked)} />
          {t("SongImportLowercaseMoll")}
        </label>
        <button type="button" className="chord-reset-button" onClick={handleResetChordNormalization} disabled={manualEditedChords.size === 0}>
          {t("SongImportResetNormalizedChords")}
        </button>
      </div>
      {!chordModesResolved && <div className="chord-options-warning">{t("SongImportResolveChordModesMessage")}</div>}
      <div className="chord-table-hint">{t("SongImportChordSelectorHint")}</div>
      <div className="chord-list">
        <table>
          <thead>
            <tr>
              <th>{t("SongImportOriginalHeader")}</th>
              <th>{t("SongImportNormalizedHeader")}</th>
            </tr>
          </thead>
          <tbody>
            {chordMap.getEntries().map(([original, normalized]) => {
              const isUnknownChord = normalized.trim().length > 0 && normalizedChordSystem.identifyChord(normalized.trim()) == null;

              return (
                <tr
                  key={original}
                  className={`${selectedChord === original ? "selected" : ""} ${manualEditedChords.has(original) ? "manual-override" : ""}`.trim()}
                >
                  <td>{original}</td>
                  <td>
                    <div className="chord-edit-control">
                      <input
                        className={`${manualEditedChords.has(original) ? "manual-override-input" : ""} ${flashingChords.has(original) ? "chord-auto-flash" : ""} ${isUnknownChord ? "unknown-chord-input" : ""}`.trim()}
                        type="text"
                        value={normalized}
                        onChange={(e) => handleChordEdit(original, e.target.value)}
                        onDoubleClick={() => handleOpenChordSelector(original)}
                        aria-label={format("SongImportNormalizedChordAria", original)}
                      />
                      <button
                        type="button"
                        className="open-chord-selector-button"
                        onClick={() => handleOpenChordSelector(original)}
                        aria-label={t("SongImportOpenChordSelector")}
                      >
                        {t("SongImportOpenChordSelector")}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="song-importer-chord-selector-host chordSelector" ref={chordSelectorHostRef}>
        <table className="song-importer-chord-selector-table">
          <tbody>
            <tr>
              <td>{t("ChordSelectorBaseNote")}</td>
              <td>
                <select id={IMPORT_CHORD_SELECTOR_IDS.baseNoteSelector}></select>
              </td>
              <td>{t("ChordSelectorBassNote")}</td>
              <td>
                <select id={IMPORT_CHORD_SELECTOR_IDS.bassNoteSelector}></select>
              </td>
            </tr>
            <tr>
              <td>{t("ChordSelectorChord")}</td>
              <td colSpan={3}>
                <div>
                  <label id={IMPORT_CHORD_SELECTOR_IDS.customSpan} htmlFor={IMPORT_CHORD_SELECTOR_IDS.modifierSelector}></label>
                  <select id={IMPORT_CHORD_SELECTOR_IDS.modifierSelector}></select>
                </div>
              </td>
            </tr>
            <tr>
              <td>{t("ChordSelectorSymbol")}</td>
              <td colSpan={3}>
                <input id={IMPORT_CHORD_SELECTOR_IDS.subscript} type="text" />
              </td>
            </tr>
            <tr>
              <td>{t("ChordSelectorSteps")}</td>
              <td colSpan={3}>
                <div>
                  <label htmlFor={IMPORT_CHORD_SELECTOR_IDS.steps}>1-</label>
                  <input id={IMPORT_CHORD_SELECTOR_IDS.steps} type="text" />
                </div>
              </td>
            </tr>
            <tr>
              <td>{t("ChordSelectorNotes")}</td>
              <td colSpan={3}>
                <div>
                  <label id={IMPORT_CHORD_SELECTOR_IDS.baseNoteSpan}></label>
                  <input id={IMPORT_CHORD_SELECTOR_IDS.notes} type="text" />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <table className="song-importer-chord-selector-table">
          <tbody>
            <tr>
              <td className="song-importer-chord-selector-panel song-importer-chord-selector-panel-main">
                <div id={IMPORT_CHORD_SELECTOR_IDS.musicChordBox} className="song-importer-chord-selector-music-box"></div>
                <input type="button" id={IMPORT_CHORD_SELECTOR_IDS.applySelector} value="OK" />
              </td>
              <td className="song-importer-chord-selector-panel song-importer-chord-selector-panel-piano">
                <canvas id={IMPORT_CHORD_SELECTOR_IDS.pianoChordBox}></canvas>
              </td>
              <td className="song-importer-chord-selector-panel song-importer-chord-selector-panel-guitar">
                <canvas id={IMPORT_CHORD_SELECTOR_IDS.guitarChordBox}></canvas>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderTab3 = () => {
    const showSource = sourceVisible && !!sourceFile && !!sourceKind;
    return (
      <div className={`wizard-tab chordpro-editor-tab${showSource ? " with-source" : ""}`} aria-label={t("SongImportEditChordProTitle")}>
        {renderConvertedNote()}
        <div className="chordpro-editor-split" ref={sourceSplitRef}>
          <div className="chordpro-editor-wrapper">
            <ChordProEditorComponent
              ref={chordProEditorRef}
              song={editorSong}
              onTextChange={handleChordProChange}
              onNotationErrorChange={setInvalidChordDraft}
              initialEditMode={true}
              onSongLanguageChange={(language) => {
                setImportLanguage(language);
                setEditorSong((previous) => (previous ? new Song(generatedChordPro, previous.System, undefined, language) : previous));
              }}
            />
          </div>
          {showSource && sourceFile && sourceKind && (
            <ImportSourcePreview
              key={`${sourceFile.name}:${sourceFile.size}:${sourceFile.lastModified}`}
              file={sourceFile}
              kind={sourceKind}
              widthPercent={sourceView.width}
              onWidthChange={(width) => updateSourceView({ width }, false)}
              onWidthCommit={keepSourceView}
              containerRef={sourceSplitRef}
              onClose={() => updateSourceView({ visible: false })}
            />
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="song-importer-backdrop" onClick={onClose}></div>
      <div className="song-importer-wizard">
        {/* One compact bar: title, steps, the step's own toggle, navigation and close; the rest of the height is the step's. */}
        <div className="wizard-header" ref={headerRef}>
          <h1 className="wizard-title">{t("SongImportWizardTitle")}</h1>
          <div className="wizard-tabs" role="tablist" aria-label={t("SongImportWizardTitle")}>
            {WIZARD_STEPS.map((key, index) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={currentTab === index}
                className={currentTab === index ? "active" : ""}
                title={t(key)}
                onClick={() => setCurrentTab(index)}
                disabled={index === 0 ? false : index === 1 ? isChordProDirectFlow || currentTab < 1 : currentTab < index}
              >
                <span className="wizard-step-number">{index + 1}</span>
                <span className="wizard-step-label">{t(key).replace(/^\s*\d+\.\s*/, "")}</span>
              </button>
            ))}
          </div>
          <div className="wizard-actions">
            {currentTab === 3 && sourceFile && sourceKind && (
              <button
                type="button"
                className={`import-source-toggle${sourceVisible ? " active" : ""}`}
                aria-pressed={sourceVisible}
                title={t("SongImportSourceToggleTitle")}
                onClick={() => updateSourceView({ visible: !sourceView.visible })}
              >
                <i className="fa fa-columns" aria-hidden="true" /> <span className="wizard-action-label">{t("SongImportSourceToggle")}</span>
              </button>
            )}
            <button type="button" onClick={handlePrevious} disabled={currentTab <= minTabIndex} className="prev-button">
              {t("SongImportPrevious")}
            </button>
            <button
              type="button"
              onClick={handleNext}
              className="next-button"
              disabled={importBusy || waitsForService || (currentTab === 2 && !chordModesResolved) || (currentTab === 3 && invalidChordDraft)}
            >
              {currentTab === 3
                ? t("SongImportSaveClose")
                : currentTab === 0 && conversionError
                  ? t("SongImportConversionRetry")
                  : t("SongImportNext")}
            </button>
            <button type="button" onClick={onClose} className="close-button" aria-label={t("Close")} title={t("Close")}>
              ×
            </button>
          </div>
        </div>

        <div className="wizard-content">
          {currentTab === 0 && renderTab0()}
          {currentTab === 1 && renderTab1()}
          {currentTab === 2 && renderTab2()}
          {currentTab === 3 && renderTab3()}
        </div>

        {messageBox && (
          <MessageBox
            title={messageBox.title}
            message={messageBox.message}
            onConfirm={messageBox.onConfirm}
            onCancel={messageBox.onCancel}
            confirmText={messageBox.confirmText}
            showCancel={messageBox.showCancel}
          />
        )}

        {servicePrompt && (
          <MessageBox
            title={servicePrompt.title}
            message={servicePrompt.message}
            confirmText={servicePrompt.confirmText}
            noText={servicePrompt.noText}
            cancelText={servicePrompt.cancelText}
            showCancel={!!servicePrompt.cancelText}
            onConfirm={() => servicePrompt.resolve("confirm")}
            onNo={servicePrompt.noText ? () => servicePrompt.resolve("no") : undefined}
            onCancel={() => servicePrompt.resolve("cancel")}
          />
        )}

        {contextMenu && (
          <ContextMenu
            items={contextMenu.items}
            position={contextMenu.position}
            onSelect={contextMenu.onSelect}
            onClose={() => setContextMenu(null)}
          />
        )}

        {compareDialogState && (
          <Suspense
            fallback={
              <div className="loading-overlay">
                <div className="loading-spinner" />
              </div>
            }
          >
            <CompareDialog
              originalSong={compareDialogState.song}
              songsToCompare={compareDialogState.similarSongs}
              mode="Import"
              allowSkip
              onClose={(_mergedSong, importDecision) => {
                if (importDecision) {
                  compareDialogState.onDecision(importDecision);
                } else {
                  // User closed dialog without choosing — cancel the save
                  setCompareDialogState(null);
                }
              }}
            />
          </Suspense>
        )}
      </div>
    </>
  );
};
