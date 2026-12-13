import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLeaderGroupTree, filterLeaderTreeItems, sharesOneGroupPath, visibleLeaderTreeRows } from "../leaderGroupTree.ts";

const root = { id: "g-root", name: "Magyar gyülekezetek" };
const szov = { id: "g-szov", name: "Szövétnek" };
const youth = { id: "g-youth", name: "Ifjúság" };
const eger = { id: "g-eger", name: "Egerszegi" };

test("groups come by name, each with its own leaders first and then its subgroups", () => {
  const rows = buildLeaderGroupTree([
    { id: "l1", name: "Sas", groupPath: [root, szov] },
    { id: "l2", name: "Dés", groupPath: [root, szov] },
    { id: "l3", name: "Kata", groupPath: [root, szov, youth] },
    { id: "l4", name: "Lantos", groupPath: [root, eger] },
  ]);
  assert.deepEqual(
    rows.map(({ name, depth }) => [name, depth]),
    [
      ["Magyar gyülekezetek", 0],
      ["Egerszegi", 1],
      ["Lantos", 2],
      ["Szövétnek", 1],
      ["Dés", 2],
      ["Sas", 2],
      ["Ifjúság", 2],
      ["Kata", 3],
    ]
  );
});

test("collapsing a group hides nested descendants and leaves its siblings available", () => {
  const rows = buildLeaderGroupTree([
    { id: "l1", name: "Dés", groupPath: [root, szov] },
    { id: "l2", name: "Kata", groupPath: [root, szov, youth] },
    { id: "l3", name: "Lantos", groupPath: [root, eger] },
    { id: "l4", name: "Zoltán" },
  ]);
  const visible = (collapsed: string) => visibleLeaderTreeRows(rows, (row) => row.name !== collapsed).map((row) => row.name);
  assert.deepEqual(visible(root.name), [root.name, "Zoltán"]);
  assert.deepEqual(visible(szov.name), [root.name, eger.name, "Lantos", szov.name, "Zoltán"]);
  assert.deepEqual(visible(youth.name), [root.name, eger.name, "Lantos", szov.name, "Dés", youth.name, "Zoltán"]);
});

test("search matches leader and ancestor names without accents and keeps the original path", () => {
  const items = [
    { id: "l1", name: "Dés", groupPath: [root, szov] },
    { id: "l2", name: "Kata", groupPath: [root, szov, youth] },
    { id: "l3", name: "Lantos", groupPath: [root, eger] },
  ];
  assert.deepEqual(filterLeaderTreeItems(items, " SZOVETNEK "), items.slice(0, 2));
  assert.deepEqual(filterLeaderTreeItems(items, "ifjusag KATA"), [items[1]]);
  assert.deepEqual(filterLeaderTreeItems(items, "des"), [items[0]]);
  assert.deepEqual(filterLeaderTreeItems(items, "eger kata"), []);
  assert.equal(filterLeaderTreeItems(items, " "), items);
});

test("leaders without a group path come last at the top level", () => {
  const rows = buildLeaderGroupTree([
    { id: "l1", name: "Zoltán" },
    { id: "l2", name: "Anna", groupPath: [eger] },
    { id: "l3", name: "Béla", groupPath: [] },
  ]);
  assert.deepEqual(
    rows.map((row) => [row.kind, row.name, row.depth]),
    [
      ["group", "Egerszegi", 0],
      ["leader", "Anna", 1],
      ["leader", "Béla", 0],
      ["leader", "Zoltán", 0],
    ]
  );
});

test("groups are told apart by id, not by name, and keys are unique", () => {
  const rows = buildLeaderGroupTree([
    { id: "l1", name: "A", groupPath: [{ id: "x", name: "Same" }] },
    { id: "l2", name: "B", groupPath: [{ id: "y", name: "Same" }] },
  ]);
  const groups = rows.filter((row) => row.kind === "group");
  assert.equal(groups.length, 2);
  assert.equal(new Set(groups.map((row) => (row.kind === "group" ? row.key : ""))).size, 2);
});

test("no leaders, no rows", () => {
  assert.deepEqual(buildLeaderGroupTree([]), []);
});

test("leaders share one group path only when every path is the same", () => {
  assert.equal(
    sharesOneGroupPath([
      { id: "l1", name: "Sas", groupPath: [root, szov] },
      { id: "l2", name: "Dés", groupPath: [root, szov] },
    ]),
    true
  );
  assert.equal(
    sharesOneGroupPath([
      { id: "l1", name: "Sas", groupPath: [root, szov] },
      { id: "l3", name: "Kata", groupPath: [root, szov, youth] },
    ]),
    false
  );
  assert.equal(
    sharesOneGroupPath([
      { id: "l1", name: "Sas" },
      { id: "l2", name: "Dés", groupPath: [] },
    ]),
    true
  );
  assert.equal(
    sharesOneGroupPath([
      { id: "l1", name: "Sas" },
      { id: "l4", name: "Lantos", groupPath: [eger] },
    ]),
    false
  );
  assert.equal(sharesOneGroupPath([]), true);
});
