import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MutableRefObject } from "react";
import { chordNoteNames } from "../../../chordpro/chord-note-names";
import { getChordSystem } from "../../../chordpro/chordpro_base";
import { playPianoChordSequence } from "../../../chordpro/midi";
import type { NoteSystemCode } from "../../../chordpro/note_system";
import {
  localizeTransitionChord,
  shiftTransitionChord,
  shiftTransitionKey,
  type TransitionRecommendation,
} from "../../../chordpro/transition-instruction";
import { CHORD_TRANSITION_STYLES, type ChordTransitionStyle } from "../../../common/chord-transition-settings";
import { UnicodeSymbol } from "../../../common/symbols";
import { isAppModalOpen } from "../../hardware-input/modalGuard";
import { useLocalization } from "../../localization/LocalizationContext";
import { useClientViewState, useClientViewStore } from "../controller/ClientViewContext";
import type { ChordBoxKind } from "../controller/ClientViewStore";
import { localizeTransitionKey, type SongTransitionDialog } from "../controller/songTransitions";
import {
  initialTransitionCapoState,
  nextTransitionCapoState,
  transitionCapoFrets,
  transitionCapoLabel,
  transitionCapoStates,
} from "../controller/transitionCapo";
import { icon } from "./assets";
import {
  attachTransitionChordSelector,
  closeTransitionChordDialog,
  drawTransitionChordDiagram,
  showTransitionChordDialog,
} from "./transitionChordTools";
import { useBackLayer } from "../../utils/useBackLayer";

const STYLE_ICONS = {
  pop: "transition-electric-guitar.svg",
  cadential: "transition-harp.svg",
} satisfies Record<ChordTransitionStyle, string>;

const POPUP_GAP = 6;
const VIEWPORT_MARGIN = 4;

interface ChordPreview {
  chord: string;
  anchor: DOMRect;
}

