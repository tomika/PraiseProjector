/**
 * ZoomPanel — the zoom settings, shown as a contextmenu-like panel anchored below
 * the zoom button in OptionsBar. Opened by long-pressing / right-clicking the zoom
 * button, closed by clicking outside; every change applies immediately.
 *
 * Top to bottom:
 * - The three zoom sizing modes (the two-finger tap's states besides "off").
 *   Picking one turns zoom on; while zoom is off the remembered mode is dimmed.
 * - Two tabs, "Zoom off" / "Zoom on". The client view keeps a separate view set
 *   for each state (see `SongViewOptions`); the panel opens on the current
 *   state's tab, and switching tabs switches the zoom state too, so the panel
 *   always edits the set that is on screen.
 * - The set's blocks: what is shown (title, key/time/tempo, other meta), line
 *   handling (none / wrap long lines / join each section and wrap), section
 *   labels (full / short / none, above the sections or beside them), columns
 *   (the full page only: at most 1–4, may break inside sections), Manual's font
 *   size, and last the ABC notation ↔ lyrics-and-chords switch.
 *
 * Every button is an icon tile with a caption; "on" is a blue frame and fill.
 *
 * With the options panel closed the same panel floats, translucent, at the top
 * of the screen (FloatingZoomPanel): opened by a two-finger hold on the song, by the
 * zoom mode toast or by the `zoom-settings` hardware command.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { useClientViewState, useClientViewStore } from "../controller/ClientViewContext";
import { activeSongView, MAX_SONG_COLUMNS, type SongWrapMode, type ZoomTagMode } from "../controller/ClientViewStore";
import { icon } from "./assets";
import { SIZING_MODES, ZoomSizingModeGlyph } from "./zoomSizingModes";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";

const WRAP_MODES: ReadonlyArray<{ value: SongWrapMode; label: StringKey; icon: string }> = [
  { value: "NONE", label: "CvWrapNone", icon: "wrap-none.svg" },
  { value: "WRAP", label: "CvWrapLong", icon: "wrap.svg" },
  { value: "REFLOW", label: "CvWrapReflow", icon: "wrap-reflow.svg" },
];

const TAG_MODES: ReadonlyArray<{ value: ZoomTagMode; label: StringKey }> = [
  { value: "VISIBLE", label: "CvTagFull" },
  { value: "ABBREV", label: "CvTagShort" },
  { value: "HIDDEN", label: "CvTagNone" },
];

const COLUMN_STEPS = Array.from({ length: MAX_SONG_COLUMNS }, (_, index) => index + 1);

interface ZoomTileProps {
  readonly caption: string;
  readonly on: boolean;
  readonly onClick?: () => void;
  readonly disabled?: boolean;
  /** Selected, but not in effect: the zoom mode remembered while zoom is off. */
  readonly dim?: boolean;
  /** A full-width row with the caption beside the glyph. */
  readonly wide?: boolean;
  readonly title?: string;
  readonly tutorialId?: string;
  readonly children: ReactNode;
}

function ZoomTile({ caption, on, onClick, disabled, dim, wide, title, tutorialId, children }: ZoomTileProps) {
  return (
    <button
      type="button"
      className={`cv-zp-tile${wide ? " cv-zp-wide" : ""}${on ? " on" : ""}${dim ? " dim" : ""}`}
      aria-pressed={on}
      disabled={disabled}
      title={title}
      data-tutorial-id={tutorialId}
      onClick={onClick}
    >
      <span className="cv-zp-glyph" aria-hidden="true">
        {children}
      </span>
      <span className="cv-zp-caption">{caption}</span>
    </button>
  );
}

function TileIcon({ name }: { name: string }) {
  return <img className="cv-zp-icon" src={icon(name)} alt="" />;
}

const ANCHOR_GAP = 4;
const VIEWPORT_MARGIN = 8;
const MIN_PANEL_HEIGHT = 120;

/** The room the anchored panel may use: the window, narrowed to the options
 *  pane, which clips its content (`overflow: hidden`; half the window in the
 *  wide split layout). */
