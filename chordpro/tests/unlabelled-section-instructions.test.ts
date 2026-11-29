import assert from "node:assert/strict";
import test from "node:test";
import { Song } from "../../db-common/Song";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { Instructions } from "../chordpro_instructions";
import { projectDisplaySequence, type DisplayInstructionsMode } from "../render/display-plan";
import { insertTransitionInstruction } from "../transition-instruction";

const songText = `{title:Jézus véred megtisztít}
{start_of_verse}
[A]Jézus véred [E/G]megtisz[F#m/E]tít.
Véred [D]ad új élet[Esus]et!       [E]
Véred te[D]sz ma szabadd[Esus E]á!
Értem fo[A]lyt e [C#m]drága [F#m/E]vér!
Így a [D]lel[Dm]kem,
Fehér mint a [A]hó [E/G#](mint a [F#m/E]hó).
Úr [Hm]Jézu[Hm/A]s, Te [D/E]megölt [E7]Bárá[A]ny!
{end_of_verse}`;

test("unlabelled standard section produces a default instruction", () => {
  const document = new ChordProDocument(getChordSystem("G"), songText);

  assert.equal(Instructions.defaultsFor(document), "verse");
});

test("unlabelled standard section remains projectable through instructed sections", () => {
  const song = new Song(songText, "G");

  assert.equal(song.Sections.length, 1);
  assert.equal(song.Sections[0].tag, "Verse");
  const instructed = song.InstructedSections("");
  assert.equal(instructed.length, 1);
  assert.equal(instructed[0].tag, "Verse");
  assert.match(instructed[0].text, /Jézus véred megtisztít/);
});

test("a transition annotation alone leaves an unsectioned song projectable", () => {
  const song = new Song("[D]Plain song", "S");
  const instructions = insertTransitionInstruction("", {
    from: "before",
    to: "after",
    placement: "next",
    sourceKey: "C",
    targetKey: "D",
    chords: ["C", "A7", "D"],
    style: "cadential",
    rating: 5,
  });
  assert.ok(song.Sections.length);
  assert.deepEqual(song.ProjectionSections(`\n${instructions}\n`), song.Sections);
});

/** Each displayed row as "<instruction index> <lyrics>", previews ending in "...". */
function rows(text: string, mode: DisplayInstructionsMode, instructionsText?: string) {
  const document = new ChordProDocument(getChordSystem("G"), text);
  let instructions: Instructions | null = null;
  if (instructionsText != null) {
    instructions = new Instructions();
    instructions.parse(instructionsText, document);
  }
  return projectDisplaySequence({ document, readOnly: true, instructionsMode: mode, instructions }).lines.map(
    ({ line, instructionIndex }) => `${instructionIndex} ${line.lyrics}`
  );
}

/** Each projected section as "<instruction index> <first lyrics line>". */
function projected(text: string, instructions = "") {
  return new Song(text, "G").InstructedSections(instructions).map((section) => `${section.instructedIndex} ${section.text.split("\r\n")[0]}`);
}

const continuedVerses = `{title:Continued verses}
{start_of_verse:Verse 1}
[C]One a
One b
{end_of_verse}
{start_of_verse}
[G]One c
{end_of_verse}
{start_of_chorus:Chorus}
[F]Refrain
{end_of_chorus}
{start_of_verse:Verse 2}
[C]Two a
{end_of_verse}
{start_of_verse}
[G]Two b
{end_of_verse}`;

test("each mention of a shared unlabelled name shows the next block of it", () => {
  assert.equal(Instructions.defaultsFor(new ChordProDocument(getChordSystem("G"), continuedVerses)), "Verse 1\nverse\nChorus\nVerse 2\nverse");
  const expected = ["0 One a", "0 One b", "1 One c", "2 Refrain", "3 Two a", "4 Two b"];
  assert.deepEqual(rows(continuedVerses, "FULL"), expected);
  // A different block is no repeat, so it is never collapsed to a preview either.
  assert.deepEqual(rows(continuedVerses, "FIRST_LINE"), expected);
  assert.deepEqual(
    projected(continuedVerses),
    expected.filter((row) => row !== "0 One b")
  );
});

