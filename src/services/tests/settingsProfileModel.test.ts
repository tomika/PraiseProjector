import { test } from "node:test";
import assert from "node:assert/strict";
import type { Settings } from "../../types";
import {
  DEFAULT_SETTINGS_PROFILE_ID,
  addSettingsProfileState,
  cycledSettingsProfileId,
  exportSettingsProfiles,
  findBoundSettingsProfile,
  importSettingsProfilesState,
  keyScope,
  parseSettingsProfilesFile,
  profileKeysOf,
  setSettingsKeyScopeState,
  updateSettingsProfileState,
  initialSettingsProfilesState,
  normalizeSettingsProfilesState,
  recordSettingsProfileExtraState,
  removeSettingsProfileState,
  switchSettingsProfileState,
  validateSettingsProfileName,
  withProfileSettings,
} from "../settingsProfileModel";
import { missingProfileSettingDescriptors } from "../../components/settings/profiles/profileSettingDescriptors";

const current = (): Partial<Settings> => ({
  theme: "dark",
  clientViewListRowFontSize: 18,
  webServerPort: 19740,
  displayMonitorId: "m1",
  clientViewKeepOptionsOpenInLandscape: false,
  // The interface language: profile level by default.
  language: "hu",
  // A full view setting: device level by default.
  baseFontSize: 14,
});

test("normalize falls back to one default profile and repairs the active id", () => {
  assert.deepEqual(normalizeSettingsProfilesState(null), initialSettingsProfilesState());
  const state = normalizeSettingsProfilesState({
    activeId: "missing",
    profiles: [
      { id: "a", name: "Anna", color: "#111", settings: { theme: "light", webServerPort: 1 }, extras: { x: 1 } },
      { id: "a", name: "Duplicate" },
      { name: "no id" },
    ],
  });
  assert.equal(state.activeId, "a");
  assert.equal(state.profiles.length, 1);
  // Device-level keys never get into a profile.
  assert.deepEqual(state.profiles[0].settings, { theme: "light" });
});

test("withProfileSettings keeps device keys and drops profile keys the profile lacks", () => {
  const next = withProfileSettings(current(), { theme: "light" });
  assert.deepEqual(next, { webServerPort: 19740, displayMonitorId: "m1", baseFontSize: 14, theme: "light" });
});

test("switch stores the left profile and applies the target", () => {
  let state = initialSettingsProfilesState();
  state = addSettingsProfileState(state, { id: "b", name: "Béla", color: "#222", source: "defaults" }, current(), {});
  const result = switchSettingsProfileState(state, current(), { "client-view": { zoom: 2 } }, "b");
  assert.ok(result);
  assert.equal(result.state.activeId, "b");
  const left = result.state.profiles.find((p) => p.id === DEFAULT_SETTINGS_PROFILE_ID)!;
  assert.deepEqual(left.settings, { theme: "dark", language: "hu", clientViewListRowFontSize: 18, clientViewKeepOptionsOpenInLandscape: false });
  assert.deepEqual(left.extras, { "client-view": { zoom: 2 } });
  // The defaults profile holds nothing: only device keys remain.
  assert.deepEqual(result.settings, { webServerPort: 19740, displayMonitorId: "m1", baseFontSize: 14 });

  // Switching back restores the stored values over the (possibly changed) device keys.
  const back = switchSettingsProfileState(result.state, { ...result.settings, webServerPort: 8080, theme: "light" }, {}, DEFAULT_SETTINGS_PROFILE_ID);
  assert.ok(back);
  assert.deepEqual(back.settings, {
    webServerPort: 8080,
    displayMonitorId: "m1",
    baseFontSize: 14,
    theme: "dark",
    language: "hu",
    clientViewListRowFontSize: 18,
    clientViewKeepOptionsOpenInLandscape: false,
  });
  assert.deepEqual(back.state.profiles.find((p) => p.id === "b")!.settings, { theme: "light" });
  assert.deepEqual(back.target.extras, { "client-view": { zoom: 2 } });
});

test("switch to the active or an unknown profile does nothing", () => {
  const state = initialSettingsProfilesState();
  assert.equal(switchSettingsProfileState(state, current(), {}, DEFAULT_SETTINGS_PROFILE_ID), null);
  assert.equal(switchSettingsProfileState(state, current(), {}, "nope"), null);
});

test("a copy starts with the current values and participant state", () => {
  let state = recordSettingsProfileExtraState(initialSettingsProfilesState(), "client-view", { zoom: 1 });
  state = addSettingsProfileState(state, { id: "c", name: " Cili ", color: "#333", source: "current" }, current(), { other: true });
  const copy = state.profiles.find((p) => p.id === "c")!;
  assert.equal(copy.name, "Cili");
  assert.deepEqual(copy.settings, { theme: "dark", language: "hu", clientViewListRowFontSize: 18, clientViewKeepOptionsOpenInLandscape: false });
  assert.deepEqual(copy.extras, { "client-view": { zoom: 1 }, other: true });
  assert.equal(state.activeId, DEFAULT_SETTINGS_PROFILE_ID);
});

