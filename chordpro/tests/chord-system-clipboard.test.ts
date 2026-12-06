import assert from "node:assert/strict";
import { test } from "node:test";
import { readBestText, writeItems } from "../clipboard";

test("the rich ChordPro clipboard preserves the source chord system", async (context) => {
  class TestClipboardItem {
    constructor(private readonly entries: Record<string, Blob>) {}

    get types() {
      return Object.keys(this.entries);
    }

    async getType(type: string) {
      return this.entries[type];
    }
  }
  let items: TestClipboardItem[] = [];
  context.mock.getter(
    globalThis,
    "navigator",
    () =>
      ({
        clipboard: {
          read: async () => items,
          write: async (written: TestClipboardItem[]) => {
            items = written;
          },
        },
      }) as unknown as Navigator
  );
  const original = Object.getOwnPropertyDescriptor(globalThis, "ClipboardItem");
  Object.defineProperty(globalThis, "ClipboardItem", { configurable: true, value: TestClipboardItem });
  context.after(() => {
    if (original) Object.defineProperty(globalThis, "ClipboardItem", original);
    else Reflect.deleteProperty(globalThis, "ClipboardItem");
  });

  // The ChordPro payload is stored in G, which earlier versions assume; the plain text keeps the editor's notation.
  await writeItems("B Amen", "[B]Amen", "S");
  assert.deepEqual(await readBestText(), { text: "[H]Amen", isChordPro: true, system: "G" });
  assert.equal(await (await items[0].getType("text/plain")).text(), "B Amen");
  // A payload that cannot be stored in G keeps its own notation and says so.
  await writeItems("H Amen", "[H]Amen", "S");
  assert.deepEqual(await readBestText(), { text: "[H]Amen", isChordPro: true, system: "S" });
  // Earlier versions wrote no system marker, and their payload is G.
  items = [new TestClipboardItem({ "web text/chordpro": new Blob(["[B]Old copy"]) })];
  assert.deepEqual(await readBestText(), { text: "[B]Old copy", isChordPro: true, system: "G" });
  items = [new TestClipboardItem({ "text/chordpro": new Blob(["[B]Older copy"]) })];
  assert.deepEqual(await readBestText(), { text: "[B]Older copy", isChordPro: true, system: "G" });
});
