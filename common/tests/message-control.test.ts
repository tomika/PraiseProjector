import assert from "node:assert/strict";
import { test } from "node:test";
import { isLeft } from "fp-ts/lib/Either";
import type { BibleText } from "../bible";
import { passageMessage } from "../bible";
import {
  MESSAGE_DOCUMENT_BYTES_PPD,
  MESSAGE_PAGE_BYTES,
  compactMessageState,
  describeMessage,
  messageBeginning,
  messageForTransport,
  messagePage,
  messagePartTexts,
  messageView,
  parseCompactMessageState,
  parseMessageControlAnswer,
  parseMessageControlRequest,
  parseMessageView,
} from "../message-control";
import { messageText, parseMessageDocument, plainMessage, type MessageDocument } from "../message-document";
import { displayCodec } from "../pp-codecs";
import { PPD_MESSAGE_CAPABILITY, PpdControlHost, type PpdPeer, type PpdWireMessage } from "../ppd-control";

const overTheWire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const psalm: BibleText = {
  id: "TEST",
  abbreviation: "TEST",
  title: "Test",
  language: "hu",
  rightToLeft: false,
  books: [
    {
      number: 230,
      short: "Zsolt",
      long: "Zsoltárok",
      chapters: [Array.from({ length: 176 }, (_, verse) => `Boldogok, akiknek útjok feddhetetlen, ${verse + 1}. vers a kedvéért hosszabban is.`)],
    },
  ],
};
const whole = passageMessage(
  psalm,
  { book: 230, ranges: [{ from: { chapter: 1, verse: 1 }, to: { chapter: 1, verse: 176 } }] },
  { verseNumbers: true, verseLines: true }
);

test("requests are read as they are sent, anything else is refused", () => {
  const position = { chapter: 3, verse: 16 };
  const passage = { bible: "TEST", book: 500, ranges: [{ from: position, to: position }], verseNumbers: true, verseLines: false };
  for (const request of [
    { op: "state" },
    { op: "show", document: plainMessage("Kávé a folyosón") },
    { op: "show", passage },
    { op: "show", earlier: "ab12" },
    { op: "off" },
    { op: "step", by: -1 },
    { op: "select", part: 2, rev: "ab" },
    { op: "options", division: "verse" },
    { op: "bibles" },
    { op: "outline", bible: "TEST" },
    { op: "chapter", bible: "TEST", book: 230, chapter: 1, from: 20 },
    { op: "search", bible: "TEST", query: "boldog" },
    { op: "history" },
    { op: "history", from: 3, category: "c" },
    { op: "categories" },
    { op: "show", earlier: "ab12", category: "c" },
    { op: "text", from: 2 },
  ]) {
    assert.deepEqual(parseMessageControlRequest(overTheWire(request)), overTheWire(request));
  }
  for (const request of [
    undefined,
    null,
    "off",
    {},
    { op: "erase" },
    { op: "show" },
    { op: "step", by: 5 },
    { op: "select", part: 1 },
    { op: "options", division: "half" },
    { op: "chapter", bible: "TEST", book: "230", chapter: 1 },
    { op: "search", bible: "TEST", query: "a".repeat(5000) },
    { op: "show", passage: { ...passage, ranges: Array(1000).fill(passage.ranges[0]) } },
  ]) {
    assert.equal(parseMessageControlRequest(request), null, JSON.stringify(request)?.slice(0, 60));
  }
});

test("the state in short comes back whole, and a host without message control gives none", () => {
  const state = describeMessage({ document: whole, parts: [whole, whole], part: 1, division: "auto", reference: "whole" });
  assert.deepEqual(parseCompactMessageState(compactMessageState(state)), { rev: state.rev, on: true, part: 1, parts: 2 });
  assert.equal(parseCompactMessageState(compactMessageState(describeMessage(null)))?.on, false);
  assert.equal(parseCompactMessageState(undefined), null);
  assert.equal(parseCompactMessageState(""), null);
});

test("the revision changes with the text and its division, not with the part on show", () => {
  const shown = { document: whole, parts: [plainMessage("a"), plainMessage("b")], part: 0, division: "auto", reference: "whole" } as const;
  const { rev } = describeMessage(shown);
  assert.equal(describeMessage({ ...shown, part: 1 }).rev, rev);
  assert.notEqual(describeMessage({ ...shown, parts: [plainMessage("a b")] }).rev, rev);
  assert.notEqual(describeMessage({ ...shown, division: "verse" }).rev, rev);
});

