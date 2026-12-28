/**
 * InstructionsEditor — the single, shared ChordPro instructions editor used by
 * BOTH the Electron desktop GUI and the client-view.
 *
 * It owns the duplicated, fiddly part: the read-only {@link ChordProEditor} +
 * `setupInstructionsEditor` lifecycle, dark-mode propagation, touch routing,
 * panel-collapse logic and the Clear / Reset / Save actions. Everything visual
 * is driven by props so each host can supply its own look:
 *   - `variant` selects the CSS skin ("desktop" base styling vs the "cv" reskin
 *     applied through the `.instructions-editor--cv` modifier).
 *   - `action` renders the footer buttons as text labels (desktop) or icons (cv).
 *
 * IMPORTANT: this component must stay free of Electron imports so the client-view
 * bundle served by the webserver can include it. Localization is injected via
 * props (`title`, `action`, `collapse`, `localeHandler`) rather than imported.
 */

import { useEffect, useRef, useState } from "react";
import type { SongData } from "../../common/pp-types";
import type { ChordSystemCode } from "../../chordpro/chordpro_base";
import { getChordSystem } from "../../chordpro/chordpro_base";
import { ChordProEditor } from "../../chordpro/chordpro_editor";
import type { InstructionPictureHost, InstructionPictureTarget, PlannedPicture } from "../../chordpro/instruction-pictures";
import { routeTouchEventsToMouse } from "../../common/utils";
import { ensureChordProAssets } from "../utils/loadChordProAssets";
import { useUnsavedChanges } from "../hooks/useUnsavedChanges";
import { useCompactRow } from "../hooks/useCompactRow";
import "./InstructionsEditor.css";
import { useBackLayer } from "../utils/useBackLayer";

const NARROW_SCREEN_COLLAPSE_RIGHT_PX = 900;
const EYE_OPEN = "👁";
const EYE_CLOSED = "🙈";
/** The text action style's symbols (Font Awesome); without room in the footer, Clear and Reset show only theirs. */
const TEXT_ACTION_ICONS = { clear: "fa fa-eraser", reset: "fa fa-undo", save: "fa fa-check" } as const;

type ActionConfig =
  | { style: "text"; clearLabel: string; resetLabel: string; saveLabel: string; saveTitle?: string }
  | {
      style: "icon";
      clearIcon: string;
      resetIcon: string;
      saveIcon: string;
      clearTitle: string;
      resetTitle: string;
      saveTitle: string;
    };

interface CollapseStrings {
  /** Short caption shown next to the eye glyph (desktop only). */
  short: string;
  /** Accessible label/tooltip while the panel is collapsed (clicking shows it). */
  showLabel: string;
  /** Accessible label/tooltip while the panel is visible (clicking hides it). */
  hideLabel: string;
}

/** Lets the user plan pictures for the projection; only a host with the image library can offer it. */
export interface InstructionPictureSupport extends Pick<InstructionPictureHost, "changed"> {
  /** A new function whenever a picture's state changed. */
  view: InstructionPictureHost["view"];
  /** `set` gives the pass of the target (0: every time) a picture, or with null takes its own away. */
  edit: (target: InstructionPictureTarget, set: (pass: number, picture: PlannedPicture | null) => void) => void;
}

export interface InstructionsEditorProps {
  /** Selects the CSS skin: desktop base styling or the client-view reskin. */
  variant: "desktop" | "cv";
  /** Song to render in the source/preview panes. `null` while loading or on error. */
  songData: SongData | null;
  /** Instructions to load into the editor when it (re)mounts. */
  initialInstructions: string;
  loading?: boolean;
  error?: string | null;
  loadingText?: string;
  /** Controlled dark-mode flag (desktop derives it from data-theme, cv from state). */
  isDark: boolean;
  /** Optional localizer for the editor's internally-rendered strings. */
  localeHandler?: (s: string) => string;

  title: string;
  closeLabel: string;

  collapse: { showText: boolean; left: CollapseStrings; middle: CollapseStrings; right: CollapseStrings };

  /** When provided, renders the "store in profile" checkbox (desktop only). */
  storeInProfile?: { label: string; isInProfile: boolean; defaultChecked?: boolean };

  action: ActionConfig;

  pictures?: InstructionPictureSupport;

  onSave: (instructions: string, storeInProfile: boolean) => void | Promise<void>;
  onClose: () => void;
}

