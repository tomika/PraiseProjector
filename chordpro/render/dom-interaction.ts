import type { ChordProChord, ChordProLine } from "../chordpro_base";
import type { RowCaretStop } from "../layout/row-layout";
import type { SongLayoutResult } from "../layout/song-layout";
import { highlightedMergedSpan, isHighlightedOccurrence, type DisplayHighlight, type DisplayOccurrence, type DisplayPlan } from "./display-plan";

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Root-local box of one rendered chord, owned by the renderer. */
export interface ChordGeometry {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly chord: ChordProChord;
}

/** Root-local box of one chord token embedded in a grid line. */
export interface GridChordGeometry {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly line: ChordProLine;
  readonly text: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
}

/** Root-local box of one retained guitar/piano diagram canvas. */
export interface DiagramGeometry {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly chord: string;
}

/**
 * Root-local geometry of one editable lyric or grid row, carrying the layout's
 * caret stops. Stops are row-local; `left` converts them to root-local x.
 * Every stop is a valid UTF-16
 * visual boundary produced by the centralized visual-unit helper — hit
 * resolution never lands inside a surrogate pair or grapheme cluster.
 */
export interface RowGeometry {
  readonly id: string;
  readonly top: number;
  readonly bottom: number;
  /** Root-local x origin for the row's row-local positions (caret stops, runs). */
  readonly left: number;
  /** Root-local top of the lyric band (the row's chord band precedes it). */
  readonly lyricsTop: number;
  readonly lyricsHeight: number;
  readonly caretStops: readonly RowCaretStop[];
}

/**
 * Root-local box of one rendered section label. Present only where the label is
 * actually painted — the first occurrence of a tag change (`DisplayTag.visible`).
 */
export interface TagGeometry {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly hitWidth: number;
  readonly height: number;
  readonly name: string;
  readonly text: string;
}

/**
 * Root-local vertical extent of one displayed occurrence, owned by the
 * renderer instead of being written back onto the song model.
 */
export interface OccurrenceGeometry {
  readonly id: string;
  readonly occurrence: DisplayOccurrence;
  readonly top: number;
  readonly bottom: number;
  /** Root-local x of the occurrence's content, after the margin and tag lane. */
  readonly contentLeft: number;
  readonly contentRight: number;
  /** Present for editable lyric and grid occurrences; other blocks have no caret rows. */
  readonly rows?: readonly RowGeometry[];
  /** Present only where the section label renders. */
  readonly tag?: TagGeometry;
  /**
   * Inline labels only: the root-local vertical band above the first row that
   * holds the label. A readonly pointer completion in it selects the section,
   * as the tag column does for labels in a lane.
   */
  readonly labelBand?: { readonly top: number; readonly bottom: number };
  /** Multi-column layouts only: the index of the occurrence's column in `SongGeometryIndex.columns`. */
  readonly column?: number;
}

/** Root-local extent of one body column of a multi-column layout. */
export interface ColumnGeometry {
  readonly left: number;
  readonly right: number;
  /** The column's own tag-lane boundary; see `SongGeometryIndex.tagBoundary`. */
  readonly tagBoundary: number;
  /** Where the column's highlight bands start, and its rightmost content edge. */
  readonly highlightLeft: number;
  readonly maxRight: number;
}

export interface SongGeometryIndex {
  readonly occurrences: readonly OccurrenceGeometry[];
  /** Every rendered chord's box, in document order. */
  readonly chords: readonly ChordGeometry[];
  /** Chord-like source ranges rendered inline inside grid blocks. */
  readonly gridChords: readonly GridChordGeometry[];
  /** Diagram canvases, attached by the renderer after it places them. */
  readonly diagrams: readonly DiagramGeometry[];
  /**
   * Root-local x boundary of the tag column. A readonly pointer completion left
   * of this selects the whole tagged section, mirroring `ChordProEditor.tagWidth`.
   */
  readonly tagBoundary: number;
  /** Root-local x where highlight bands start, and the song's rightmost content edge. */
  readonly highlightLeft: number;
  readonly songMaxRight: number;
  readonly highlightPadding: number;
  /**
   * Right edge of the chord-template strip gutter, including any song centering
   * inset. A drag released left of it is a no-drop (the chord returns to the strip).
   */
  readonly stripWidth: number;
  /**
   * The chord-template strip's whole column, below the metadata. A song chord
   * released here is removed; the drag shows this area while it would be.
   */
  readonly chordStrip?: StripZone;
  readonly width: number;
  readonly height: number;
  /**
   * Present only for a multi-column layout (`SongLayoutResult.columns`). The
   * single-column fields above (`tagBoundary`, `highlightLeft`, `songMaxRight`)
   * then describe the first column and the whole song respectively.
   */
  readonly columns?: readonly ColumnGeometry[];
}