test("a state with very many parts still fits one answer and names the passage", () => {
  const parts = Array.from({ length: 176 }, () => plainMessage("Hosszú szöveg ".repeat(40)));
  const state = describeMessage({ document: whole, parts, part: 0, division: "verse", reference: "whole" });
  assert.equal(state.title, "Zsolt 1");
  assert.deepEqual(state.references, ["whole", "part", "off"]);
  assert.ok(JSON.stringify(state).length < 2 * MESSAGE_PAGE_BYTES);
  assert.ok(parseMessageControlAnswer(overTheWire({ status: "ok", state })));
});

test("the revision changes when the same words come without their reference", () => {
  const shown = { parts: [], part: 0, division: "auto", reference: "whole" } as const;
  const plain = parseMessageDocument({ version: 1, paragraphs: whole.paragraphs.map(({ runs }) => ({ runs })) })!;
  assert.equal(messageText(plain), messageText(whole));
  assert.notEqual(describeMessage({ ...shown, document: whole }).rev, describeMessage({ ...shown, document: plain }).rev);
});

test("the state of the longest book verse by verse fits one datagram", () => {
  const parts = Array.from({ length: 2527 }, (_, index) => plainMessage(`${index} ${"שלום ".repeat(20)}`));
  const state = describeMessage({ document: whole, parts, part: 0, division: "verse", reference: "whole" });
  assert.equal(state.parts.length, 2527);
  assert.ok(Buffer.byteLength(JSON.stringify(state)) < 20000);
  const named = describeMessage({ document: whole, parts: parts.slice(0, 700), part: 0, division: "verse", reference: "whole" });
  assert.ok(named.parts.every(Boolean) && Buffer.byteLength(JSON.stringify(named)) < 25000);
});

test("verse numbers are parted from the words in the beginnings of the parts", () => {
  const part = parseMessageDocument({ version: 1, paragraphs: [{ runs: [{ text: "10", superscript: true }, { text: "Teljes szívvel" }] }] })!;
  const state = describeMessage({ document: part, parts: [part, part], part: 0, division: "auto", reference: "whole" });
  assert.deepEqual(state.parts, ["10 Teljes szívvel", "10 Teljes szívvel"]);
  assert.equal(state.title, "10 Teljes szívvel");
});

test("a long chapter is read in pages that give all of it", () => {
  const verses = psalm.books[0].chapters[0];
  const read: string[] = [];
  let from: number | undefined = 0;
  let pages = 0;
  while (from !== undefined) {
    const page: { items: string[]; next?: number } = messagePage(verses, from);
    assert.ok(JSON.stringify(page.items).length <= MESSAGE_PAGE_BYTES * 1.1);
    read.push(...page.items);
    from = page.next;
    pages++;
  }
  assert.deepEqual(read, verses);
  assert.ok(pages > 1);
  assert.deepEqual(messagePage(["x".repeat(3 * MESSAGE_PAGE_BYTES), "y"]), { items: ["x".repeat(3 * MESSAGE_PAGE_BYTES)], next: 1 });
  assert.deepEqual(messagePage(verses, 5000), { items: [] });
});

test("a long message leaves the remembered words out first, and is refused when it is still too long", () => {
  const short = plainMessage("Kávé");
  assert.equal(messageForTransport(short, MESSAGE_DOCUMENT_BYTES_PPD), short);
  const size = JSON.stringify(whole).length;
  const lighter = messageForTransport(whole, size - 1000);
  assert.ok(lighter);
  assert.equal(messageText(lighter), messageText(whole));
  const reference = lighter.paragraphs[lighter.paragraphs.length - 1].reference;
  assert.equal(reference?.text, "Zsolt 1");
  assert.equal(reference?.originals, undefined);
  assert.deepEqual(parseMessageDocument(overTheWire(lighter)), lighter);
  assert.equal(messageForTransport(whole, 1000), null);
});

test("a list gets the beginning of a message without its reference and picture", () => {
  const beginning = messageBeginning(whole);
  assert.ok(messageText(beginning).length <= 302);
  assert.ok(messageText(beginning).endsWith("…"));
  assert.ok(beginning.paragraphs.every(({ reference, runs }) => !reference && runs.every(({ verse, picture }) => !verse && !picture)));
  assert.equal(beginning.paragraphs[0].runs[0].superscript, true);
});

test("the revision changes when only the look of the text does", () => {
  const shown = { parts: [], part: 0, division: "auto", reference: "whole" } as const;
  const bold = parseMessageDocument({ version: 1, paragraphs: [{ runs: [{ text: "szöveg", bold: true }] }] })!;
  assert.notEqual(describeMessage({ ...shown, document: plainMessage("szöveg") }).rev, describeMessage({ ...shown, document: bold }).rev);
});

