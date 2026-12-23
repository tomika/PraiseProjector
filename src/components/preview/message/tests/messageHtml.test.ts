import assert from "node:assert/strict";
import { test } from "node:test";
import { DOMParser } from "@xmldom/xmldom";
import { messageText, plainMessage } from "../../../../../common/message-document";
import { messageFromHtmlNode, messageToHtml, pastedColour, type HtmlNode } from "../messageHtml";

/** The reader over well-formed markup (the browser's own parser is not available here). */
function read(html: string) {
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, "text/xml");
  return messageFromHtmlNode(parsed.documentElement as unknown as HtmlNode);
}

test("a verse with a superscript number keeps its formatting and its blanks", () => {
  const document = read(`<p><sup style="font-size:0.7em">16</sup><b>Mert úgy</b> szerette\n   Isten <i>a világot</i></p>`)!;
  assert.deepEqual(document.paragraphs, [
    {
      runs: [{ superscript: true, text: "16" }, { bold: true, text: "Mert úgy" }, { text: " szerette Isten " }, { italic: true, text: "a világot" }],
    },
  ]);
});

test("blocks, line breaks and empty paragraphs become lines", () => {
  assert.equal(messageText(read("<div>one<br/>two</div><p>three</p><p>\u00a0</p><p>four</p>")!), "one\ntwo\nthree\n\nfour");
  assert.equal(messageText(read("\n<div>\n<div>nested</div>\n</div>\n<p></p>")!), "nested");
});

test("list items get a mark, also around a paragraph of their own", () => {
  assert.equal(messageText(read("<ul><li><p>a</p></li><li>b</li></ul><ol start='3'><li>c</li></ol>")!), "•\u00a0a\n•\u00a0b\n3.\u00a0c");
});

test("sizes are relative to the size most of the text has", () => {
  const document = read(`<h1 style="font-size:28pt">Title</h1><p style="font-size:14pt">A much longer body text</p>`)!;
  assert.deepEqual(document.paragraphs[0].runs, [{ bold: true, size: 2, text: "Title" }]);
  assert.deepEqual(document.paragraphs[1].runs, [{ text: "A much longer body text" }]);
});

test("the ordinary text colour of the source page is not taken over", () => {
  assert.equal(pastedColour("rgb(33, 37, 41)"), undefined);
  assert.equal(pastedColour("white"), undefined);
  assert.equal(pastedColour("rgba(255, 0, 0, 0)"), undefined);
  assert.equal(pastedColour("rgb(200 0 0)"), "#c80000");
  assert.equal(pastedColour("#F00"), "#ff0000");
  assert.deepEqual(read(`<p style="color:red">red <span style="color:#000">black</span></p>`)!.paragraphs[0].runs, [
    { colour: "#ff0000", text: "red " },
    { text: "black" },
  ]);
});

test("nested styles can take a mark back, hidden text and scripts are left out", () => {
  assert.deepEqual(
    read(`<b style="font-weight:normal">plain <span style="font-weight:700">bold</span></b><span style="display:none">x</span><style>p{}</style>`)!
      .paragraphs[0].runs,
    [{ text: "plain " }, { bold: true, text: "bold" }]
  );
  assert.equal(read("<style>p{}</style><p> </p>"), undefined);
});

test("copied text reads back the same", () => {
  const document = read(
    `<p style="text-align:center"><b>A &lt;b&gt;</b> <u>c</u></p><p>d <span style="color:#ff0000;font-size:2em">e</span> long rest</p>`
  )!;
  assert.deepEqual(read(messageToHtml(document).replace(/<br>/g, "<br/>")), document);
  assert.deepEqual(read(messageToHtml(plainMessage("a  b\nc")).replace(/<br>/g, "<br/>")), plainMessage("a  b\nc"));
});
