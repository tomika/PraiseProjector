import { test } from "node:test";
import assert from "node:assert/strict";
import { diffProfileDocs, diffProfileValue, humanizeProfileKey } from "../profileDocDiff";

test("the comparison lists every value and marks the changed ones", () => {
  const rows = diffProfileDocs(
    { name: "Anna", color: "#111111", settings: { theme: "dark", futureKey: 1 }, extras: { "client-view": { a: 1, b: 2 } } },
    { name: "Anna", color: "#222222", settings: { theme: "dark", language: "hu" }, extras: { "client-view": { a: 1, b: 3 }, other: 5 } }
  );
  const byKey = new Map(rows.map((row) => [row.key, row]));
  assert.equal(byKey.get("name")?.changed, false);
  assert.equal(byKey.get("color")?.changed, true);
  assert.equal(byKey.get("theme")?.changed, false);
  assert.equal(byKey.get("language")?.changed, true);
  assert.equal(byKey.get("futureKey")?.right, undefined);
  assert.equal(byKey.get("client-view.a")?.changed, false);
  assert.equal(byKey.get("client-view.b")?.changed, true);
  assert.equal(byKey.get("other")?.left, undefined);
  // Known keys come in the Profiles page's order, unknown ones last.
  const settings = rows.filter((row) => row.kind === "setting").map((row) => row.key);
  assert.deepEqual(settings, ["theme", "language", "futureKey"]);
});

test("a missing side has every value absent", () => {
  const rows = diffProfileDocs(undefined, { name: "Béla", color: "#333333", settings: { theme: "light" }, extras: {} });
  assert.ok(rows.every((row) => row.changed));
});

test("a complex value is compared leaf by leaf", () => {
  const leaves = diffProfileValue(
    {
      plainView: { fontSize: 12, columns: { mode: "auto" } },
      styles: ["a", "b"],
      rows: [
        { id: "x", key: 1 },
        { id: "y", key: 2 },
      ],
    },
    {
      plainView: { fontSize: 14, columns: { mode: "auto" } },
      styles: ["a"],
      rows: [
        { id: "y", key: 2 },
        { id: "z", key: 3 },
      ],
    }
  );
  const byPath = new Map(leaves.map((leaf) => [leaf.path.join("/"), leaf]));
  assert.equal(byPath.get("plainView/fontSize")?.changed, true);
  assert.equal(byPath.get("plainView/columns/mode")?.changed, false);
  // An array of plain values is one leaf.
  assert.deepEqual(byPath.get("styles")?.right, ["a"]);
  // Array items meet by their id, whatever their position.
  assert.equal(byPath.get("rows/y/key")?.changed, false);
  assert.equal(byPath.get("rows/x/key")?.right, undefined);
  assert.equal(byPath.get("rows/z/key")?.left, undefined);
  // Keys read as words, item names stay as they are.
  assert.deepEqual(byPath.get("plainView/fontSize")?.labels, ["Plain view", "Font size"]);
  assert.deepEqual(byPath.get("rows/y/key")?.labels, ["Rows", "y", "Key"]);
});

test("a missing complex value has every leaf absent; a shape change is one leaf", () => {
  const leaves = diffProfileValue(undefined, { a: 1, b: { c: true } });
  assert.deepEqual(
    leaves.map((leaf) => [leaf.path.join("/"), leaf.left, leaf.right]),
    [
      ["a", undefined, 1],
      ["b/c", undefined, true],
    ]
  );
  const swapped = diffProfileValue({ a: [{ x: 1 }] }, { a: { x: 1 } });
  assert.equal(swapped.length, 1);
  assert.equal(swapped[0].changed, true);
});

test("keys read as words", () => {
  assert.equal(humanizeProfileKey("plainView"), "Plain view");
  assert.equal(humanizeProfileKey("showABCScores"), "Show abc scores");
  assert.equal(humanizeProfileKey("wrap_mode"), "Wrap mode");
});

test("the naming can keep an object whole and name array items", () => {
  const leaves = diffProfileValue(
    { rows: [{ id: "r1", command: { action: "next" } }] },
    { rows: [{ id: "r1", command: { action: "previous" } }] },
    {
      isAtomic: (value) => typeof value === "object" && value !== null && "command" in value,
      itemLabel: (item) => `row ${(item as { id: string }).id}`,
    }
  );
  assert.equal(leaves.length, 1);
  assert.deepEqual(leaves[0].labels, ["Rows", "row r1"]);
  assert.equal(leaves[0].changed, true);
});
