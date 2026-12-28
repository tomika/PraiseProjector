import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { passageMessage, searchBible, type BibleText } from "../../../../common/bible";
import { describeMessage, parseMessageControlAnswer, parseMessageControlRequest } from "../../../../common/message-control";
import { messageText, plainMessage, type MessageDocument } from "../../../../common/message-document";
import { hostBibles, readMessagePages, type MessageControlSend } from "../../bible/bibleSource";
import { answerFromBible, answerMessageControl } from "../host";
import { registerMessageProjector, setShownMessage, type MessageProjector } from "../messageProjector";

const overTheWire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const bible: BibleText = {
  id: "TEST",
  abbreviation: "TEST",
  title: "Test",
  language: "hu",
  rightToLeft: false,
  referenceRequired: true,
  books: [
    {
      number: 230,
      short: "Zsolt",
      long: "Zsoltárok",
      chapters: [
        ["Boldog ember.", "Hanem az Úr törvényében."],
        Array.from(
          { length: 176 },
          (_, verse) => `Boldogok, akiknek útjok feddhetetlen, ${verse + 1}. vers, a kedvéért hosszabban is, mint kellene.`
        ),
      ],
    },
  ],
};

const direct = (job: () => Promise<void>) => job();
const realStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
let calls: unknown[][] = [];
let unregister = () => {};

beforeEach(() => {
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) },
  });
  calls = [];
  const record =
    (name: string) =>
    (...args: unknown[]) =>
      void calls.push([name, ...args]);
  const projector: MessageProjector = {
    project: record("project"),
    off: record("off"),
    step: record("step"),
    select: record("select"),
    setOptions: record("options"),
  };
  unregister = registerMessageProjector(projector);
});

