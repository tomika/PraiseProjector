import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allocatePersonalDate,
  personalLabel,
  personalNameFromLabel,
  hasPersonalLabel,
  playlistDisplayLabel,
  isPersonalPlaylist,
  isPersonalScheduleDate,
  restorePersonalLabels,
  samePersonalName,
  validatePersonalName,
  withoutPersonalPlaylists,
} from "../personal-playlists";

test("personal-list dates are the positive timestamps before 1990", () => {
  assert.equal(isPersonalScheduleDate(new Date(1980, 0, 1)), true);
  assert.equal(isPersonalScheduleDate(new Date(1989, 11, 30)), true);
  assert.equal(isPersonalScheduleDate(new Date(2026, 10, 14)), false);
  assert.equal(isPersonalScheduleDate(0), false);
  assert.equal(isPersonalScheduleDate(-1000), false);
  assert.equal(isPersonalScheduleDate(new Date(Number.NaN)), false);
  assert.equal(isPersonalScheduleDate(undefined), false);
});

test("a playlist without a date is a personal list only by its label", () => {
  assert.equal(isPersonalPlaylist({ scheduled: new Date(1980, 0, 2), label: "1980.01.02" }), true);
  assert.equal(isPersonalPlaylist({ scheduled: new Date(2026, 0, 2), label: "★ Easter" }), false);
  assert.equal(isPersonalPlaylist({ label: "★ Easter" }), true);
  assert.equal(isPersonalPlaylist({ label: "2026.01.02" }), false);
});

test("personal-list labels carry the star prefix", () => {
  assert.equal(personalLabel("  Easter "), "★ Easter");
  assert.equal(personalNameFromLabel("★ Easter"), "Easter");
  assert.equal(personalNameFromLabel("★Easter"), "Easter");
  assert.equal(personalNameFromLabel("1980.01.03"), "");
  assert.equal(hasPersonalLabel("★ Easter"), true);
  assert.equal(hasPersonalLabel("Easter"), false);
});

test("legacy label sorting puts personal lists after the dates", () => {
  const labels = ["★ Karácsony", "2026.11.14", "★ Alap", "2025.01.01"];
  const sorted = [...labels].sort((a, b) => -a.localeCompare(b));
  assert.deepEqual(sorted.slice(0, 2), ["2026.11.14", "2025.01.01"]);
});

test("personal-list names are validated", () => {
  assert.equal(validatePersonalName("  "), "empty");
  assert.equal(validatePersonalName("a/b"), "slash");
  assert.equal(validatePersonalName("x".repeat(81)), "tooLong");
  assert.equal(validatePersonalName("Húsvét 2"), null);
  assert.equal(samePersonalName("Húsvét", " husvet "), true);
  assert.equal(samePersonalName("Húsvét", "Karácsony"), false);
});

test("each personal list gets a free 1980s day; the search starts at a random day", () => {
  const first = () => 0;
  assert.equal(allocatePersonalDate([], first).getTime(), new Date(1980, 0, 1).getTime());
  const used = [new Date(1980, 0, 1), new Date(1980, 0, 2), new Date(2026, 0, 3), new Date(1980, 0, 4)];
  assert.equal(allocatePersonalDate(used, first).getTime(), new Date(1980, 0, 3).getTime());

  // The last slot is taken: the search wraps around to the first free one.
  const last = () => 0.9999999;
  const lastSlot = allocatePersonalDate([], last);
  assert.equal(allocatePersonalDate([lastSlot, new Date(1980, 0, 1)], last).getTime(), new Date(1980, 0, 2).getTime());

  for (let i = 0; i < 50; i++) {
    const allocated = allocatePersonalDate(used);
    assert.equal(allocated.getHours(), 0);
    assert.equal(isPersonalScheduleDate(allocated), true);
    assert.equal(
      used.some((date) => date.getTime() === allocated.getTime()),
      false
    );
  }
});

test("every allocated personal-list day starts at local midnight", () => {
  // In some time zones a daylight saving change skips 0:00 on a few 1980s days
  // (Europe/Budapest: 1980-04-06, 1981-03-29, 1982-03-28, 1983-03-27).
  for (let slot = 0; slot < 3650; slot++) {
    const allocated = allocatePersonalDate([], () => (slot + 0.5) / 3650);
    assert.equal(allocated.getHours(), 0, allocated.toString());
    assert.equal(allocated.getMinutes(), 0, allocated.toString());
  }
});

test("names replaced by an older client are restored from the stored profile", () => {
  const stored = [
    { scheduled: new Date("1980-01-01T23:00:00.000Z"), label: "★ Easter" },
    { scheduled: new Date("1980-01-02T23:00:00.000Z"), label: "★ Christmas" },
    { scheduled: new Date("2026-11-13T23:00:00.000Z"), label: "2026.11.14" },
  ];
  const incoming = [
    // Re-sent in another time zone by an older client, with a date label.
    { scheduled: new Date("1980-01-03T00:00:00.000Z"), label: "1980.01.03" },
    // A rename made by a new client stays.
    { scheduled: new Date("1980-01-01T23:00:00.000Z"), label: "★ Pentecost" },
    { scheduled: new Date("2026-11-13T23:00:00.000Z"), label: "2026.11.14" },
    // No stored personal list on that day: left alone.
    { scheduled: new Date("1980-02-01T00:00:00.000Z"), label: "1980.02.01" },
  ];
  assert.equal(restorePersonalLabels(incoming, stored), 1);
  assert.equal(incoming[0].label, "★ Christmas");
  assert.equal(incoming[0].scheduled.toISOString(), "1980-01-02T23:00:00.000Z");
  assert.equal(incoming[1].label, "★ Pentecost");
  assert.equal(incoming[2].label, "2026.11.14");
  assert.equal(incoming[3].label, "1980.02.01");
});

test("personal lists are shown with the lock, other labels as they are", () => {
  assert.equal(playlistDisplayLabel("★ Easter"), "🔒 Easter");
  assert.equal(playlistDisplayLabel("2026.12.13"), "2026.12.13");
});

test("other people's profiles are listed without personal lists", () => {
  const dated = { label: "2026.12.13", scheduled: new Date(2026, 11, 13), songs: [] };
  const personal = { label: "★ Easter", scheduled: new Date(1980, 0, 2), songs: [] };
  const undatedPersonal = { label: "★ Advent", songs: [] };
  const profile = { leaderId: "l", playlists: [dated, personal, undatedPersonal] };
  assert.deepEqual(withoutPersonalPlaylists(profile).playlists, [dated]);
  assert.equal(profile.playlists.length, 3, "the original profile stays as it is");
  const datedOnly = { leaderId: "l", playlists: [dated] };
  assert.equal(withoutPersonalPlaylists(datedOnly), datedOnly);
});