const noteLabel = (note: string) => note.charAt(0) + note.slice(1).replace(/b/g, UnicodeSymbol.flat).replace(/#/g, UnicodeSymbol.sharp);

/**
 * A hovered chord's diagram as selected for the song's chord boxes, or its
 * notes when neither the guitar nor the piano diagram is selected (or the
 * chord has no diagram). Placed below the chord, or above it near the bottom.
 */
function ChordPreviewPopup({
  preview,
  boxType,
  noteSystem,
  dark,
}: {
  preview: ChordPreview;
  boxType: ChordBoxKind;
  noteSystem: NoteSystemCode;
  dark: boolean;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const diagramType = boxType === "GUITAR" || boxType === "PIANO" ? boxType : null;
  const [diagramDrawn, setDiagramDrawn] = useState(!!diagramType);
  const { chord, anchor } = preview;

  useLayoutEffect(() => {
    if (diagramType && svg.current) setDiagramDrawn(drawTransitionChordDiagram(diagramType, chord, noteSystem, svg.current, dark));
  }, [chord, dark, diagramType, noteSystem]);

  useLayoutEffect(() => {
    const element = popup.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    let top = anchor.bottom + POPUP_GAP;
    if (top + height > window.innerHeight - VIEWPORT_MARGIN) top = Math.max(VIEWPORT_MARGIN, anchor.top - height - POPUP_GAP);
    const left = Math.min(Math.max(VIEWPORT_MARGIN, anchor.left + anchor.width / 2 - width / 2), window.innerWidth - width - VIEWPORT_MARGIN);
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
    element.style.visibility = "visible";
  }, [anchor, diagramDrawn]);

  const notes = diagramType && diagramDrawn ? null : chordNoteNames(getChordSystem(noteSystem), localizeTransitionChord(chord, noteSystem));
  return (
    <div ref={popup} className="cv-chord-transition-preview" aria-hidden="true">
      {diagramType && <svg ref={svg} className={diagramDrawn ? undefined : "cv-chord-transition-preview-empty"} />}
      {notes && <span className="cv-chord-transition-preview-notes">{notes.map(noteLabel).join(" – ")}</span>}
      {!notes && !(diagramType && diagramDrawn) && <span className="cv-chord-transition-preview-notes">?</span>}
    </div>
  );
}

export function ChordTransitionDialog({
  dialog,
  stopPlayback,
}: {
  dialog: SongTransitionDialog;
  stopPlayback: MutableRefObject<(() => void) | null>;
}) {
  const store = useClientViewStore();
  const { displaySettings, isDark, transitionMinimized: minimized, transitionMiniOpacity } = useClientViewState();
  const { t } = useLocalization();
  const modal = useRef<HTMLDialogElement>(null);
  const selectorSlot = useRef<HTMLDivElement>(null);
  const timedOut = useRef(false);
  const startedAt = useRef(0);
  // How far the countdown had run when the dialog shrank to its corner button.
  const [miniElapsed, setMiniElapsed] = useState(0);
  const [preview, setPreview] = useState<ChordPreview | null>(null);
  const [chordDialogOpen, setChordDialogOpen] = useState(false);
  // Any touch, click or key inside the dialog keeps it open: the countdown stops for good.
  const [held, setHeld] = useState(false);
  const [playing, setPlaying] = useState<TransitionRecommendation | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"play" | "save" | null>(null);
  const noteSystem = displaySettings.bb ? "S" : "G";
  const canSave = store.canSaveChordTransition(dialog);
  const { durationMs, capos } = dialog;
  // Keys and chords are shown for the chosen capo; playing and saving keep sounding pitch.
  const [capoState, setCapoState] = useState(() => initialTransitionCapoState(dialog.capoMode, capos));
  const capoFrets = transitionCapoFrets(capoState, capos);
  const capoLabel = transitionCapoLabel(capoState, capos);
  const shown = (chord: string) => shiftTransitionChord(chord, -capoFrets, dialog.targetKey);
  const shownKey = (key: string) => localizeTransitionKey(shiftTransitionKey(key, -capoFrets), noteSystem);
  // An asterisk marks a key estimated from the chords of a song that names none.
  const estimatedMark = (estimated: boolean) => (estimated ? "*" : "");
  const sourceLabel = `${shownKey(dialog.sourceKey)}${estimatedMark(dialog.sourceKeyEstimated)}`;
  const targetLabel = `${shownKey(dialog.targetKey)}${estimatedMark(dialog.targetKeyEstimated)}`;
  const keyRange = `${sourceLabel} → ${targetLabel}`;
  const keyRangeHint = dialog.sourceKeyEstimated || dialog.targetKeyEstimated ? `${keyRange}. ${t("ClientViewEstimatedKeyMarker")}` : keyRange;
  const capoTitle = {
    none: t("ChordTransitionsCapoIgnore"),
    previous: t("ChordTransitionsCapoPreviousFret"),
    next: t("ChordTransitionsCapoNextFret"),
    same: t("ChordTransitionsCapoBothFret"),
  }[capoLabel].replace("{0}", String(capoFrets));

  useEffect(() => {
    startedAt.current = performance.now();
    return () => {
      if (!timedOut.current) {
        stopPlayback.current?.();
        stopPlayback.current = null;
      }
    };
  }, [stopPlayback]);

  // Minimized, the dialog stays mounted (capo, playback and countdown carry on) but closed.
  useEffect(() => {
    const element = modal.current;
    if (!element || minimized) return;
    if (isAppModalOpen(undefined, "dialog.cv-chord-transition-modal")) {
      store.dismissChordTransition();
      return;
    }
    element.showModal();
    return () => element.close();
  }, [minimized, store]);

  useEffect(() => {
    const slot = selectorSlot.current;
    return slot ? attachTransitionChordSelector(slot) : undefined;
  }, []);

  useEffect(() => {
    if (!durationMs || held) return;
    const timer = setTimeout(() => {
      timedOut.current = true;
      store.dismissChordTransition();
    }, durationMs);
    return () => clearTimeout(timer);
  }, [durationMs, held, store]);

  /** The dialog element itself is also the target of backdrop clicks; only its own box counts as inside. */
  const isInside = (event: { target: EventTarget; currentTarget: HTMLDialogElement; clientX: number; clientY: number }) => {
    if (event.target !== event.currentTarget) return true;
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
  };

  const changeStyle = (style: ChordTransitionStyle) => {
    // The hovered chord's row may be replaced, and a removed button sends no pointerleave.
    setPreview(null);
    store.toggleChordTransitionStyle(style);
    if (playing) {
      stopPlayback.current?.();
      stopPlayback.current = null;
      setPlaying(null);
    }
    setError(null);
  };

  const play = (recommendation: TransitionRecommendation) => {
    stopPlayback.current?.();
    if (playing === recommendation) {
      stopPlayback.current = null;
      setPlaying(null);
      return;
    }
    const system = getChordSystem("S");
    const sequence = recommendation.chords.map((label) => {
      const chord = system.identifyChord(label);
      if (!chord) return [];
      const notes = system.chordNotes(chord, true);
      if (chord.bassNote != null) notes.unshift(chord.bassNote - 12);
      return notes;
    });
    if (sequence.some((notes) => !notes.length)) {
      setPlaying(null);
      setError("play");
      return;
    }
    setError(null);
    setPlaying(recommendation);
    stopPlayback.current = playPianoChordSequence(sequence, (played) => {
      stopPlayback.current = null;
      setPlaying(null);
      if (!played) setError("play");
    });
  };

  const openChord = (chord: string) => {
    setHeld(true);
    setPreview(null);
    showTransitionChordDialog(chord, noteSystem, isDark, () => setChordDialogOpen(false));
    setChordDialogOpen(true);
  };

  useBackLayer(() => (chordDialogOpen ? closeTransitionChordDialog() : store.dismissChordTransition()), { open: !minimized });
  const minimize = () => {
    setPreview(null);
    if (chordDialogOpen) closeTransitionChordDialog();
    setMiniElapsed(performance.now() - startedAt.current);
    store.minimizeChordTransition();
  };

  // Opened from the corner button, the dialog stays until closed: no countdown.
  const restore = () => {
    setHeld(true);
    store.restoreChordTransition();
  };

  const save = async (recommendation: TransitionRecommendation) => {
    setSaving(true);
    setError(null);
    try {
      await store.saveChordTransition(dialog, recommendation);
    } catch {
      setError("save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <dialog
        ref={modal}
        className="cv-dialog cv-chord-transition-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cv-chord-transition-title"
        aria-describedby="cv-chord-transition-keys"
        onPointerDown={(event) => {
          if (isInside(event)) setHeld(true);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") setHeld(true);
        }}
        onClick={(event) => {
          if (!isInside(event)) store.dismissChordTransition();
        }}
        onCancel={(event) => {
          event.preventDefault();
          // Esc closes the chord dialog first, then the transition dialog.
          if (chordDialogOpen) closeTransitionChordDialog();
          else store.dismissChordTransition();
        }}
      >
        <div className="cv-chord-transition-content" onScroll={() => setPreview(null)}>
          <header className="cv-chord-transition-header">
            <h2 id="cv-chord-transition-title">{t("ChordTransitionsTitle")}</h2>
            <div id="cv-chord-transition-keys" className="cv-chord-transition-keys" title={keyRangeHint}>
              {keyRange}
            </div>
            <div className="cv-chord-transition-controls">
              {transitionCapoStates(capos).length > 1 && (
                <button
                  type="button"
                  className="cv-chord-transition-capo"
                  title={capoTitle}
                  aria-label={capoTitle}
                  onClick={() => {
                    setPreview(null);
                    setCapoState(nextTransitionCapoState(capoState, capos));
                  }}
                >
                  {capoLabel === "none" ? (
                    <span className="cv-chord-transition-capo-off">C</span>
                  ) : capoLabel === "previous" ? (
                    "C→"
                  ) : capoLabel === "next" ? (
                    "→C"
                  ) : (
                    "C"
                  )}
                </button>
              )}
              {!dialog.saved && (
                <div className="cv-chord-transition-filters" role="group" aria-label={t("ChordTransitionsStyles")}>
                  {CHORD_TRANSITION_STYLES.map((style) => {
                    const active = dialog.styles.includes(style);
                    const label = t(style === "pop" ? "ChordTransitionsPop" : "ChordTransitionsCadential");
                    return (
                      <button
                        key={style}
                        type="button"
                        title={label}
                        aria-label={label}
                        aria-pressed={active}
                        disabled={saving || (active && dialog.styles.length === 1)}
                        onClick={() => changeStyle(style)}
                      >
                        <img src={icon(STYLE_ICONS[style])} alt="" width={22} height={22} />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </header>
          <ul className="cv-chord-transition-list">
            {dialog.recommendations.map((recommendation) => (
              <li key={recommendation.chords.join(" ")} className="cv-chord-transition-row">
                <div className="cv-chord-transition-recommendation">
                  <span className="cv-chord-transition-chords">
                    {recommendation.chords.map((chord, index) => (
                      <span
                        key={index}
                        className={
                          index === 0
                            ? "cv-chord-transition-source"
                            : index === recommendation.chords.length - 1
                              ? "cv-chord-transition-target"
                              : undefined
                        }
                      >
                        {index > 0 && <span className="cv-chord-transition-arrow">→</span>}
                        <button
                          type="button"
                          className="cv-chord-transition-chord"
                          onPointerEnter={(event) => {
                            if (event.pointerType === "mouse" && !chordDialogOpen)
                              setPreview({ chord: shown(chord), anchor: event.currentTarget.getBoundingClientRect() });
                          }}
                          onPointerLeave={() => setPreview(null)}
                          onClick={() => openChord(shown(chord))}
                        >
                          {localizeTransitionChord(shown(chord), noteSystem)}
                        </button>
                      </span>
                    ))}
                  </span>
                  <span className="cv-chord-transition-style">
                    {t(recommendation.style === "pop" ? "ChordTransitionsPop" : "ChordTransitionsCadential")}
                  </span>
                  <span
                    className="cv-chord-transition-rating"
                    role="img"
                    aria-label={t("ChordTransitionsRating").replace("{0}", String(recommendation.rating))}
                  >
                    {Array.from({ length: 5 }, (_, index) => (
                      <span key={index} aria-hidden="true" className={index < recommendation.rating ? "active" : undefined}>
                        ♪
                      </span>
                    ))}
                  </span>
                </div>
                <button
                  type="button"
                  className="cv-chord-transition-action"
                  aria-pressed={playing === recommendation}
                  title={t(playing === recommendation ? "ChordTransitionsStop" : "ChordTransitionsPlay")}
                  aria-label={t(playing === recommendation ? "ChordTransitionsStop" : "ChordTransitionsPlay")}
                  onClick={() => play(recommendation)}
                >
                  {playing === recommendation ? <span className="cv-chord-transition-stop" /> : <span className="cv-chord-transition-play" />}
                </button>
                {canSave && (
                  <button
                    type="button"
                    className="cv-chord-transition-action"
                    title={t("ChordTransitionsSave")}
                    aria-label={t("ChordTransitionsSave")}
                    disabled={saving}
                    onClick={() => void save(recommendation)}
                  >
                    <img src={icon("save.svg")} alt="" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {!dialog.recommendations.length && (
            <p className="cv-chord-transition-empty" role="status">
              {t("ChordTransitionsEmptyStyles")}
            </p>
          )}
          {error && (
            <p className="cv-chord-transition-error" role="alert">
              {t(error === "play" ? "ChordTransitionsPlayError" : "ChordTransitionsSaveError")}
            </p>
          )}
        </div>
        {/* Outside the scrolling content, so they stay in the corner; last in DOM order, so they do not take the initial focus.
          Minimizing is no touch that keeps the dialog: the countdown carries on on the corner button. */}
        <button
          type="button"
          className="cv-chord-transition-minimize"
          title={t("ChordTransitionsMinimize")}
          aria-label={t("ChordTransitionsMinimize")}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key !== "Escape") event.stopPropagation();
          }}
          onClick={minimize}
        >
          <img src={icon("transition-minimize.svg")} alt="" width={20} height={20} />
        </button>
        <button
          type="button"
          className="cv-chord-transition-close"
          title={t("Close")}
          aria-label={t("Close")}
          onClick={() => store.dismissChordTransition()}
        >
          &times;
        </button>
        {durationMs > 0 && (
          <div
            className={held ? "cv-chord-transition-timer held" : "cv-chord-transition-timer"}
            aria-hidden="true"
            style={{ "--cv-transition-duration": `${durationMs}ms` } as CSSProperties}
          >
            <div />
          </div>
        )}
        {preview && (
          <ChordPreviewPopup
            key={`${preview.chord}@${preview.anchor.left},${preview.anchor.top}`}
            preview={preview}
            boxType={displaySettings.chordBoxType}
            noteSystem={noteSystem}
            dark={isDark}
          />
        )}
        {/* A tap outside the read-only chord dialog closes only that dialog. */}
        {chordDialogOpen && <div className="cv-chord-transition-selector-overlay" onClick={() => closeTransitionChordDialog()} />}
        <div ref={selectorSlot} />
      </dialog>
      {minimized && (
        <button
          type="button"
          className="cv-chord-transition-mini"
          title={t("ChordTransitionsRestore").replace("{0}", keyRange)}
          aria-label={t("ChordTransitionsRestore").replace("{0}", keyRangeHint)}
          style={{ "--cv-mini-opacity": transitionMiniOpacity } as CSSProperties}
          onClick={restore}
        >
          <span className="cv-chord-transition-mini-source">{sourceLabel}</span>
          <svg className="cv-chord-transition-mini-arrow" viewBox="0 0 10 6" aria-hidden="true">
            <path d="M0 0H10L5 6Z" />
          </svg>
          <span className="cv-chord-transition-mini-target">{targetLabel}</span>
          {durationMs > 0 && !held && (
            <svg
              className="cv-chord-transition-mini-timer"
              aria-hidden="true"
              style={{ "--cv-transition-duration": `${durationMs}ms`, "--cv-transition-elapsed": `${miniElapsed}ms` } as CSSProperties}
            >
              <rect pathLength={100} />
            </svg>
          )}
        </button>
      )}
    </>
  );
}
