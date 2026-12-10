import assert from "node:assert/strict";
import test from "node:test";
import {
  META_FLOW_GAP,
  META_ITEM_GAP,
  META_LAYOUT_MODES,
  META_SINGLE_MIN_WIDTH,
  layoutMetaItems,
  type MetaBox,
  type MetaLayoutItem,
  type MetaLayoutMode,
  type MetaLayoutTitle,
} from "../layout/meta-layout";

/** One character = 10px; every value row 14px high, baseline at 10. */
function item(id: string, text: string, extra: Partial<MetaLayoutItem> = {}): MetaLayoutItem {
  return { id, width: text.length * 10, height: 14, baseline: 10, align: "left", side: "left", ...extra };
}

const TITLE: MetaLayoutTitle = { id: "title", width: 80, height: 38, baseline: 28, align: "center" };
const SUBTITLE = item("subtitle", "Alcím: Hosanna");
const COMPOSER = item("composer", "Zeneszerző: Ligertwood");
const COPYRIGHT = item("copyright", "Copyright: Hillsong");
const CAPO = item("capo", "Capo: 2", { side: "right" });
const MUSIC = item("music", "E  4/4  ♩=72", { side: "right", pinned: true, align: "right" });
const ITEMS = [SUBTITLE, COMPOSER, COPYRIGHT, CAPO, MUSIC];

function boxes(mode: MetaLayoutMode, available: number, items = ITEMS, title: MetaLayoutTitle | null = TITLE, musicBesideTitle = false) {
  const result = layoutMetaItems(title, items, available, { mode, musicBesideTitle });
  return { ...result, byId: new Map(result.boxes.map((box) => [box.id, box] as const)) };
}

/** The rows by their top, each as the ids left to right. */
function rows(result: { boxes: readonly MetaBox[] }) {
  const byTop = new Map<number, MetaBox[]>();
  for (const box of result.boxes) if (box.id !== "title") byTop.set(box.y, [...(byTop.get(box.y) ?? []), box]);
  return [...byTop.entries()].sort(([a], [b]) => a - b).map(([, row]) => row.sort((a, b) => a.x - b.x).map((box) => box.id));
}

test("stacked: one value per row, the pinned block beside the first one when it fits", () => {
  const result = boxes("stacked", 600);
  assert.deepEqual(rows(result), [["subtitle", "music"], ["composer"], ["copyright"], ["capo"]]);
  assert.equal(result.byId.get("music")!.x, 600 - MUSIC.width);
  assert.equal(result.height, 38 + 4 * 14);
});

test("stacked: the pinned block takes its own row instead of running into a long first value", () => {
  const result = boxes("stacked", 340, [item("composer", "Zeneszerző: Brooke Ligertwood"), MUSIC]);
  assert.deepEqual(rows(result), [["music"], ["composer"]]);
});

test("sides: who/what on the left, how to play it on the right", () => {
  const result = boxes("sides", 600);
  assert.deepEqual(rows(result), [["subtitle", "music"], ["composer", "capo"], ["copyright"]]);
  assert.equal(result.byId.get("capo")!.x, 600 - CAPO.width);
});

test("sides: the columns are balanced when one side has nothing of its own", () => {
  // The key block beside the title and no capo: nothing prefers the right side.
  const result = boxes(
    "sides",
    600,
    ITEMS.filter((item) => item !== CAPO),
    TITLE,
    true
  );
  assert.deepEqual(rows(result).slice(1), [["subtitle", "copyright"], ["composer"]]);
  const copyright = result.byId.get("copyright")!;
  assert.equal(copyright.x + copyright.width, 600, "the right column is right-aligned");
  const values = [item("a", "aaaa", { side: "right" }), item("b", "bbbb", { side: "right" }), item("c", "cccc", { side: "right" })];
  assert.deepEqual(rows(boxes("sides", 600, values, null)), [["c", "a"], ["b"]]);
});

test("sides: a right value that does not fit moves down a row", () => {
  const result = boxes("sides", 260, [COMPOSER, CAPO]);
  assert.deepEqual(rows(result), [["composer"], ["capo"]]);
});

test("grid: as many columns as fit, the pinned block in the first row's last cell", () => {
  const result = boxes("grid", 600);
  assert.deepEqual(rows(result), [
    ["subtitle", "composer", "music"],
    ["copyright", "capo"],
  ]);
  const music = result.byId.get("music")!;
  assert.equal(music.x + music.width, 600, "the last column ends at the right edge");
  assert.equal(result.byId.get("subtitle")!.x, 0);
  assert.equal(result.byId.get("copyright")!.x, 0);
  assert.equal(result.byId.get("composer")!.x, result.byId.get("capo")!.x, "a column shares its left edge");
});

