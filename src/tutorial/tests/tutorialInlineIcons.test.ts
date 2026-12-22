import assert from "node:assert/strict";
import { test } from "node:test";
import { inlineIconsAsText, renderInlineIcons, splitInlineIcons } from "../tutorialInlineIcons";
import { getTutorialDefinition } from "../tutorialDefinitions";
import type { TutorialStep } from "../tutorialTypes";
import fs from "node:fs";
import path from "node:path";

test("a tutorial text's icons are split out in place", () => {
  assert.deepEqual(splitInlineIcons("A {icon:images/song-private-version.svg} lock, a {icon:fa fa-columns} column."), [
    { text: "A " },
    { icon: "images/song-private-version.svg" },
    { text: " lock, a " },
    { icon: "fa fa-columns" },
    { text: " column." },
  ]);
  assert.deepEqual(splitInlineIcons("{icon:nope} plain"), [{ text: "{icon:nope} plain" }], "only pictures and FontAwesome names");
  assert.equal(inlineIconsAsText("A {icon:images/song-private-version.svg} or {icon:fa fa-columns}."), "A [song-private-version] or [columns].");
  assert.equal(
    renderInlineIcons(
      "<{icon:images/a.svg}>",
      (icon) => `[${icon}]`,
      (text) => text.replace(/</g, "&lt;").replace(/>/g, "&gt;")
    ),
    "&lt;[images/a.svg]&gt;"
  );
});

test("every inline icon of the tutorials names an existing picture", () => {
  const images = path.resolve(process.cwd(), "public");
  const visit = (steps: readonly TutorialStep[] | undefined): string[] =>
    (steps ?? []).flatMap((step) => [
      ...Object.values(step.text).flatMap(({ body }) =>
        splitInlineIcons(body).flatMap((part) => ("icon" in part && part.icon.startsWith("images/") ? [part.icon] : []))
      ),
      ...visit(step.details),
      ...(step.branches ?? []).flatMap((branch) => visit(branch.steps)),
    ]);
  const icons = (["full", "client"] as const).flatMap((view) => visit(getTutorialDefinition(view)?.steps));
  assert.ok(icons.length > 0);
  for (const icon of icons) assert.ok(fs.existsSync(path.join(images, icon)), icon);
});
