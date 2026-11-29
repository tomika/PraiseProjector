import assert from "node:assert/strict";
import { test } from "node:test";
import {
  effectiveCapo,
  initialTransitionCapoState,
  nextTransitionCapoState,
  skipsTransition,
  transitionCapoFrets,
  transitionCapoLabel,
  transitionCapoStates,
} from "../transitionCapo";

test("the effective capo is zero when capo handling is off or the capo is negative", () => {
  assert.equal(effectiveCapo(3, true), 3);
  assert.equal(effectiveCapo(3, false), 0);
  assert.equal(effectiveCapo(-1, true), 0);
  assert.equal(effectiveCapo(undefined, true), 0);
});

test("the button cycles the states the two songs' capos offer", () => {
  assert.deepEqual(transitionCapoStates({ previous: 0, next: 0 }), ["none"]);
  assert.deepEqual(transitionCapoStates({ previous: 2, next: 0 }), ["none", "previous"]);
  assert.deepEqual(transitionCapoStates({ previous: 0, next: 3 }), ["none", "next"]);
  assert.deepEqual(transitionCapoStates({ previous: 2, next: 3 }), ["none", "previous", "next"]);
  assert.deepEqual(transitionCapoStates({ previous: 2, next: 2 }), ["none", "previous"]);

  const capos = { previous: 2, next: 3 };
  assert.equal(nextTransitionCapoState("none", capos), "previous");
  assert.equal(nextTransitionCapoState("previous", capos), "next");
  assert.equal(nextTransitionCapoState("next", capos), "none");
  assert.equal(nextTransitionCapoState("none", { previous: 0, next: 3 }), "next");
});

test("labels and frets follow the state, a shared capo being a plain C", () => {
  const capos = { previous: 2, next: 3 };
  assert.deepEqual(
    (["none", "previous", "next"] as const).map((state) => [transitionCapoLabel(state, capos), transitionCapoFrets(state, capos)]),
    [
      ["none", 0],
      ["previous", 2],
      ["next", 3],
    ]
  );
  assert.equal(transitionCapoLabel("previous", { previous: 2, next: 2 }), "same");
  assert.equal(transitionCapoLabel("next", { previous: 2, next: 2 }), "same");
});

test("the setting picks the starting state; skip uses the shared capo and skips different ones", () => {
  const different = { previous: 2, next: 3 };
  assert.equal(initialTransitionCapoState("none", different), "none");
  assert.equal(initialTransitionCapoState("previous", different), "previous");
  assert.equal(initialTransitionCapoState("next", different), "next");
  assert.equal(initialTransitionCapoState("previous", { previous: 0, next: 3 }), "none");
  assert.equal(initialTransitionCapoState("skip", { previous: 2, next: 2 }), "previous");
  assert.equal(initialTransitionCapoState("skip", { previous: 0, next: 0 }), "none");
  assert.equal(skipsTransition("skip", different), true);
  assert.equal(skipsTransition("skip", { previous: 2, next: 2 }), false);
  assert.equal(skipsTransition("previous", different), false);
});