afterEach(() => {
  unregister();
  setShownMessage(null);
  if (realStorage) Object.defineProperty(globalThis, "localStorage", realStorage);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

const ask = (request: unknown) => answerMessageControl(overTheWire(request), direct);

test("a sent message is projected in the queue of the display changes", async () => {
  const document = passageMessage(
    bible,
    { book: 230, ranges: [{ from: { chapter: 1, verse: 1 }, to: { chapter: 1, verse: 2 } }] },
    { verseNumbers: true, verseLines: false }
  );
  let queued = 0;
  const answer = await answerMessageControl(overTheWire({ op: "show", document }), (job) => (queued++, job()));
  assert.deepEqual(answer, { status: "ok" });
  assert.equal(queued, 1);
  assert.deepEqual(calls, [["project", document]]);
});

test("empty, unreadable and unknown requests project nothing", async () => {
  assert.deepEqual(await ask({ op: "show", document: { ...plainMessage("  ") } }), { status: "empty" });
  assert.deepEqual(await ask({ op: "show", document: { version: 9 } }), { status: "missing" });
  assert.deepEqual(await ask({ op: "show", earlier: "none" }), { status: "missing" });
  assert.equal(await ask({ op: "erase" }), null);
  assert.equal(await ask(null), null);
  assert.deepEqual(calls, []);
});

test("a request that comes while a message is still looked up waits for it", async () => {
  const order: string[] = [];
  let release = () => {};
  const loading = new Promise<void>((resolve) => (release = resolve));
  let last: Promise<void> = loading;
  const queue = (job: () => Promise<void>) => (last = last.then(job));
  const show = answerMessageControl({ op: "show", document: { ...plainMessage("a") } }, queue).then(() => order.push("show"));
  const off = answerMessageControl({ op: "off" }, queue).then(() => order.push("off"));
  await Promise.resolve();
  assert.equal(calls.length, 0);
  release();
  await Promise.all([show, off]);
  assert.deepEqual(order, ["show", "off"]);
  assert.deepEqual(
    calls.map(([name]) => name),
    ["project", "off"]
  );
});

test("without a panel to project on the client is told so", async () => {
  unregister();
  assert.deepEqual(await ask({ op: "off" }), { status: "unavailable" });
});

test("a part is selected only while the parts are the ones the client knows", async () => {
  const parts = ["egy", "kettő"].map((text) => plainMessage(text));
  const shown = { document: plainMessage("egy\nkettő"), parts, part: 0, division: "verse", reference: "whole" } as const;
  setShownMessage(shown);
  const state = describeMessage(shown);
  assert.deepEqual(await ask({ op: "select", part: 1, rev: "other" }), { status: "stale" });
  assert.deepEqual(await ask({ op: "select", part: 2, rev: state.rev }), { status: "stale" });
  assert.deepEqual(calls, []);
  assert.deepEqual(await ask({ op: "select", part: 1, rev: state.rev }), { status: "ok" });
  assert.deepEqual(await ask({ op: "step", by: -1 }), { status: "ok" });
  assert.deepEqual(calls, [
    ["select", 1],
    ["step", -1],
  ]);
  assert.deepEqual((await ask({ op: "state" }))?.state, state);
});

test("the host's earlier messages are listed pinned first, shortened, and projected whole", async () => {
  const long = "Hosszú üzenet. ".repeat(100).trim();
  localStorage.setItem(
    "pp-message-history",
    JSON.stringify([
      { message: long, at: 3 },
      { message: "Csillagos", at: 2, pinned: true },
    ])
  );
  const send: MessageControlSend = async (request) => parseMessageControlAnswer(overTheWire(await ask(request)))!;
  const messages = await readMessagePages(send, { op: "history" }, (answer) => answer.messages);
  assert.deepEqual(
    messages.map(({ at, pinned }) => [at, pinned]),
    [
      [2, true],
      [3, undefined],
    ]
  );
  assert.ok(JSON.stringify(messages[1].document).length < 600);
  assert.deepEqual(await ask({ op: "show", earlier: messages[1].key }), { status: "ok" });
  assert.equal(messageText(calls[0][1] as MessageDocument), long);
});

test("the whole text of every part is read page by page, with the revision it belongs to", async () => {
  assert.deepEqual(await ask({ op: "text" }), { status: "ok", texts: [], rev: "0" });
  const parts = Array.from({ length: 40 }, (_, index) => plainMessage(`${index}. ${"szöveg ".repeat(60)}`));
  const shown = { document: plainMessage("egész"), parts, part: 3, division: "auto", reference: "whole" } as const;
  setShownMessage(shown);
  const revisions = new Set<string | undefined>();
  const send: MessageControlSend = async (request) => {
    const answer = parseMessageControlAnswer(overTheWire(await ask(request)))!;
    revisions.add(answer.rev);
    return answer;
  };
  const texts = await readMessagePages(send, { op: "text" }, (answer) => answer.texts);
  assert.deepEqual(
    texts.map((text) => messageText(text as MessageDocument)),
    parts.map(messageText)
  );
  assert.deepEqual([...revisions], [describeMessage(shown).rev]);
});

test("the categories of the host are listed, and their messages come in the set order", async () => {
  const entry = (id: string, message: string) => ({ id, message, at: 1 });
  localStorage.setItem(
    "pp-message-categories",
    JSON.stringify([
      { id: "old", name: "Régi", createdAt: 1, entries: [] },
      { id: "new", name: "Vasárnap", createdAt: 2, entries: [entry("2", "második"), entry("1", "első"), entry("3", "második")] },
    ])
  );
  const send: MessageControlSend = async (request) => parseMessageControlAnswer(overTheWire(await ask(request)))!;
  assert.deepEqual(await readMessagePages(send, { op: "categories" }, (answer) => answer.categories), [
    { id: "new", name: "Vasárnap", count: 3 },
    { id: "old", name: "Régi", count: 0 },
  ]);
  const messages = await readMessagePages(send, { op: "history", category: "new" }, (answer) => answer.messages);
  assert.deepEqual(
    messages.map(({ key }) => key),
    ["2", "1", "3"]
  );
  assert.deepEqual(await ask({ op: "show", earlier: "1", category: "new" }), { status: "ok" });
  assert.equal(messageText(calls[0][1] as MessageDocument), "első");
  assert.deepEqual(await ask({ op: "show", earlier: "1", category: "old" }), { status: "missing" });
  assert.deepEqual(await ask({ op: "show", earlier: "1" }), { status: "missing" });
  assert.deepEqual(await ask({ op: "history", category: "gone" }), { status: "missing" });
});

/** A client's view of the host's Bibles, with everything passing through JSON and the codecs. */
function clientOf(host: BibleText) {
  const asked: string[] = [];
  const send: MessageControlSend = async (value) => {
    const request = parseMessageControlRequest(overTheWire(value));
    assert.ok(request);
    asked.push(request.op);
    const { books: _, ...info } = host;
    const answer =
      request.op === "bibles"
        ? { status: "ok" as const, bibles: [{ ...info, referenceRequired: true as const }] }
        : request.op === "outline" || request.op === "chapter" || request.op === "search"
          ? answerFromBible(host, request)
          : null;
    const parsed = parseMessageControlAnswer(overTheWire(answer));
    assert.ok(parsed);
    return parsed;
  };
  return { source: hostBibles(send), asked };
}

test("a host's Bible opens without its text and gives a long chapter page by page", async () => {
  const { source, asked } = clientOf(bible);
  assert.equal(source.list(), null);
  await new Promise<void>((resolve) => source.subscribe(resolve));
  assert.equal(source.list()?.[0].title, "Test");
  const outline = await source.open("TEST");
  assert.ok(outline);
  assert.equal(outline.referenceRequired, true);
  assert.deepEqual(
    outline.books[0].chapters.map(({ length }) => length),
    [2, 176]
  );
  assert.ok(outline.books[0].chapters.flat().every((text) => text === ""));
  assert.deepEqual(await source.remote!.chapter(outline, 230, 2), bible.books[0].chapters[1]);
  assert.ok(asked.filter((op) => op === "chapter").length > 1);
  const before = asked.length;
  await source.remote!.chapter(outline, 230, 2);
  assert.equal(asked.length, before);
  await assert.rejects(Promise.resolve(source.remote!.chapter(outline, 230, 9)));
});

test("searching a host's Bible finds what the host finds", async () => {
  const { source } = clientOf(bible);
  await new Promise<void>((resolve) => source.subscribe(resolve));
  const outline = (await source.open("TEST"))!;
  const found = await source.remote!.search(outline, "feddhetetlen", new AbortController().signal);
  const own = searchBible(bible, "feddhetetlen");
  assert.equal(found.total, own.total);
  assert.deepEqual(
    found.hits.map(({ chapter, verse, text }) => [chapter, verse, text]),
    own.hits.map(({ chapter, verse, text }) => [chapter, verse, text])
  );
});