export function InstructionsEditor({
  variant,
  songData,
  initialInstructions,
  loading = false,
  error = null,
  loadingText,
  isDark,
  localeHandler,
  title,
  closeLabel,
  collapse,
  storeInProfile,
  action,
  pictures,
  onSave,
  onClose,
}: InstructionsEditorProps) {
  // Uncommitted control values also live in the imperative editor, outside React.
  // Protect the entire editing session, including an asynchronous save.
  useUnsavedChanges(true);
  const [storeChecked, setStoreChecked] = useState(storeInProfile?.defaultChecked ?? true);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [middleCollapsed, setMiddleCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(typeof window !== "undefined" ? window.innerWidth < NARROW_SCREEN_COLLAPSE_RIGHT_PX : false);
  const [saving, setSaving] = useState(false);
  const wasNarrowViewportRef = useRef(typeof window !== "undefined" ? window.innerWidth < NARROW_SCREEN_COLLAPSE_RIGHT_PX : false);
  const mountedRef = useRef(true);

  const panesRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  // Header and footer stay one row each: without room, the buttons show only their symbols.
  const headerCompact = useCompactRow(headerRef);
  const footerCompact = useCompactRow(footerRef);
  const songRef = useRef<HTMLDivElement>(null);

  const editorRef = useRef<ChordProEditor | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const touchCleanupRef = useRef<(() => void) | null>(null);
  const startupInstructionsRef = useRef(initialInstructions);

  const localeHandlerRef = useRef(localeHandler);
  useEffect(() => {
    localeHandlerRef.current = localeHandler;
  }, [localeHandler]);

  const picturesRef = useRef(pictures);
  const viewPicture = pictures?.view;
  useEffect(() => {
    picturesRef.current = pictures;
  }, [pictures]);
  useEffect(() => {
    if (viewPicture) editorRef.current?.refreshInstructionPictures();
  }, [viewPicture]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const rebindInstructions = (instructions: string) => {
    const editor = editorRef.current;
    const panes = panesRef.current;
    if (!editor || !panes) return;
    cleanupRef.current?.();
    cleanupRef.current = editor.setupInstructionsEditor(panes, instructions, () => {}) ?? null;
  };

  // Create the read-only ChordPro editor + wire up the instructions editor once
  // the song data and pane elements are available.
  useEffect(() => {
    const host = songRef.current;
    const panes = panesRef.current;
    if (!host || !panes || !songData) return;

    startupInstructionsRef.current = initialInstructions;

    void ensureChordProAssets();

    const chordSystem = getChordSystem((songData.system || "G") as ChordSystemCode);
    const editor = new ChordProEditor(
      chordSystem,
      host,
      songData.text,
      false, // not editable
      1.0, // scale
      undefined, // no chord selector
      false, // drawing not suppressed
      undefined, // no reference chp
      undefined, // no touch routing
      false, // no parent scroll correction
      undefined, // no event handlers
      { language: songData.language }
    );
    editor.darkMode(isDark);
    if (localeHandlerRef.current) editor.installLocaleHandler(localeHandlerRef.current);
    if (picturesRef.current) {
      editor.setInstructionPictureHost({
        view: (picture) => picturesRef.current?.view(picture) ?? { state: "loading" },
        changed: (uses) => picturesRef.current?.changed(uses),
        edit: (target) => picturesRef.current?.edit(target, (pass, picture) => editor.setInstructionPicture(target.section, pass, picture)),
      });
    }
    editorRef.current = editor;

    touchCleanupRef.current = routeTouchEventsToMouse(panes, { preventDefault: false, stopPropagation: false });
    rebindInstructions(startupInstructionsRef.current);

    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      touchCleanupRef.current?.();
      touchCleanupRef.current = null;
      editor.dispose();
      editorRef.current = null;
    };
    // Re-create only when the song content actually changes — callers may pass a
    // fresh songData object each render. initialInstructions/isDark are captured
    // intentionally (initial load value; live updates handled by other effects).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songData?.text, songData?.system]);

  // A language change alone moves the syllable breaks; no need to re-create the editor.
  useEffect(() => {
    editorRef.current?.setSongLanguage(songData?.language);
  }, [songData?.language]);

  useEffect(() => {
    editorRef.current?.darkMode(isDark);
  }, [isDark]);

  // On shrinking to a narrow viewport, auto-collapse the preview pane (mirrors
  // the original desktop behaviour).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleResize = () => {
      const isNarrow = window.innerWidth < NARROW_SCREEN_COLLAPSE_RIGHT_PX;
      if (isNarrow && !wasNarrowViewportRef.current) setRightCollapsed(true);
      wasNarrowViewportRef.current = isNarrow;
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const ready = !loading && !error && !!songData;
  const actionsDisabled = !ready || saving;

  const close = () => {
    if (!saving) onClose();
  };
  useBackLayer(close);

  const handleSave = async () => {
    if (!editorRef.current || actionsDisabled) return;
    const instructions = editorRef.current.getInstructions("SETTING") ?? "";
    setSaving(true);
    try {
      await onSave(instructions, storeInProfile ? storeChecked : false);
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const cvModifier = variant === "cv" ? " instructions-editor--cv" : "";
  const darkClass = isDark ? " dark" : "";

  const renderCollapseButton = (collapsed: boolean, toggle: () => void, strings: CollapseStrings) => {
    const a11y = collapsed ? strings.showLabel : strings.hideLabel;
    const eye = collapsed ? EYE_OPEN : EYE_CLOSED;
    return (
      <button
        type="button"
        className="btn btn-sm btn-outline-secondary instructions-collapse-btn"
        onClick={toggle}
        disabled={!ready}
        title={a11y}
        aria-label={a11y}
      >
        {collapse.showText ? (
          <>
            <span aria-hidden="true">{eye}</span>
            <span className="instructions-btn-label"> {strings.short}</span>
          </>
        ) : (
          eye
        )}
      </button>
    );
  };

  const renderActionButton = (kind: "clear" | "reset", onClick: () => void) => {
    if (action.style === "text") {
      const label = kind === "clear" ? action.clearLabel : action.resetLabel;
      return (
        <button
          type="button"
          className="btn btn-outline-secondary instructions-action-btn"
          onClick={onClick}
          disabled={actionsDisabled}
          title={footerCompact ? label : undefined}
          aria-label={label}
        >
          <i className={TEXT_ACTION_ICONS[kind]} aria-hidden="true"></i>
          <span className="instructions-btn-label">{label}</span>
        </button>
      );
    }
    const src = kind === "clear" ? action.clearIcon : action.resetIcon;
    const titleText = kind === "clear" ? action.clearTitle : action.resetTitle;
    return (
      <button type="button" className="instructions-action-btn instructions-iconbtn" onClick={onClick} disabled={actionsDisabled} title={titleText}>
        <img className="btnImg" src={src} alt={titleText} />
      </button>
    );
  };

  return (
    <div className={`instructions-editor-backdrop${cvModifier}`} onClick={close}>
      <div className={`instructions-editor-dialog${cvModifier}${darkClass}`} onClick={(e) => e.stopPropagation()}>
        <div className={`instructions-editor-header${headerCompact ? " instructions-row-compact" : ""}`} ref={headerRef}>
          <h5 className="instructions-editor-title">{title}</h5>
          <div className="instructions-editor-header-actions">
            {renderCollapseButton(leftCollapsed, () => setLeftCollapsed((c) => !c), collapse.left)}
            {renderCollapseButton(middleCollapsed, () => setMiddleCollapsed((c) => !c), collapse.middle)}
            {renderCollapseButton(rightCollapsed, () => setRightCollapsed((c) => !c), collapse.right)}
            {variant === "cv" ? (
              <button
                type="button"
                className="instructions-editor-close instructions-editor-close--glyph"
                onClick={close}
                disabled={saving}
                title={closeLabel}
                aria-label={closeLabel}
              >
                <span aria-hidden="true">&times;</span>
              </button>
            ) : (
              <button
                type="button"
                className="instructions-editor-close btn-close"
                onClick={close}
                disabled={saving}
                title={closeLabel}
                aria-label={closeLabel}
              ></button>
            )}
          </div>
        </div>

        <div className="instructions-editor-body">
          {loading ? <p className="instructions-editor-status">{loadingText ?? "Loading…"}</p> : null}
          {!loading && error ? <p className="instructions-editor-status instructions-editor-error">{error}</p> : null}
          {ready ? (
            <div
              ref={panesRef}
              className={`instructions-editor-panes${leftCollapsed ? " left-panel-collapsed" : ""}${middleCollapsed ? " middle-panel-collapsed" : ""}${rightCollapsed ? " right-panel-collapsed" : ""}`}
            >
              <div className="song-editor" ref={songRef} id="ies-song"></div>
              <div className="instructions-editor-separator" id="ies-left">
                &nbsp;
              </div>
              <div className="instructions-editor" id="ies-list"></div>
              <div className="instructions-editor-separator" id="ies-right">
                &nbsp;
              </div>
              <div className="song-editor" id="ies-preview"></div>
            </div>
          ) : null}
        </div>

        <div className={`instructions-editor-footer${footerCompact ? " instructions-row-compact" : ""}`} ref={footerRef}>
          <div className="instructions-footer-left">
            {renderActionButton("clear", () => rebindInstructions(""))}
            {renderActionButton("reset", () => rebindInstructions(startupInstructionsRef.current))}
            {storeInProfile ? (
              <div className="form-check ml-3 mt-1 instructions-store-check">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="storeInProfile"
                  checked={storeChecked}
                  onChange={(e) => setStoreChecked(e.target.checked)}
                  disabled={storeInProfile.isInProfile}
                />
                <label className="form-check-label" htmlFor="storeInProfile" title={footerCompact ? storeInProfile.label : undefined}>
                  {storeInProfile.label}
                </label>
              </div>
            ) : null}
          </div>
          <div className="instructions-footer-right">
            {action.style === "text" ? (
              <button
                type="button"
                className="btn btn-primary instructions-save-btn"
                title={action.saveTitle}
                aria-label={action.saveLabel}
                onClick={() => void handleSave()}
                disabled={actionsDisabled}
              >
                <i className={TEXT_ACTION_ICONS.save} aria-hidden="true"></i>
                {/* The primary action keeps its short label longest. */}
                <span className="instructions-save-label">{action.saveLabel}</span>
              </button>
            ) : (
              <button
                type="button"
                className="instructions-save-btn instructions-iconbtn"
                title={action.saveTitle}
                onClick={() => void handleSave()}
                disabled={actionsDisabled}
              >
                <img className="btnImg" src={action.saveIcon} alt={action.saveTitle} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default InstructionsEditor;
