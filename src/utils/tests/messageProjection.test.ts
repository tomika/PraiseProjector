import assert from "node:assert/strict";
import { test } from "node:test";
import { messageText, plainMessage, type MessageDivision } from "../../../common/message-document";
import { SectionRenderer, type RenderSettings } from "../SectionRenderer";

/** The vertical extent of every text drawn; a character is half as wide as its font size. */
let drawn: { top: number; bottom: number }[] = [];

function fakeCanvas() {
  const size = () => parseFloat(/([\d.]+)px/.exec(context.font)![1]);
  const nothing = () => undefined;
  const context = {
    font: "10px Arial",
    textBaseline: "alphabetic",
    measureText: (text: string) => ({
      width: text.length * size() * 0.5,
      actualBoundingBoxAscent: size() * 0.8,
      actualBoundingBoxDescent: size() * 0.2,
    }),
    fillText: (_text: string, _x: number, y: number) => {
      const top = context.textBaseline === "top" ? y : context.textBaseline === "middle" ? y - size() / 2 : y - size() * 0.8;
      drawn.push({ top, bottom: top + size() });
    },
    clearRect: nothing,
    fillRect: nothing,
    save: nothing,
    restore: nothing,
  };
  return { width: 0, height: 0, getContext: () => context };
}

const settings: RenderSettings = {
  fontFamily: "Arial",
  fontSize: 16,
  bold: false,
  italic: false,
  underline: false,
  alignment: "center",
  textColor: "#ffffff",
  bgColor: "#000000",
  textBorderColor: "#000000",
  textBorderWidth: 0,
  textShadowEnabled: false,
  textShadowOffset: 0,
  textShadowBlur: 0,
  textShadowColor: "#000000",
  textShadowOpacity: 0,
  renderWidth: 1920,
  renderHeight: 1080,
  backgroundImageFit: "touchInner",
  marginLeft: 0,
  marginRight: 0,
  marginTop: 0,
  marginBottom: 0,
  checkSectionsProjectable: false,
};

test("no part of a message is drawn outside the picture, however small a font the sections allow", (context) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: fakeCanvas } });
  context.after(() => {
    if (before) Object.defineProperty(globalThis, "document", before);
    else Reflect.deleteProperty(globalThis, "document");
  });
  const renderer = new SectionRenderer();
  for (const fontSize of [16, 60]) {
    for (const division of ["auto", "whole", "verse"] satisfies MessageDivision[]) {
      for (const words of [20, 200, 500, 1500]) {
        const message = plainMessage(Array(words).fill("szavak").join(" "));
        const parts = renderer.divideMessage(message, { ...settings, fontSize, division, reference: "whole", natural: true }, (size) => size * 0.01);
        // A message without formatting that fits one picture is drawn as a plain text
        const drawings = [...parts.map((part) => ({ part, formattedText: part })), ...(parts.length === 1 ? [{ part: message }] : [])];
        for (const { part, ...formatted } of drawings) {
          drawn = [];
          renderer.renderSection(messageText(part), { ...settings, ...formatted, fontSize, wholeMessage: division === "whole" });
          const name = `${division}, ${words} words, font size ${fontSize}, ${"formattedText" in formatted ? "formatted" : "plain"}`;
          assert.ok(drawn.length > 0, name);
          assert.ok(Math.min(...drawn.map(({ top }) => top)) >= 0 && Math.max(...drawn.map(({ bottom }) => bottom)) <= 1080, name);
        }
      }
    }
  }
});
