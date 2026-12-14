import assert from "node:assert/strict";
import test from "node:test";
import { planSongFit, type FitLayoutSize, type FitLayoutState, type FitPane, type SongFit, type SongFitInput } from "../songFit";

const THEME_FONT = 20;
const LINE_HEIGHT = 1.5;
const PANE: FitPane = { width: 1000, scrollWidth: 985, height: 600 };

/**
 * A song as line widths per pixel of font size. A wrapped line takes as many
 * rows as the wrap width needs; a `fill` layout is as wide as the wrap width.
 */
interface FakeSong {
  readonly lines: readonly number[];
  /** The lines with every repeat shown in full, when they differ. */
  readonly expanded?: readonly number[];
}

function fakeLayout(song: FakeSong, log: FitLayoutState[]) {
  return async (state: FitLayoutState): Promise<FitLayoutSize | null> => {
    log.push(state);
    const font = state.fontSize ?? THEME_FONT;
    const lines = state.expandRepeats && song.expanded ? song.expanded : song.lines;
    const widths = lines.map((width) => width * font);
    const widest = Math.max(...widths);
    if (state.wrap === "none") return { width: widest, height: lines.length * LINE_HEIGHT * font };
    const rows = widths.reduce((total, width) => total + Math.max(1, Math.ceil(width / state.width)), 0);
    return { width: state.wrap === "fill" ? state.width : Math.min(state.width, widest), height: rows * LINE_HEIGHT * font };
  };
}

async function plan(song: FakeSong, input: Partial<SongFitInput> & Pick<SongFitInput, "mode">) {
  const log: FitLayoutState[] = [];
  const fit = await planSongFit({
    autoWrap: false,
    pane: PANE,
    manualFontSize: 30,
    themeFontSize: THEME_FONT,
    maxFontSize: 256,
    collapsedRepeats: false,
    layout: fakeLayout(song, log),
    isCancelled: () => false,
    ...input,
  });
  assert.ok(fit, "the fit succeeds");
  // The renderer is left in the planned state: the last layout was made for it.
  assert.deepEqual(log[log.length - 1], fit.state);
  return { fit, log };
}

const onScreenHeight = (fit: SongFit) => fit.size.height * fit.scale;

/** 30 lines, 400 × 900 at the theme font: taller than the pane at any width-filling scale. */
const TALL_SONG: FakeSong = { lines: Array.from({ length: 30 }, () => 20) };
/** 4 lines, 800 × 120 at the theme font: shorter than the pane at the width-filling scale. */
const SHORT_SONG: FakeSong = { lines: [40, 20, 20, 20] };

test("a full page limited by its height keeps the unwrapped layout even with auto wrap", async () => {
  const { fit, log } = await plan(TALL_SONG, { mode: "FIT_PAGE", autoWrap: true });

  assert.deepEqual(fit.state, { width: PANE.width, wrap: "none", fontSize: null, expandRepeats: false });
  assert.ok(
    log.every((state) => state.wrap === "none"),
    "no wrapped layout is tried: every larger font is taller still"
  );
  assert.equal(fit.scale, PANE.height / 900);
  assert.equal(fit.scrolls, false);
});

test("a full page limited by its width wraps to grow the font until the height is filled", async () => {
  const { fit } = await plan(SHORT_SONG, { mode: "FIT_PAGE", autoWrap: true });

  // The unwrapped song fills the width at 20 × 1000 / 800 = 25 px. At 50 px its long
  // line takes two rows (300 px high in all); at 51 px every line wraps (688 px).
  assert.equal(fit.state.wrap, "shrink");
  assert.equal(fit.state.fontSize, 50);
  assert.equal(fit.scale, 1);
  assert.ok(onScreenHeight(fit) <= PANE.height - 1);
  assert.equal(fit.scrolls, false);
});

test("a full page without auto wrap never wraps", async () => {
  const { fit, log } = await plan(SHORT_SONG, { mode: "FIT_PAGE" });

  assert.ok(log.every((state) => state.wrap === "none"));
  assert.equal(fit.scale, PANE.width / 800);
});