function panelBounds(panel: HTMLElement): { left: number; top: number; right: number; bottom: number } {
  const bounds = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const pane = panel.closest("#options")?.getBoundingClientRect();
  if (pane && pane.width > 0 && pane.height > 0) {
    bounds.left = Math.max(bounds.left, pane.left);
    bounds.top = Math.max(bounds.top, pane.top);
    bounds.right = Math.min(bounds.right, pane.right);
    bounds.bottom = Math.min(bounds.bottom, pane.bottom);
  }
  return bounds;
}

/** Fits the panel anchored to the zoom button into the room it really has.
 *  Horizontally it is right-aligned to the button, shifted right when that
 *  would push its left edge out of the options pane (the button sits mid-row,
 *  so on a narrow screen the panel was cut off on the left), and narrowed when
 *  the pane is narrower than the panel. Vertically it opens below the button,
 *  or above it when it fits only there; when it fits on neither side but the
 *  pane is tall enough, it is shifted over the button instead of scrolling.
 *  Only a panel taller than the pane scrolls, and then it uses its full
 *  height. A fixed viewport-relative cap gave a scrollbar although the panel
 *  would have fitted. */
function useAnchoredPanelFit(ref: RefObject<HTMLDivElement | null>, enabled: boolean) {
  const fit = useCallback(() => {
    const panel = ref.current;
    const anchor = panel?.parentElement;
    if (!enabled || !panel || !anchor) return;
    const bounds = panelBounds(panel);
    const rect = anchor.getBoundingClientRect();

    // Width first: a narrower panel wraps its captions and grows taller.
    panel.style.maxWidth = `${Math.max(0, Math.floor(bounds.right - bounds.left - 2 * VIEWPORT_MARGIN))}px`;
    const width = panel.offsetWidth;
    const left = Math.max(bounds.left + VIEWPORT_MARGIN, Math.min(rect.right - width, bounds.right - VIEWPORT_MARGIN - width));
    panel.style.left = `${Math.round(left - rect.left)}px`;
    panel.style.right = "auto";

    const minTop = bounds.top + VIEWPORT_MARGIN;
    const maxBottom = bounds.bottom - VIEWPORT_MARGIN;
    const belowTop = rect.bottom + ANCHOR_GAP;
    const aboveBottom = rect.top - ANCHOR_GAP;
    const border = panel.offsetHeight - panel.clientHeight;
    const natural = panel.scrollHeight + border;
    const fits = natural <= maxBottom - minTop;
    let top: number;
    if (natural <= maxBottom - belowTop) top = belowTop;
    else if (natural <= aboveBottom - minTop) top = aboveBottom - natural;
    else if (fits) {
      // Fits neither below nor above the button, but in the pane: shifted over
      // the button, against the edge of the side with more room, so it needs
      // no scrollbar.
      top = maxBottom - belowTop >= aboveBottom - minTop ? maxBottom - natural : minTop;
    } else top = minTop; // Taller than the pane: all of its height, scrolling.
    panel.style.top = `${Math.round(top - rect.top)}px`;
    panel.style.bottom = "auto";
    // A panel that fits gets no cap: one exactly as tall as the (rounded)
    // natural height could still overflow by a fraction and show a scrollbar.
    panel.style.maxHeight = fits ? "none" : `${Math.max(MIN_PANEL_HEIGHT, Math.floor(maxBottom - minTop))}px`;
  }, [ref, enabled]);

  // Every render: a tab switch or a shown/hidden block changes the height.
  useLayoutEffect(fit);

  useEffect(() => {
    if (!enabled) return;
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [enabled, fit]);
}

export function ZoomPanel({ floating = false }: { readonly floating?: boolean }) {
  const store = useClientViewStore();
  const { t } = useLocalization();
  const { displaySettings: s } = useClientViewState();
  const view = activeSongView(s);
  const zoomOn = s.maxText;
  // The plain view always fits the page; zoom does in FIT_PAGE only.
  const fitsPage = !zoomOn || s.zoomSizingMode === "FIT_PAGE";
  const set = store.setSongViewOption.bind(store);
  const panelRef = useRef<HTMLDivElement>(null);
  useAnchoredPanelFit(panelRef, !floating);

  return (
    <div ref={panelRef} className="cv-zoom-panel">
      <div className="cv-zp-section cv-zp-grid" data-tutorial-id="client-zoom-modes">
        {SIZING_MODES.map((mode) => (
          <ZoomTile
            key={mode.value}
            caption={t(mode.shortLabel)}
            title={t(mode.label)}
            on={s.zoomSizingMode === mode.value}
            dim={!zoomOn}
            onClick={() => mode.value && store.setZoomSizingMode(mode.value)}
          >
            <ZoomSizingModeGlyph mode={mode} />
          </ZoomTile>
        ))}
      </div>

      <div className="cv-zp-tabs" role="tablist" aria-label={t("CvZoomStates")} data-tutorial-id="client-zoom-tabs">
        <button
          type="button"
          role="tab"
          aria-selected={!zoomOn}
          className={`cv-zp-tab${zoomOn ? "" : " active"}`}
          onClick={() => store.setZoomMode(null)}
        >
          <img className="cv-zp-tab-icon" src={icon("zoom-out.svg")} alt="" />
          {t("CvZoomTabOff")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={zoomOn}
          className={`cv-zp-tab${zoomOn ? " active" : ""}`}
          onClick={() => store.setZoomMode(s.zoomSizingMode)}
        >
          <img className="cv-zp-tab-icon" src={icon("zoom-in.svg")} alt="" />
          {t("CvZoomTabOn")}
        </button>
      </div>

      <div className="cv-zp-section cv-zp-body" role="tabpanel">
        <div className="cv-zp-block cv-zp-grid" data-tutorial-id="client-zoom-visible">
          <ZoomTile caption={t("Title")} on={!view.hideTitle} onClick={() => set("hideTitle", !view.hideTitle)}>
            <span className="cv-zp-text">T</span>
          </ZoomTile>
          <ZoomTile
            caption={t("CvKeyTimeTempo")}
            on={!view.hideMusicMeta}
            tutorialId="client-zoom-music-meta"
            onClick={() => set("hideMusicMeta", !view.hideMusicMeta)}
          >
            <TileIcon name="meta-music.svg" />
          </ZoomTile>
          <ZoomTile caption={t("CvOtherMeta")} on={!view.hideMeta} onClick={() => set("hideMeta", !view.hideMeta)}>
            <TileIcon name="meta-info.svg" />
          </ZoomTile>
        </div>

        <div className="cv-zp-block cv-zp-grid" data-tutorial-id="client-zoom-wrap">
          {WRAP_MODES.map((mode) => (
            <ZoomTile key={mode.value} caption={t(mode.label)} on={view.wrapMode === mode.value} onClick={() => set("wrapMode", mode.value)}>
              <TileIcon name={mode.icon} />
            </ZoomTile>
          ))}
        </div>

        <div className="cv-zp-block" data-tutorial-id="client-zoom-sections">
          <div className="cv-zp-grid">
            {TAG_MODES.map((mode) => (
              <ZoomTile key={mode.value} caption={t(mode.label)} on={view.tagMode === mode.value} onClick={() => set("tagMode", mode.value)}>
                <span className="cv-zp-text">{mode.value === "VISIBLE" ? t("Verse") : mode.value === "ABBREV" ? "V" : "—"}</span>
              </ZoomTile>
            ))}
          </div>
          <ZoomTile
            wide
            caption={t("CvSectionTagsInline")}
            on={view.tagInline}
            disabled={view.tagMode === "HIDDEN"}
            tutorialId="client-zoom-section-inline"
            onClick={() => set("tagInline", !view.tagInline)}
          >
            <TileIcon name="section-inline.svg" />
          </ZoomTile>
        </div>

        {fitsPage && (
          <div className="cv-zp-block" data-tutorial-id="client-zoom-columns">
            <label className="cv-zp-slider-label" htmlFor="cv-zp-columns">
              <span>{t("CvMaxColumns")}</span>
              <output htmlFor="cv-zp-columns">{view.maxColumns === 1 ? t("CvColumnsOff") : view.maxColumns}</output>
            </label>
            <input
              id="cv-zp-columns"
              type="range"
              min="1"
              max={MAX_SONG_COLUMNS}
              step="1"
              value={view.maxColumns}
              onChange={(event) => set("maxColumns", Number(event.target.value))}
            />
            <div className="cv-zp-column-ticks" aria-hidden="true">
              {COLUMN_STEPS.map((count) => (
                <span key={count} className="cv-zp-column-tick">
                  {COLUMN_STEPS.slice(0, count).map((column) => (
                    <i key={column} />
                  ))}
                </span>
              ))}
            </div>
            <ZoomTile
              wide
              caption={t("CvColumnBreakLine")}
              on={view.columnBreak === "LINE"}
              disabled={view.maxColumns === 1}
              tutorialId="client-zoom-column-break"
              onClick={() => set("columnBreak", view.columnBreak === "LINE" ? "SECTION" : "LINE")}
            >
              <TileIcon name="column-break-line.svg" />
            </ZoomTile>
          </div>
        )}

        {zoomOn && s.zoomSizingMode === "MANUAL" && (
          <div className="cv-zp-block">
            <label className="cv-zp-slider-label" htmlFor="cv-zp-font-size">
              <span>{t("CvManualFontSize")}</span>
              <output htmlFor="cv-zp-font-size">{s.zoomFontSize}px</output>
            </label>
            <input
              id="cv-zp-font-size"
              type="range"
              min="10"
              max="64"
              step="1"
              value={s.zoomFontSize}
              onChange={(event) => store.setManualZoomFontSize(Number(event.target.value))}
            />
          </div>
        )}

        <div className="cv-zp-block">
          <ZoomTile
            wide
            caption={t("CvAbcChordsToggle")}
            on={view.abcMode === "CHORDS"}
            tutorialId="client-zoom-abc"
            onClick={() => set("abcMode", view.abcMode === "CHORDS" ? "NOTATION" : "CHORDS")}
          >
            <span className="cv-zp-text cv-zp-abc">
              {"♪"}
              <sup>C</sup>
            </span>
          </ZoomTile>
        </div>
      </div>
    </div>
  );
}

/** Where the floating panel was dragged to, relative to the song area's top
 *  left corner; null until the first drag (then: top centre). Kept for the
 *  session, so a reopened panel comes back where the user put it. */
let floatingOffset: { x: number; y: number } | null = null;

const DRAG_SLOP = 6;

/** The song area (#swipe-handler) the floating panel sits in; the window when
 *  it is missing. */
function songAreaRect(frame: HTMLElement): { left: number; top: number; width: number; height: number } {
  const area = frame.closest("#mainView")?.querySelector("#swipe-handler");
  const rect = area?.getBoundingClientRect();
  return rect && rect.height > 0 ? rect : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
}

/** Places the floating frame inside the song area: at the remembered offset or
 *  top centre, kept inside the area, and lets the panel grow to the area's full
 *  height. */
function placeFloatingFrame(frame: HTMLDivElement) {
  const panel = frame.firstElementChild as HTMLElement | null;
  if (!panel) return;
  const area = songAreaRect(frame);
  panel.style.maxHeight = `${Math.floor(area.height)}px`;
  const width = frame.offsetWidth;
  const height = frame.offsetHeight;
  const wanted = floatingOffset ?? { x: (area.width - width) / 2, y: 0 };
  const x = Math.max(0, Math.min(wanted.x, area.width - width));
  const y = Math.max(0, Math.min(wanted.y, area.height - height));
  frame.style.left = `${Math.round(area.left + x)}px`;
  frame.style.top = `${Math.round(area.top + y)}px`;
  // A touch drag would scroll a panel taller than the area; one that fits can
  // be moved in every direction.
  // (Set on the panel: it is the scroller, so a value above it would not count.)
  panel.style.touchAction = panel.scrollHeight > panel.clientHeight ? "pan-y" : "none";
}

/** Moves the floating frame by a press anywhere on it. A press that does not
 *  move past the slop stays a click; one that does drags the panel and the
 *  click that would follow is swallowed. The sliders keep their own drag. */
function useFloatingDrag(ref: RefObject<HTMLDivElement | null>, open: boolean) {
  useEffect(() => {
    const frame = ref.current;
    if (!open || !frame) return;
    let drag: { id: number; startX: number; startY: number; originX: number; originY: number; moving: boolean } | null = null;

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || (e.target as Element).closest('input[type="range"]')) return;
      // A press on the panel's own scrollbar scrolls, it does not drag.
      const panel = frame.firstElementChild as HTMLElement | null;
      if (panel && e.target === panel && e.offsetX >= panel.clientWidth) return;
      const area = songAreaRect(frame);
      const rect = frame.getBoundingClientRect();
      drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, originX: rect.left - area.left, originY: rect.top - area.top, moving: false };
    };
    const onMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moving) {
        if (Math.hypot(dx, dy) < DRAG_SLOP) return;
        drag.moving = true;
        frame.setPointerCapture(e.pointerId);
        frame.classList.add("dragging");
      }
      floatingOffset = { x: drag.originX + dx, y: drag.originY + dy };
      placeFloatingFrame(frame);
    };
    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.moving) {
        frame.classList.remove("dragging");
        // The release after a drag must not toggle the tile it ends on.
        const swallow = (click: MouseEvent) => {
          click.stopPropagation();
          click.preventDefault();
        };
        frame.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => frame.removeEventListener("click", swallow, { capture: true }), 0);
      }
      drag = null;
    };
    const onCancel = (e: PointerEvent) => {
      if (drag && e.pointerId === drag.id) frame.classList.remove("dragging");
      drag = null;
    };

    frame.addEventListener("pointerdown", onDown);
    frame.addEventListener("pointermove", onMove);
    frame.addEventListener("pointerup", onUp);
    frame.addEventListener("pointercancel", onCancel);
    return () => {
      frame.removeEventListener("pointerdown", onDown);
      frame.removeEventListener("pointermove", onMove);
      frame.removeEventListener("pointerup", onUp);
      frame.removeEventListener("pointercancel", onCancel);
    };
  }, [ref, open]);
}

