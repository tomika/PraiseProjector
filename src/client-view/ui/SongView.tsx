/**
 * SongView — read-only projection of the current display, with the page-turn
 * animation.
 *
 * Wraps the shared, Database-free `chordProAPI` bridge (chordpro/chordProApi)
 * rather than the heavier src/components/ChordProEditor.tsx, which imports the
 * Database and would break the servability boundary. The flip itself is the
 * shared, framework-agnostic {@link PageFlip} controller (chordpro/pageFlip),
 * the same one the desktop ChordProEditor drives — so there is one page-turn
 * implementation, not a copy per host.
 *
 * Three pages are stacked in a perspective container: the CURRENT page (the
 * projected song) and the PREV / NEXT neighbour pages sitting behind it. A
 * horizontal swipe — or the toolbar Prev/Next buttons via the imperative
 * {@link SongViewHandle} — rotates the current page around its edge in 3D,
 * revealing the neighbour, then advances the display. The neighbour list is the
 * controller's explicit navigation source.
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { subscribeHyphenation } from "../../../common/hyphenation/syllables";
import { createPortal } from "react-dom";
import {
  useClientPerformancePreferences,
  useClientPerformanceProfile,
  useClientSongColours,
  useClientViewState,
  useClientViewStore,
} from "../controller/ClientViewContext";
import { activeSongView, activeZoomFontSize, isViewingRemoteDisplay, repeatsAsFirstLine } from "../controller/ClientViewStore";
import { useLocalization } from "../../localization/LocalizationContext";
import { recordChordProRenderDuration } from "../../shared/clientPerformanceProfile";
import { resolvePerformanceFeature } from "../../shared/performanceSettings";
import { UnicodeSymbol } from "../../../common/symbols";
import { chordProAPI } from "../../../chordpro/chordProApi";
import { PageFlip } from "../../../chordpro/pageFlip";
import {
  CHORDFORMAT_BB,
  CHORDFORMAT_INKEY,
  CHORDFORMAT_NOCHORDS,
  CHORDFORMAT_NOSECTIONDUP,
  CHORDFORMAT_SIMPLIFIED,
  CHORDFORMAT_SUBSCRIPT,
} from "../../../chordpro/chord_drawer";
import type { ChordProEditorOptions } from "../../../chordpro/chordpro_editor";
import {
  parseTransitionInstruction,
  splitInstructionLines,
  TRANSITION_INSTRUCTION_PREFIX,
  type TransitionInstruction,
} from "../../../chordpro/transition-instruction";
import type { ChordProStylesSettings } from "../../../chordpro/chordpro_styles";
import { CHORDFORMAT_ROMAN_MASK } from "../../../chordpro/render/chord-visual";
import type { AbcDisplayMode, CommentDisplayMode } from "../../../chordpro/render/display-plan";
import type { Display } from "../api/ClientApi";
import type { DisplaySettings, NavEntry, NavigationMode, SongViewOptions, ZoomSizingMode } from "../controller/ClientViewStore";
import { icon } from "./assets";
import { ZOOM_MODE_ROTATION, ZoomSizingModeGlyph, zoomSizingModeMeta, type ZoomSizingModeMeta } from "./zoomSizingModes";
import { planSongFit, usesVerticalScroll, type FitLayoutState, type FitPane, type SongFit } from "./songFit";
import { PANE_SETTLE_FRAMES, RESIZE_GHOST_FADE_MS, stretchedFitTransform, type AppliedFit } from "./resizeStretch";
import type { ColumnBreak } from "../../../chordpro/layout/column-split";
import { metaLayoutOptions } from "../../shared/metaLayoutSetting";
import { localizeChordSelectorLabels } from "../../shared/chordSelectorLabels";

type BoundEditor = ReturnType<typeof chordProAPI.bind>;
const fitGenerations = new WeakMap<HTMLDivElement, number>();
/** The composite scale (`z`) the last successful fit applied to a host. The zoom
 *  gestures need it to read the font size the user actually SEES in an automatic
 *  mode: the renderer's content font size is the un-scaled one. */
const fitScales = new WeakMap<HTMLDivElement, number>();
/** What the last fit put on a host's screen, stretched while the pane resizes (see resizeStretch.ts). */
const appliedFits = new WeakMap<HTMLDivElement, AppliedFit>();
const CLIENT_VIEW_EDITOR_OPTIONS: ChordProEditorOptions = { viewportAlignedTitle: true };

interface FitVisualState {
  readonly transform: string;
  readonly transformOrigin: string;
  readonly marginBottom: string;
  /** The page scrolls (`cv-scroll`): the fit laid the song out beside the scrollbar gutter. */
  readonly scrolls: boolean;
  readonly scrollTop: number;
  readonly applied: AppliedFit | undefined;
}

/** What one fit applies, shared by every page. */
interface FitRequest {
  readonly sizingMode: ZoomSizingMode;
  /** MANUAL's font size. */
  readonly requestedFontSize: number;
  readonly autoWrap: boolean;
  /** Sections laid out as re-wrapped paragraphs (see `planSongFit`). */
  readonly reflow: boolean;
  /** FIT_PAGE may split the song into up to `max` columns, broken at `breakAt`; null keeps one column. */
  readonly columns: ColumnLayout | null;
  readonly showInstructions: boolean;
  /** A repeated section may show only its first line (see `repeatsAsFirstLine`). */
  readonly repeatFirstLine: boolean;
  /** The hidden page the pane is measured on (see {@link measurePane}). */
  readonly paneProbe: HTMLElement | null;
}

/** A full page's column choice: the most columns tried (`exact`: the only count) and where they may break. */
interface ColumnLayout {
  readonly max: number;
  readonly exact: boolean;
  readonly breakAt: ColumnBreak;
}

interface PendingTurnFit {
  readonly songId: string;
  readonly visual: FitVisualState;
}

// A decisively vertical drag on the song pane (past the slop, and more vertical
// than horizontal) is claimed by the axis lock below purely so it can never also
// turn into a page flip mid-gesture; the page then either scrolls (if it
// overflows) or the gesture is simply inert. See the pointer-plumbing effect.
const GESTURE_SLOP_PX = 8;
const ZOOM_PINCH_PIXELS_PER_STEP = 28;
/** Two fingers resting this long without moving open the zoom settings panel. */
const ZOOM_PANEL_HOLD_MS = 600;
/** How far a finger may wander during that hold. */
const ZOOM_PANEL_HOLD_SLOP_PX = 12;
/** Must match the cv-zoom-mode-toast-in animation. The toast leaves on
 *  animationend (paused while hovered); the timer is only the fallback where
 *  animations do not run. */
const ZOOM_MODE_TOAST_MS = 3000;
const MAX_AUTO_FONT_SIZE = 256;
// The manual font-size range (matches the store's own clamp and the zoom panel's
// slider bounds).
const MIN_MANUAL_FONT_SIZE = 10;
const MAX_MANUAL_FONT_SIZE = 64;

const clampManualFontSize = (px: number) => Math.max(MIN_MANUAL_FONT_SIZE, Math.min(MAX_MANUAL_FONT_SIZE, Math.round(px)));

/** The lyrics font size currently ON SCREEN for a host: the renderer's own content
 *  font size multiplied by the composite scale its last fit applied. MANUAL fits at
 *  scale 1, so there this is simply the requested size; in an automatic mode it is
 *  the size the automatic fit arrived at. */
function visualFontSize(host: HTMLDivElement | null, api: BoundEditor | null): number | null {
  if (!host || !api) return null;
  const size = api.getContentFontSize() * (fitScales.get(host) ?? 1);
  return Number.isFinite(size) && size > 0 ? size : null;
}

const NAVIGATION_MODE_META: Record<NavigationMode, { icon: string }> = {
  database: { icon: "database.svg" },
  playlist: { icon: "playlist.svg" },
  filter: { icon: "magnifier.svg" },
  archive: { icon: "calendar.svg" },
};

function isInsideChordSelector(target: EventTarget | null, root: HTMLElement): boolean {
  return target instanceof Element && !!target.closest(".chordSelector") && root.contains(target);
}

/** Imperative handle the toolbar uses so its Prev/Next buttons trigger the same
 *  animated turn as a swipe (instead of an instant, un-animated song change). */
export interface SongViewHandle {
  navigate(next: boolean): void;
}

// The guitar chord-box renderer (chordpro_editor.ts) only draws when a
// ChordSelector instance exists, and chordProApi.ensureChordSelector() creates
// one only if a #chordsel element is present. We mount it hidden so guitar/piano
// boxes render (piano works without it, but guitar requires it). Same markup the
// legacy client and src/components/ChordProEditor use.
export const CHORDSEL_MARKUP = `
  <div id="chordsel" class="chordSelector" style="display: none;">
    <div class="chordSelector-titlebar">
      <span class="chordSelector-title-edit" data-pp-label="ChordSelectorTitle">Chord editor</span>
      <span class="chordSelector-title-view" data-pp-label="ChordSelectorViewTitle">Chord</span>
      <button type="button" id="closeSelector" class="chordSelector-close" data-pp-label-aria="Close"><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M1.5 1.5l9 9m0-9l-9 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg></button>
    </div>
    <table style="width: 100%">
      <tr>
        <td data-pp-label="ChordSelectorBaseNote">Base&nbsp;note</td><td><select id="baseNoteSel"></select></td>
        <td data-pp-label="ChordSelectorBassNote" style="padding-left: 0.5em">Bass&nbsp;note</td><td><select id="bassNoteSel"></select></td>
      </tr>
      <tr><td data-pp-label="ChordSelectorChord">Chord</td><td colspan="3"><div><label id="customSpan" for="modifier"></label><select id="modifier"></select></div></td></tr>
      <tr><td data-pp-label="ChordSelectorSymbol">Symbol</td><td colspan="3"><input id="subscript" type="text" /></td></tr>
      <tr><td data-pp-label="ChordSelectorSteps">Steps</td><td colspan="3"><div><label for="steps">1-</label><input id="steps" type="text" /></div></td></tr>
      <tr><td data-pp-label="ChordSelectorNotes">Notes</td><td colspan="3"><div><label id="baseNoteSpan"></label><input id="notes" type="text" /></div></td></tr>
    </table>
    <table style="width: 100%;">
      <tr>
        <td style="height: 100px; width: 30%;"><div id="musicChordBox" style="max-width:100px; display: block;"></div></td>
        <td style="height: 100px; width: 42%;"><canvas id="pianoChordBox"></canvas></td>
        <td style="height: 100px; width: 28%;"><canvas id="guitarChordBox"></canvas></td>
      </tr>
      <tr>
        <td><input type="button" id="applySelector" class="chordSelector-action" value="OK"></td>
        <td class="chordSelector-play-cell"><input type="button" id="pianoPlay" class="chordSelector-action chordSelector-play" data-pp-label-aria="ChordSelectorPlayPiano" value="&#9654;&#xFE0E;"></td>
        <td class="chordSelector-play-cell"><input type="button" id="guitarPlay" class="chordSelector-action chordSelector-play" data-pp-label-aria="ChordSelectorPlayGuitar" value="&#9654;&#xFE0E;"></td>
      </tr>
    </table>
  </div>
`;