test("metadata inside a section keeps the section's label for projection", () => {
  const text = continuedVerses.replace("{start_of_verse:Verse 1}\n", "{start_of_verse:Verse 1}\n{composer: Someone}\n{sorttitle: Other}\n");
  assert.deepEqual(projected(text).slice(0, 2), ["0 One a", "1 One c"]);
});

const unlabelledSong = `{start_of_verse}
[C]First verse
{end_of_verse}

{start_of_chorus}
[F]Refrain
{end_of_chorus}

{start_of_verse}
[G]Second verse
{end_of_verse}

{start_of_chorus}
[F]Refrain
{end_of_chorus}`;

test("unlabelled verses alternate with a chorus written out twice", () => {
  assert.deepEqual(rows(unlabelledSong, "FULL"), ["0 First verse", "1 Refrain", "2 Second verse", "3 Refrain"]);
  // The chorus written out again with the same text is a repeat.
  assert.deepEqual(rows(unlabelledSong, "FIRST_LINE"), ["0 First verse", "1 Refrain", "2 Second verse", "3 Refrain ..."]);
  assert.deepEqual(projected(unlabelledSong), ["0 First verse", "1 Refrain", "2 Second verse", "3 Refrain"]);
  // Explicit instructions address the blocks in the same way, wrapping around.
  assert.deepEqual(rows(unlabelledSong, "FULL", "verse\nverse\nverse"), ["0 First verse", "0 Second verse"]);
  assert.deepEqual(rows(unlabelledSong, "FULL", "verse\nchorus\nverse\nchorus\nverse"), [
    "0 First verse",
    "1 Refrain",
    "2 Second verse",
    "3 Refrain",
    "4 First verse",
  ]);
  // A block shown earlier, even within a repeated item, is a repeat.
  assert.deepEqual(rows(unlabelledSong, "FIRST_LINE", "verse\nverse\nchorus\nverse"), [
    "0 First verse",
    "0 Second verse",
    "1 Refrain",
    "2 First verse ...",
  ]);
  // A repeated item plays a single block that many times, several blocks in turn.
  const multipliers = (instructions: string) =>
    new Song(unlabelledSong, "G").InstructedSections(instructions).map((section) => section.instructedMultiplier);
  assert.deepEqual(multipliers("chorus 3x"), [3]);
  assert.deepEqual(multipliers("verse 3x"), [2, 1]);
});

test("a legacy group line before the song leaves the projected blocks aligned with its lines", () => {
  assert.deepEqual(projected("# group_id: abc\n" + unlabelledSong, "verse\nchorus\nverse"), ["0 First verse", "1 Refrain", "2 Second verse"]);
});

test("consecutive unlabelled verses merged into one repeated item show every verse once", () => {
  const hymn =
    "{start_of_verse}\n[C]First\n{end_of_verse}\n\n{start_of_verse}\n[C]Second\n{end_of_verse}\n\n{start_of_verse}\n[C]Third\n{end_of_verse}";
  assert.equal(Instructions.defaultsFor(new ChordProDocument(getChordSystem("G"), hymn)), "verse\nverse\nverse");
  assert.deepEqual(rows(hymn, "FULL"), ["0 First", "0 Second", "0 Third"]);
  // Without blank lines (as Song stores the text) each block is still its own entry.
  assert.deepEqual(rows(hymn.replace(/\n\n/g, "\n"), "FULL"), ["0 First", "0 Second", "0 Third"]);
  assert.deepEqual(projected(hymn), ["0 First", "0 Second", "0 Third"]);
  // Each different verse plays once: none of them is labelled or projected as 3x.
  const document = new ChordProDocument(getChordSystem("G"), hymn);
  const sequence = projectDisplaySequence({ document, readOnly: true, instructionsMode: "FULL" });
  assert.deepEqual(
    sequence.lines.map(({ line }) => line.multiplierOverride),
    [1, 1, 1]
  );
  assert.deepEqual(
    new Song(hymn, "G").InstructedSections("").map((section) => section.instructedMultiplier),
    [1, 1, 1]
  );
});

test("getSections retains authored modifiers and the legacy unlabelled grid name", () => {
  const document = new ChordProDocument(
    getChordSystem("G"),
    `{start_of_verse: Verse 3x #2}\nLine\n{end_of_verse}\n{start_of_grid}\nD F G\n{end_of_grid}`
  );

  assert.deepEqual(document.getSections(), ["Verse 3x #2", "grid"]);
});