/** The zoom panel while the options panel is closed: it floats over the song,
 *  at the top of the song area unless the user dragged it elsewhere, as tall as
 *  the song area allows, on a translucent background so the song stays visible
 *  behind it (the controls themselves stay opaque). A press anywhere on it
 *  drags it; a click or tap outside closes it. Rendered inside #mainView (not
 *  portaled) so it follows the view's theme. */
export function FloatingZoomPanel() {
  const store = useClientViewStore();
  const { zoomDialogOpen, optionsOpen } = useClientViewState();
  const open = zoomDialogOpen && !optionsOpen;
  const ref = useRef<HTMLDivElement>(null);
  useFloatingDrag(ref, open);

  // Every render: the panel's height changes with its tab and blocks.
  useLayoutEffect(() => {
    if (open && ref.current) placeFloatingFrame(ref.current);
  });

  useEffect(() => {
    if (!open) return;
    const onResize = () => ref.current && placeFloatingFrame(ref.current);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) store.closeZoomDialog();
    };
    // Registered after the opening press, so that press does not close it again.
    const timerId = setTimeout(() => document.addEventListener("pointerdown", onOutside), 0);
    return () => {
      clearTimeout(timerId);
      document.removeEventListener("pointerdown", onOutside);
    };
  }, [open, store]);

  if (!open) return null;
  return (
    <div ref={ref} className="cv-zoom-floating">
      <ZoomPanel floating />
    </div>
  );
}