test("the part on show travels with the display, without the data behind its text", () => {
  const verses = passageMessage(
    psalm,
    { book: 230, ranges: [{ from: { chapter: 1, verse: 1 }, to: { chapter: 1, verse: 2 } }] },
    { verseNumbers: true, verseLines: true }
  );
  const shown = { document: verses, parts: [], part: 0, division: "whole", reference: "whole" } as const;
  const view = parseMessageView(overTheWire(messageView(shown)));
  assert.equal(view?.title, "Zsolt 1,1–2");
  assert.equal(messageText(view.document), messageText(verses));
  assert.ok(view.document.paragraphs.every(({ reference, runs }) => !reference && runs.every(({ verse }) => !verse)));
  assert.equal(view.document.paragraphs.at(-1)?.repeat, true);
  // The reference left out of the projection is left out here too
  assert.ok(!messageText(messagePartTexts({ ...shown, reference: "off" })[0]).includes("Zsolt"));
  const second = messageView({ ...shown, parts: [plainMessage("egy"), plainMessage("kettő")], part: 1 });
  assert.equal(second && messageText(second.document), "kettő");
});

test("a part too long for every display is left out of it", () => {
  const shown = { document: whole, parts: [], part: 0, division: "whole", reference: "whole" } as const;
  assert.equal(messageView(shown), null);
  assert.ok(messageText(messagePartTexts(shown)[0]).length <= 6100);
  assert.equal(parseMessageView(undefined), null);
  assert.equal(parseMessageView({ title: "x" }), null);
});

test("a part of very many small runs goes without its look, so that it fits one datagram", () => {
  const runs = Array.from({ length: 3000 }, (_, index) => ({ text: "á", ...(index % 2 ? { bold: true as const } : { italic: true as const }) }));
  const document: MessageDocument = { version: 1, paragraphs: [{ runs }, { repeat: true, runs: [{ text: "Jn 3,16" }] }] };
  const [text] = messagePartTexts({ document, parts: [], part: 0, division: "whole", reference: "whole" });
  assert.equal(messageText(text), messageText(document));
  assert.equal(text.paragraphs[1].repeat, true);
  assert.ok(Buffer.byteLength(JSON.stringify(text)) < 20000);
});

test("a display carries the message state, and one without it is as valid as before", () => {
  const display = { song: "", system: "G", songId: "", from: 0, to: 0, transpose: 0 };
  assert.ok(!isLeft(displayCodec.decode(display)));
  assert.ok(!isLeft(displayCodec.decode({ ...display, messageState: "ab:1:0:3" })));
  assert.ok(!isLeft(displayCodec.decode({ ...display, messageState: "ab:1:0:3", messageView: { title: "", document: plainMessage("a") } })));
});

test("a PPD host lets only the peers that may lead control its message, and says so only when it projects", async () => {
  const peer: PpdPeer = { deviceId: "tablet", address: "10.0.0.2", transport: "udp" };
  let allowed = false;
  let projecting = false;
  const requests: unknown[] = [];
  const control = new PpdControlHost(
    {
      getHostId: () => "host",
      isLeaderAllowed: () => allowed,
      requestHighlightAccess: () => false,
      applyDisplayUpdate: () => undefined,
      applyHighlight: () => undefined,
      getSongData: () => undefined,
      projectsMessages: () => projecting,
      handleMessageControl: (_peer, value) => {
        const request = parseMessageControlRequest(value);
        requests.push(request);
        return request ? { status: "ok" } : null;
      },
    },
    () => "control-token"
  );
  let count = 0;
  const ask = async (token: string | undefined, messageControl: unknown) => {
    let result: PpdWireMessage | undefined;
    const message: PpdWireMessage = { op: "command", version: 2, requestId: `r${count++}`, token, command: "message_control", messageControl };
    await control.handle(overTheWire(message), peer, (answer) => {
      result = overTheWire(answer);
    });
    return result;
  };
  assert.ok(!control.sessionMessage(peer).capabilities?.includes(PPD_MESSAGE_CAPABILITY));
  assert.equal((await ask("control-token", { op: "off" }))?.status, "denied");
  allowed = true;
  assert.equal((await ask(control.sessionMessage(peer).token, { op: "off" }))?.status, "unsupported");
  projecting = true;
  const session = control.sessionMessage(peer);
  assert.ok(session.capabilities?.includes(PPD_MESSAGE_CAPABILITY));
  assert.equal((await ask(undefined, { op: "off" }))?.status, "denied");
  assert.equal((await ask(session.token, { op: "erase" }))?.status, "invalid");
  const answer = await ask(session.token, { op: "show", document: whole });
  assert.deepEqual(parseMessageControlAnswer(answer?.messageControl), { status: "ok" });
  assert.deepEqual(requests, [null, { op: "show", document: overTheWire(whole) }]);
});
