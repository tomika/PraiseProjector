import assert from "node:assert/strict";
import { test } from "node:test";
import { formatInstructionPictures } from "../../../chordpro/instruction-pictures";
import { Leader } from "../../../db-common/Leader";
import { picturesInUse } from "../pictureUses";

const reference = (letter: string) => `1${letter.repeat(70)}`;
const instructions = (letter: string) =>
  `Verse 1\n${formatInstructionPictures([{ section: "", pass: 0, picture: { reference: reference(letter), name: `${letter}.jpg` } }])}`;

test("the pictures in use are those of the current list, the preferences, the stored lists and the messages", () => {
  const leader = new Leader("l", "Leader", 1);
  const song = (songId: string, letter: string) => ({ songId, title: songId, transpose: 0, capo: -1, instructions: instructions(letter) });
  leader.storeSyncedPreference(song("preferred", "a"));
  leader.addSyncedPlaylist({ label: "past", scheduled: new Date(2026, 10, 1), songs: [song("past", "b")] });
  leader.addSyncedPlaylist({ label: "coming", scheduled: new Date(2026, 11, 24), songs: [song("coming", "c")] });
  leader.addSyncedPlaylist({ label: "personal", scheduled: new Date(1985, 0, 5), songs: [song("personal", "d")] });
  const picture = { reference: reference("e"), name: "e.jpg" };
  const message = `${"word ".repeat(12)}end`;
  const used = picturesInUse({
    playlist: [{ songId: "current", title: "Stored title", instructions: instructions("f") }, { songId: "plain" }],
    leaders: [leader],
    messages: [{ message, document: { version: 1, paragraphs: [{ runs: [{ text: message, picture }] }] }, at: 1 }],
    from: new Date(2026, 11, 23),
    titleOf: (songId) => (songId === "coming" ? "Its title" : undefined),
  });
  assert.deepEqual(
    new Map(used.map(({ reference: used, kind, name }) => [used[1], `${kind} ${name}`])),
    new Map([
      ["f", "song Stored title"],
      ["a", "song preferred"],
      ["b", "past past"],
      ["d", "song personal"],
      ["c", "song Its title"],
      ["e", "message word word word word word word word word…"],
    ])
  );
});
