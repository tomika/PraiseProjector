import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { Database, songWordPairs, wordPairContainment } from "../Database";
import { Song } from "../Song";

const db = Database.getInstance();
db.autoSave = false;

beforeEach(() => {
  for (const song of db.getSongs()) db.removeSong(song.Id);
});

const VERSE = [
  "[F]Gyere te is velünk az [Gm7]Úr színe elé",
  "[Gm7]Jöjj hozzá, [C]téged vár",
  "[F]Gyere te is, essünk [Gm7]lábai elé",
  "[Gm7]Az ajtó [C]nyitva áll.",
];
const CHORUS = [
  "[F]Zengjünk hálát a hatalmas Istennek",
  "Minden áldás egyedül Őt illeti meg",
  "[C]Jézus, leborulunk trónodnál",
  "[Gm7]Néped csak Téged imád.",
];

/** The library's version: marked sections, an extra ending. */
function sectionedSong() {
  return new Song(
    [
      "{title: Gyere te is}",
      "{start_of_verse: Verse}",
      ...VERSE,
      "{end_of_verse}",
      "{start_of_verse: Alt. verse ending}",
      "...Az ajtó nyitva áll.",
      "{end_of_verse}",
      "{start_of_chorus: Chorus}",
      ...CHORUS,
      "{end_of_chorus}",
      "{start_of_chorus: Alt. endings}",
      "...Néped csak Téged imád.",
      "Néped csak Téged imád.",
      "{end_of_chorus}",
    ].join("\n")
  );
}

test("a song converted from a picture as one block matches the sectioned version", () => {
  const existing = sectionedSong();
  db.addSong(existing);
  // A picture conversion: no section marks, other chords, a slightly different title.
  const converted = new Song(["{title: Gyere Te is}", ...VERSE, ...CHORUS].map((line) => line.replace(/\[[^\]]*\]/g, "")).join("\n"));
  assert.ok(db.compareSongs(converted, existing) >= 0.9);
  assert.deepEqual(db.findSimilarSongs(converted, true), [existing]);
});

test("different songs stay apart", () => {
  db.addSong(sectionedSong());
  const other = new Song(
    [
      "{title: Őrhelyemre állok}",
      "Őrhelyemre állok, megállok a bástyán",
      "Hallgatom, hogy mit szól Isten hangja hozzám",
      "Úgy vágyom megállni előtte,",
      "Úgy vágyom meglátni arcát.",
    ].join("\n")
  );
  assert.deepEqual(db.findSimilarSongs(other, true), []);
});

test("word pair containment ignores tiny texts and counts the smaller side", () => {
  assert.equal(wordPairContainment(songWordPairs("Halleluja ámen"), songWordPairs("Halleluja ámen halleluja")), 0);
  const long = songWordPairs("egy kettő három négy öt hat hét nyolc kilenc tíz tizenegy tizenkettő");
  const part = songWordPairs("Egy, kettő, három, négy, öt, hat, hét, nyolc, kilenc!");
  assert.equal(wordPairContainment(part, long), 1);
  assert.equal(wordPairContainment(long, part), 1);
});
