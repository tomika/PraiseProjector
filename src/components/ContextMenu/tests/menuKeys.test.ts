import assert from "node:assert/strict";
import test from "node:test";
import { menuKeyTarget } from "../menuKeys";

const labels = ["Ádvent", "Hirdetések", "húsvét", "Új kategória…"];

test("the arrows go round in a menu, from nothing to its first or last item", () => {
  assert.equal(menuKeyTarget("ArrowDown", labels, -1), 0);
  assert.equal(menuKeyTarget("ArrowDown", labels, 3), 0);
  assert.equal(menuKeyTarget("ArrowUp", labels, -1), 3);
  assert.equal(menuKeyTarget("ArrowUp", labels, 0), 3);
  assert.equal(menuKeyTarget("End", labels, 0), 3);
  assert.equal(menuKeyTarget("Home", labels, 2), 0);
});

test("a letter finds the next item beginning with it, in either case", () => {
  assert.equal(menuKeyTarget("h", labels, -1), 1);
  assert.equal(menuKeyTarget("H", labels, 1), 2);
  assert.equal(menuKeyTarget("h", labels, 2), 1);
  assert.equal(menuKeyTarget("á", labels, 2), 0);
  assert.equal(menuKeyTarget("x", labels, 0), undefined);
});

test("other keys go nowhere", () => {
  for (const key of ["Enter", " ", "Shift", "F4"]) assert.equal(menuKeyTarget(key, labels, 0), undefined);
  assert.equal(menuKeyTarget("ArrowDown", [], -1), undefined);
});
