import assert from "node:assert/strict";
import test from "node:test";
import { Song } from "../../db-common/Song";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { Instructions } from "../chordpro_instructions";
import {
  formatInstructionPictures,
  ownPicture,
  passesOf,
  pictureAt,
  pictureFor,
  pictureUseFor,
  picturesOfInstructions,
  readInstructionPictures,
  withPicture,
  type PictureUse,
  type PlannedPicture,
} from "../instruction-pictures";

const picture = (letter: string, name: string): PlannedPicture => ({ reference: "1" + letter.repeat(70), name });
const sea = picture("A", "sea.jpg");
const hills = picture("B", 'The "hills"\nof home.png');
const night = picture("C", "éjszaka");

const TEXT = `{title: T}
{start_of_verse: Verse 1}
[C]First words
{end_of_verse}
{start_of_chorus}
[G]Sing it all
{end_of_chorus}
{start_of_verse: Verse 2}
[C]Second words
{end_of_verse}
{start_of_bridge}
[F]Over here
{end_of_bridge}`;
const documentOf = (text = TEXT) => new ChordProDocument(getChordSystem("G"), text);
const planned = (...uses: [string, number, PlannedPicture][]) => uses.map(([section, pass, picture]): PictureUse => ({ section, pass, picture }));
const read = (text: string, song = TEXT) => {
  const list = new Instructions();
  list.parse(text, documentOf(song));
  return list;
};

test("a line keeps the pictures and holds each only once", () => {
  const uses = planned(["", 0, sea], ["Chorus", 0, hills], ["Chorus", 3, sea], ["Verse 1", 0, night]);
  const line = formatInstructionPictures(uses);
  assert.ok(!line.includes("\n"));
  assert.equal(line.split(sea.reference).length, 2);
  assert.deepEqual(readInstructionPictures(line), uses);
  assert.deepEqual(picturesOfInstructions(`Chorus 2x\n${line}\n`), uses);
  assert.deepEqual(picturesOfInstructions("Chorus"), []);
});

test("a damaged line gives what can be read", () => {
  for (const line of ["# pp-pictures/1 [", "# pp-pictures/1 {}", "# pp-pictures/2 [[],[]]", "Chorus"])
    assert.equal(readInstructionPictures(line), undefined);
  const line = `# pp-pictures/1 ${JSON.stringify([
    [["short", "x"], [sea.reference], 5],
    [["Chorus", 0, 0], ["Chorus", -1, 1], ["Verse", 0.5, 1], [3, 0, 1], ["Bridge", 0, 9], null, ["bridge", 0, 1]],
  ])}`;
  assert.deepEqual(readInstructionPictures(line), planned(["bridge", 0, { reference: sea.reference, name: "" }]));
});

test("a pass comes before its section, a section before the song", () => {
  const uses = planned(["", 0, sea], ["Chorus", 0, hills], ["Chorus", 3, night]);
  assert.equal(pictureFor(uses, "chorus", 1), hills);
  assert.equal(pictureFor(uses, "Chorus", 3), night);
  assert.equal(pictureFor(uses, "Verse 1", 3), sea);
  assert.equal(pictureFor(uses), sea);
  assert.equal(pictureFor(uses.slice(1), "Verse 1", 1), undefined);
  assert.equal(pictureAt(uses, { name: "Chorus", pass: 1, step: 1 }, 2), night);
  assert.equal(pictureAt(uses, { name: "Chorus", pass: 1, step: 2 }, 1), night);
  assert.equal(pictureAt(uses, undefined), sea);
  assert.deepEqual(
    [pictureUseFor(uses, "chorus", 3), pictureUseFor(uses, "chorus", 2), pictureUseFor(uses, "Bridge", 1), pictureUseFor(uses.slice(1), "Bridge", 1)],
    [uses[2], uses[1], uses[0], undefined]
  );
});

test("a place is given another picture or none", () => {
  let uses = withPicture([], "Chorus", 0, sea);
  uses = withPicture(uses, "", 4, night);
  uses = withPicture(uses, "chorus", 0, hills);
  assert.deepEqual(uses, planned(["chorus", 0, hills], ["", 0, night]));
  assert.equal(ownPicture(uses, "Chorus", 1), undefined);
  assert.deepEqual(withPicture(uses, "CHORUS", 0, null), planned(["", 0, night]));
  assert.deepEqual(withPicture(uses, "Verse 1", 0, null), uses);
});

test("the instructions keep the pictures and the lines of newer versions", () => {
  const pictures = formatInstructionPictures(planned(["Chorus", 0, hills]));
  const list = read(`Verse 1\nsoftly\nChorus 2x\n${pictures}\n# pp-later/3 {"a":1}\n# my note`);
  assert.deepEqual(
    list.items.map(({ value }) => value),
    ["Verse 1", "softly", "chorus", "# my note"]
  );
  const text = list.format();
  assert.equal(text, `Verse 1\nsoftly\nchorus 2x\n# my note\n${pictures}\n# pp-later/3 {"a":1}`);
  assert.equal(read(text).format(), text);
  assert.deepEqual(Instructions.unresolvedLines(text, documentOf()), ["softly"]);
  assert.equal(read("Chorus").format(), "chorus");
});

