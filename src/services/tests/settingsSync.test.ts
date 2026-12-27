import assert from "node:assert/strict";
import test from "node:test";
import type { Settings } from "../../types";
import { syncSettingsToBackend } from "../settingsSync";

function withWindow(value: unknown, run: () => void): void {
  const scope = globalThis as { window?: unknown };
  const previous = scope.window;
  scope.window = value;
  try {
    run();
  } finally {
    if (previous === undefined) delete scope.window;
    else scope.window = previous;
  }
}

test("the host gets the camera cutout setting, off while it was never set", () => {
  const sent: boolean[] = [];
  withWindow({ hostDevice: { setAvoidDisplayCutout: (enabled: boolean) => sent.push(enabled) } }, () => {
    syncSettingsToBackend({} as Settings);
    syncSettingsToBackend({ avoidDisplayCutout: true } as Settings);
    syncSettingsToBackend({ avoidDisplayCutout: false } as Settings);
  });
  assert.deepEqual(sent, [false, true, false]);
});

test("a host without the cutout option still gets the other settings", () => {
  const sent: boolean[] = [];
  withWindow({ hostDevice: { keepScreenOn: (enabled: boolean) => sent.push(enabled) } }, () => {
    syncSettingsToBackend({ keepAwake: true, avoidDisplayCutout: true } as Settings);
  });
  assert.deepEqual(sent, [true]);
});