/**
 * Builds the renderer-owned geometry index from a committed plan/layout pair.
 *
 * Coordinates are root-local logical pixels: the root's vertical margin and the
 * metadata block precede the body, and each occurrence stacks by its layout
 * height in document order.
 *
 * `leftOffset` includes the chord-template strip gutter and any inset that
 * centers the song above a wider diagram strip. All interaction coordinates
 * must follow the same shift as the visible song; the pure layout stays local.
 */
/** Root-local box of the chord-template strip's column. */
export interface StripZone {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Whether a root-local point lies in the chord-template strip's column. */
export function isInStripZone(index: SongGeometryIndex, point: Point) {
  const zone = index.chordStrip;
  return !!zone && point.x >= zone.left && point.x < zone.right && point.y >= zone.top && point.y < zone.bottom;
}

export function buildGeometryIndex(plan: DisplayPlan, layout: SongLayoutResult, leftOffset = 0, chordStrip?: StripZone): SongGeometryIndex {
  const metaHeight = layout.metaHeight;
  const firstTagBoundary = leftOffset + plan.display.horizontalMargin + layout.tagLaneWidth;
  // Keep the trailing label caret reachable without covering lyric clicks.
  const tagHitExtension = Math.min(layout.tagGap, plan.display.lyricsLineHeight / 2);
  const occurrences: OccurrenceGeometry[] = [];
  const chords: ChordGeometry[] = [];
  const gridChords: GridChordGeometry[] = [];
  const bodyTop = plan.display.verticalMargin + metaHeight;
  let y = bodyTop;
  let songMaxRight = firstTagBoundary + layout.tagGap;
  // Multi-column: each column restarts at the body's top (a paged one at its page's), shifted by its left offset.
  const columnOf: number[] = [];
  layout.columns?.forEach((column, index) => {
    for (let i = column.start; i < column.end; ++i) columnOf[i] = index;
  });
  const columnMaxRight = (layout.columns ?? []).map((column) => firstTagBoundary + layout.tagGap + column.left);

  for (const [occurrenceIndex, entry] of layout.occurrences.entries()) {
    const columnIndex = layout.columns ? (columnOf[occurrenceIndex] ?? 0) : undefined;
    const column = columnIndex !== undefined ? layout.columns?.[columnIndex] : undefined;
    if (column && column.start === occurrenceIndex) y = bodyTop + (column.top ?? 0);
    const tagBoundary = firstTagBoundary + (column?.left ?? 0);
    const contentLeft = tagBoundary + layout.tagGap;
    const top = y;
    const bottom = y + entry.height;
    const contentRight = contentLeft + entry.contentWidth;
    songMaxRight = Math.max(songMaxRight, contentRight);
    if (columnIndex !== undefined) columnMaxRight[columnIndex] = Math.max(columnMaxRight[columnIndex], contentRight);

    // Chord boxes: each starts one `chordBorder` LEFT of the drawn text and is
    // `2 * chordBorder` wider and
    // taller than the chord line. `LayoutChord.x` is already that outer edge
    // (the renderer offsets the visible node by `chordBorder`), so the occupied
    // width is the box width. Rows stack inside the line box, which itself
    // starts after the section separation.
    let rowTop = top + entry.tagSeparation;
    const rowGeometry: RowGeometry[] = [];
    for (const row of entry.rows ?? []) {
      const remaining = Math.max(0, layout.bodyWidth - row.width);
      const rowLeft = contentLeft + (entry.source.style.align === "right" ? remaining : entry.source.style.align === "center" ? remaining / 2 : 0);
      rowGeometry.push({
        id: row.id,
        top: rowTop,
        bottom: rowTop + row.height,
        left: rowLeft,
        lyricsTop: rowTop + row.lyricsY,
        lyricsHeight: plan.display.lyricsLineHeight,
        caretStops: row.caretStops ?? [],
      });
      for (const positioned of row.chords) {
        const chord = entry.source.chords.find((candidate) => candidate.id === positioned.id);
        if (!chord) continue;
        chords.push({
          left: rowLeft + positioned.x,
          top: rowTop + positioned.y,
          width: positioned.occupiedWidth,
          height: plan.display.chordLineHeight + 2 * plan.display.chordBorder,
          chord: chord.source,
        });
      }
      rowTop += row.height;
    }
    if (entry.grid) {
      const availableWidth = Math.max(0, layout.bodyWidth - entry.source.style.indent);
      const remaining = Math.max(0, availableWidth - entry.grid.width);
      const alignedOffset = entry.source.style.align === "right" ? remaining : entry.source.style.align === "center" ? remaining / 2 : 0;
      const gridLeft = contentLeft + entry.source.style.indent + alignedOffset;
      const gridTop = top + entry.tagSeparation;
      rowGeometry.push({
        id: `${entry.id}:grid-row`,
        top: gridTop,
        bottom: gridTop + (entry.blockHeight ?? plan.display.lyricsLineHeight),
        left: gridLeft,
        lyricsTop: gridTop,
        lyricsHeight: plan.display.lyricsLineHeight,
        caretStops: entry.grid.caretStops,
      });
      const line = entry.source.origin ?? entry.source.source;
      for (const run of entry.grid.runs) {
        if (run.kind !== "chord") continue;
        const sourceRun = entry.source.gridRuns.find((candidate) => candidate.id === run.id);
        if (!sourceRun) continue;
        gridChords.push({
          left: gridLeft + run.x,
          top: gridTop,
          width: run.width,
          height: Math.max(plan.display.chordLineHeight, entry.blockHeight ?? 0),
          line,
          text: sourceRun.text,
          sourceStart: run.sourceStart,
          sourceEnd: run.sourceEnd,
        });
      }
    }
    if (entry.blockCaretStops) {
      const availableWidth = Math.max(0, layout.bodyWidth - entry.source.style.indent);
      const textWidth = Math.max(0, (entry.blockWidth ?? entry.source.style.indent) - entry.source.style.indent);
      const remaining = Math.max(0, availableWidth - textWidth);
      const alignedOffset = entry.source.style.align === "right" ? remaining : entry.source.style.align === "center" ? remaining / 2 : 0;
      const blockLeft = contentLeft + entry.source.style.indent + alignedOffset;
      const blockTop = top + entry.tagSeparation;
      rowGeometry.push({
        id: `${entry.id}:block-row`,
        top: blockTop,
        bottom: blockTop + (entry.blockHeight ?? plan.display.lyricsLineHeight),
        left: blockLeft,
        lyricsTop: blockTop + (entry.blockTextTop ?? 0),
        lyricsHeight: entry.blockTextHeight ?? plan.display.lyricsLineHeight,
        caretStops: entry.blockCaretStops,
      });
      // A transition comment's chords are hit like a grid's.
      for (const run of entry.blockRuns ?? []) {
        if (run.kind !== "chord") continue;
        const sourceRun = entry.source.gridRuns.find((candidate) => candidate.id === run.id);
        if (!sourceRun) continue;
        gridChords.push({
          left: blockLeft + run.x,
          top: blockTop + (entry.blockTextTop ?? 0),
          width: run.width,
          height: entry.blockTextHeight ?? plan.display.lyricsLineHeight,
          line: entry.source.origin ?? entry.source.source,
          text: sourceRun.text,
          sourceStart: run.sourceStart,
          sourceEnd: run.sourceEnd,
        });
      }
    }
    // The label is right-aligned in the tag lane (CSS `text-align: right` over a
    // fixed lane column) and shares the exact top/line-height of the first
    // row's lyrics. An inline label is left-aligned in the band that ends
    // `labelGap` above the first row; the band's hit area takes in that gap.
    const labelHeight = entry.labelHeight ?? 0;
    const labelBand =
      labelHeight > 0 ? { top: top + entry.tagSeparation - (entry.labelGap ?? 0) - labelHeight, bottom: top + entry.tagSeparation } : null;
    const tag =
      plan.showTags && entry.source.tag?.visible && labelBand
        ? {
            left: contentLeft,
            top: labelBand.top,
            width: entry.tagWidth,
            hitWidth: entry.tagWidth,
            height: labelHeight,
            name: entry.source.tag.name,
            text: entry.source.tag.text,
          }
        : plan.showTags && entry.source.tag?.visible
          ? {
              left: tagBoundary - entry.tagWidth,
              top: top + entry.tagSeparation + (entry.rows?.[0]?.lyricsY ?? entry.blockTextTop ?? 0),
              width: entry.tagWidth,
              hitWidth: entry.tagWidth + tagHitExtension,
              height: plan.display.lyricsLineHeight,
              name: entry.source.tag.name,
              text: entry.source.tag.text,
            }
          : null;

    occurrences.push({
      id: entry.id,
      occurrence: entry.source,
      top,
      bottom,
      contentLeft,
      contentRight,
      ...(rowGeometry.length > 0 ? { rows: rowGeometry } : {}),
      ...(tag ? { tag } : {}),
      ...(labelBand ? { labelBand } : {}),
      ...(columnIndex !== undefined ? { column: columnIndex } : {}),
    });
    y = bottom;
  }

  const highlightPadding = Math.max(2, Math.round(plan.display.lyricsLineHeight * 0.2));
  const leftPadding = layout.tagLaneWidth > 0 ? Math.min(layout.tagGap, highlightPadding) : highlightPadding;
  const width = layout.width + leftOffset;
  const highlightLeftAt = (tagBoundary: number) => Math.max(0, Math.min(tagBoundary + layout.tagGap - leftPadding, width));
  const columnWidth = layout.columnWidth ?? 0;
  const columns = layout.columns?.map((column, index) => {
    const left = leftOffset + plan.display.horizontalMargin + column.left;
    const tagBoundary = firstTagBoundary + column.left;
    return { left, right: left + columnWidth, tagBoundary, highlightLeft: highlightLeftAt(tagBoundary), maxRight: columnMaxRight[index] };
  });

  return {
    occurrences,
    chords,
    gridChords,
    diagrams: [],
    tagBoundary: firstTagBoundary,
    highlightLeft: highlightLeftAt(firstTagBoundary),
    songMaxRight,
    highlightPadding,
    stripWidth: leftOffset,
    ...(chordStrip ? { chordStrip } : {}),
    width,
    height: layout.height,
    ...(columns ? { columns } : {}),
  };
}

/**
 * The column a root-local x belongs to: the one containing it, otherwise the
 * nearest (a point in the gap between two columns goes to the closer one).
 */
export function columnAtPoint(columns: readonly ColumnGeometry[], x: number) {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  columns.forEach((column, index) => {
    const distance = x < column.left ? column.left - x : x >= column.right ? x - column.right : 0;
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

function contains(box: { left: number; top: number; width: number; height: number }, point: Point) {
  return box.left <= point.x && point.x <= box.left + box.width && box.top <= point.y && point.y <= box.top + box.height;
}

/**
 * Resolves the chord under a root-local point.
 */
export function hitTestChord(index: SongGeometryIndex, point: Point): ChordGeometry | null {
  for (const chord of index.chords) if (contains(chord, point)) return chord;
  return null;
}

/** Resolves a chord-like token embedded in a grid block. */
export function hitTestGridChord(index: SongGeometryIndex, point: Point): GridChordGeometry | null {
  for (const chord of index.gridChords) if (contains(chord, point)) return chord;
  return null;
}

/** Resolves the diagram canvas under a root-local point. Diagram boxes are
 *  searched BEFORE chords, since they overlay the song. */
export function hitTestDiagram(index: SongGeometryIndex, point: Point): DiagramGeometry | null {
  for (const diagram of index.diagrams) if (contains(diagram, point)) return diagram;
  return null;
}

/**
 * Resolves the section label under a root-local point, including the space
 * reserved for its trailing caret. The content column starts at contentLeft.
 */
export function hitTestTag(index: SongGeometryIndex, point: Point): (TagGeometry & { readonly occurrence: OccurrenceGeometry }) | null {
  for (const entry of index.occurrences) {
    const tag = entry.tag;
    if (!tag || point.x >= entry.contentLeft) continue;
    if (contains({ ...tag, width: tag.hitWidth }, point)) return { ...tag, occurrence: entry };
  }
  return null;
}

/**
 * Root-local caret/selection box inside a chord's RAW text.
 *
 * `prefixWidth`/`spanWidth` are measured by the caller in the chord font
 * (measurement stays out of this module). Known quirk: the visible chord is the
 * FORMATTED token run, while the caret is placed by measuring the raw
 * `chord.text` prefix — so a known, reformatted chord's caret only approximates
 * its glyphs. An unknown chord (the state while typing) renders its raw text,
 * where the two agree exactly.
 */
export function resolveChordTextBox(
  index: SongGeometryIndex,
  chord: ChordProChord,
  prefixWidth: number,
  spanWidth: number,
  chordBorder: number
): { readonly x: number; readonly top: number; readonly width: number; readonly height: number } | null {
  const geometry = index.chords.find((candidate) => candidate.chord === chord);
  if (!geometry) return null;
  // `ChordGeometry.left/top` is the OUTER hit box; the drawn text starts one
  // chord border inside it, which is where the caret is measured from.
  return {
    x: geometry.left + chordBorder + prefixWidth,
    top: geometry.top + chordBorder,
    width: spanWidth,
    height: geometry.height - 2 * chordBorder,
  };
}

/** Root-local caret/selection box inside a section label's text. */
export function resolveTagTextBox(
  index: SongGeometryIndex,
  line: ChordProLine,
  prefixWidth: number,
  spanWidth: number
): { readonly x: number; readonly top: number; readonly width: number; readonly height: number } | null {
  const entry = index.occurrences.find(
    (candidate) => candidate.tag && (candidate.occurrence.source === line || candidate.occurrence.origin === line)
  );
  if (!entry?.tag) return null;
  return { x: entry.tag.left + prefixWidth, top: entry.tag.top, width: spanWidth, height: entry.tag.height };
}

/**
 * Converts client coordinates into root-local logical coordinates.
 *
 * The host may be scaled with a CSS `transform` (the client view scales the whole
 * renderer host to fit its pane), so the displayed box is divided out against the
 * logical size the renderer committed onto the root.
 */
export function normalizeClientPoint(root: HTMLElement, clientX: number, clientY: number, logical: { width: number; height: number }): Point {
  const rect = root.getBoundingClientRect();
  const scaleX = rect.width > 0 && logical.width > 0 ? rect.width / logical.width : 1;
  const scaleY = rect.height > 0 && logical.height > 0 ? rect.height / logical.height : 1;
  return {
    x: (clientX - rect.left) / (Number.isFinite(scaleX) && scaleX > 0 ? scaleX : 1),
    y: (clientY - rect.top) / (Number.isFinite(scaleY) && scaleY > 0 ? scaleY : 1),
  };
}

/** Resolves the occurrence under a root-local point, mirroring `HitTestLine`. */
export function hitTestOccurrence(index: SongGeometryIndex, point: Point): OccurrenceGeometry | null {
  const column = index.columns ? columnAtPoint(index.columns, point.x) : undefined;
  for (const entry of index.occurrences)
    if ((column === undefined || entry.column === column) && entry.top <= point.y && point.y < entry.bottom) return entry;
  return null;
}

/** A section boundary that can hold a standalone section-reference comment. */
export function resolveSectionReferenceDrop(index: SongGeometryIndex, lines: readonly ChordProLine[], point: Point, radius: number) {
  if (point.x < index.stripWidth || point.x >= index.width) return null;

  for (let i = 0; i <= index.occurrences.length; ++i) {
    const previous = index.occurrences[i - 1];
    const next = index.occurrences[i];
    const y = next?.top ?? previous?.bottom;
    if (y === undefined) continue;
    const lastRow = previous?.rows?.at(-1);
    const firstRow = next?.rows?.[0];
    const top = lastRow ? lastRow.lyricsTop + lastRow.lyricsHeight / 2 : Math.max(previous?.top ?? 0, y - radius);
    const bottom = firstRow ? firstRow.lyricsTop + firstRow.lyricsHeight / 2 : Math.min(next?.bottom ?? index.height, y + radius);
    if (point.y < top || point.y >= bottom) continue;

    const nextLine = next?.occurrence.origin ?? next?.occurrence.source;
    const lineIndex = nextLine ? lines.indexOf(nextLine) : lines.length;
    if (lineIndex < 0) continue;
    const previousLine = lines[lineIndex - 1];
    if (!previousLine || !nextLine) return { lineIndex, y };

    const previousSection = previousLine.getSectionInfo();
    const nextSection = nextLine.getSectionInfo();
    if (previousSection.key === nextSection.key && nextLine.startsSection !== nextSection.name) continue;
    // A nested directive can change while an enclosing section continues.
    const splitsSection = [...previousLine.styles.keys()].some(
      (key) =>
        key.startsWith("start_of_") &&
        nextLine.startsSection !== key &&
        nextLine.styles.has(key) &&
        nextLine.styles.get(key) === previousLine.styles.get(key)
    );
    if (splitsSection) continue;
    return { lineIndex, y };
  }
  return null;
}

/** True when a readonly pointer completion lands in the tag column, or on an inline label's band. */
export function isTagColumnPoint(index: SongGeometryIndex, point: Point) {
  const column = index.columns ? columnAtPoint(index.columns, point.x) : undefined;
  if (point.x < (column === undefined ? index.tagBoundary : index.columns![column].tagBoundary)) return true;
  return index.occurrences.some(
    (entry) =>
      (column === undefined || entry.column === column) && !!entry.labelBand && entry.labelBand.top <= point.y && point.y < entry.labelBand.bottom
  );
}

/**
 * One valid caret boundary resolved from row geometry — the transitional hit
 * adapter's payload. The editor wraps it in its existing per-character
 * `ChordProLineHitBox` shape, so the gesture pipeline above stays unchanged.
 */
export interface LineCaretHit {
  readonly occurrence: OccurrenceGeometry;
  readonly row: RowGeometry;
  /** UTF-16 offset of the chosen visual boundary within the occurrence text. */
  readonly column: number;
  /** Root-local x of the chosen caret stop. */
  readonly caretX: number;
  /** Legacy hit-cell shape: the chosen stop's cell, or the end-of-line space. */
  readonly cellLeft: number;
  readonly cellWidth: number;
}

/**
 * Resolves a caret placement for a root-local point.
 *
 * - the cell CONTAINING the point selects that glyph's leading boundary;
 * - beyond the last glyph the end-of-line space selects the trailing boundary;
 * - a blank row has exactly one stop, so its whole space selects offset 0;
 * - space above/below the wrapped rows and left of the first stop clamps to
 *   the nearest row/boundary instead of dead-zoning.
 * Every returned column is a valid UTF-16 visual boundary by construction.
 */
export function resolveLineCaretHit(index: SongGeometryIndex, point: Point): LineCaretHit | null {
  const occurrence = hitTestOccurrence(index, point);
  if (!occurrence?.rows || occurrence.rows.length === 0) return null;
  let row = occurrence.rows[occurrence.rows.length - 1];
  for (const candidate of occurrence.rows) {
    if (point.y < candidate.bottom) {
      row = candidate;
      break;
    }
  }
  const stops = row.caretStops;
  if (stops.length === 0) return null;
  let chosen = stops[0];
  let next: RowCaretStop | null = stops.length > 1 ? stops[1] : null;
  for (let i = stops.length - 1; i >= 0; --i) {
    if (row.left + stops[i].pos <= point.x) {
      chosen = stops[i];
      next = i + 1 < stops.length ? stops[i + 1] : null;
      break;
    }
  }
  const cellLeft = row.left + chosen.pos;
  const cellWidth = next ? row.left + next.pos - cellLeft : Math.max(1, index.width - cellLeft);
  return { occurrence, row, column: chosen.sourceOffset, caretX: cellLeft, cellLeft, cellWidth };
}

export interface ChordDropTarget {
  readonly line: ChordProLine;
  /** UTF-16 column the dragged chord anchors to. */
  readonly column: number;
  /** Root-local x of the chosen stop, where the drop marker points. */
  readonly markerX: number;
  readonly lyricsTop: number;
}

/**
 * Resolves the chord's destination against the lyric row under the ghost.
 * Keep the existing vertical threshold when moving between source lines.
 */
export function resolveChordDropTarget(index: SongGeometryIndex, currentLine: ChordProLine, ghost: Point): ChordDropTarget | null {
  const currentIndex = index.occurrences.findIndex(({ occurrence }) => (occurrence.origin ?? occurrence.source) === currentLine);
  if (currentIndex < 0) return null;
  const current = index.occurrences[currentIndex];
  const previous = index.occurrences[currentIndex - 1];
  const leftUpwards = previous && ghost.y < (previous.top + current.top) / 2;
  const leftDownwards = ghost.y >= current.bottom;
  const target = leftUpwards || leftDownwards ? (hitTestOccurrence(index, ghost) ?? current) : current;
  const line = target.occurrence.origin ?? target.occurrence.source;
  if (line.isInstrumental || line.isComment) return null;

  const lastRow = target.rows?.at(-1);
  const row = target.rows?.find((candidate) => ghost.y < candidate.bottom) ?? lastRow;
  const lastStop = row?.caretStops.at(-1);
  if (!row || !lastStop) return null;

  let minDiff = 2 * index.width;
  let column = -1;
  let markerX = 0;
  for (const stop of row.caretStops) {
    const x = row.left + stop.pos;
    const diff = Math.abs(x - ghost.x);
    if (diff < minDiff) {
      minDiff = diff;
      column = stop.sourceOffset;
      markerX = x;
    }
  }

  // Only the final visual row has the extra drop position past the end of the line.
  const end = Math.max(row.left + lastStop.pos + 1, index.width);
  if (row === lastRow && Math.abs(end - ghost.x) < minDiff) {
    column = lastStop.sourceOffset + 1;
    markerX = end;
  }
  return column >= 0 ? { line, column, markerX, lyricsTop: row.lyricsTop } : null;
}

export interface CaretGeometry {
  readonly x: number;
  readonly top: number;
  readonly height: number;
  readonly rowId: string;
}

/**
 * Root-local caret box for a (line, UTF-16 column) pair, or null when the line
 * has no displayed rows. The line resolves by object identity.
 * Wrapped rows share their boundary offset; the caret shows at the START of the
 * continuation row. A column that is not itself a valid visual boundary (the
 * legacy arrow keys step by UTF-16 code unit, so it can sit mid-surrogate)
 * clamps to the nearest boundary at or before it for display.
 */
export function resolveCaretGeometry(index: SongGeometryIndex, line: ChordProLine, column: number): CaretGeometry | null {
  const entry = index.occurrences.find((candidate) => candidate.occurrence.source === line || candidate.occurrence.origin === line);
  if (!entry?.rows || entry.rows.length === 0) return null;
  let row = entry.rows[0];
  for (const candidate of entry.rows) {
    const first = candidate.caretStops[0];
    if (first && first.sourceOffset <= column) row = candidate;
  }
  const stops = row.caretStops;
  if (stops.length === 0) return null;
  let chosen = stops[0];
  for (const stop of stops) if (stop.sourceOffset <= column) chosen = stop;
  return { x: row.left + chosen.pos, top: row.lyricsTop, height: row.lyricsHeight, rowId: row.id };
}

export interface SelectionSpan {
  readonly start: number;
  readonly end: number;
}

export interface EditingSelectionRange {
  readonly startLine: ChordProLine;
  readonly startColumn: number;
  readonly endLine: ChordProLine;
  readonly endColumn: number;
}

/**
 * Per-occurrence selected UTF-16 spans for a document-ordered selection. Lines
 * resolve by object identity, never by mutable index. Lyric and grid glyph
 * cells paint, so a fully selected middle line spans its text exactly — no
 * synthetic end-of-line cell is added.
 */
export function computeSelectionSpans(
  occurrences: readonly Pick<DisplayOccurrence, "id" | "source" | "origin" | "kind" | "text">[],
  selection: EditingSelectionRange
): Map<string, SelectionSpan> {
  const spans = new Map<string, SelectionSpan>();
  const matches = (occurrence: Pick<DisplayOccurrence, "source" | "origin">, line: ChordProLine) =>
    occurrence.source === line || occurrence.origin === line;
  let inside = false;
  for (const occurrence of occurrences) {
    const isStart = matches(occurrence, selection.startLine);
    const isEnd = matches(occurrence, selection.endLine);
    let span: SelectionSpan | null = null;
    if (isStart && isEnd) span = { start: selection.startColumn, end: selection.endColumn };
    else if (isStart) span = { start: selection.startColumn, end: occurrence.text.length };
    else if (isEnd) span = { start: 0, end: selection.endColumn };
    else if (inside) span = { start: 0, end: occurrence.text.length };
    if (isStart) inside = !isEnd;
    else if (isEnd) inside = false;
    if (span && span.end > span.start && (occurrence.kind === "lyrics" || occurrence.kind === "comment" || occurrence.kind === "grid"))
      spans.set(occurrence.id, span);
  }
  return spans;
}

export interface SelectionBand {
  readonly left: number;
  readonly width: number;
}

/**
 * Merged row-local horizontal bands over the lyric runs a selection span
 * intersects. Only glyph cells paint, and an LP-inserted gap between words
 * breaks the band.
 */
export function computeRowSelectionBands(
  runs: readonly { readonly x: number; readonly width: number; readonly sourceStart: number; readonly sourceEnd: number }[],
  span: SelectionSpan
): SelectionBand[] {
  const bands: { left: number; width: number }[] = [];
  for (const run of runs) {
    if (run.sourceEnd <= span.start || run.sourceStart >= span.end) continue;
    const last = bands[bands.length - 1];
    if (last && Math.abs(last.left + last.width - run.x) < 0.5) last.width = run.x + run.width - last.left;
    else bands.push({ left: run.x, width: run.width });
  }
  return bands;
}

/** One merged, root-local highlight band covering adjacent highlighted rows. */
export interface HighlightBand {
  readonly top: number;
  readonly bottom: number;
  readonly radius: number;
  /** The band's horizontal extent: the decoration's own, or its column's in a multi-column layout. */
  readonly left: number;
  readonly width: number;
}

export interface HighlightDecoration {
  /** Horizontal extent of a single-column song's bands (the first column's otherwise); every band carries its own. */
  readonly left: number;
  readonly width: number;
  readonly bands: readonly HighlightBand[];
  readonly opacity: number;
  /** Repeat-segment mode: the whole band is faded and the active segment solid. */
  readonly segment: { readonly index: number; readonly total: number } | null;
}

/**
 * The band of a partly highlighted paragraph (`DisplayOccurrence.mergedLines`):
 * the rows showing any of its highlighted lines, the label above it included
 * when its first line is lit. Null lights the whole occurrence as usual.
 */
export function mergedHighlightRange(
  entry: OccurrenceGeometry,
  layout: SongLayoutResult,
  highlight: DisplayHighlight | null
): { top: number; bottom: number } | null {
  const span = highlightedMergedSpan(entry.occurrence, highlight);
  const rows = span ? layout.occurrences.find((candidate) => candidate.id === entry.id)?.rows : undefined;
  if (!span || !rows || !entry.rows) return null;
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  rows.forEach((row, index) => {
    const geometry = entry.rows?.[index];
    if (!geometry || row.lyricRuns.length === 0) return;
    const start = Math.min(...row.lyricRuns.map((run) => run.sourceStart));
    const end = Math.max(...row.lyricRuns.map((run) => run.sourceEnd));
    if (start >= span.end || end <= span.start) return;
    // The label above the paragraph belongs to its first line.
    top = Math.min(top, index === 0 && span.start === 0 ? entry.top : geometry.top);
    bottom = Math.max(bottom, geometry.bottom);
  });
  return top < bottom ? { top, bottom } : null;
}

/**
 * Computes the highlight decoration geometry. Adjacent highlighted line ranges are merged,
 * the band spans from the tag column to the song's widest content edge, and a
 * repeated section renders a faded full band plus one solid active segment.
 */
export function computeHighlightDecoration(
  index: SongGeometryIndex,
  highlight: DisplayHighlight | null,
  groups: readonly number[] | undefined,
  highlightOpacity: number,
  rangeForOccurrence?: (entry: OccurrenceGeometry) => { top: number; bottom: number } | null
): HighlightDecoration | null {
  const opacity = Math.max(0, Math.min(1, highlightOpacity));
  if (!highlight || opacity <= 0) return null;

  const ranges = index.occurrences
    .filter((entry) => isHighlightedOccurrence(entry.occurrence, highlight, groups))
    .map((entry) => ({ ...(rangeForOccurrence?.(entry) ?? { top: entry.top, bottom: entry.bottom }), column: entry.column ?? 0 }));
  if (ranges.length === 0) return null;

  // Each column bands from its own tag column to its own widest content edge.
  const extentOf = (column: number) => {
    const geometry = index.columns?.[column];
    const left = geometry?.highlightLeft ?? index.highlightLeft;
    const right = Math.max(left + 1, Math.min(index.width, (geometry?.maxRight ?? index.songMaxRight) + index.highlightPadding));
    return { left, width: right - left };
  };
  const first = extentOf(0);
  if (first.width <= 0) return null;

  const merged: { top: number; bottom: number; column: number }[] = [];
  for (const range of ranges.sort((a, b) => a.column - b.column || a.top - b.top)) {
    const last = merged[merged.length - 1];
    if (!last || last.column !== range.column || range.top > last.bottom + 0.5) merged.push({ ...range });
    else last.bottom = Math.max(last.bottom, range.bottom);
  }

  const bands: HighlightBand[] = [];
  for (const band of merged) {
    const height = Math.max(0, band.bottom - band.top);
    const { left, width } = extentOf(band.column);
    if (height <= 0 || width <= 0) continue;
    bands.push({ top: band.top, bottom: band.bottom, radius: Math.max(2, Math.min(10, height * 0.35, width * 0.2)), left, width });
  }
  if (bands.length === 0) return null;

  const total = highlight.repeatTotal ?? 1;
  const activeIndex = highlight.repeatIndex ?? 1;
  const segmentMode = total > 1 && activeIndex > 0;
  return {
    left: first.left,
    width: first.width,
    bands,
    opacity,
    segment: segmentMode ? { index: activeIndex, total } : null,
  };
}