test("grid: prefers the fewest columns giving the same number of rows", () => {
  const values = ["a", "b", "c", "d", "e"].map((id) => item(id, "xxxx"));
  // Four columns fit (2 rows) but three give 2 rows as well, with more room.
  const result = boxes("grid", 4 * 40 + 3 * META_ITEM_GAP, values, null);
  assert.deepEqual(rows(result), [
    ["a", "b", "c"],
    ["d", "e"],
  ]);
});

test("grid: falls back to the stacked list when not even two columns fit", () => {
  const result = boxes("grid", 300);
  assert.deepEqual(rows(result), [["subtitle", "music"], ["composer"], ["copyright"], ["capo"]]);
});

test("flow: left to right with separators, wrapping, the pinned block on the first row's right", () => {
  const result = boxes("flow", 600);
  assert.deepEqual(rows(result), [
    ["subtitle", "composer", "music"],
    ["copyright", "capo"],
  ]);
  assert.equal(result.byId.get("composer")!.x, SUBTITLE.width + META_FLOW_GAP);
  assert.deepEqual(
    result.separators.map((separator) => separator.before),
    ["composer", "capo"]
  );
  assert.equal(result.separators[0].x, SUBTITLE.width + META_FLOW_GAP / 2);
});

test("flow: on a narrow box the pinned block keeps the first row when the first value does not fit beside it", () => {
  const result = boxes("flow", 200, [COMPOSER, COPYRIGHT, MUSIC]);
  assert.deepEqual(rows(result), [["music"], ["composer"], ["copyright"]]);
});

test("justify: every row with several values spans the whole width", () => {
  const result = boxes("justify", 600);
  assert.deepEqual(rows(result), [
    ["subtitle", "composer", "music"],
    ["copyright", "capo"],
  ]);
  const capo = result.byId.get("capo")!;
  assert.equal(capo.x + capo.width, 600);
  assert.equal(result.separators.length, 0);
});

test("single: one row with separators, the pinned block on its right", () => {
  const values = [SUBTITLE, COMPOSER, MUSIC];
  const result = boxes("single", 600, values);
  assert.deepEqual(rows(result), [["subtitle", "composer", "music"]]);
  assert.equal(result.height, 38 + 14);
  assert.equal(result.separators.length, 1);
  assert.equal(result.byId.get("composer")!.x, SUBTITLE.width + META_FLOW_GAP);
});

test("single: the least important values that do not fit are left out, the order stays", () => {
  const values = [
    item("subtitle", "Hosanna", { priority: 3 }),
    item("composer", "Ligertwood", { priority: 0 }),
    item("lyricist", "Fielding", { priority: 1 }),
    item("copyright", "© Hillsong", { priority: 4 }),
    MUSIC,
  ];
  // 70 + 100 + 80 + 3 gaps fit beside the block, the copyright does not.
  const width = 70 + 100 + 80 + 2 * META_FLOW_GAP + META_ITEM_GAP + MUSIC.width;
  assert.deepEqual(rows(boxes("single", width, values, null)), [["subtitle", "composer", "lyricist", "music"]]);
  assert.deepEqual(rows(boxes("single", width - 1, values, null)), [["composer", "lyricist", "music"]]);
  assert.deepEqual(rows(boxes("single", 100 + META_ITEM_GAP + MUSIC.width, values, null)), [["composer", "music"]]);
});

test("single: when nothing fits beside the block, the most important value is clipped to the room left", () => {
  const values = [item("subtitle", "Hosanna", { priority: 3 }), item("composer", "Brooke Ligertwood", { priority: 0 }), MUSIC];
  const room = 60;
  const result = boxes("single", room + META_ITEM_GAP + MUSIC.width, values, null);
  assert.deepEqual(rows(result), [["composer", "music"]]);
  assert.equal(result.byId.get("composer")!.width, room);
  const tooNarrow = boxes("single", META_SINGLE_MIN_WIDTH - 1 + META_ITEM_GAP + MUSIC.width, values, null);
  assert.deepEqual(rows(tooNarrow), [["music"]]);
});

test("the pinned block goes beside a centred title when it fits there", () => {
  const result = boxes("flow", 600, ITEMS, TITLE, true);
  const music = result.byId.get("music")!;
  assert.ok(music.y + music.height <= TITLE.height, "inside the title's row");
  assert.equal(music.y, TITLE.baseline - MUSIC.baseline, "baselines aligned");
  assert.deepEqual(rows(result)[1], ["subtitle", "composer", "copyright"]);
});

