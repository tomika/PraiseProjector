import { useEffect, type RefObject } from "react";
import {
  comparableText,
  lineIdentity,
  linesOfChunks,
  matchingScrollLeft,
  matchingScrollTop,
  pairLines,
  type CompareLine,
  type PanelGeometry,
} from "./compareScrollSync";

type PanelRole = "left" | "diff" | "right";

interface Panel {
  readonly role: PanelRole;
  /** The element that scrolls. */
  readonly scroller: HTMLElement;
}

/** The lines of a panel; `nodes` only where each line has an element of its own (the song view). */
interface PanelContent {
  readonly lines: readonly CompareLine[];
  readonly nodes?: readonly HTMLElement[];
}

/** While a panel is being scrolled, and this long after, the others' leftover movement does not take over. */
const DRIVER_HOLD_MS = 300;
/** Smaller differences are the browser's rounding of a position set here. */
const POSITION_TOLERANCE = 0.5;

const SCROLLERS = ".wysiwyg-page-current, .compare-code-textarea, .compare-code-diff-compact";

const sameInBoth = (text: string): CompareLine => ({ before: text, after: text });

/** A line of the song view: its words, or its chords when it has no words. */
function readSongLine(line: HTMLElement): CompareLine {
  if (line.querySelector(".chp-dom-abc")) return sameInBoth(lineIdentity("abc"));
  const all = (selector: string) => Array.from(line.querySelectorAll<HTMLElement>(selector));
  const block = line.querySelector(".chp-dom-comment, .chp-dom-grid");
  const words = all(".chp-dom-lyrics-layer .chp-dom-run, .chp-dom-diff-run");
  if (block && !words.length) return sameInBoth(comparableText(block.textContent ?? ""));
  const chords = all(".chp-dom-chord-layer .chp-dom-chord");
  const side = (missing: string) => {
    const present = (nodes: HTMLElement[]) => nodes.filter((node) => !node.classList.contains(missing));
    const ownWords = present(words);
    const ownChords = present(chords);
    if (!ownWords.length && !ownChords.length && words.length + chords.length > 0) return null;
    return (
      comparableText(ownWords.map((node) => node.textContent ?? "").join("")) ||
      ownChords.map((node) => `[${comparableText(node.textContent ?? "")}]`).join("")
    );
  };
  return { before: side("chp-dom-diff-added"), after: side("chp-dom-diff-removed") };
}

function readContent(scroller: HTMLElement): PanelContent {
  if (scroller instanceof HTMLTextAreaElement) return { lines: scroller.value.split("\n").map((text) => sameInBoth(comparableText(text))) };
  if (scroller.classList.contains("compare-code-diff-compact")) {
    const chunks = Array.from(scroller.children, (node) => ({
      text: (node.textContent ?? "").replace(/\r\n?/g, "\n"),
      added: node.classList.contains("compare-code-diff-added"),
      removed: node.classList.contains("compare-code-diff-removed"),
    }));
    return { lines: linesOfChunks(chunks) };
  }
  const nodes = Array.from(
    scroller.querySelectorAll<HTMLElement>(".chp-dom-root:not(.chp-dom-root-successor) :is(.chp-dom-meta-row, .chp-dom-line)")
  );
  const lines = nodes.map((node) =>
    node.classList.contains("chp-dom-meta-row") ? sameInBoth(lineIdentity((node.dataset.metaId ?? "").replace(/^.*:/, ""))) : readSongLine(node)
  );
  return { lines, nodes };
}

function measure(scroller: HTMLElement, content: PanelContent): PanelGeometry {
  const screenTop = scroller.getBoundingClientRect().top + scroller.clientTop;
  let centres: number[];
  if (content.nodes) {
    const contentTop = screenTop - scroller.scrollTop;
    centres = content.nodes.map((node) => {
      const box = node.getBoundingClientRect();
      return box.top + box.height / 2 - contentTop;
    });
  } else {
    // The code never wraps, so its lines share the content's height evenly. (Content lower than the
    // view would give a wrong height, but then the panel does not scroll at all.)
    const style = getComputedStyle(scroller);
    const paddingTop = parseFloat(style.paddingTop) || 0;
    const lineHeight = (scroller.scrollHeight - paddingTop - (parseFloat(style.paddingBottom) || 0)) / Math.max(1, content.lines.length);
    centres = content.lines.map((_, index) => paddingTop + (index + 0.5) * lineHeight);
  }
  return { centres, contentHeight: scroller.scrollHeight, viewHeight: scroller.clientHeight, screenTop };
}

/**
 * Scrolls the open panels of the compare dialog (`data-compare-panel`) together, see
 * `compareScrollSync`. The panels are found under `rootRef` each time, so opening, folding and
 * reloading them needs no notice here; one that appears later is brought beside the others.
 */