test("names must be non-empty and unique (case-insensitive)", () => {
  const state = addSettingsProfileState(initialSettingsProfilesState(), { id: "d", name: "Dóra", color: "#444", source: "defaults" }, {}, {});
  assert.equal(validateSettingsProfileName(state, "  "), "empty");
  assert.equal(validateSettingsProfileName(state, "dóra "), "taken");
  assert.equal(validateSettingsProfileName(state, "Dóra", "d"), null);
  assert.equal(validateSettingsProfileName(state, "Ede"), null);
});

test("the active and the last profile cannot be removed", () => {
  const single = initialSettingsProfilesState();
  assert.equal(removeSettingsProfileState(single, DEFAULT_SETTINGS_PROFILE_ID), single);
  const two = addSettingsProfileState(single, { id: "e", name: "Ede", color: "#555", source: "defaults" }, {}, {});
  assert.equal(removeSettingsProfileState(two, DEFAULT_SETTINGS_PROFILE_ID), two);
  assert.deepEqual(
    removeSettingsProfileState(two, "e").profiles.map((p) => p.id),
    [DEFAULT_SETTINGS_PROFILE_ID]
  );
});

test("a key moved to the profiles is seeded with the current value; moved back it is dropped", () => {
  let state = addSettingsProfileState(initialSettingsProfilesState(), { id: "f", name: "Feri", color: "#666", source: "defaults" }, {}, {});
  assert.equal(keyScope(state, "textColor"), "device");
  state = setSettingsKeyScopeState(state, "textColor", "profile", "#ffffff", DEFAULT_SETTINGS_PROFILE_ID);
  assert.equal(keyScope(state, "textColor"), "profile");
  assert.ok(profileKeysOf(state).includes("textColor"));
  assert.equal(state.profiles.find((p) => p.id === "f")!.settings.textColor, "#ffffff");
  assert.equal(state.profiles.find((p) => p.id === DEFAULT_SETTINGS_PROFILE_ID)!.settings.textColor, undefined);

  // A switch now carries the key.
  const switched = switchSettingsProfileState(state, { textColor: "#000000", webServerPort: 1 }, {}, "f")!;
  assert.deepEqual(switched.settings, { webServerPort: 1, textColor: "#ffffff" });

  const back = setSettingsKeyScopeState(switched.state, "textColor", "device", undefined, "f");
  assert.deepEqual(back.scope, {});
  assert.ok(back.profiles.every((p) => p.settings.textColor === undefined));
  // Theme made shared: a switch keeps the current theme.
  const shared = setSettingsKeyScopeState(back, "theme", "device", undefined, "f");
  const kept = switchSettingsProfileState(shared, { theme: "dark" }, {}, DEFAULT_SETTINGS_PROFILE_ID)!;
  assert.equal(kept.settings.theme, "dark");
});

test("export and import round trip under new ids with unique names", () => {
  let state = addSettingsProfileState(initialSettingsProfilesState(), { id: "g", name: "Gabi", color: "#777", source: "defaults" }, {}, {});
  state = updateSettingsProfileState(state, "g", { bindUser: "gabi", bindLeaderId: "L1" });
  const file = exportSettingsProfiles(
    [{ ...state.profiles[1], settings: { theme: "light", textColor: "#123456" }, extras: { "client-view": { a: 1 } } }],
    (p) => p.name,
    new Date("2026-12-09T00:00:00Z")
  );
  assert.equal(file.profiles[0].name, "Gabi");
  assert.equal("bindUser" in file.profiles[0], false);
  const parsed = parseSettingsProfilesFile(
    JSON.stringify({ ...file, profiles: [{ ...file.profiles[0], settings: { ...file.profiles[0].settings, webServerPort: 5 } }] })
  );
  assert.ok(parsed.ok);
  // Device keys never come in.
  assert.deepEqual(parsed.profiles[0].settings, { theme: "light", textColor: "#123456" });
  const ids = ["n1"];
  const imported = importSettingsProfilesState(state, parsed.profiles, () => ids.shift()!);
  assert.deepEqual(imported.ids, ["n1"]);
  assert.equal(imported.state.profiles.find((p) => p.id === "n1")!.name, "Gabi (2)");
  assert.deepEqual(parseSettingsProfilesFile("{}"), { ok: false, error: "invalid" });
  assert.deepEqual(parseSettingsProfilesFile("not json"), { ok: false, error: "invalid" });
});

test("bindings find their profile; cycling wraps around", () => {
  let state = addSettingsProfileState(initialSettingsProfilesState(), { id: "h", name: "Hédi", color: "#888", source: "defaults" }, {}, {});
  state = updateSettingsProfileState(state, "h", { bindUser: "Hedi@Example.com", bindLeaderId: "L2" });
  assert.equal(findBoundSettingsProfile(state, { user: "hedi@example.com" })?.id, "h");
  assert.equal(findBoundSettingsProfile(state, { leaderId: "L2" })?.id, "h");
  assert.equal(findBoundSettingsProfile(state, { user: "other", leaderId: "L3" }), null);
  assert.equal(updateSettingsProfileState(state, "h", { bindUser: "" }).profiles[1].bindUser, undefined);
  assert.equal(cycledSettingsProfileId(state, 1), "h");
  assert.equal(cycledSettingsProfileId(state, -1), "h");
  assert.equal(cycledSettingsProfileId(initialSettingsProfilesState(), 1), null);
});

test("every eligible setting has a descriptor on the Profiles page", () => {
  assert.deepEqual(missingProfileSettingDescriptors(), []);
});