test("a tall full-width song scrolls at the unwrapped layout, fitted beside the scrollbar", async () => {
  const { fit, log } = await plan(TALL_SONG, { mode: "FIT_WIDTH", autoWrap: true });

  assert.equal(fit.scrolls, true);
  assert.equal(fit.paneWidth, PANE.scrollWidth);
  assert.deepEqual(fit.state, { width: PANE.scrollWidth, wrap: "none", fontSize: null, expandRepeats: true });
  assert.equal(fit.scale, PANE.scrollWidth / 400);
  assert.ok(
    log.every((state) => state.wrap === "none"),
    "auto wrap does not wrap a song that scrolls anyway"
  );
});

test("a full-width song that fits uses the full width and does not scroll", async () => {
  for (const autoWrap of [false, true]) {
    const { fit, log } = await plan(SHORT_SONG, { mode: "FIT_WIDTH", autoWrap });

    assert.equal(fit.scrolls, false);
    assert.equal(fit.paneWidth, PANE.width);
    assert.ok(log.every((state) => state.width === PANE.width));
    assert.ok(onScreenHeight(fit) <= PANE.height - 1);
  }
});

test("a short full-width song grows with auto wrap like a full page", async () => {
  const { fit, log } = await plan(SHORT_SONG, { mode: "FIT_WIDTH", autoWrap: true });

  assert.ok(
    log.some((state) => state.wrap === "fill" && state.fontSize === 50),
    "the growth is planned filling the width"
  );
  assert.equal(fit.state.wrap, "shrink");
  assert.equal(fit.state.fontSize, 50);
  assert.equal(fit.scale, 1);
});

test("a wrapped automatic fit keeps its content's width on screen, so the page centres it", async () => {
  for (const mode of ["FIT_PAGE", "FIT_WIDTH"] as const) {
    // Word breaks leave the widest wrapped row 100 px short of the wrap width.
    const log: FitLayoutState[] = [];
    const layout = fakeLayout(SHORT_SONG, log);
    const fit = await planSongFit({
      mode,
      autoWrap: true,
      pane: PANE,
      manualFontSize: 30,
      themeFontSize: THEME_FONT,
      maxFontSize: 256,
      collapsedRepeats: false,
      isCancelled: () => false,
      layout: async (state) => {
        const size = await layout(state);
        return size && state.wrap === "shrink" ? { ...size, width: state.width - 100 } : size;
      },
    });

    assert.ok(fit, mode);
    assert.deepEqual(log[log.length - 1], fit.state, mode);
    assert.equal(fit.state.wrap, "shrink", mode);
    assert.equal(fit.state.fontSize, 50, `${mode}: the font planned filling the width`);
    assert.equal(fit.size.width, PANE.width - 100, `${mode}: the host is as wide as the rows`);
    assert.equal(fit.scale, 1, `${mode}: the scale still fits the wrap width`);
  }
});

test("a wrapped manual song that scrolls re-wraps for the width beside the scrollbar", async () => {
  // 990 px lines at 30 px fit 1000 px on one row each, but take two rows at 985 px.
  const song: FakeSong = { lines: Array.from({ length: 30 }, () => 33) };
  const { fit } = await plan(song, { mode: "MANUAL", autoWrap: true });

  assert.equal(fit.scrolls, true);
  assert.deepEqual(fit.state, { width: PANE.scrollWidth, wrap: "shrink", fontSize: 30, expandRepeats: true });
  assert.equal(fit.size.height, 60 * LINE_HEIGHT * 30);
  assert.equal(fit.scale, 1);
});

test("a manual song that fits keeps the full width", async () => {
  const { fit, log } = await plan(SHORT_SONG, { mode: "MANUAL", autoWrap: true });

  assert.equal(fit.scrolls, false);
  assert.equal(fit.paneWidth, PANE.width);
  assert.equal(log.length, 1);
});

test("overlay scrollbars take no width, so a scrolling song needs no second layout", async () => {
  const pane = { ...PANE, scrollWidth: PANE.width };
  const { fit, log } = await plan(TALL_SONG, { mode: "FIT_WIDTH", pane });

  assert.equal(fit.scrolls, true);
  assert.equal(fit.paneWidth, PANE.width);
  assert.equal(log.length, 1);
});

