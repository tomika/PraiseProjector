import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogText, parseBibleCatalog } from "../bibleCatalog";

const entry = { id: "a", file: "a.zip", size: 10, sha256: "0".repeat(64), title: { en: "A", hu: "Á" } };

test("the usable entries of a catalog are read, anything else is left out", () => {
  const good = { ...entry, about: { en: " About " }, notice: { hu: "Figyelem" } };
  const bibles = [
    { ...good, later: 1 },
    { ...entry, title: { en: "Again" } },
    { ...entry, id: "b", file: "../b.zip" },
    { ...entry, id: "c", file: "https://example.com/c.zip" },
    { ...entry, id: "d", sha256: "x" },
    { ...entry, id: "e", size: "10" },
    { ...entry, id: "f", title: "F" },
    null,
    { ...entry, id: "g", about: {}, notice: 1 },
  ];
  assert.deepEqual(parseBibleCatalog({ bibles }), [
    { ...entry, about: { en: "About" }, notice: { hu: "Figyelem" } },
    { ...entry, id: "g" },
  ]);
  for (const none of [null, [], "x", {}, { bibles: {} }]) assert.equal(parseBibleCatalog(none), null);
});

test("a text falls back to English, then to any language", () => {
  assert.equal(catalogText(entry.title, "hu"), "Á");
  assert.equal(catalogText(entry.title, "de"), "A");
  assert.equal(catalogText({ hu: "Á" }, "en"), "Á");
});
