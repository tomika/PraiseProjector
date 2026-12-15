import { test } from "node:test";
import assert from "node:assert/strict";
import { diffProfileValue } from "../../../../services/settingsProfileCloud/profileDocDiff";
import { createProfileValueLabels } from "../profileValueLabels";

// The translation is the key itself, so the test sees which label was chosen.
const labels = createProfileValueLabels((key) => `<${key}>`);

test("fields and choices read with their labels", () => {
  assert.equal(labels.fieldLabel("wrapMode"), "<ProfileFieldWrapMode>");
  assert.equal(labels.fieldLabel("someNewKey"), "Some new key");
  assert.equal(labels.valueText("displaySettings", ["plainView", "wrapMode"], "REFLOW", {}), "<CvWrapReflow>");
  assert.equal(labels.valueText("displaySettings", ["chordMode"], 256, {}), "VI");
  assert.equal(labels.valueText("printSettings", ["columns", "mode"], "fixed", {}), "<PrintColumnsFixed>");
  assert.equal(labels.valueText("printSettings", ["sizing", "mode"], "fixed", {}), "<PrintSizingFixed>");
  assert.equal(
    labels.valueText("clientViewChordTransitions", ["styles"], ["pop", "cadential"], {}),
    "<ChordTransitionsPop>, <ChordTransitionsCadential>"
  );
  assert.equal(labels.valueText("highlightOpacity", ["highlightOpacity"], 0.8, 0.8), "80 %");
  // A value without a name is left to the window.
  assert.equal(labels.valueText("printSettings", ["paper", "size"], "A4", {}), undefined);
});

test("hardware bindings are compared whole and name their row", () => {
  const binding = (key: string) => ({
    id: "b1",
    rowId: "custom-row",
    kind: "keyboard",
    match: "key",
    key,
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
  });
  const settings = (key: string) => ({
    views: {
      "client-view": {
        activeProfileId: "p1",
        customProfiles: [
          { id: "p1", name: "Pedal", extraRows: [{ id: "custom-row", command: { action: "unknown-action" } }], bindings: [binding(key)] },
        ],
      },
    },
  });
  const left = settings("A");
  const right = settings("B");
  const leaves = diffProfileValue(left, right, labels.naming("hardwareInput"));
  const changed = leaves.filter((leaf) => leaf.changed);
  assert.equal(changed.length, 1);
  assert.equal(changed[0].labels.at(-1), "A");
  assert.match(labels.valueText("hardwareInput", changed[0].path, changed[0].right, right) ?? "", /→ unknown-action$/);
  assert.equal(labels.valueText("hardwareInput", ["views", "client-view", "activeProfileId"], "p1", left), "Pedal");
});