test("a full page shows repeats in full only when the expansion fits at the same font size", async () => {
  const limitedByHeight = await plan(
    { lines: Array.from({ length: 10 }, () => 20), expanded: Array.from({ length: 12 }, () => 20) },
    { mode: "FIT_PAGE", collapsedRepeats: true }
  );
  assert.equal(limitedByHeight.fit.state.expandRepeats, false);
  assert.equal(limitedByHeight.fit.scale, PANE.height / 300);

  const limitedByWidth = await plan({ lines: [40, 40, 40], expanded: [40, 40, 40, 40, 40] }, { mode: "FIT_PAGE", collapsedRepeats: true });
  assert.equal(limitedByWidth.fit.state.expandRepeats, true);
  assert.equal(limitedByWidth.fit.scale, PANE.width / 800);
});

test("a cancelled fit stops and plans nothing", async () => {
  const log: FitLayoutState[] = [];
  let cancelled = false;
  const layout = fakeLayout(SHORT_SONG, log);
  const fit = await planSongFit({
    mode: "FIT_PAGE",
    autoWrap: true,
    pane: PANE,
    manualFontSize: 30,
    themeFontSize: THEME_FONT,
    maxFontSize: 256,
    collapsedRepeats: false,
    isCancelled: () => cancelled,
    layout: async (state) => {
      const size = await layout(state);
      cancelled = true;
      return size;
    },
  });

  assert.equal(fit, null);
  assert.equal(log.length, 1);
});

test("a layout without geometry fails the fit", async () => {
  const fit = await planSongFit({
    mode: "FIT_WIDTH",
    autoWrap: false,
    pane: PANE,
    manualFontSize: 30,
    themeFontSize: THEME_FONT,
    maxFontSize: 256,
    collapsedRepeats: false,
    isCancelled: () => false,
    layout: async () => null,
  });

  assert.equal(fit, null);
});

/** Three reflowed paragraphs, each 4000 px wide at the theme font: no unwrapped layout is usable. */
const PARAGRAPHS: FakeSong = { lines: [200, 200, 200] };
/** Ten such paragraphs: taller than the pane at the theme font even when wrapped. */
const LONG_PARAGRAPHS: FakeSong = { lines: Array.from({ length: 10 }, () => 200) };

test("a reflowed full page wraps from the start and grows the font to fill the height", async () => {
  const { fit, log } = await plan(PARAGRAPHS, { mode: "FIT_PAGE", reflow: true });

  assert.ok(
    log.every((state) => state.wrap !== "none" && state.width === PANE.width),
    "a reflowed song is never laid out unwrapped"
  );
  // At 25 px each paragraph takes 5 rows (562.5 px in all); at 26 px six rows (702 px).
  assert.equal(fit.state.fontSize, 25);
  assert.equal(fit.scale, 1);
  assert.equal(fit.scrolls, false);
});

test("a reflowed full page starts its font search from the height of its first layout", async () => {
  const { fit, log } = await plan(PARAGRAPHS, { mode: "FIT_PAGE", reflow: true });

  // Bisecting 8–256 px takes eight layouts; the estimate from the theme font's
  // layout lands next to the answer.
  assert.equal(fit.state.fontSize, 25);
  assert.ok(log.length <= 5, `${log.length} layouts`);
});

test("a reflowed full page shrinks the font below the theme's to fit", async () => {
  const { fit, log } = await plan(LONG_PARAGRAPHS, { mode: "FIT_PAGE", reflow: true });

  assert.ok(log.every((state) => state.wrap !== "none"));
  // 13 px: 30 rows of 19.5 px (585 px); 14 px: 30 rows of 21 px (630 px).
  assert.equal(fit.state.fontSize, 13);
  assert.equal(fit.scale, 1);
  assert.ok(onScreenHeight(fit) <= PANE.height - 1);
});

test("a reflowed full page smaller than the smallest font is scaled down instead", async () => {
  const { fit } = await plan({ lines: Array.from({ length: 200 }, () => 200) }, { mode: "FIT_PAGE", reflow: true, minFontSize: 8 });

  assert.equal(fit.state.fontSize, 8);
  assert.ok(fit.scale < 1);
  assert.ok(onScreenHeight(fit) <= PANE.height);
});

