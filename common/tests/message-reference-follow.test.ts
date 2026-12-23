import assert from "node:assert/strict";
import { test } from "node:test";
import { passageMessage, type BibleText } from "../bible";
import {
  formatMessage,
  messageDocument,
  messageLength,
  messageMarksAt,
  messageText,
  parseMessageDocument,
  plainMessage,
  replaceInMessage,
  sliceMessage,
  type MessageDocument,
} from "../message-document";
import { followReferences, referenceForVerses, verseChanges, versesOf } from "../message-reference";

const bible: BibleText = {
  id: "k",
  abbreviation: "K",
  title: "K",
  language: "hu",
  rightToLeft: false,
  books: [
    {
      number: 500,
      short: "Jn",
      long: "János",
      chapters: [["Kezdetben volt az Ige.", "Ez kezdetben az Istennél volt.", "", "Őbenne vala az élet, és az élet vala a világosság."]],
    },
  ],
};
const at = (verse: number) => ({ chapter: 1, verse });
const passage = (from: number, to: number, verseNumbers = true, verseLines = false, source = bible) =>
  passageMessage(source, { book: 500, ranges: [{ from: at(from), to: at(to) }] }, { verseNumbers, verseLines });

/** As the editor types: the new text takes the marks of the text there. */
function edited(document: MessageDocument, old: string, text: string): MessageDocument {
  const from = messageText(document).indexOf(old);
  assert.ok(from >= 0, old);
  const to = from + old.length;
  return followReferences(replaceInMessage(document, from, to, plainMessage(text, messageMarksAt(document, from, to))), []).document;
}
const lastLine = (document: MessageDocument) => messageText(document).split("\n").pop();

test("a reworded passage is no longer referred to as a quotation", () => {
  const whole = passage(1, 4);
  assert.equal(lastLine(whole), "Jn 1 (K)");
  const reworded = edited(whole, "az Ige", "a Szó");
  assert.equal(lastLine(reworded), "Jn 1 alapján (K)");
  assert.deepEqual(parseMessageDocument(JSON.parse(JSON.stringify(reworded))), reworded);
  assert.deepEqual(edited(reworded, "a Szó", "az Ige"), whole);

  assert.equal(lastLine(edited(whole, "kezdetben az", "az")), "Jn 1 alapján (K)", "a word left out inside");
  assert.equal(lastLine(edited(whole, "Ige.", "Ige. Ámen")), "Jn 1 alapján (K)", "a word added on the line");
  const pasted = followReferences(replaceInMessage(whole, 5, 5, messageDocument([{ runs: [{ text: "x" }] }, { runs: [] }])), []).document;
  assert.equal(lastLine(pasted), "Jn 1 alapján (K)", "a line put into a verse");
  assert.equal(lastLine(edited(passage(1, 2, true, false, { ...bible, language: "en" }), "Ige", "Word")), "based on Jn 1:1–2 (K)");
});

test("the look, punctuation, line breaks and shorter ends leave a quotation as it is", () => {
  const whole = passage(1, 4);
  const text = messageText(whole);
  const bold = followReferences(formatMessage(whole, 3, 9, { bold: true, superscript: null }), []).document;
  assert.equal(lastLine(bold), "Jn 1 (K)");
  const plainNumbers = followReferences(formatMessage(whole, 0, text.length, { superscript: null }), []).document;
  assert.equal(lastLine(plainNumbers), "Jn 1 (K)");
  assert.equal(lastLine(edited(whole, "2", "")), "Jn 1 (K)");
  assert.equal(lastLine(edited(whole, "Ige.", "Ige…”")), "Jn 1 (K)");
  assert.equal(lastLine(edited(whole, ", és az élet vala a világosság.", "…")), "Jn 1 (K)");
  assert.equal(lastLine(followReferences(replaceInMessage(whole, 10, 11, messageDocument([{ runs: [] }, { runs: [] }])), []).document), "Jn 1 (K)");
  const own = messageDocument([{ runs: [{ text: "Olvassuk együtt!" }] }, ...whole.paragraphs]);
  assert.equal(followReferences(own, []).document, own);
});

test("the reference names the verses left and goes with the last one", () => {
  const whole = passage(1, 4, true, true);
  const [first, second, fourth, reference] = whole.paragraphs;
  const of = (...paragraphs: typeof whole.paragraphs) => followReferences({ version: 1, paragraphs }, []);
  assert.equal(lastLine(of(first, fourth, reference).document), "Jn 1,1.4 (K)");
  assert.equal(lastLine(of(second, fourth, reference).document), "Jn 1,2–4 (K)");
  assert.equal(messageText(of({ runs: [] }, reference).document), "");
  assert.equal(messageText(edited(passage(2, 2), "Ez kezdetben az Istennél volt.", "Szia mindenki")), "Szia mindenki");
});

test("a passage cut out and pasted back brings its reference", () => {
  const whole = passage(1, 2);
  const end = messageText(whole).indexOf("\n");
  const cut = followReferences(replaceInMessage(whole, 0, end, plainMessage("")), []);
  assert.equal(messageText(cut.document), "");
  assert.equal(cut.lost.length, 1);
  const typed = followReferences(plainMessage("Saját"), cut.lost);
  assert.equal(messageText(typed.document), "Saját");
  const back = followReferences(replaceInMessage(typed.document, 0, messageLength(typed.document), sliceMessage(whole, 0, end)), typed.lost);
  assert.deepEqual(back, { document: whole, lost: [] });
});

test("under a part only its own reworded verses count", () => {
  const document = edited(passage(1, 4, true, true), "az Ige", "a Szó");
  const reference = document.paragraphs[document.paragraphs.length - 1];
  const under = (index: number) => {
    const verses = versesOf({ version: 1, paragraphs: [document.paragraphs[index]] });
    const paragraph = referenceForVerses(reference, verses, verseChanges(document));
    return paragraph && messageText({ version: 1, paragraphs: [paragraph] });
  };
  assert.equal(under(0), "Jn 1,1 alapján (K)");
  assert.equal(under(1), "Jn 1,2 (K)");
});

test("a passage put in twice is still a quotation", () => {
  const [verse, reference] = passage(1, 1).paragraphs;
  const twice: MessageDocument = { version: 1, paragraphs: [verse, verse, reference, reference] };
  assert.equal(followReferences(twice, []).document, twice);
  const parted: MessageDocument = { version: 1, paragraphs: [verse, { runs: [{ text: "Még egyszer:" }] }, verse, reference] };
  assert.equal(followReferences(parted, []).document, parted);
});

test("a lost reference does not come back beside one that names the verses", () => {
  const lost = followReferences({ version: 1, paragraphs: [{ runs: [] }, ...passage(1, 2).paragraphs.slice(-1)] }, []).lost;
  assert.equal(lost.length, 1);
  const other = passage(2, 2);
  assert.deepEqual(followReferences(other, lost), { document: other, lost });
});

test("text of one's own in the place of a verse is not the verse", () => {
  const whole = passage(4, 4);
  assert.equal(messageText(edited(whole, "Őbenne vala az élet, és az élet vala a világosság.", "Ma este az a téma")), "Ma este az a téma");
  assert.equal(lastLine(edited(whole, "Őbenne vala az élet, és az élet vala", "Benne volt")), "Jn 1,4 alapján (K)");
});
