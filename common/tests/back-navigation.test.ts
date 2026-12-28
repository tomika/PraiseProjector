import assert from "node:assert/strict";
import test from "node:test";
import { addBackLayer, BACK_LEVEL_MESSAGE_BOX, BACK_LEVEL_TUTORIAL, goBack, nextBackOrder } from "../back-navigation";

test("Back closes what was opened last, and nothing when nothing is open", () => {
  const closed: string[] = [];
  const open = (name: string, level?: number, order?: number) => {
    const remove = addBackLayer(
      () => {
        closed.push(name);
        remove();
      },
      level,
      order
    );
  };
  assert.equal(goBack(), false);
  const window = nextBackOrder();
  // A window inside another one says so first
  open("menu");
  open("window", 0, window);
  open("tutorial", BACK_LEVEL_TUTORIAL);
  open("question", BACK_LEVEL_MESSAGE_BOX);
  open("later window");
  while (goBack());
  assert.deepEqual(closed, ["question", "tutorial", "later window", "menu", "window"]);
});

test("a window that stays open is asked again", () => {
  let asked = 0;
  const remove = addBackLayer(() => asked++);
  assert.equal(goBack() && goBack(), true);
  assert.equal(asked, 2);
  remove();
  assert.equal(goBack(), false);
});