function buildChordFlags(s: DisplaySettings): number {
  if (s.chordBoxType === "NO_CHORDS") return CHORDFORMAT_NOCHORDS | (s.chordMode & CHORDFORMAT_ROMAN_MASK);
  let flags: number = s.chordMode;
  if (s.subscript) flags |= CHORDFORMAT_SUBSCRIPT;
  if (s.bb) flags |= CHORDFORMAT_BB;
  if (s.simplified) flags |= CHORDFORMAT_SIMPLIFIED;
  if (s.noSecChordDup) flags |= CHORDFORMAT_NOSECTIONDUP;
  if (s.autoTone) flags |= CHORDFORMAT_INKEY;
  return flags;
}

/** Notation, or the lyrics and chords derived from it, as the active view set chooses. */
function abcDisplayMode(view: SongViewOptions): AbcDisplayMode {
  return view.abcMode;
}

/**
 * The song's comments are its default instructions: with the wand off they are
 * hidden; in its comments state they look as in the full editor. With
 * instructions on, only raw-order pages (e.g. preloaded neighbours) consult it.
 */
function commentDisplayMode(showInstructions: boolean, showSongComments: boolean): CommentDisplayMode {
  return showInstructions || showSongComments ? "PREVIEW" : "HIDE";
}

function advanceFitGeneration(host: HTMLDivElement): number {
  const generation = (fitGenerations.get(host) ?? 0) + 1;
  fitGenerations.set(host, generation);
  return generation;
}

/** Toggle the page-level paint guard as one operation. The page is also the
 *  FIT_WIDTH scroll container, so pin the absolute cover to the currently
 *  visible scroll range rather than leaving it at content offset zero. */
function coverFitPage(host: HTMLDivElement, covered: boolean): void {
  const page = host.parentElement;
  if (!page) return;
  if (covered) {
    page.style.setProperty("--cv-fit-cover-top", `${page.scrollTop}px`);
    page.classList.add("cv-fit-pending");
  } else {
    page.classList.remove("cv-fit-pending");
    page.style.removeProperty("--cv-fit-cover-top");
  }
}

/** Clear any scaling this module applied to an editor host, restoring its natural
 *  (unscaled) layout so it can be blanked. Also drops the pending-fit hide below,
 *  so a host cleared for reuse is never left invisible. */
function clearFit(host: HTMLDivElement): number {
  const generation = advanceFitGeneration(host);
  coverFitPage(host, false);
  host.style.removeProperty("transform");
  host.style.removeProperty("transform-origin");
  host.style.removeProperty("margin-bottom");
  host.style.removeProperty("visibility");
  host.style.removeProperty("opacity");
  host.parentElement?.classList.remove("cv-scroll");
  fitScales.delete(host);
  appliedFits.delete(host);
  return generation;
}

/**
 * A still copy of the current page, laid over it while the resized pane gets its
 * real fit: the fit may cover the page between trials and lands with another
 * layout, and the copy hides both until it fades out (fadeOutResizeGhost). It is
 * a page of its own after the current one, so the copy keeps the page's styling
 * and scroll position; it takes no input and no id of the original.
 */
function createResizeGhost(page: HTMLElement, host: HTMLDivElement): HTMLElement {
  const ghost = document.createElement("div");
  ghost.className = "cv-page cv-resize-ghost";
  ghost.setAttribute("aria-hidden", "true");
  const copy = host.cloneNode(true) as HTMLElement;
  copy.removeAttribute("id");
  copy.removeAttribute("tabindex");
  ghost.appendChild(copy);
  page.after(ghost);
  ghost.scrollTop = page.scrollTop;
  return ghost;
}

function fadeOutResizeGhost(ghost: HTMLElement, onRemoved: () => void): void {
  const remove = () => {
    if (!ghost.isConnected) return;
    ghost.remove();
    onRemoved();
  };
  // The fitted song's frame first, then the fade: never a frame without either.
  requestAnimationFrame(() => {
    ghost.style.opacity = "0";
    ghost.addEventListener("transitionend", remove, { once: true });
    window.setTimeout(remove, RESIZE_GHOST_FADE_MS + 100);
  });
}

function captureFitVisualState(host: HTMLDivElement): FitVisualState {
  return {
    transform: host.style.transform,
    transformOrigin: host.style.transformOrigin,
    marginBottom: host.style.marginBottom,
    scrolls: !!host.parentElement?.classList.contains("cv-scroll"),
    scrollTop: host.parentElement?.scrollTop ?? 0,
    applied: appliedFits.get(host),
  };
}

function applyFitVisualState(host: HTMLDivElement, state: FitVisualState): void {
  host.style.transform = state.transform;
  host.style.transformOrigin = state.transformOrigin;
  host.style.marginBottom = state.marginBottom;
  if (state.applied) appliedFits.set(host, state.applied);
  else appliedFits.delete(host);
  const page = host.parentElement;
  if (!page) return;
  page.classList.toggle("cv-scroll", state.scrolls);
  page.scrollTop = state.scrollTop;
}

/**
 * The pane every song page fits into, read from the hidden probe page rather
 * than from a song page. A song page may be lifted and unclipped by a page turn,
 * and whether it shows a scrollbar depends on its own song; the probe is a page
 * in every respect but content, never takes part in a turn and always shows a
 * vertical scrollbar. Pages have no border or padding, so the probe's border box
 * is the width of a page that does not scroll and its content box the width of
 * one that does.
 */
function measurePane(probe: HTMLElement | null, page: HTMLElement | null): FitPane {
  if (probe?.offsetWidth) return { width: probe.offsetWidth, scrollWidth: probe.clientWidth, height: probe.clientHeight || 1 };
  const width = page?.clientWidth || 1;
  return { width, scrollWidth: width, height: page?.clientHeight || 1 };
}

/**
 * Scale the whole editor (song + title/meta overlays) as ONE unit so it fits the
 * pane and the overlays stay aligned with the song and it top-aligns like the
 * original. FIT (full page) fits both dimensions; SCROLL (full width) fits the
 * width and lets the pane scroll vertically. Which layout is scaled, and whether
 * the page scrolls, is planned by `planSongFit` (songFit.ts).
 *
 * A HOST IS NEVER PAINTED UNFITTED. The DOM backend settles asynchronously
 * (measurement, web fonts, ABC) but makes its root visible on its FIRST commit,
 * so anything that leaves the host without a transform in between gets a frame
 * of the song at natural size — the page-turn flash. Two rules prevent it:
 * the previous transform is KEPT until the new one is computed (unlike the old
 * canvas path, this cannot affect the measurement: the size comes from the
 * renderer's logical snapshot, and the pane from the probe page, see
 * `measurePane`), and a host with no transform to keep is hidden until its first
 * fit lands. `visibility` (not `display`) so the renderer still measures a real
 * viewport width.
 *
 * We scale with `transform: scale()`, NOT `zoom`. `zoom` scales the layout box in
 * Chromium but not in Firefox (which keeps the box at its unzoomed size and paints
 * the scaled content in its top-left corner), so `zoom` mis-placed the song in
 * Firefox. We also centre horizontally with an explicit, MEASURED `translateX`
 * rather than `text-align`/`transform-origin`: when the song's natural width
 * exceeds the pane the engines disagree on where an over-wide inline-block sits
 * (Firefox clamps it to the start edge), so centring by origin scaled about the
 * wrong point and the song drifted right. `.cv-page` pins the editor's left edge at
 * the pane's left, so the scaled width `ew*z` is centred by translating it right by
 * `(cw - ew*z) / 2`. Origin is top-left so the translate is in un-scaled pane
 * pixels and the song stays top-aligned. Because `transform` never affects the
 * layout box, we compensate the block size with a margin so the `.cv-scroll`
 * container measures the SCALED height and scrolls a tall full-width song correctly
 * (a no-op in clipped full-page mode).
 */
async function settledSnapshot(api: BoundEditor) {
  const snapshot = api.getLayoutSnapshot();
  return snapshot.settled ? snapshot : api.whenLayoutSettled();
}

/**
 * Apply a renderer mutation and wait for its frame. A very large auto-wrap
 * trial can leave no usable line width after scaled margins/tag lanes. The
 * renderer correctly leaves that layout pending, but waiting for settlement in
 * that case would never finish because there is no geometry to commit. Treat a
 * frame with no new revision as a non-fitting trial instead.
 */
async function snapshotAfterUpdate(api: BoundEditor, update: () => void) {
  const before = api.getLayoutSnapshot();
  update();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const after = api.getLayoutSnapshot();
  if (!after.settled && after.revision === before.revision) return null;
  return after.settled ? after : api.whenLayoutSettled(before.revision);
}

/**
 * Resolves once the current page's `fit` has landed and its frame has been
 * painted. The hidden neighbour pages fit after that: planned in the same task,
 * their trials would hold back the frame that shows the current page.
 */
