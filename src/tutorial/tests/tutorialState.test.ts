/** Cursor navigation through primary steps, their details and a detail's own details. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  firstDetailCursor,
  nextTutorialCursor,
  previousTutorialCursor,
  resolveTutorialCursor,
  siblingTutorialSteps,
  type ResolvedTutorialStep,
} from "../tutorialState";
import type { TutorialCursor, TutorialDefinition, TutorialStep } from "../tutorialTypes";

const step = (id: string, details?: TutorialStep[]): TutorialStep => ({
  id,
  target: `#${id}`,
  text: { hu: { title: id, body: id }, en: { title: id, body: id } },
  ...(details ? { details } : {}),
});

const definition: TutorialDefinition = {
  view: "client",
  version: 1,
  steps: [step("a", [step("a1"), step("a2", [step("a2x"), step("a2y")]), step("a3")]), step("b")],
};

function resolve(cursor: TutorialCursor): ResolvedTutorialStep {
  const resolved = resolveTutorialCursor(definition, cursor);
  assert.ok(resolved, `cursor ${JSON.stringify(cursor)} resolves`);
  return resolved;
}

test("a detail's own details open from its Details button and resolve under it", () => {
  const detail = resolve({ primaryId: "a", detailId: "a2" });
  const first = firstDetailCursor(detail);
  assert.deepEqual(first, { primaryId: "a", parentDetailId: "a2", detailId: "a2x" });
  const subDetail = resolve(first!);
  assert.equal(subDetail.step.id, "a2x");
  assert.equal(subDetail.parentDetail?.id, "a2");
  assert.deepEqual(
    siblingTutorialSteps(definition, subDetail).map((sibling) => sibling.id),
    ["a2x", "a2y"]
  );
  // Only two levels below a primary: a sub-detail has no Details button.
  assert.equal(firstDetailCursor(subDetail), null);
  assert.equal(firstDetailCursor(resolve({ primaryId: "a", detailId: "a1" })), null);
});

test("Next walks the sub-details and then continues with the detail after their parent", () => {
  const last = resolve({ primaryId: "a", parentDetailId: "a2", detailId: "a2y" });
  assert.deepEqual(nextTutorialCursor(definition, resolve({ primaryId: "a", parentDetailId: "a2", detailId: "a2x" })), {
    primaryId: "a",
    parentDetailId: "a2",
    detailId: "a2y",
  });
  assert.deepEqual(nextTutorialCursor(definition, last), { primaryId: "a", detailId: "a3" });
});

test("Back from the first sub-detail returns to its parent detail", () => {
  assert.deepEqual(previousTutorialCursor(definition, resolve({ primaryId: "a", parentDetailId: "a2", detailId: "a2x" })), {
    primaryId: "a",
    detailId: "a2",
  });
});

test("a plain detail's Next skips its own details", () => {
  assert.deepEqual(nextTutorialCursor(definition, resolve({ primaryId: "a", detailId: "a2" })), { primaryId: "a", detailId: "a3" });
});

test("a cursor naming an unknown parent detail does not resolve", () => {
  assert.equal(resolveTutorialCursor(definition, { primaryId: "a", parentDetailId: "a1", detailId: "a2x" }), null);
});
