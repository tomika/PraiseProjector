import { test } from "node:test";
import assert from "node:assert/strict";
import { diffProfileDocs } from "../profileDocDiff";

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