test("pictures alone leave the song in its own order", () => {
  const pictures = formatInstructionPictures(planned(["Chorus", 0, hills]));
  for (const text of [pictures, "# pp-later/3 x"]) {
    assert.equal(read(text).hasOnlyAnnotations, true);
    const song = new Song(TEXT, "G");
    assert.deepEqual(
      song.ProjectionSections(text).map((section) => section.text.trim()),
      song.ProjectionSections().map((section) => section.text.trim())
    );
  }
});

const order = (text: string, instructions: string) =>
  new Song(text, "G").ProjectionSections(instructions).map((section) => [section.text.trim(), section.instructedIndex, section.instructedMultiplier]);

test("a picture given to a song without instructions keeps its default order and takes it away again", () => {
  // The comment repeats the chorus, so the default order is not that of the text
  const text = `${TEXT}\n{comment: Chorus}`;
  assert.equal(order(text, "").length, 5);
  const chosen = Instructions.withPicture("", documentOf(text), "chorus", 2, hills);
  assert.deepEqual(picturesOfInstructions(chosen), planned(["chorus", 2, hills]));
  assert.deepEqual(order(text, chosen), order(text, ""));
  const both = Instructions.withPicture(chosen, documentOf(text), "", 0, sea);
  assert.deepEqual(picturesOfInstructions(both), planned(["chorus", 2, hills], ["", 0, sea]));
  const one = Instructions.withPicture(both, documentOf(text), "Chorus", 2, null);
  assert.deepEqual(picturesOfInstructions(one), planned(["", 0, sea]));
  assert.equal(Instructions.withPicture(one, documentOf(text), "", 0, null), "");
});

test("a picture leaves the other lines of the instructions alone", () => {
  const text = 'Verse 1\n softly\nChorus 2x\n# pp-later/3 {"a":1}';
  const chosen = Instructions.withPicture(text, documentOf(), "Verse 1", 0, night);
  assert.equal(chosen, `${text}\n${formatInstructionPictures(planned(["Verse 1", 0, night]))}`);
  const changed = Instructions.withPicture(chosen, documentOf(), "verse 1", 0, sea);
  assert.deepEqual(picturesOfInstructions(changed), planned(["verse 1", 0, sea]));
  assert.equal(Instructions.withPicture(changed, documentOf(), "Verse 1", 0, null), text);
});

test("a section's passes are counted over the whole order", () => {
  const passes = (text: string, instructions: string | undefined, name: string) =>
    passesOf(new Song(text, "G").ProjectionSections(instructions), name, (section) => section.instructedMultiplier ?? 1);
  assert.equal(passes(TEXT, undefined, "Chorus"), 1);
  assert.equal(passes(TEXT, "Verse 1\nChorus 2x\nVerse 2\nChorus", "chorus"), 3);
  assert.equal(passes(TEXT, "Verse 1", "chorus"), 0);
  const verses = "{start_of_verse}\n[C]One\n{end_of_verse}\n{start_of_verse}\n[C]Two\n{end_of_verse}";
  assert.equal(passes(verses, "verse 3x", "verse"), 3);
});

type Place = [name: string | undefined, pass: number | undefined, step: number | undefined, repeats: number | undefined];
const places = (text: string, instructions?: string, colours = false) =>
  new Song(text, "G")
    .ProjectionSections(instructions, colours)
    .map(({ place, instructedMultiplier }): Place => [place?.name, place?.pass, place?.step, instructedMultiplier]);

test("projected sections know which time they sound", () => {
  assert.deepEqual(places(TEXT), [
    ["Verse 1", 1, 1, undefined],
    ["chorus", 1, 1, undefined],
    ["Verse 2", 1, 1, undefined],
    ["bridge", 1, 1, undefined],
  ]);
  const order = "Verse 1\nChorus 2x\nVerse 2\nChorus\nBridge\nChorus +2";
  const expected: Place[] = [
    ["Verse 1", 1, 1, 1],
    ["chorus", 1, 1, 2],
    ["Verse 2", 1, 1, 1],
    ["chorus", 3, 1, 1],
    ["bridge", 1, 1, 1],
    ["chorus", 4, 1, 1],
  ];
  assert.deepEqual(places(TEXT, order), expected);
  // The coloured projection goes another way to the same places
  assert.deepEqual(places(TEXT.replace("[C]First", "{textcolour: red}\n[C]First"), order, true), expected);
});

test("blocks sharing a name take its passes in turn", () => {
  const verses = "{start_of_verse}\n[C]One\n{end_of_verse}\n{start_of_verse}\n[C]Two\n{end_of_verse}";
  assert.deepEqual(places(verses), [
    ["verse", 1, 1, undefined],
    ["verse", 2, 1, undefined],
  ]);
  const expected: Place[] = [
    ["verse", 1, 2, 2],
    ["verse", 2, 2, 1],
  ];
  assert.deepEqual(places(verses, "verse 3x"), expected);
  assert.deepEqual(places(verses.replace("[C]One", "{textcolour: red}\n[C]One"), "verse 3x", true), expected);
});
