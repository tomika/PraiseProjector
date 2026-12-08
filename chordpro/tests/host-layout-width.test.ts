import assert from "node:assert/strict";
import test from "node:test";
import { DomSongRenderer, setHostLayoutWidth } from "../render/dom-song-renderer";

/** The renderer's viewport bookkeeping only, on a host whose box width the test sets. */
function harness(boxWidth: number) {
  const host = { clientWidth: boxWidth, offsetWidth: boxWidth, parentElement: null };
  const invalidated: string[] = [];
  const renderer = Object.create(DomSongRenderer.prototype) as DomSongRenderer;
  Object.assign(renderer, {
    host,
    doc: { defaultView: null },
    disposed: false,
    lastViewportWidth: -1,
    input: { widthPolicy: "FIT_WIDTH", viewportAlignedTitle: true },
    invalidate: (category: string) => invalidated.push(category),
  });
  const width = () => (renderer as unknown as { lastViewportWidth: number }).lastViewportWidth;
  return { renderer, host, invalidated, width };
}

test("a pinned layout width replaces the host's box width until it is unpinned", () => {
  const { renderer, host, invalidated, width } = harness(300);
  renderer.viewportResized();
  assert.equal(width(), 300);

  setHostLayoutWidth(host as unknown as HTMLElement, 500);
  renderer.viewportResized();
  assert.equal(width(), 500);
  assert.deepEqual(invalidated, ["layout", "layout"]);

  // The host takes the song's own width after the commit: no new layout.
  host.clientWidth = host.offsetWidth = 800;
  renderer.viewportResized();
  assert.equal(width(), 500);
  assert.equal(invalidated.length, 2);

  setHostLayoutWidth(host as unknown as HTMLElement, null);
  renderer.viewportResized();
  assert.equal(width(), 800);
  assert.equal(invalidated.length, 3);
});
