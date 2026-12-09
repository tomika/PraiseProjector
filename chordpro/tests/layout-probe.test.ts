import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { ChordProEditor } from "../chordpro_editor";
import { defaultDisplayProperties, defaultStyles } from "../chordpro_styles";
import { layoutSong } from "../layout/song-layout";
import { buildDisplayPlan, DisplayIdentityRegistry, projectDisplaySequence } from "../render/display-plan";
import { DomSongRenderer, type DomSongRendererInput, type LayoutProbe } from "../render/dom-song-renderer";
import type { MeasurementRequest } from "../render/text-measurer";

const SONG = `{start_of_verse: Verse 1}
[C]First line of the song
[G]and a second, longer line here
{end_of_verse}
{start_of_chorus: Chorus}
[F]Hi there
[C]chorus two
{end_of_chorus}`;

const size = (text: string) => ({ width: text.length * 10, height: 10 });

/**
 * A renderer with a fixed-width measurer and no DOM at all: no root, no layout
 * snapshots, no frame scheduling. A probe that touched any of them would throw.
 */
function harness(overrides: Partial<DomSongRendererInput> = {}, hostWidth = 400) {
  const system = getChordSystem("G");
  const document = new ChordProDocument(system, SONG);
  const display = defaultDisplayProperties();
  const input = {
    document,
    system,
    display,
    directives: defaultStyles(display.lyricsFont),
    chordFormat: 0,
    showTitle: false,
    showMeta: false,
    showTags: true,
    abbreviateTags: false,
    readOnly: true,
    differential: false,
    instructionsMode: "",
    widthPolicy: "FIT_PAGE",
    sequence: projectDisplaySequence({ document, readOnly: true, instructionsMode: "" }),
    overlayRevMoveCost: 1,
    overlayFwdMoveCost: 1,
    documentRevision: 0,
    displayRevision: 0,
    styleRevision: 0,
    ...overrides,
  } as unknown as DomSongRendererInput;
  const measurer = {
    fontsPending: false,
    styleRevision: 0,
    setStyleRevision() {},
    measure: (requests: readonly MeasurementRequest[]) => requests.map((request) => ({ id: request.id, size: size(request.text) })),
    measureTags: (requests: readonly { id: string; text: string }[]) => requests.map((request) => ({ id: request.id, size: size(request.text) })),
  };
  const identities = new DisplayIdentityRegistry();
  identities.startEpoch(document);
  const renderer = Object.create(DomSongRenderer.prototype) as DomSongRenderer;
  Object.assign(renderer, {
    host: { clientWidth: hostWidth, offsetWidth: hostWidth, parentElement: null },
    doc: { defaultView: null },
    disposed: false,
    input,
    measurer,
    identities,
    collapsedInstructionStarts: new Set<string>(),
  });
  return { renderer, input, measurer };
}

/** The same song laid out directly, as the commit would size it without diagrams or a chord strip. */
function expectedSize(input: DomSongRendererInput, columns?: number) {
  const plan = buildDisplayPlan({ ...input, identities: new DisplayIdentityRegistry(), sequence: input.sequence ?? undefined });
  const visible = plan.occurrences.filter((occurrence) => occurrence.tag?.visible);
  const layout = layoutSong(
    plan,
    { styleRevision: 0, measure: (requests) => requests.map((request) => ({ id: request.id, size: size(request.text) })) },
    {
      tagWidths: new Map(visible.map((occurrence) => [occurrence.id, size(occurrence.tag!.text).width])),
      overlayRevMoveCost: 1,
      overlayFwdMoveCost: 1,
      widthPolicy: input.widthPolicy,
      contentWidth: 400,
      ...(columns ? { columns } : {}),
    }
  );
  return { width: layout.width, height: layout.height };
}

test("a probe reports the size the commit would settle at, without any song DOM", () => {
  const { renderer, input } = harness();
  const probe = renderer.probeLayout();
  assert.deepEqual(probe, expectedSize(input));
});

test("a probe follows the column count of the current input", () => {
  const { renderer, input } = harness({ columns: { count: 2, breakAt: "section" } });
  const two = renderer.probeLayout() as Exclude<LayoutProbe, null | "pending">;
  const one = expectedSize({ ...input, columns: null });
  assert.deepEqual(two, expectedSize(input, 2));
  assert.ok(two.width > one.width && two.height < one.height);
});

test("a wrap width that leaves no line width probes as no geometry", () => {
  const { renderer } = harness({ widthPolicy: "FIT_WIDTH" }, 5);
  assert.equal(renderer.probeLayout(), null);
});

test("the commit reuses the probed layout unless something was invalidated since", () => {
  const { renderer } = harness();
  type Internals = {
    computeLayout(...args: unknown[]): { layout: unknown };
    renderFrame(): void;
    invalidationGeneration: number;
  };
  const internals = renderer as unknown as Internals;
  const computeLayout = internals.computeLayout;
  const computed: unknown[] = [];
  const committed: unknown[] = [];
  let commitKey = 0;
  Object.assign(renderer, {
    computeLayout(this: Internals, ...args: unknown[]) {
      const result = computeLayout.apply(this, args);
      computed.push(result.layout);
      return result;
    },
    renderAbcBlocks: () => false,
    createCommitKey: () => String(++commitKey),
    commit: (_plan: unknown, layout: unknown) => committed.push(layout),
    invalidationGeneration: 1,
  });

  renderer.probeLayout();
  internals.renderFrame();
  assert.equal(computed.length, 1);
  assert.equal(committed[0], computed[0]);

  // Anything invalidated after the probe (an update, fonts, a collapse) is laid out again.
  renderer.probeLayout();
  internals.invalidationGeneration += 1;
  internals.renderFrame();
  assert.equal(computed.length, 3);
  assert.equal(committed[1], computed[2]);
});

test("the editor passes a probe without geometry through, so the fit rejects that trial at once", () => {
  const editor = Object.create(ChordProEditor.prototype) as ChordProEditor;
  Object.assign(editor, { update() {}, domRenderer: { probeLayout: () => null } });
  assert.equal(editor.probeLayout(), null);
  Object.assign(editor, { domRenderer: null });
  assert.equal(editor.probeLayout(), "pending");
});

test("loading fonts and the editing chord strip leave the size to the commit", () => {
  const loading = harness();
  loading.measurer.fontsPending = true;
  assert.equal(loading.renderer.probeLayout(), "pending");

  const editing = harness({ readOnly: false, chordStrip: { chords: ["C"] } as unknown as DomSongRendererInput["chordStrip"] });
  assert.equal(editing.renderer.probeLayout(), "pending");
});