test("a tall reflowed full-width song keeps the theme font, wrapped beside the scrollbar", async () => {
  const { fit, log } = await plan(LONG_PARAGRAPHS, { mode: "FIT_WIDTH", reflow: true });

  assert.ok(log.every((state) => state.wrap !== "none"));
  assert.equal(fit.scrolls, true);
  assert.deepEqual(fit.state, { width: PANE.scrollWidth, wrap: "shrink", fontSize: null, expandRepeats: true });
  assert.equal(fit.scale, 1);
});

test("a short reflowed full-width song grows like a full page", async () => {
  const { fit } = await plan(PARAGRAPHS, { mode: "FIT_WIDTH", reflow: true });

  assert.equal(fit.state.wrap, "shrink");
  assert.equal(fit.state.fontSize, 25);
  assert.equal(fit.scrolls, false);
});

test("a reflowed manual song wraps at the chosen font", async () => {
  const { fit } = await plan(PARAGRAPHS, { mode: "MANUAL", reflow: true });

  assert.equal(fit.state.wrap, "shrink");
  assert.equal(fit.state.fontSize, 30);
});

/** An unwrapped song in `columns` equal columns side by side, without gaps. */
function fakeColumnLayout(song: FakeSong, log: FitLayoutState[]) {
  const single = fakeLayout(song, []);
  return async (state: FitLayoutState): Promise<FitLayoutSize | null> => {
    log.push(state);
    const columns = state.columns ?? 1;
    if (columns === 1 || state.wrap !== "none") return single(state);
    const font = state.fontSize ?? THEME_FONT;
    const widest = Math.max(...song.lines) * font;
    return { width: columns * widest, height: Math.ceil(song.lines.length / columns) * LINE_HEIGHT * font };
  };
}

async function planColumns(song: FakeSong, input: Partial<SongFitInput> & Pick<SongFitInput, "mode">) {
  const log: FitLayoutState[] = [];
  const fit = await planSongFit({
    autoWrap: false,
    pane: PANE,
    manualFontSize: 30,
    themeFontSize: THEME_FONT,
    maxFontSize: 256,
    collapsedRepeats: false,
    layout: fakeColumnLayout(song, log),
    isCancelled: () => false,
    ...input,
  });
  assert.ok(fit, "the fit succeeds");
  assert.deepEqual(log[log.length - 1], fit.state);
  return { fit, log };
}

test("a full page with columns picks the count that shows the largest font", async () => {
  // One column: 400 × 900, scale 2/3 (13.3 px). Two: 800 × 450, scale 1.25 (25 px).
  // Three: 1200 × 300, scale 0.83 (16.7 px): smaller, so the search stops there.
  const { fit, log } = await planColumns(TALL_SONG, { mode: "FIT_PAGE", columns: { max: 3 } });

  assert.equal(fit.state.columns, 2);
  assert.equal(fit.scale, 1.25);
  assert.ok(log.some((state) => state.columns === 3));
});

test("more columns are tried only while each count shows a larger font", async () => {
  // One column scales to 1.25; two halve the scale, so three are never tried.
  const { fit, log } = await planColumns(SHORT_SONG, { mode: "FIT_PAGE", columns: { max: 3 } });

  assert.equal(fit.state.columns, undefined);
  assert.equal(fit.scale, 1.25);
  assert.ok(!log.some((state) => state.columns === 3));
});

test("an exact column count lays the song out in that many columns only", async () => {
  // Three columns show a smaller font than two, yet the count is fixed.
  const { fit, log } = await planColumns(TALL_SONG, { mode: "FIT_PAGE", columns: { max: 3, exact: true } });

  assert.equal(fit.state.columns, 3);
  assert.ok(log.every((state) => state.columns === 3));
});

test("columns are ignored outside the full page", async () => {
  for (const mode of ["FIT_WIDTH", "MANUAL"] as const) {
    const { log } = await planColumns(TALL_SONG, { mode, columns: { max: 3 } });
    assert.ok(
      log.every((state) => state.columns === undefined),
      mode
    );
  }
});

test("a full page without columns lays out one column only", async () => {
  const { log } = await planColumns(TALL_SONG, { mode: "FIT_PAGE" });
  assert.ok(log.every((state) => state.columns === undefined));
});
