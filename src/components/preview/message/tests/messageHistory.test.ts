import assert from "node:assert/strict";
import { test } from "node:test";
import { messageDocument, plainMessage } from "../../../../../common/message-document";
import {
  mergeMessageHistories,
  messageHistoryLimit,
  messageKey,
  parseMessageHistory,
  withEntryPicture,
  withMessage,
  type MessageHistoryEntry,
} from "../messageHistory";

test("the newest message comes first, a known one only moves", () => {
  let list: MessageHistoryEntry[] = [];
  list = withMessage(list, "egy", undefined, 1);
  list = withMessage(list, "kettő", undefined, 2);
  const bold = messageDocument([{ runs: [{ bold: true, text: "egy" }] }]);
  list = withMessage(list, "egy\n", bold, 3);
  assert.deepEqual(list, [
    { message: "egy\n", document: bold, at: 3 },
    { message: "kettő", at: 2 },
  ]);
  assert.deepEqual(withMessage(list, " \n", undefined, 4), list);
});

test("case, accents, blanks and punctuation make no other message", () => {
  const same = ["Isten hozott, kedves vendégek!", "isten  hozott\nkedves vendegek", "ISTEN HOZOTT – KEDVES VENDÉGEK…", "Istenhozott kedves vendégek"];
  assert.equal(new Set(same.map(messageKey)).size, 1);
  assert.equal(messageKey("Kezdés: 10:30"), messageKey("kezdes 10.30!"));
  assert.notEqual(messageKey("Jn 1,12"), messageKey("Jn 11,2"));
  assert.notEqual(messageKey("Jn 3,16"), messageKey("Jn 3,17"));
  assert.notEqual(messageKey("Добро пожаловать"), messageKey("До свидания"));
  assert.notEqual(messageKey("♥"), messageKey("…"));
  assert.equal(messageKey(" a|b "), "ab");

  let list: MessageHistoryEntry[] = [
    { message: "Más üzenet", at: 3 },
    { message: "Isten hozott", at: 2 },
    { message: "ISTEN HOZOTT!", at: 1, pinned: true },
  ];
  list = withMessage(list, "Isten hozott!", undefined, 9_000_000);
  assert.deepEqual(list, [
    { message: "Isten hozott!", at: 9_000_000, pinned: true },
    { message: "Más üzenet", at: 3 },
  ]);
});

test("the list is limited, but a pinned message stays", () => {
  let list: MessageHistoryEntry[] = [{ message: "fontos", at: 0, pinned: true }];
  for (let i = 1; i <= 50; i++) list = withMessage(list, `${i}`, undefined, i);
  assert.equal(list.length, 31);
  assert.equal(list[0].message, "50");
  assert.equal(list[30].message, "fontos");
  assert.equal(withMessage(list, "fontos", undefined, 60)[0].pinned, true);
});

test("the limit can be set, a lower one takes the oldest messages", () => {
  const pinned = Array.from({ length: 15 }, (_, i): MessageHistoryEntry => ({ message: `fontos ${i}`, at: 0, pinned: true }));
  let list = pinned;
  for (let i = 1; i <= 50; i++) list = withMessage(list, `${i}`, undefined, i, 40);
  assert.equal(list.length, 55);
  list = withMessage(list, "51", undefined, 51, 10);
  assert.deepEqual(
    list.filter((entry) => !entry.pinned).map(({ message }) => message),
    ["51", "50", "49", "48", "47", "46", "45", "44", "43", "42"]
  );
  assert.equal(list.filter((entry) => entry.pinned).length, 15);
  assert.deepEqual([undefined, null, NaN, "50", 0, 70, 1000].map(messageHistoryLimit), [30, 30, 30, 30, 10, 70, 200]);
});

test("the messages of another device are merged by text", () => {
  const picture = { reference: `1${"a".repeat(70)}`, name: "a.jpg" };
  const document = messageDocument([{ runs: [{ picture, text: "közös" }] }]);
  const own: MessageHistoryEntry[] = [
    { message: "saját", at: 50 },
    { message: "közös", at: 40, pinned: true },
    { message: "frissebb", at: 30 },
  ];
  const incoming: MessageHistoryEntry[] = [
    { message: "új", at: 45 },
    { message: "közös\n", at: 40, document },
    { message: "frissebb", at: 20, document, pinned: true },
    { message: "régi", at: 1 },
    { message: "régi, de fontos", at: 0, pinned: true },
  ];
  assert.deepEqual(mergeMessageHistories(own, incoming, 2), {
    entries: [
      { message: "saját", at: 50 },
      { message: "új", at: 45 },
      { message: "közös\n", at: 40, document, pinned: true },
      { message: "frissebb", at: 30, pinned: true },
      { message: "régi, de fontos", at: 0, pinned: true },
    ],
    messagesAdded: 2,
    messagesLeftOut: 1,
  });
  assert.deepEqual(mergeMessageHistories(own, own, 30), { entries: own, messagesAdded: 0, messagesLeftOut: 0 });
  assert.deepEqual(mergeMessageHistories([...own, { message: "Saját.", at: 5, pinned: true }], [{ message: "KÖZÖS", at: 60 }], 30), {
    entries: [
      { message: "KÖZÖS", at: 60, pinned: true },
      { message: "saját", at: 50, pinned: true },
      { message: "frissebb", at: 30 },
    ],
    messagesAdded: 0,
    messagesLeftOut: 0,
  });
});

test("a text corrected soon after takes the place of the wrong one", () => {
  const list = withMessage([], "A nyári tábor augusztus 12-én kezdődik", undefined, 1000);
  assert.deepEqual(
    withMessage(list, "A nyári tábor augusztus 14-én kezdődik", undefined, 60_000).map(({ at }) => at),
    [60_000]
  );
  assert.equal(withMessage(list, "A nyári tábor augusztus 14-én kezdődik", undefined, 3_600_000).length, 2);
  assert.equal(withMessage(list, "Egészen más közlemény", undefined, 60_000).length, 2);
  assert.equal(withMessage([{ ...list[0], pinned: true }], "A nyári tábor augusztus 14-én kezdődik", undefined, 60_000).length, 2);
});

test("a damaged stored list gives what can be read", () => {
  assert.deepEqual(parseMessageHistory("{"), []);
  assert.deepEqual(parseMessageHistory('[null, 3, {"message": ""}, {"message": "a", "at": "x", "document": 5}]'), [{ message: "a", at: 0 }]);
});

test("an earlier message can be given a picture and lose it", () => {
  const picture = { reference: `1${"a".repeat(70)}`, name: "a.jpg" };
  const entry: MessageHistoryEntry = { message: "egy", at: 1, pinned: true };
  const pictured = withEntryPicture(entry, plainMessage("egy"), picture);
  assert.deepEqual(pictured, { ...entry, document: messageDocument([{ runs: [{ picture, text: "egy" }] }]) });
  assert.deepEqual(parseMessageHistory(JSON.stringify([pictured])), [pictured]);
  assert.deepEqual(withEntryPicture(pictured, plainMessage("egy", { picture }), null), entry);
});
