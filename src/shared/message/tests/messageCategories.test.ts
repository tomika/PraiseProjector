import assert from "node:assert/strict";
import { test } from "node:test";
import { messageText, parseMessageDocument, plainMessage } from "../../../../common/message-document";
import { historyDocument } from "../messageHistory";
import {
  changedCategories,
  mergeMessageCategories,
  moveEntry,
  newCategoryEntry,
  readMessageCategories,
  replaceEntry,
  setEntryPicture,
  withEntries,
  type MessageCategory,
} from "../messageCategories";

const sermon = (change: Partial<MessageCategory> = {}): MessageCategory => ({
  id: "s1",
  name: "Prédikáció",
  createdAt: 10,
  changedAt: 20,
  entries: ["a", "b", "c", "d"].map((text) => ({ id: text, message: text, at: 1 })),
  ...change,
});
const order = ({ entries }: MessageCategory) => entries.map(({ id }) => id).join("");

test("a message is moved to its place among the others", () => {
  assert.equal(order(moveEntry(sermon(), "a", 2)), "bcad");
  assert.equal(order(moveEntry(sermon(), "d", 0)), "dabc");
  assert.equal(order(moveEntry(sermon(), "b", 99)), "acdb");
  assert.equal(order(moveEntry(sermon(), "b", -1)), "bacd");
  const same = sermon();
  assert.equal(moveEntry(same, "b", 1), same);
  assert.equal(moveEntry(same, "x", 1), same);
});

test("a changed message keeps its place, and its formatting only while it has one", () => {
  const bold = parseMessageDocument({ version: 1, paragraphs: [{ runs: [{ text: "új", bold: true }] }] })!;
  const formatted = replaceEntry(sermon(), "b", bold);
  assert.equal(order(formatted), "abcd");
  assert.deepEqual(historyDocument(formatted.entries[1]), bold);
  const plain = replaceEntry(formatted, "b", plainMessage("sima"));
  assert.equal(plain.entries[1].message, "sima");
  assert.equal(plain.entries[1].document, undefined);
});

test("a message gets a picture and loses it again", () => {
  const picture = { reference: `1${"0".repeat(70)}`, name: "kép" };
  const pictured = setEntryPicture(sermon(), "a", picture);
  assert.equal(pictured.entries[0].id, "a");
  assert.equal(messageText(pictured.entries[0].document!), "a");
  assert.equal(setEntryPicture(pictured, "a", null).entries[0].document, undefined);
});

test("only a real change marks the category as changed, always later than before", () => {
  const list = [sermon(), sermon({ id: "s2" })];
  assert.equal(
    changedCategories(list, "s1", (category) => category, 99),
    list
  );
  assert.equal(
    changedCategories(list, "gone", () => sermon(), 99),
    list
  );
  const add = (category: MessageCategory) => withEntries(category, [...category.entries, newCategoryEntry(plainMessage("e"))]);
  const [changed, other] = changedCategories(list, "s1", add, 99);
  assert.equal(changed.changedAt, 99);
  assert.equal(changed.entries.length, 5);
  assert.equal(other, list[1]);
  assert.equal(changedCategories(list, "s1", add, 5)[0].changedAt, 21);
});

test("damaged storage gives what can be read of it, the newest category first", () => {
  assert.deepEqual(readMessageCategories("x"), []);
  assert.deepEqual(readMessageCategories(null), []);
  const read = readMessageCategories([
    null,
    { id: "a", name: "  " },
    {
      id: "a",
      name: " Régi\n név ",
      createdAt: 1,
      entries: [null, { message: " " }, { id: "1", message: "egy", at: "x" }, { id: "1", message: "kettő" }],
    },
    { id: "a", name: "Másodszor" },
    { id: "b", name: "Új", createdAt: 2, changedAt: 3, sharedAt: 3, entries: "none" },
  ]);
  assert.deepEqual(
    read.map(({ id, name, changedAt, sharedAt }) => [id, name, changedAt, sharedAt]),
    [
      ["b", "Új", 3, 3],
      ["a", "Régi név", 1, undefined],
    ]
  );
  assert.deepEqual(
    read[1].entries.map(({ message, at }) => [message, at]),
    [
      ["egy", 0],
      ["kettő", 0],
    ]
  );
  assert.notEqual(read[1].entries[0].id, read[1].entries[1].id);
});

test("a category new here is taken over with its order, and is not taken again", () => {
  const incoming = [sermon()];
  const first = mergeMessageCategories([], incoming);
  assert.equal(first.categoriesTaken, 1);
  assert.deepEqual(first.categories, [sermon({ sharedAt: 20 })]);
  const again = mergeMessageCategories(first.categories, incoming);
  assert.equal(again.categoriesTaken, 0);
  assert.deepEqual(again.categories, first.categories);
});

test("a newer version replaces the one not changed here since, an older one does not", () => {
  const here = [sermon({ sharedAt: 20 })];
  const newer = mergeMessageCategories(here, [sermon({ changedAt: 30, name: "Átírva" })]);
  assert.equal(newer.categoriesTaken, 1);
  assert.deepEqual(newer.categories, [sermon({ changedAt: 30, sharedAt: 30, name: "Átírva" })]);
  const older = mergeMessageCategories(here, [sermon({ changedAt: 15, name: "Korábbi" })]);
  assert.equal(older.categoriesTaken, 0);
  assert.deepEqual(older.categories, here);
});

test("a version changed on both sides comes beside the one here, once", () => {
  const here = [sermon({ sharedAt: 20, changedAt: 25, name: "Itt átírt" })];
  const incoming = [sermon({ changedAt: 30 })];
  const merged = mergeMessageCategories(here, incoming);
  assert.deepEqual(merged.categoriesBeside, ["Prédikáció (2)"]);
  assert.equal(merged.categories.length, 2);
  assert.deepEqual(merged.categories[0], here[0]);
  assert.equal(mergeMessageCategories(merged.categories, incoming).categories.length, 2);
  // The version it was changed from brings nothing new
  assert.equal(mergeMessageCategories(here, [sermon()]).categories.length, 1);
});