export function useCompareScrollSync(rootRef: RefObject<HTMLElement>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    let contents = new WeakMap<HTMLElement, PanelContent>();
    let pairings = new Map<string, [number, number][]>();
    /** Where each panel was last seen or put: a scroll event that finds it there is our own doing. */
    const positions = new WeakMap<HTMLElement, { top: number; left: number }>();
    /** The panel the others follow, and until when no other may take its place without a gesture. */
    let driver: { scroller: HTMLElement; until: number } | null = null;
    let pending = { vertical: false, horizontal: false };
    let frame = 0;

    const openPanels = (): Panel[] =>
      Array.from(root.querySelectorAll<HTMLElement>("[data-compare-panel]")).flatMap((panel) => {
        const scroller = panel.querySelector<HTMLElement>(SCROLLERS);
        return scroller ? [{ role: panel.dataset.comparePanel as PanelRole, scroller }] : [];
      });

    const contentOf = (scroller: HTMLElement) => {
      let content = contents.get(scroller);
      if (!content) contents.set(scroller, (content = readContent(scroller)));
      return content;
    };

    const pairsOf = (source: Panel, target: Panel) => {
      const key = `${source.role}>${target.role}`;
      let pairs = pairings.get(key);
      if (!pairs) {
        // A line of the differences stands for the version of the other panel.
        const textsOf = (panel: Panel, other: Panel) =>
          contentOf(panel.scroller).lines.map((line) => (panel.role === "diff" && other.role === "right" ? line.after : line.before));
        pairings.set(key, (pairs = pairLines(textsOf(source, target), textsOf(target, source))));
      }
      return pairs;
    };

    const remember = (scroller: HTMLElement) => positions.set(scroller, { top: scroller.scrollTop, left: scroller.scrollLeft });

    const align = () => {
      frame = 0;
      const { vertical, horizontal } = pending;
      pending = { vertical: false, horizontal: false };
      const panels = openPanels();
      // A panel that was folded or reloaded leaves the lead to one that still stands beside it.
      const source =
        panels.find(({ scroller }) => scroller === driver?.scroller) ?? (driver && panels.find(({ scroller }) => positions.has(scroller)));
      if (!source || !driver) return;
      if (driver.scroller !== source.scroller) driver = { scroller: source.scroller, until: 0 };

      const from = source.scroller;
      remember(from);
      const geometry = vertical && from.scrollHeight - from.clientHeight > 1 ? measure(from, contentOf(from)) : null;
      // All is measured before anything moves.
      const moves = panels
        .filter((panel) => panel !== source)
        .map((panel) => {
          const to = panel.scroller;
          return {
            to,
            top: geometry && matchingScrollTop(from.scrollTop, pairsOf(source, panel), geometry, measure(to, contentOf(to))),
            left: horizontal ? matchingScrollLeft(from.scrollLeft, from.scrollWidth - from.clientWidth, to.scrollWidth - to.clientWidth) : null,
          };
        });
      for (const { to, top, left } of moves) {
        if (top !== null && Math.abs(to.scrollTop - top) > POSITION_TOLERANCE) to.scrollTop = top;
        if (left !== null && Math.abs(to.scrollLeft - left) > POSITION_TOLERANCE) to.scrollLeft = left;
        remember(to);
      }
    };

    const requestAlign = (vertical: boolean, horizontal: boolean) => {
      pending = { vertical: pending.vertical || vertical, horizontal: pending.horizontal || horizontal };
      if (!frame) frame = requestAnimationFrame(align);
    };

    const scrollerOf = (event: Event) => (event.target instanceof Element ? event.target.closest<HTMLElement>(SCROLLERS) : null);

    const onScroll = (event: Event) => {
      const scroller = scrollerOf(event);
      if (!scroller || event.target !== scroller) return;
      const last = positions.get(scroller) ?? { top: 0, left: 0 };
      const vertical = Math.abs(scroller.scrollTop - last.top) > POSITION_TOLERANCE;
      const horizontal = Math.abs(scroller.scrollLeft - last.left) > POSITION_TOLERANCE;
      if (!vertical && !horizontal) return;
      const now = performance.now();
      if (driver && driver.scroller !== scroller && driver.scroller.isConnected && now < driver.until) return;
      driver = { scroller, until: now + DRIVER_HOLD_MS };
      remember(scroller);
      requestAlign(vertical, horizontal);
    };

    const onGesture = (event: Event) => {
      const scroller = scrollerOf(event);
      if (scroller) driver = { scroller, until: performance.now() + DRIVER_HOLD_MS };
    };

    // New content (another version, the differences opened, an edit of a conflict's version) or
    // another size of the window: the panels are brought beside the one that leads.
    const onLayoutChange = () => {
      if (!driver) return;
      driver.until = Math.max(driver.until, performance.now() + DRIVER_HOLD_MS);
      requestAlign(true, true);
    };
    const mutations = new MutationObserver(() => {
      contents = new WeakMap();
      pairings = new Map();
      onLayoutChange();
    });
    mutations.observe(root, { childList: true, characterData: true, subtree: true });
    const resizes = new ResizeObserver(onLayoutChange);
    resizes.observe(root);

    const gestures = ["wheel", "pointerdown", "touchstart", "keydown"] as const;
    root.addEventListener("scroll", onScroll, true);
    for (const gesture of gestures) root.addEventListener(gesture, onGesture, { capture: true, passive: true });
    return () => {
      root.removeEventListener("scroll", onScroll, true);
      for (const gesture of gestures) root.removeEventListener(gesture, onGesture, { capture: true });
      mutations.disconnect();
      resizes.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [rootRef]);
}
