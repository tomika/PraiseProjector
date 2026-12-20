import assert from "node:assert/strict";
import { test } from "node:test";
import { createWheelStepper } from "../wheelStepper";

const wheel = (deltaY: number, deltaMode = 0, ctrlKey = false) => ({ deltaY, deltaMode, ctrlKey });

function collect() {
  const steps: number[] = [];
  return { steps, stepper: createWheelStepper((count) => steps.push(count)) };
}

test("a mouse wheel notch is one step, up is positive", () => {
  const { steps, stepper } = collect();
  assert.equal(stepper(wheel(-100)), true);
  assert.equal(stepper(wheel(100)), true);
  assert.deepEqual(steps, [1, -1]);
});

test("a fast spin gives several steps at once", () => {
  const { steps, stepper } = collect();
  stepper(wheel(-250));
  assert.deepEqual(steps, [2]);
  // the remaining 50 units and another 50 make the next step
  stepper(wheel(-50));
  assert.deepEqual(steps, [2, 1]);
});

test("a touchpad's small events add up, and turning back starts over", () => {
  const { steps, stepper } = collect();
  for (let i = 0; i < 9; i++) stepper(wheel(-10));
  assert.deepEqual(steps, []);
  stepper(wheel(-10));
  assert.deepEqual(steps, [1]);
  stepper(wheel(-60));
  stepper(wheel(40));
  stepper(wheel(40));
  assert.deepEqual(steps, [1]);
});

test("line mode counts three lines as a notch; Ctrl + wheel and zero deltas are ignored", () => {
  const { steps, stepper } = collect();
  stepper(wheel(-3, 1));
  assert.deepEqual(steps, [1]);
  assert.equal(stepper(wheel(-100, 0, true)), false);
  assert.equal(stepper(wheel(0)), false);
  assert.deepEqual(steps, [1]);
});