test("the pinned block stays under a title it would run into", () => {
  const wide = { ...TITLE, width: 560 };
  const result = boxes("flow", 600, ITEMS, wide, true);
  assert.ok(result.byId.get("music")!.y >= wide.height);
});

test("rows align their values' baselines", () => {
  const big = item("key", "G", { height: 18, baseline: 14 });
  const result = boxes("flow", 600, [big, SUBTITLE], null);
  assert.equal(result.byId.get("key")!.y, 0);
  assert.equal(result.byId.get("subtitle")!.y, 4);
  assert.equal(result.height, 18);
});

test("a value wider than the box gets its own row, clipped to the box", () => {
  for (const mode of META_LAYOUT_MODES) {
    const result = boxes(mode, 100, [item("long", "x".repeat(30)), item("short", "ab")], null);
    const long = result.byId.get("long")!;
    assert.equal(long.x, 0, mode);
    assert.equal(long.width, 100, mode);
  }
});

test("no two values ever overlap and every box stays inside the width", () => {
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let round = 0; round < 400; round += 1) {
    const count = 1 + Math.floor(random() * 7);
    const values: MetaLayoutItem[] = [];
    for (let index = 0; index < count; index += 1) {
      const height = random() < 0.3 ? 18 : 14;
      values.push({
        id: `v${index}`,
        width: 10 + Math.floor(random() * 300),
        height,
        baseline: height - 4,
        align: (["left", "center", "right"] as const)[Math.floor(random() * 3)],
        side: random() < 0.5 ? "left" : "right",
        ...(index === 0 && random() < 0.6 ? { pinned: true } : {}),
      });
    }
    const available = 120 + Math.floor(random() * 500);
    const title = random() < 0.5 ? { ...TITLE, width: 40 + Math.floor(random() * 400) } : null;
    for (const mode of META_LAYOUT_MODES) {
      const result = layoutMetaItems(title, values, available, { mode, musicBesideTitle: random() < 0.5 });
      const placed = result.boxes.filter((box) => box.id !== "title");
      if (mode === "single") {
        assert.ok(placed.length <= values.length, "single: no value placed twice");
        const row = placed.filter((box) => !title || box.y >= title.height - 1e-9);
        if (row.length) assert.ok(Math.max(...row.map((box) => box.y)) < Math.min(...row.map((box) => box.y + box.height)), "single: one row");
        if (values.some((value) => value.pinned))
          assert.ok(
            placed.some((box) => box.id === "v0"),
            "single: the pinned block stays"
          );
      } else assert.equal(placed.length, values.length, `${mode}: every value placed`);
      for (const box of placed) {
        assert.ok(box.x >= -1e-9 && box.x + box.width <= available + 1e-6, `${mode}: ${box.id} inside`);
        assert.ok(box.y + box.height <= result.height + 1e-9, `${mode}: ${box.id} within the block`);
      }
      for (const box of placed) {
        assert.ok(box.slotX <= box.x + 1e-6 && box.x + box.width <= box.slotX + box.slotWidth + 1e-6, `${mode}: ${box.id} slot holds its text`);
        assert.ok(box.slotX >= -1e-9 && box.slotX + box.slotWidth <= available + 1e-6, `${mode}: ${box.id} slot inside`);
      }
      for (let i = 0; i < placed.length; i += 1)
        for (let j = i + 1; j < placed.length; j += 1) {
          const a = placed[i];
          const b = placed[j];
          const apart =
            a.slotX + a.slotWidth <= b.slotX + 1e-6 ||
            b.slotX + b.slotWidth <= a.slotX + 1e-6 ||
            a.y + a.height <= b.y + 1e-6 ||
            b.y + b.height <= a.y + 1e-6;
          assert.ok(apart, `${mode}: the slots of ${a.id} and ${b.id} overlap`);
        }
      const all = title ? result.boxes : placed;
      for (let i = 0; i < all.length; i += 1)
        for (let j = i + 1; j < all.length; j += 1) {
          const a = all[i];
          const b = all[j];
          const apart = a.x + a.width <= b.x + 1e-6 || b.x + b.width <= a.x + 1e-6 || a.y + a.height <= b.y + 1e-6 || b.y + b.height <= a.y + 1e-6;
          assert.ok(apart, `${mode}: ${a.id} and ${b.id} overlap`);
        }
    }
  }
});