async function afterCurrentPage(fit: Promise<unknown>): Promise<void> {
  await fit;
  // A task, not a microtask: the fit lands within its frame, before the paint.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

async function fitAndZoom(host: HTMLDivElement, api: BoundEditor, request: FitRequest, retryOnFailure = true): Promise<number | null> {
  const generation = advanceFitGeneration(host);
  let applied = false;
  try {
    applied = await fitAndZoomInternal(host, api, request, generation);
  } catch {
    // A disposed editor can reject while its asynchronous DOM layout settles.
  }
  if (applied) return generation;
  if (fitGenerations.get(host) !== generation) return null;

  // A failed fit may safely restore pixels only when the host already owns a
  // valid transform. Without one, keep the page covered and retry once on the
  // next frame: this recovers a transient dispose/rebind without creating an
  // infinite retry loop. A second failure deliberately stays blank until the
  // next display/resize fit or clearFit rather than exposing an unfitted song.
  if (host.style.transform) {
    coverFitPage(host, false);
    host.style.removeProperty("visibility");
    host.style.removeProperty("opacity");
  } else if (retryOnFailure && host.isConnected) {
    // Keep the original caller's promise attached to the retry. In particular,
    // a page turn must finish as soon as the retried current page lands instead
    // of waiting for PageFlip's safety timeout.
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (fitGenerations.get(host) !== generation || !host.isConnected) return null;
    return fitAndZoom(host, api, request, false);
  }
  return null;
}

async function fitAndZoomInternal(host: HTMLDivElement, api: BoundEditor, request: FitRequest, generation: number): Promise<boolean> {
  const { sizingMode, autoWrap, reflow, showInstructions, columns, repeatFirstLine } = request;
  const scrollMode = usesVerticalScroll(sizingMode);
  const manualFontSize = sizingMode === "MANUAL";
  const isCancelled = () => fitGenerations.get(host) !== generation;
  const pane = measurePane(request.paneProbe, host.parentElement);
  // Instructions show every repeated section in full unless the view set lets a
  // repeat collapse to its first line: then a scrolling page always collapses it, a
  // full page only when the full expansion does not fit at the same font size:
  // planSongFit tries it once the collapsed layout is known.
  const instructionsMode = (expandRepeats: boolean) =>
    showInstructions ? (repeatFirstLine && (scrollMode || !expandRepeats) ? "FIRST_LINE" : "FULL") : "";
  api.enableInstructionRendering(instructionsMode(false), false);
  const collapsedRepeats = showInstructions && repeatFirstLine && !scrollMode && api.hasCollapsedRepeats();
  // MANUAL re-wraps once it turns out to scroll, unless its scrollbar takes no room.
  const trialLayouts =
    (autoWrap && !manualFontSize) || collapsedRepeats || !!columns || (manualFontSize && autoWrap && pane.scrollWidth < pane.width);
  // Probed trials never reach the screen: the planned state is committed in the
  // frame that applies its transform. Only a trial that has to be committed
  // (fonts still loading, ABC) or a failed fit could paint the song unfitted, so
  // the page is covered from then on, not before: a cover set inside a frame
  // callback (a resize) would otherwise be painted for a frame.
  // Opacity is enough in desktop Chromium, but Android WebView can composite
  // child render layers between async font trials. Cover the whole page as well;
  // unlike the editor host, no renderer-owned child style can undo this guard.
  const cover = () => {
    if (trialLayouts || !host.style.transform) coverFitPage(host, true);
    if (trialLayouts) host.style.opacity = "0";
    else if (!host.style.transform) host.style.visibility = "hidden";
  };
  // The automatic modes start from the theme's font size.
  if (!manualFontSize) api.setContentFontSize(null, false);
  const themeFontSize = api.getContentFontSize();
  const paneSize = { width: pane.width, height: pane.height };

  const fit = await planSongFit({
    mode: sizingMode,
    autoWrap,
    reflow,
    pane,
    manualFontSize: request.requestedFontSize,
    themeFontSize,
    maxFontSize: MAX_AUTO_FONT_SIZE,
    collapsedRepeats,
    ...(columns ? { columns: { max: columns.max, exact: columns.exact } } : {}),
    isCancelled,
    layout: (state: FitLayoutState) => {
      // A resize and the React display effect can start two fits in the same frame.
      // They share one mutable editor, so a superseded fit must not switch its
      // wrapping/font size. Otherwise the stale fit can overwrite the active fit's
      // state, leaving the host hidden with its previous transform (or revealing
      // that stale, over-large transform).
      if (isCancelled()) return Promise.resolve(null);
      // The width the song is laid out for: a wrapping layout's boundary. The
      // host keeps the song's own width, so the scaled host covers exactly the
      // song; a page turn unclips the page and would show a wider host's box.
      api.setViewportWidth(state.width);
      api.setLineWrapping(state.wrap !== "none", state.wrap === "shrink", false);
      api.setContentFontSize(state.fontSize, false);
      api.setColumns(state.columns ?? 1, columns?.breakAt ?? "section", false);
      api.enableInstructionRendering(instructionsMode(state.expandRepeats), false);
      // A trial is probed, not committed: the whole plan runs within this task and
      // only the state it settles on reaches the DOM, on the next frame.
      const probe = api.probeFitToPane(scrollMode, paneSize);
      if (probe !== "pending") return Promise.resolve(probe);
      // Web fonts still loading or ABC scores: only the commit knows the size.
      cover();
      // Only a wrapping layout can be left without any line width to commit.
      if (state.wrap !== "none") return snapshotAfterUpdate(api, () => api.fitToPane(scrollMode, paneSize));
      api.fitToPane(scrollMode, paneSize);
      return settledSnapshot(api);
    },
  });
  // A failed fit is left covered, since its last trial commits on the next frame:
  // fitAndZoom restores the transform the host already owns (a page turn hands
  // over the revealed neighbour's) or retries once, rather than let the
  // renderer's commit paint the song unfitted.
  if (isCancelled()) return false;
  if (!fit) {
    cover();
    return false;
  }
  // The planned state was probed: wait for its one commit. Its waiter resumes in
  // the commit's own frame, so the song and its transform are painted together.
  await settledSnapshot(api);
  if (isCancelled()) return false;
  applyFit(host, api, fit, manualFontSize, pane);
  return true;
}

/** Put a planned fit on screen: the page's scroll state, the transform and the scaled block size. */
function applyFit(host: HTMLDivElement, api: BoundEditor, fit: SongFit, manualFontSize: boolean, pane: FitPane): void {
  const { size, paneWidth: cw, scale: z } = fit;
  fitScales.set(host, z);
  appliedFits.set(host, { songWidth: size.width, scale: z, pane, scrolls: fit.scrolls });
  const tx = (cw - size.width * z) / 2;
  api.setViewportAlignedTitleGeometry(cw / z, tx / z);
  host.parentElement?.classList.toggle("cv-scroll", fit.scrolls);
  host.style.transformOrigin = "top left";
  host.style.transform = `translateX(${tx}px) scale(${z})`;
  if (manualFontSize) host.style.removeProperty("margin-bottom");
  else host.style.marginBottom = `${size.height * (z - 1)}px`;
  coverFitPage(host, false);
  host.style.removeProperty("visibility");
  host.style.removeProperty("opacity");
}

/** A neighbour page's instructions, as its display will carry them once a turn selects it. */
interface NeighbourInstructions {
  readonly text: string | undefined;
  readonly shown: boolean;
  readonly transitionVisible: (transition: TransitionInstruction) => boolean;
}

/** Render a song into an editor and fit it to its pane. Used for the neighbour
 *  pages, with every setting the current page applies except its own display
 *  state (highlight, repeat counts); the current page uses the slightly richer
 *  effect below (transpose delta + highlight). Mirrors praiseprojector.ts displayChanged(). */
function renderSong(
  host: HTMLDivElement,
  api: BoundEditor,
  text: string,
  shift: number,
  settings: DisplaySettings,
  view: SongViewOptions,
  zoomFontSize: number,
  chordProStyles: ChordProStylesSettings | null,
  dark: boolean,
  sizingMode: ZoomSizingMode,
  commentDisplay: CommentDisplayMode,
  useSongColours: boolean,
  instructions: NeighbourInstructions,
  language: string | undefined,
  system: Display["system"],
  paneProbe: HTMLElement | null
): void {
  // suppressDraw: apply settings + transpose before the first paint; fitAndZoom()
  // below issues the single draw. Keeps preloaded neighbour pages flash-free too.
  api.load(text, false, undefined, undefined, true, { ...CLIENT_VIEW_EDITOR_OPTIONS, language, system });
  api.setStyles(chordProStyles, false);
  api.setCommentDisplay(commentDisplay, false);
  const tagMode = view.tagMode;
  const boxType = settings.chordBoxType === "NO_CHORDS" ? "" : settings.chordBoxType;
  const flags = buildChordFlags(settings);
  const autoWrap = wrapsLines(view);
  api.setAbcDisplayMode(abcDisplayMode(view), false);
  api.setDisplayMode(
    !view.hideTitle,
    !view.hideMeta,
    tagMode !== "HIDDEN",
    tagMode === "ABBREV",
    autoWrap,
    flags,
    boxType,
    autoWrap && sizingMode === "MANUAL"
  );
  api.setFlowOptions({ ...flowOptions(view), useTextColours: useSongColours }, false);
  if (shift !== 0) api.transpose(shift);
  api.darkMode(dark);
  api.applyInstructions(instructions.text ?? "", false, instructions.transitionVisible);
  void fitAndZoom(host, api, {
    sizingMode,
    requestedFontSize: zoomFontSize,
    autoWrap,
    reflow: reflows(view),
    columns: columnLayout(view, sizingMode),
    showInstructions: instructions.shown,
    repeatFirstLine: repeatsAsFirstLine(view, sizingMode),
    paneProbe,
  });
}

/** The active view set re-wraps each section as one paragraph. */
function reflows(view: SongViewOptions) {
  return view.wrapMode === "REFLOW";
}

/** How a full page may split the song into columns; null keeps one column (one allowed, or another sizing mode). */
function columnLayout(view: Pick<SongViewOptions, "maxColumns" | "exactColumns" | "columnBreak">, sizingMode: ZoomSizingMode): ColumnLayout | null {
  if (view.maxColumns <= 1 || sizingMode !== "FIT_PAGE") return null;
  return { max: view.maxColumns, exact: view.exactColumns, breakAt: view.columnBreak === "LINE" ? "line" : "section" };
}

/** The active view set wraps over-wide lines; reflowed paragraphs always wrap. */
function wrapsLines(view: SongViewOptions) {
  return view.wrapMode !== "NONE";
}

/** The active view set's read-only flow options. */
function flowOptions(view: SongViewOptions) {
  return {
    inlineTags: view.tagMode !== "HIDDEN" && view.tagInline,
    mergeSectionLines: view.wrapMode === "REFLOW",
    // Key, time, tempo and capo have their own switch, so "other meta" never hides them.
    musicMeta: view.hideMusicMeta ? ("hidden" as const) : ("corner" as const),
    metaLayout: metaLayoutOptions(view.metaLayout, view.musicBesideTitle, view.hideMetaLabels),
  };
}

function getDisplayChordProStyles(display: Display): ChordProStylesSettings | null {
  const styles = display.chordProStyles;
  if (!styles || typeof styles !== "object" || !("light" in styles) || !("dark" in styles)) return null;
  return styles as ChordProStylesSettings;
}

export const SongView = forwardRef<SongViewHandle, { display: Display; settings: DisplaySettings; dark: boolean }>(function SongView(
  { display, settings, dark },
  ref
) {
  const { t } = useLocalization();
  const store = useClientViewStore();
  const state = useClientViewState();
  const performanceProfile = useClientPerformanceProfile();
  const performancePreferences = useClientPerformancePreferences();
  const useSongColours = useClientSongColours();
  const pageTurnEnabled = resolvePerformanceFeature(performancePreferences.clientViewPageTurnMode, performanceProfile.chordProSlow);
  const neighbourPreloadingEnabled = pageTurnEnabled;
  const { showInstructions, showSongComments, highlightOn, highlightControl, highlightOpacity } = state;
  const visibleTransitionLines = display.instructions?.includes(TRANSITION_INSTRUCTION_PREFIX)
    ? splitInstructionLines(display.instructions)
        .filter((line) => {
          const transition = parseTransitionInstruction(line.trim());
          return transition && store.transitionInstructionVisible(transition);
        })
        .join("\n")
    : undefined;
  const commentDisplay = commentDisplayMode(showInstructions, showSongComments);
  const viewingRemoteDisplay = isViewingRemoteDisplay(state);
  const canUsePlaylistNavigation = store.canUsePlaylistNavigation();
  const canAddCurrentSongToPlaylist = store.currentSongCanBeAddedToPlaylist();
  const hasSongText = !!display.song?.trim();
  const showRomanKey = hasSongText && (settings.chordMode & CHORDFORMAT_ROMAN_MASK) !== 0;
  const [romanKey, setRomanKey] = useState("");
  // display_query parses fresh arrays/objects on every response. Derive stable
  // structural values so unchanged repeat/style payloads retain identity.
  const chordProStylesJson = JSON.stringify(getDisplayChordProStyles(display));
  const sectionRepeatCountsJson = JSON.stringify(display.sectionRepeatCounts ?? null);
  const chordProStyles = useMemo(() => (JSON.parse(chordProStylesJson) as ChordProStylesSettings | null) ?? null, [chordProStylesJson]);
  const sectionRepeatCounts = useMemo(
    () => (JSON.parse(sectionRepeatCountsJson) as Display["sectionRepeatCounts"] | null) ?? undefined,
    [sectionRepeatCountsJson]
  );
  const chordSelectorHostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (chordSelectorHostRef.current) localizeChordSelectorLabels(chordSelectorHostRef.current, t);
  }, [t]);
  const playlistReturnTitle = t(
    canUsePlaylistNavigation ? "CvReturnToPlaylist" : state.playlist.length === 0 ? "CvPlaylistEmpty" : "CvPlaylistNavUnavailable"
  );

  const swipeRef = useRef<HTMLDivElement>(null);
  const romanKeyRef = useRef<HTMLDivElement>(null);
  const currentPageRef = useRef<HTMLDivElement>(null);
  const prevPageRef = useRef<HTMLDivElement>(null);
  const nextPageRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const prevHostRef = useRef<HTMLDivElement>(null);
  const nextHostRef = useRef<HTMLDivElement>(null);
  const paneProbeRef = useRef<HTMLDivElement>(null);

  const apiRef = useRef<BoundEditor | null>(null);
  const prevApiRef = useRef<BoundEditor | null>(null);
  const nextApiRef = useRef<BoundEditor | null>(null);
  /** The current page's latest fit. Neighbour pages wait for it: see `afterCurrentPage`. */
  const currentFitRef = useRef<Promise<unknown>>(Promise.resolve());

  const syncRomanKeyFont = useCallback((generation: number | null) => {
    const badge = romanKeyRef.current;
    const host = hostRef.current;
    const api = apiRef.current;
    if (!badge || !host || !api || generation === null || fitGenerations.get(host) !== generation) return;
    const size = visualFontSize(host, api);
    if (size === null) return;
    badge.style.font = api.getContentFont();
    badge.style.fontSize = `${size}px`;
    badge.style.lineHeight = "1";
  }, []);

  const loadedDocumentRef = useRef<{ text: string; system: Display["system"] } | null>(null);
  const appliedStylesRef = useRef<ChordProStylesSettings | null | undefined>(undefined);
  const appliedTransposeRef = useRef(0);
  const sizingModeRef = useRef<ZoomSizingMode>("FIT_PAGE");
  const zoomFontSizeRef = useRef(activeZoomFontSize(settings, state.songViewContext));
  const autoWrapRef = useRef(false);
  const reflowRef = useRef(false);
  const columnsRef = useRef<ColumnLayout | null>(null);
  const showInstructionsRef = useRef(showInstructions);
  // api.load() builds a new editor instance at its default opacity: every load
  // re-applies the chosen one from here (the slider effect only runs on a change).
  const highlightOpacityRef = useRef(highlightOpacity);
  const repeatFirstLineRef = useRef(true);
  const pinchActiveRef = useRef(false);
  const pinchSuppressPointerRef = useRef(false);
  const pendingTurnFitRef = useRef<PendingTurnFit | null>(null);
  const pageTurnEnabledRef = useRef(pageTurnEnabled);
  const zoomModeToastTimerRef = useRef<number | null>(null);
  // True from the moment a page starts rotating until the controller has reset it
  // and re-hidden the neighbours. Two things depend on it: the navigation actions
  // fade out, and neighbour preloading waits (see the neighbour effect).
  const [flipActive, setFlipActive] = useState(false);
  // `seq` restarts the toast's animation even when the same mode is shown again.
  const [zoomModeToast, setZoomModeToast] = useState<{ mode: ZoomSizingModeMeta; seq: number } | null>(null);

  const clearZoomModeToastTimer = useCallback(() => {
    if (zoomModeToastTimerRef.current !== null) window.clearTimeout(zoomModeToastTimerRef.current);
    zoomModeToastTimerRef.current = null;
  }, []);
  const hideZoomModeToast = useCallback(() => {
    clearZoomModeToastTimer();
    setZoomModeToast(null);
  }, [clearZoomModeToastTimer]);
  const armZoomModeToastTimer = useCallback(() => {
    clearZoomModeToastTimer();
    zoomModeToastTimerRef.current = window.setTimeout(hideZoomModeToast, ZOOM_MODE_TOAST_MS + 500);
  }, [clearZoomModeToastTimer, hideZoomModeToast]);
  const showZoomModeToast = useCallback(
    (mode: ZoomSizingModeMeta) => {
      setZoomModeToast((previous) => ({ mode, seq: (previous?.seq ?? 0) + 1 }));
      armZoomModeToastTimer();
    },
    [armZoomModeToastTimer]
  );
  const openZoomSettingsFromToast = useCallback(() => {
    hideZoomModeToast();
    store.openZoomDialog();
  }, [hideZoomModeToast, store]);

  const rotateZoomMode = useCallback(
    (direction: -1 | 1) => {
      const displaySettings = store.getSnapshot().displaySettings;
      const currentValue = displaySettings.maxText ? displaySettings.zoomSizingMode : null;
      const currentIndex = Math.max(
        0,
        ZOOM_MODE_ROTATION.findIndex((mode) => mode.value === currentValue)
      );
      const nextMode = ZOOM_MODE_ROTATION[(currentIndex + direction + ZOOM_MODE_ROTATION.length) % ZOOM_MODE_ROTATION.length];
      store.setZoomMode(nextMode.value);
      showZoomModeToast(nextMode);
    },
    [showZoomModeToast, store]
  );

  /** A pinch or ctrl+wheel is an explicit override of an AUTOMATIC fit: hand the
   *  gesture over to MANUAL at the font size that is on screen right now, then let
   *  the same event carry on adjusting from there. Without the handover the first
   *  detent would snap the song to whatever manual size was last used.
   *
   *  Zoom-off is its own mode in the rotation (not a fit mode), so font gestures
   *  stay inert there and keep cycling the mode instead. Returns the baseline the
   *  gesture continues from, or null when it does not apply.
   *
   *  The handover IS a mode change, so it raises the same toast a rotation does —
   *  otherwise the song silently stops fitting itself and nothing says why. */
  const beginManualFontSizing = useCallback((): number | null => {
    const { displaySettings: settings, songViewContext } = store.getSnapshot();
    if (!settings.maxText) return null;
    const fontSize = activeZoomFontSize(settings, songViewContext);
    if (settings.zoomSizingMode === "MANUAL") return fontSize;
    const baseline = clampManualFontSize(visualFontSize(hostRef.current, apiRef.current) ?? fontSize);
    store.setManualZoomFontSize(baseline);
    showZoomModeToast(zoomSizingModeMeta("MANUAL"));
    return baseline;
  }, [showZoomModeToast, store]);

  useEffect(() => clearZoomModeToastTimer, [clearZoomModeToastTimer]);

  // The shared page-turn controller (chordpro/pageFlip), the same one the desktop
  // ChordProEditor drives. Created in an effect so its config closures — which
  // read the stable refs/store — are never evaluated during render; they see live
  // state on every gesture.
  const flipRef = useRef<PageFlip | null>(null);
  useEffect(() => {
    const flip = new PageFlip({
      container: () => swipeRef.current,
      currentPage: () => currentPageRef.current,
      prevPage: () => prevPageRef.current,
      nextPage: () => nextPageRef.current,
      hasNeighbour: (next) => !!store.neighbourEntry(next),
      onAdvance: (next) => {
        const entry = store.neighbourEntry(next);
        const source = next ? nextHostRef.current : prevHostRef.current;
        pendingTurnFitRef.current = entry && source?.style.transform ? { songId: entry.songId, visual: captureFitVisualState(source) } : null;
        void (next ? store.nextSong() : store.prevSong());
      },
      // The client uses `visibility` (not `display`) so the neighbour stays laid
      // out and measurable behind the opaque current page.
      setNeighbourVisible: (page, visible) => {
        page.style.visibility = visible ? "visible" : "hidden";
      },
      // Stop un-clipping at the full-view box; the page rotates within it.
      isFlipBoundary: (el) => el.id === "mainView",
      // In split pane layout the song pane must keep clipping the revealed
      // neighbour, but the turning page itself may overlap the options panel.
      liftCurrentPageDuringFlip: () => true,
      // No page-turn navigation in view-only mode: a plain Client follower, or App
      // mode while watching a session. Mirrors MainToolbar hiding btnPrev/btnNext
      // (legacy setLeader(false)/ppdWatchMode). Read live state so a mid-session
      // capability/leader-mode change takes effect without rebuilding the flip.
      // NOTE: deliberately independent of the performance preference — on a slow
      // device the swipe must still navigate (see animateTurn below).
      canFlip: () => {
        const s = store.getSnapshot();
        return !isViewingRemoteDisplay(s);
      },
      // The performance preference only governs the ANIMATION (and, with it, the
      // pre-rendered neighbour pages). Off ⇒ the horizontal swipe advances the
      // song instantly instead of rotating a page.
      animateTurn: () => pageTurnEnabledRef.current,
      isInteractive: () => !apiRef.current?.isInMarkingState(),
      isChordSelectorOpen: () => !!apiRef.current?.hasChordSelectorOpen(),
      handleChordBoxTouch: (e, down) => apiRef.current?.handleExternalChordBoxTouch(e, down, true) ?? false,
      onFlipActiveChange: setFlipActive,
    });
    flipRef.current = flip;
    return () => {
      flip.dispose();
      flipRef.current = null;
    };
  }, [store]);

  useEffect(() => {
    pageTurnEnabledRef.current = pageTurnEnabled;
    if (pageTurnEnabled) return;
    flipRef.current?.cancel();
    pendingTurnFitRef.current = null;
  }, [pageTurnEnabled]);

  useImperativeHandle(
    ref,
    () => ({
      navigate: (next: boolean) => {
        if (!pageTurnEnabled) void (next ? store.nextSong() : store.prevSong());
        else flipRef.current?.turn(next);
      },
    }),
    [pageTurnEnabled, store]
  );

  // Honour the selected zoom sizing mode while maxText is on, in every layout:
  // a wide-and-short landscape pane no longer needs forced FIT_WIDTH, because
  // FIT_PAGE can spread the song over several columns there.
  const sizingMode: ZoomSizingMode = settings.maxText ? settings.zoomSizingMode : "FIT_PAGE";
  // The view set in effect: of the zoom state, and of the sizing mode and orientation when split.
  const view = activeSongView(settings, state.songViewContext);
  const zoomFontSize = activeZoomFontSize(settings, state.songViewContext);
  const autoWrap = wrapsLines(view);
  const reflow = reflows(view);
  const repeatFirstLine = repeatsAsFirstLine(view, sizingMode);
  const { maxColumns, exactColumns, columnBreak: columnBreakSetting } = view;
  // Memoized on its primitives: the display effect lists it as a dependency.
  const columns = useMemo(
    () => columnLayout({ maxColumns, exactColumns, columnBreak: columnBreakSetting }, sizingMode),
    [maxColumns, exactColumns, columnBreakSetting, sizingMode]
  );
  // Mirror into a ref the once-bound ResizeObserver can read.
  useEffect(() => {
    sizingModeRef.current = sizingMode;
    zoomFontSizeRef.current = zoomFontSize;
    autoWrapRef.current = autoWrap;
    reflowRef.current = reflow;
    columnsRef.current = columns;
    showInstructionsRef.current = showInstructions;
    repeatFirstLineRef.current = repeatFirstLine;
  }, [autoWrap, reflow, columns, zoomFontSize, showInstructions, repeatFirstLine, sizingMode]);

  useEffect(() => {
    const el = swipeRef.current;
    if (!el) return;

    const trackedTouchIds = new Set<number>();
    let pinchGestureActive = false;
    let pinchMoved = false;
    let lastPinchSteps = 0;
    let pinchStartDistance: number | null = null;
    let pinchBaselineFontSize = 0;
    let pinchAdjustsFont = false;
    let pinchPreviewHost: HTMLDivElement | null = null;
    let pinchPreviewTransform = "";
    // Count only touches that STARTED inside the pane (touch events keep firing at
    // their start target). event.touches is the global list — a finger resting on
    // the toolbar or bezel area must not keep the pinch "active" forever after the
    // real pinch fingers have lifted (which suppressed and cancelled every
    // subsequent swipe: another "frozen page" state).
    const trackedTouches = (touches: TouchList): Touch[] => {
      const result: Touch[] = [];
      for (let i = 0; i < touches.length; i++) {
        if (trackedTouchIds.has(touches[i].identifier)) result.push(touches[i]);
      }
      return result;
    };
    const touchDistance = (touches: readonly Touch[]) => Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);
    const restorePinchPreview = () => {
      if (pinchPreviewHost) {
        pinchPreviewHost.style.transform = pinchPreviewTransform;
        if (romanKeyRef.current) romanKeyRef.current.style.transform = "";
      }
      pinchPreviewHost = null;
      pinchPreviewTransform = "";
    };
    // Two-finger hold (both gesture paths): two fingers resting without moving
    // open the zoom settings panel, like the long press of the zoom button. A
    // held gesture neither cycles the mode on release nor changes the font size.
    let holdTimer: number | null = null;
    let holdStart = new Map<number, { x: number; y: number }>();
    let held = false;
    const cancelHold = () => {
      if (holdTimer !== null) window.clearTimeout(holdTimer);
      holdTimer = null;
    };
    const startHold = (points: Iterable<[number, { x: number; y: number }]>, onHold?: () => void) => {
      cancelHold();
      held = false;
      holdStart = new Map(points);
      holdTimer = window.setTimeout(() => {
        holdTimer = null;
        held = true;
        onHold?.();
        try {
          if ("vibrate" in navigator) navigator.vibrate(15);
        } catch {
          // Haptics are optional.
        }
        store.openZoomDialog();
      }, ZOOM_PANEL_HOLD_MS);
    };
    const checkHoldSlop = (id: number, x: number, y: number) => {
      const start = holdStart.get(id);
      if (start && Math.hypot(x - start.x, y - start.y) > ZOOM_PANEL_HOLD_SLOP_PX) cancelHold();
    };
    const endHold = () => {
      cancelHold();
      const wasHeld = held;
      held = false;
      holdStart.clear();
      return wasHeld;
    };

    const finishPinch = (cancelled: boolean) => {
      const wasHeld = endHold();
      const cycleMode = pinchGestureActive && !pinchMoved && !cancelled && !wasHeld;
      const finalFontSize = clampManualFontSize(pinchBaselineFontSize + lastPinchSteps);
      const commitFontSize =
        pinchGestureActive && pinchAdjustsFont && pinchMoved && !cancelled && !wasHeld && finalFontSize !== pinchBaselineFontSize;
      restorePinchPreview();
      pinchGestureActive = false;
      pinchStartDistance = null;
      trackedTouchIds.clear();
      pinchActiveRef.current = false;
      if (cycleMode) rotateZoomMode(1);
      else if (commitFontSize) store.setManualZoomFontSize(finalFontSize);
    };
    const onTouchStart = (event: TouchEvent) => {
      for (let i = 0; i < event.changedTouches.length; i++) {
        const touch = event.changedTouches[i];
        if (touch.target instanceof Node && el.contains(touch.target)) trackedTouchIds.add(touch.identifier);
      }
      const touches = trackedTouches(event.touches);
      if (touches.length !== 2 || pinchGestureActive) return;
      pinchGestureActive = true;
      pinchMoved = false;
      lastPinchSteps = 0;
      pinchStartDistance = touchDistance(touches);
      const { displaySettings, songViewContext } = store.getSnapshot();
      const fontSize = activeZoomFontSize(displaySettings, songViewContext);
      // An automatic fit mode pinches from the size currently on screen and is
      // committed as MANUAL by setManualZoomFontSize() below; only zoom-off keeps
      // the gesture inert (it stays a mode-cycling two-finger tap).
      pinchAdjustsFont = displaySettings.maxText;
      pinchBaselineFontSize =
        pinchAdjustsFont && displaySettings.zoomSizingMode !== "MANUAL"
          ? clampManualFontSize(visualFontSize(hostRef.current, apiRef.current) ?? fontSize)
          : fontSize;
      pinchPreviewHost = pinchAdjustsFont ? hostRef.current : null;
      pinchPreviewTransform = pinchPreviewHost?.style.transform ?? "";
      pinchActiveRef.current = true;
      pinchSuppressPointerRef.current = true;
      flipRef.current?.cancel();
      startHold(
        touches.map((touch): [number, { x: number; y: number }] => [touch.identifier, { x: touch.pageX, y: touch.pageY }]),
        restorePinchPreview
      );
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!pinchGestureActive || pinchStartDistance == null) return;
      const touches = trackedTouches(event.touches);
      if (touches.length !== 2) return;
      if (held) {
        if (event.cancelable) event.preventDefault();
        return;
      }
      for (const touch of touches) checkHoldSlop(touch.identifier, touch.pageX, touch.pageY);
      const fontDelta = (touchDistance(touches) - pinchStartDistance) / ZOOM_PINCH_PIXELS_PER_STEP;
      const steps = Math.round(fontDelta);
      if (pinchPreviewHost && pinchBaselineFontSize > 0) {
        const previewFontSize = Math.max(MIN_MANUAL_FONT_SIZE, Math.min(MAX_MANUAL_FONT_SIZE, pinchBaselineFontSize + fontDelta));
        const scale = previewFontSize / pinchBaselineFontSize;
        pinchPreviewHost.style.transform = `${pinchPreviewTransform} scale(${scale})`;
        if (romanKeyRef.current) romanKeyRef.current.style.transform = `scale(${scale})`;
      }
      if (steps !== lastPinchSteps) {
        pinchMoved = true;
        cancelHold();
        lastPinchSteps = steps;
      }
      if (event.cancelable) event.preventDefault();
    };
    const onTouchEnd = (event: TouchEvent) => {
      for (let i = 0; i < event.changedTouches.length; i++) trackedTouchIds.delete(event.changedTouches[i].identifier);
      if (!pinchGestureActive || trackedTouches(event.touches).length >= 2) return;
      finishPinch(false);
    };
    const onTouchCancel = () => {
      if (pinchGestureActive) finishPinch(true);
      else trackedTouchIds.clear();
    };

    // Modern tablet/WebView path: capture both touch pointers on the stable pane.
    // The ChordPro renderer replaces its own descendants after every font step;
    // pointer capture keeps the gesture alive across those replacements so line
    // wrapping and the real font size can update at every detent.
    const pointerTouches = new Map<number, { x: number; y: number }>();
    let pointerPinchActive = false;
    let pointerPinchMoved = false;
    let pointerPinchStartDistance = 0;
    let pointerPinchLastSteps = 0;
    const pointerDistance = () => {
      const points = [...pointerTouches.values()];
      return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
    };
    const releasePointerCaptures = () => {
      for (const id of pointerTouches.keys()) {
        if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
      }
    };
    const finishPointerPinch = (cancelled: boolean) => {
      const wasHeld = endHold();
      const cycleMode = pointerPinchActive && !pointerPinchMoved && !cancelled && !wasHeld;
      releasePointerCaptures();
      pointerTouches.clear();
      pointerPinchActive = false;
      pinchActiveRef.current = false;
      if (cycleMode) rotateZoomMode(1);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || !(event.target instanceof Node) || !el.contains(event.target)) return;
      pointerTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointerTouches.size !== 2 || pointerPinchActive) return;
      pointerPinchActive = true;
      pointerPinchMoved = false;
      pointerPinchLastSteps = 0;
      pointerPinchStartDistance = pointerDistance();
      pinchActiveRef.current = true;
      pinchSuppressPointerRef.current = true;
      flipRef.current?.cancel();
      startHold(pointerTouches.entries());
      for (const id of pointerTouches.keys()) {
        try {
          el.setPointerCapture(id);
        } catch {
          // The pointer may already have ended between the two down events.
        }
      }
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!pointerTouches.has(event.pointerId)) return;
      pointerTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (!pointerPinchActive || pointerTouches.size !== 2) return;
      if (held) {
        event.preventDefault();
        return;
      }
      checkHoldSlop(event.pointerId, event.clientX, event.clientY);
      const steps = Math.round((pointerDistance() - pointerPinchStartDistance) / ZOOM_PINCH_PIXELS_PER_STEP);
      if (steps !== pointerPinchLastSteps) {
        pointerPinchMoved = true;
        cancelHold();
        const delta = steps - pointerPinchLastSteps;
        pointerPinchLastSteps = steps;
        // Switch out of an automatic fit lazily, at the FIRST detent — doing it on
        // pointerdown would turn the non-moving two-finger tap (which rotates the
        // mode) into a silent mode change.
        if (beginManualFontSizing() !== null) store.adjustManualZoomFontSize(delta);
      }
      event.preventDefault();
    };
    const onPointerEnd = (event: PointerEvent) => {
      if (!pointerTouches.delete(event.pointerId)) return;
      if (pointerPinchActive && pointerTouches.size < 2) finishPointerPinch(event.type === "pointercancel");
    };
    const onWheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey) return;
      ev.preventDefault();
      const delta = Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) ? ev.deltaY : ev.deltaX;
      if (delta === 0) return;
      if (ev.shiftKey) rotateZoomMode(delta < 0 ? -1 : 1);
      else if (beginManualFontSizing() !== null) store.adjustManualZoomFontSize(delta < 0 ? 1 : -1);
    };
    const supportsPointerPinch = "PointerEvent" in window;
    el.addEventListener("wheel", onWheel, { passive: false });
    if (supportsPointerPinch) {
      el.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("pointermove", onPointerMove, { capture: true, passive: false });
      window.addEventListener("pointerup", onPointerEnd, true);
      window.addEventListener("pointercancel", onPointerEnd, true);
    } else {
      el.addEventListener("touchstart", onTouchStart, true);
      window.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
      window.addEventListener("touchend", onTouchEnd, true);
      window.addEventListener("touchcancel", onTouchCancel, true);
    }
    return () => {
      endHold();
      restorePinchPreview();
      releasePointerCaptures();
      pinchActiveRef.current = false;
      pinchSuppressPointerRef.current = false;
      el.removeEventListener("wheel", onWheel);
      if (supportsPointerPinch) {
        el.removeEventListener("pointerdown", onPointerDown, true);
        window.removeEventListener("pointermove", onPointerMove, true);
        window.removeEventListener("pointerup", onPointerEnd, true);
        window.removeEventListener("pointercancel", onPointerEnd, true);
      } else {
        el.removeEventListener("touchstart", onTouchStart, true);
        window.removeEventListener("touchmove", onTouchMove, true);
        window.removeEventListener("touchend", onTouchEnd, true);
        window.removeEventListener("touchcancel", onTouchCancel, true);
      }
    };
  }, [beginManualFontSizing, rotateZoomMode, store]);

  // Pointer plumbing: forward swipe gestures to the shared controller. We do NOT
  // setPointerCapture — capturing on #swipe-handler would steal taps from the
  // editor canvas inside it and break the editor's lyrics-hit (highlight) handler.
  // Instead, once a swipe starts anywhere in the pane, track that pointer on
  // window so margins/overlays around the rendered ChordPro canvas keep swiping.
  //
  // On top of the controller's horizontal page-turn, a decisively VERTICAL drag
  // is arbitrated away from it: on the first move past the slop we lock the
  // gesture to one axis. A vertical drag is then NEVER forwarded to the
  // controller, so a tiny sideways wobble can't begin (and strand) a page-turn
  // flip — the cause of the gestures freezing until the next song change.
  useEffect(() => {
    const el = swipeRef.current;
    if (!el) return;
    let pointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    // null until the gesture passes the slop and commits to an axis; then locked
    // so the page-turn controller and a vertical drag never both act on it.
    let axis: "flip" | "ignore" | null = null;
    const clearSelection = () => window.getSelection()?.removeAllRanges();
    const stopTracking = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      document.documentElement.classList.remove(PageFlip.SELECTION_GUARD_CLASS);
      clearSelection();
    };
    // A decisively vertical drag is locked to "ignore" only when the page is NOT
    // itself scrollable; when it overflows, that same drag is the controller's
    // scroll (matching PageFlip's own scroll test), so we leave it to the
    // controller instead of swallowing it.
    const pageScrolls = () => {
      const page = currentPageRef.current;
      return !!page && page.scrollHeight > page.clientHeight;
    };
    const down = (e: PointerEvent) => {
      // Track by pointerId, NOT by isPrimary: with isPrimary-gating a second
      // finger (or a palm edge) resting anywhere on the screen made every new
      // touch non-primary, so the song pane ignored ALL input — the single most
      // common "the app froze" report. When idle, the first pointer to land on
      // the pane is tracked, whichever it is.
      if (pointerId !== null) {
        // A pointer is already tracked. A genuine extra finger is simply ignored
        // (it must not restart or corrupt the gesture in progress). But a PRIMARY
        // down can only occur when no other touch is active — i.e. our tracked
        // stream died without a pointerup/pointercancel (WebView app-switch,
        // native gesture swallowing the end event). Recover instead of staying
        // deaf forever.
        if (!e.isPrimary) return;
        stopTracking();
        pointerId = null;
        flipRef.current?.cancel();
      }
      // Gestures cannot start while a page-turn animation / completed-turn reload
      // is in flight — the controller ignores them anyway; not tracking them
      // keeps the chord-box side effects from firing mid-turn.
      if (flipRef.current?.animating) {
        e.preventDefault();
        return;
      }
      if (isInsideChordSelector(e.target, el)) return;
      // A finished pinch leaves its one-shot pointer suppression armed; a fresh
      // single-finger gesture must not inherit it (it would eat this whole swipe).
      if (!pinchActiveRef.current) pinchSuppressPointerRef.current = false;
      if (apiRef.current?.handleExternalChordBoxTouch(e, true)) {
        flipRef.current?.cancel();
        return;
      }
      pointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      axis = null;
      document.documentElement.classList.add(PageFlip.SELECTION_GUARD_CLASS);
      clearSelection();
      flipRef.current?.handlePointer("down", e);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", cancel);
    };
    const move = (e: PointerEvent) => {
      if (pointerId !== e.pointerId) return;
      if (pinchActiveRef.current || pinchSuppressPointerRef.current) {
        e.preventDefault();
        clearSelection();
        flipRef.current?.cancel();
        return;
      }
      e.preventDefault();
      clearSelection();
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      // Decide the axis once, on the first move past the slop, then keep it. Until
      // then withhold moves from the controller so a tiny horizontal wobble at the
      // start of a vertical drag cannot begin a flip on the very first move.
      if (axis === null) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < GESTURE_SLOP_PX) return;
        // Decisively vertical (more than 1.5x the horizontal travel) and the page
        // isn't scrolling: lock the axis to "ignore" so it can never turn into a
        // flip either.
        if (Math.abs(dy) > Math.abs(dx) * 1.5 && !pageScrolls()) {
          axis = "ignore";
          flipRef.current?.cancel(); // drop the controller's pending gesture
          return;
        }
        axis = "flip";
      }
      if (axis === "flip") flipRef.current?.handlePointer("move", e);
    };
    const up = (e: PointerEvent) => {
      if (pointerId !== e.pointerId) return;
      pointerId = null;
      stopTracking();
      if (pinchActiveRef.current || pinchSuppressPointerRef.current) {
        pinchSuppressPointerRef.current = false;
        flipRef.current?.cancel();
        return;
      }
      // 'ignore' (a decisively vertical drag, already dropped by the controller in
      // move) does nothing here either. 'flip' (page-turn / scroll) or an
      // unclassified tap lets the controller finish, or harmlessly clears its
      // gesture state for a tap.
      if (axis !== "ignore") flipRef.current?.handlePointer("up", e);
    };
    const cancel = (e: PointerEvent) => {
      if (pointerId !== e.pointerId) return;
      pointerId = null;
      pinchSuppressPointerRef.current = false;
      stopTracking();
      flipRef.current?.cancel();
    };
    // Safety net: if the app is backgrounded / the window loses focus mid-gesture
    // (Android app switch, notification shade, screenshot gesture), the pointer
    // stream can end without pointerup OR pointercancel. Unwind everything so no
    // half-turned page or armed selection guard survives the interruption.
    const abortGesture = () => {
      if (pointerId === null && !flipRef.current?.animating) return;
      pointerId = null;
      pinchSuppressPointerRef.current = false;
      stopTracking();
      flipRef.current?.cancel();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") abortGesture();
    };
    el.addEventListener("pointerdown", down);
    window.addEventListener("blur", abortGesture);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      el.removeEventListener("pointerdown", down);
      window.removeEventListener("blur", abortGesture);
      document.removeEventListener("visibilitychange", onVisibility);
      stopTracking();
    };
  }, []);

  // ── current editor: bind once; re-fit active editors on pane resize ──────────
  useEffect(() => {
    const host = hostRef.current;
    const pane = swipeRef.current;
    if (!host || !pane) return;
    apiRef.current = chordProAPI.bind(host);
    const confirmDiscard = (discard: () => void) => {
      void store.confirm("drop").then((confirmed) => {
        if (confirmed) discard();
      });
    };
    apiRef.current.setChordSelectorDiscardHandler(confirmDiscard);

    // Re-fit + re-zoom on pane resize / orientation change. Observe the PANE
    // (the perspective container), not the zoomed hosts (which would feed back
    // into the observer and loop).
    let raf = 0;
    let fitRound = 0;
    const runFit = () => {
      const round = ++fitRound;
      const request: FitRequest = {
        sizingMode: sizingModeRef.current,
        requestedFontSize: zoomFontSizeRef.current,
        autoWrap: autoWrapRef.current,
        reflow: reflowRef.current,
        columns: columnsRef.current,
        showInstructions: showInstructionsRef.current,
        repeatFirstLine: repeatFirstLineRef.current,
        paneProbe: paneProbeRef.current,
      };
      if (apiRef.current && hostRef.current) {
        const fit = fitAndZoom(hostRef.current, apiRef.current, request);
        currentFitRef.current = fit;
        void fit.then(syncRomanKeyFont);
      }
      const current = currentFitRef.current;
      void afterCurrentPage(current).then(() => {
        // A later resize has started fits of its own.
        if (round !== fitRound) return;
        if (prevApiRef.current && prevHostRef.current) void fitAndZoom(prevHostRef.current, prevApiRef.current, request);
        if (nextApiRef.current && nextHostRef.current) void fitAndZoom(nextHostRef.current, nextApiRef.current, request);
      });
      return current;
    };
    const scheduleFit = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        raf = 0;
        void runFit();
      });
    };

    // A pane that keeps changing size (the options panel sliding in beside the
    // song, the toolbar turning between column and row, a window being dragged)
    // is not fitted frame by frame: a ChordPro fit takes longer than a frame and
    // would stall the animation. The song on screen is stretched to the pane of
    // the moment instead (resizeStretch.ts), and the real fit runs once the pane
    // has kept one size for PANE_SETTLE_FRAMES frames, under a copy of the
    // stretched song that then fades into it.
    let watch = 0;
    let lastPane = "";
    let stableFrames = 0;
    let ghost: HTMLElement | null = null;
    const dropGhost = () => {
      ghost?.remove();
      ghost = null;
    };
    const stretch = (paneSize: FitPane) => {
      const host = hostRef.current;
      const applied = host && appliedFits.get(host);
      if (!host || !applied) return;
      const { translateX, scale } = stretchedFitTransform(applied, sizingModeRef.current, paneSize);
      host.style.transform = `translateX(${translateX}px) scale(${scale})`;
    };
    const settle = () => {
      const host = hostRef.current;
      const page = currentPageRef.current;
      dropGhost();
      if (host && page && host.style.transform) ghost = createResizeGhost(page, host);
      const shown = ghost;
      void runFit().then(() => {
        if (shown && shown === ghost) fadeOutResizeGhost(shown, () => ghost === shown && (ghost = null));
      });
    };
    const followPane = () => {
      watch = requestAnimationFrame(() => {
        const paneSize = measurePane(paneProbeRef.current, currentPageRef.current);
        const key = `${paneSize.width}x${paneSize.height}x${paneSize.scrollWidth}`;
        if (key !== lastPane) {
          lastPane = key;
          stableFrames = 0;
          stretch(paneSize);
          followPane();
        } else if (++stableFrames < PANE_SETTLE_FRAMES) followPane();
        else {
          watch = 0;
          lastPane = "";
          settle();
        }
      });
    };
    const observer = new ResizeObserver(() => {
      const host = hostRef.current;
      // Nothing fitted on screen yet (the first fit): nothing to stretch.
      if (!host || !appliedFits.has(host) || !host.style.transform) {
        if (!watch) scheduleFit();
        return;
      }
      // A resize supersedes a pending fit (its own fit runs once the pane settles).
      cancelAnimationFrame(raf);
      raf = 0;
      dropGhost();
      if (!watch) followPane();
    });
    observer.observe(pane);
    // A hyphenation module arriving after the first fit re-lays out the song
    // (other syllable breaks, other line wraps): fit the new layout.
    const unsubscribeHyphenation = subscribeHyphenation(scheduleFit);
    return () => {
      observer.disconnect();
      unsubscribeHyphenation();
      cancelAnimationFrame(raf);
      cancelAnimationFrame(watch);
      dropGhost();
      apiRef.current?.dispose();
      apiRef.current = null;
      loadedDocumentRef.current = null;
      appliedStylesRef.current = undefined;
    };
  }, [store, syncRomanKeyFont]);

  // Neighbour editors are an optional visual performance feature. A persisted
  // slow profile skips binding them on startup; a newly slow profile disposes
  // both immediately while leaving the tiny page shells for stable geometry.
  useEffect(() => {
    if (!neighbourPreloadingEnabled) return;
    const prevHost = prevHostRef.current;
    const nextHost = nextHostRef.current;
    if (!prevHost || !nextHost) return;
    const confirmDiscard = (discard: () => void) => {
      void store.confirm("drop").then((confirmed) => {
        if (confirmed) discard();
      });
    };
    const prevApi = chordProAPI.bind(prevHost);
    const nextApi = chordProAPI.bind(nextHost);
    prevApi.setChordSelectorDiscardHandler(confirmDiscard);
    nextApi.setChordSelectorDiscardHandler(confirmDiscard);
    prevApiRef.current = prevApi;
    nextApiRef.current = nextApi;
    return () => {
      prevApi.dispose();
      nextApi.dispose();
      if (prevApiRef.current === prevApi) prevApiRef.current = null;
      if (nextApiRef.current === nextApi) nextApiRef.current = null;
      clearFit(prevHost);
      clearFit(nextHost);
    };
  }, [neighbourPreloadingEnabled, store]);

  // ── current page: reflect display + render-setting changes ────────────────────
  // Reload only when the song text changes and re-fit only when an input that
  // affects document layout changes. Highlight is deliberately handled by the
  // decoration-only effect below: display_query returns a fresh Display object
  // for every highlight tick, but that must not restart auto-wrap/font fitting.
  useEffect(() => {
    const api = apiRef.current;
    const host = hostRef.current;
    if (!api || !host) return;
    const text = display.song ?? "";
    if (!text) {
      // Nothing projected: clear the editor so stale song content cannot remain
      // visible under the empty-state hint.
      if (loadedDocumentRef.current) api.load("", false, undefined, undefined, undefined, CLIENT_VIEW_EDITOR_OPTIONS);
      loadedDocumentRef.current = null;
      appliedStylesRef.current = undefined;
      appliedTransposeRef.current = 0;
      clearFit(host);
      api.setSectionRepeatCounts(undefined, false);
      api.highlight(0, 0, undefined, undefined, false);
      api.setLyricsHitHandler(null);
      pendingTurnFitRef.current = null;
      return;
    }
    const renderStartedAt = performance.now();
    let documentReloaded = false;
    if (loadedDocumentRef.current?.text !== text || loadedDocumentRef.current.system !== display.system) {
      loadedDocumentRef.current = { text, system: display.system };
      // Construct without an initial paint (suppressDraw) so transpose/capo and
      // display settings are applied before the first draw — the closing
      // fitAndZoom() below draws once. Without this the editor briefly paints the
      // untransposed song (a one-frame flash on every song switch).
      api.load(text, false, undefined, undefined, true, { ...CLIENT_VIEW_EDITOR_OPTIONS, language: display.language, system: display.system });
      api.setHighlightOpacity(highlightOpacityRef.current);
      // A freshly loaded document starts at shift 0.
      appliedTransposeRef.current = 0;
      documentReloaded = true;
    } else {
      // The song's language decides where its words split; fitAndZoom() below paints.
      api.setSongLanguage(display.language, false);
    }
    // load() rebuilds the editor document, so styles must be restored after it.
    // On display-only ticks preserve the layout caches unless the shared style
    // object really changed. fitAndZoom() below owns the single paint.
    if (documentReloaded || appliedStylesRef.current !== chordProStyles) {
      api.setStyles(chordProStyles, false);
      appliedStylesRef.current = chordProStyles;
    }
    // The editor's net shift is the manual transpose minus the capo: a capo on
    // fret N displays the chords N semitones lower (praiseprojector.ts capoChanged
    // applies the same delta). chordProAPI.transpose() is relative, so apply only
    // the delta from what is already applied.
    const activeCapo = settings.useCapo ? Math.max(display.capo ?? 0, 0) : 0;
    const wantShift = (display.transpose ?? 0) - activeCapo;
    const shiftDelta = wantShift - appliedTransposeRef.current;
    if (shiftDelta !== 0) {
      api.transpose(shiftDelta);
      appliedTransposeRef.current = wantShift;
    }
    // The view set in effect decides title / meta / tags
    // (praiseprojector.ts displayChanged() had a fixed plain view).
    const tagMode = view.tagMode;
    // NO_CHORDS is a pseudo box-type: hide chords entirely with an empty box.
    const boxType = settings.chordBoxType === "NO_CHORDS" ? "" : settings.chordBoxType;
    const flags = buildChordFlags(settings);
    api.setAbcDisplayMode(abcDisplayMode(view), false);
    api.setDisplayMode(
      !view.hideTitle,
      !view.hideMeta,
      tagMode !== "HIDDEN",
      tagMode === "ABBREV",
      autoWrap,
      flags,
      boxType,
      autoWrap && sizingMode === "MANUAL"
    );
    api.setFlowOptions({ ...flowOptions(view), useTextColours: useSongColours }, false);
    api.darkMode(dark);
    // Instructions: set the text on the editor here. fitAndZoom picks their render
    // mode (legacy displayChanged → enableInstructionRendering), since in full page
    // mode that depends on what fits. Re-applied on every load since api.load()
    // rebuilds the editor instance. fitAndZoom redraws, so draw=false is enough.
    api.applyInstructions(display.instructions ?? "", false, (transition) => store.transitionInstructionVisible(transition));
    api.setCommentDisplay(commentDisplay, false);
    api.setSectionRepeatCounts(sectionRepeatCounts, false);
    // Submit the current decoration without drawing; fitAndZoom owns the single
    // document paint for this content/layout change.
    const current = store.getSnapshot();
    const currentDisplay = current.display;
    if (current.highlightOn) {
      // Passive rendering must be idempotent. Legacy/mixed-version displays may
      // omit the nonce, while ChordProEditor deliberately interprets an omitted
      // nonce on the same multiplied section as "advance to the next repeat".
      api.highlight(
        currentDisplay.from ?? 0,
        currentDisplay.to ?? 0,
        currentDisplay.section,
        currentDisplay.sectionRepeatNonce ?? 0,
        false,
        currentDisplay.abcRange
      );
    } else {
      api.highlight(0, 0, undefined, undefined, false);
    }
    const pendingTurnFit = pendingTurnFitRef.current;
    const carriedFit = pendingTurnFit?.songId === display.songId ? pendingTurnFit.visual : null;
    if (pendingTurnFit && !carriedFit) pendingTurnFitRef.current = null;
    if (carriedFit) applyFitVisualState(host, carriedFit);
    // Scale only after all geometry/decorations for this display have been
    // submitted, so settlement represents the exact page that will be revealed.
    const settledFit = fitAndZoom(host, api, {
      sizingMode,
      requestedFontSize: zoomFontSize,
      autoWrap,
      reflow,
      columns,
      showInstructions,
      repeatFirstLine,
      paneProbe: paneProbeRef.current,
    });
    currentFitRef.current = settledFit;
    // Keep the revealed neighbour in place until the incoming current page has
    // its final transform. Swapping earlier exposed a second, slightly larger fit
    // after every completed turn. fitAndZoom returns the exact generation that
    // succeeded, including an attached one-frame retry.
    void settledFit.then((appliedFitGeneration) => {
      if (appliedFitGeneration === null) return;
      syncRomanKeyFont(appliedFitGeneration);
      recordChordProRenderDuration(performance.now() - renderStartedAt);
      requestAnimationFrame(() => {
        if (fitGenerations.get(host) !== appliedFitGeneration) return;
        flipRef.current?.finishPending();
        if (pendingTurnFitRef.current === pendingTurnFit) pendingTurnFitRef.current = null;
      });
    });
    if (!showRomanKey) return;
    const page = currentPageRef.current;
    const updateKey = (viewportTop?: number) => {
      const key = api.getDisplayKey(viewportTop);
      const name = key?.name.replace(/[#b]/g, (accidental) => (accidental === "#" ? UnicodeSymbol.sharp : UnicodeSymbol.flat)) ?? "";
      setRomanKey(key?.inferred ? `${name}*` : name);
    };
    updateKey();
    let keyFrame = 0;
    const scheduleKeyUpdate = () => {
      if (keyFrame) return;
      keyFrame = requestAnimationFrame(() => {
        keyFrame = 0;
        updateKey(api.getLayoutSnapshot().settled ? page?.getBoundingClientRect().top : undefined);
      });
    };
    const unsubscribeKey = api.subscribeLayout(scheduleKeyUpdate);
    page?.addEventListener("scroll", scheduleKeyUpdate, { passive: true });
    scheduleKeyUpdate();
    return () => {
      unsubscribeKey();
      page?.removeEventListener("scroll", scheduleKeyUpdate);
      cancelAnimationFrame(keyFrame);
    };
  }, [
    display.capo,
    display.instructions,
    display.language,
    display.system,
    display.song,
    display.songId,
    display.transpose,
    visibleTransitionLines,
    sectionRepeatCounts,
    chordProStyles,
    settings,
    view,
    zoomFontSize,
    dark,
    showInstructions,
    repeatFirstLine,
    showRomanKey,
    commentDisplay,
    useSongColours,
    sizingMode,
    autoWrap,
    reflow,
    columns,
    store,
    syncRomanKeyFont,
  ]);

  // A highlight response is a decoration update only. The ChordPro renderer
  // patches its highlight layer in place, preserving the wrapped song DOM,
  // current fit transform and visible pixels.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    if (highlightOn) api.highlight(display.from ?? 0, display.to ?? 0, display.section, display.sectionRepeatNonce ?? 0, true, display.abcRange);
    else api.highlight(0, 0, undefined, undefined);
  }, [display.from, display.section, display.sectionRepeatNonce, display.song, display.songId, display.to, display.abcRange, highlightOn]);

  // The hit handler is interaction state, not layout state. Re-install it after
  // a document load without coupling ordinary control changes to auto-wrap.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    api.setLyricsHitHandler(display.song && highlightControl ? (hit) => void store.pushHighlight(hit.from, hit.to, hit.section, hit.abcRange) : null);
  }, [display.song, highlightControl, store]);

  // ── neighbour pages: preload prev/next for the flip reveal ────────────────────
  // Their instructions are read while rendering, so one saved meanwhile (a chord
  // transition kept as a device preference) reloads that page as well.
  const neighbourInstructions = (next: boolean) => {
    const entry = neighbourPreloadingEnabled ? store.neighbourEntry(next) : undefined;
    return entry ? store.neighbourInstructions(entry) : undefined;
  };
  const prevInstructions = neighbourInstructions(false);
  const nextInstructions = neighbourInstructions(true);
  useEffect(() => {
    // A neighbour page is only PAINTED while a flip reveals it, and a completed
    // turn keeps the revealed one on screen until the incoming current page has
    // settled. Reloading a neighbour during that window swaps the song the user
    // is looking at for the next one along — the page-turn flash. The turn's own
    // song change lands here while the flip is still active, so hold every
    // neighbour load until the controller has hidden them again (it reports that
    // by turning the flip inactive, after `snapBack` → `hideNeighbours`).
    if (!neighbourPreloadingEnabled || flipActive) return;
    let cancelled = false;
    const load = async (entry: NavEntry | undefined, host: HTMLDivElement | null, api: BoundEditor | null, instructions: string | undefined) => {
      if (!api || !host) return;
      if (!entry) {
        api.load("", false, undefined, undefined, undefined, CLIENT_VIEW_EDITOR_OPTIONS);
        api.setHighlightOpacity(highlightOpacityRef.current);
        clearFit(host);
        return;
      }
      try {
        const data = await store.getSongData(entry.songId);
        // A song switch fits the current page in this same task: render the
        // neighbours (each a full load and fit) once it is on screen.
        await afterCurrentPage(currentFitRef.current);
        if (cancelled) return;
        const shift = (entry.transpose ?? 0) - (settings.useCapo ? Math.max(entry.capo ?? 0, 0) : 0);
        renderSong(
          host,
          api,
          data.text,
          shift,
          settings,
          view,
          zoomFontSize,
          chordProStyles,
          dark,
          sizingMode,
          commentDisplay,
          useSongColours,
          { text: instructions, shown: showInstructions, transitionVisible: (transition) => store.neighbourTransitionVisible(entry, transition) },
          data.language,
          data.system,
          paneProbeRef.current
        );
        api.setHighlightOpacity(highlightOpacityRef.current);
      } catch {
        /* a neighbour that fails to load simply won't reveal during a flip */
      }
    };
    void load(store.neighbourEntry(false), prevHostRef.current, prevApiRef.current, prevInstructions);
    void load(store.neighbourEntry(true), nextHostRef.current, nextApiRef.current, nextInstructions);
    return () => {
      cancelled = true;
    };
  }, [
    flipActive,
    neighbourPreloadingEnabled,
    display.songId,
    // Another row of the same song has other neighbours.
    display.playlistIndex,
    state.archiveIndex,
    chordProStyles,
    state.navigationMode,
    state.songs,
    state.searchResults,
    state.playlist,
    state.leaderProfiles,
    state.selectedLeaderId,
    state.selectedPlaylistLabel,
    settings,
    view,
    zoomFontSize,
    dark,
    sizingMode,
    commentDisplay,
    useSongColours,
    showInstructions,
    prevInstructions,
    nextInstructions,
    store,
  ]);

  // Push highlight opacity to all three editor instances immediately when it
  // changes (triggered by the opacity slider dialog), then redraw the current
  // page. Neighbour pages don't show highlights but we sync them so they stay
  // accurate when they become current after a page turn.
  useEffect(() => {
    highlightOpacityRef.current = highlightOpacity;
    apiRef.current?.setHighlightOpacity(highlightOpacity);
    prevApiRef.current?.setHighlightOpacity(highlightOpacity);
    nextApiRef.current?.setHighlightOpacity(highlightOpacity);
    apiRef.current?.update();
  }, [highlightOpacity]);

  return (
    <div id="swipe-handler" className="pp-flip-perspective" ref={swipeRef}>
      {showRomanKey && (
        <div className="cv-song-key" ref={romanKeyRef}>
          <span className="cv-song-key-description">{t("MetaKey")} </span>
          <span>{romanKey || "—"}</span>
          {romanKey.endsWith("*") && <span className="cv-song-key-description"> {t("ClientViewEstimatedKeyMarker")}</span>}
        </div>
      )}
      {/* The hidden page every fit measures the pane on (see measurePane). */}
      <div className="cv-page cv-pane-probe" ref={paneProbeRef} aria-hidden="true" />
      {/* Prev/next pages sit behind the current page and are revealed as it
          rotates away during a page turn (mirrors praiseprojector.ts). */}
      <div className="cv-page cv-page-prev" ref={prevPageRef}>
        <div className="editor" ref={prevHostRef} tabIndex={-1} />
      </div>
      <div className="cv-page cv-page-next" ref={nextPageRef}>
        <div className="editor" ref={nextHostRef} tabIndex={-1} />
      </div>
      {/* Keep this className literal stable. It installs the pre-first-paint
          guard; after mount coverFitPage owns the class imperatively, just as
          fitAndZoom owns cv-scroll on the same page. */}
      <div className="cv-page cv-page-current cv-fit-pending" ref={currentPageRef}>
        {/* Keep opacity as a second paint guard. The page-level cover above is
            what makes this reliable in Android WebView, where renderer child
            layers may otherwise be composited between async font trials. */}
        <div className="editor" id="editor" ref={hostRef} tabIndex={-1} style={{ opacity: 0 }} />
      </div>
      {!hasSongText && (
        <div className="cv-empty-state">
          <p className="cv-empty-title">{t("NoSongSelected")}</p>
          <p className="cv-empty-hint">{t("CvNoSongSelectedHint")}</p>
        </div>
      )}
      {zoomModeToast &&
        createPortal(
          // Hovering pauses the animation (CSS) and the fallback timer, so the
          // toast stays while the pointer is on it; a click opens the settings.
          <div
            key={zoomModeToast.seq}
            className="cv-zoom-mode-toast"
            role="status"
            aria-live="polite"
            aria-label={t("CvZoomMode").replace("{mode}", t(zoomModeToast.mode.label))}
            onAnimationEnd={(event) => {
              if (event.target === event.currentTarget) hideZoomModeToast();
            }}
            onPointerEnter={clearZoomModeToastTimer}
            onPointerLeave={armZoomModeToastTimer}
          >
            <button
              type="button"
              className="cv-zoom-mode-toast-btn"
              aria-label={`${t(zoomModeToast.mode.label)}: ${t("CvZoomSettings")}`}
              onClick={openZoomSettingsFromToast}
            >
              <ZoomSizingModeGlyph mode={zoomModeToast.mode} className="cv-zoom-mode-toast-glyph" />
              <span className="cv-zoom-mode-toast-label">{t(zoomModeToast.mode.label)}</span>
            </button>
          </div>,
          document.body
        )}
      {!viewingRemoteDisplay && (
        <div
          className={`cv-navigation-actions${flipActive || (state.navigationMode === "playlist" && !canAddCurrentSongToPlaylist) ? " cv-navigation-actions-hidden" : ""}`}
        >
          {" "}
          <button
            type="button"
            className={`cv-navigation-mode${canUsePlaylistNavigation ? "" : " cv-navigation-mode-disabled"}`}
            title={playlistReturnTitle}
            aria-label={playlistReturnTitle}
            aria-disabled={!canUsePlaylistNavigation}
            onClick={() => {
              if (canUsePlaylistNavigation) void store.returnCurrentSongToPlaylistNavigation();
            }}
          >
            <img src={icon(NAVIGATION_MODE_META[state.navigationMode].icon)} alt="" />
          </button>
          {canAddCurrentSongToPlaylist && (
            <button
              type="button"
              className="cv-navigation-mode cv-navigation-add-current cv-play-btn"
              title={t("CvAddAndProject")}
              aria-label={t("CvAddAndProject")}
              onClick={() => void store.addCurrentSongToPlaylistAndProject()}
            >
              ▶
            </button>
          )}
          {!canAddCurrentSongToPlaylist && (
            <span className="cv-navigation-mode cv-navigation-add-current cv-play-btn cv-navigation-tutorial-placeholder" aria-hidden="true">
              ▶
            </span>
          )}
        </div>
      )}
      {/* Hidden chord-selector host required by the guitar chord-box renderer. */}
      <div ref={chordSelectorHostRef} dangerouslySetInnerHTML={{ __html: CHORDSEL_MARKUP }} />
    </div>
  );
});
