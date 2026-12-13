import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyProfilePatch,
  chunkText,
  diffProfileDoc,
  effectiveProfileClientRights,
  formatSettingsProfilesRev,
  isEmptyProfilePatch,
  mergeProfileDocs,
  normalizeProfileClientRightsEntries,
  parsePpdProfilesRequest,
  parseSettingsProfileUpdateRequest,
  parseSettingsProfilesQueryResponse,
  parseSettingsProfilesRev,
  profileCreationOffered,
  profilePatchRequiredRights,
  splitProfilePatch,
  type SyncedProfileDoc,
} from "../settings-profiles-sync";

const doc = (settings: Record<string, unknown> = {}, extras: Record<string, unknown> = {}): SyncedProfileDoc => ({
  name: "Anna",
  color: "#111",
  settings,
  extras,
});

test("diff and apply round-trip, null being an ordinary value", () => {
  const base = doc(
    { theme: "dark", songLanguageFilter: ["hu"], selectedBackgroundImageId: "img" },
    { "client-view": { displaySettings: { a: 1, b: 2 } } }
  );
  const current = doc({ theme: "dark", songLanguageFilter: null, language: "en" }, { "client-view": { displaySettings: { a: 1, b: 3 } } });
  const patch = diffProfileDoc(base, current);
  assert.deepEqual(applyProfilePatch(base, patch), current);
  // Only the changed leaves travel.
  assert.deepEqual(patch.set?.map(([path]) => path.join(".")).sort(), [
    "extras.client-view.displaySettings.b",
    "settings.language",
    "settings.songLanguageFilter",
  ]);
  assert.deepEqual(patch.unset, [["settings", "selectedBackgroundImageId"]]);
  assert.ok(isEmptyProfilePatch(diffProfileDoc(current, current)));
  // apply does not mutate its input
  assert.equal(base.settings.theme, "dark");
  assert.deepEqual(base.settings.songLanguageFilter, ["hu"]);
});

test("three-way merge keeps both sides' changes; on the same key the host wins", () => {
  const base = doc({ theme: "dark", language: "hu", baseFontSize: 14 });
  const local = doc({ theme: "light", language: "hu", baseFontSize: 18 });
  const remote = doc({ theme: "dark", language: "en", baseFontSize: 16 });
  const { doc: merged, localPatch } = mergeProfileDocs(base, local, remote);
  assert.deepEqual(merged.settings, { theme: "light", language: "en", baseFontSize: 16 });
  assert.deepEqual(localPatch.set, [[["settings", "theme"], "light"]]);
});

test("split patches give the same result applied one after the other", () => {
  const base = doc({ chordProStyles: { light: { a: "x".repeat(50) }, dark: { b: 1 } }, theme: "dark", gone: 1 });
  const current = doc({ chordProStyles: { light: { a: "y".repeat(400), c: "z".repeat(400) }, dark: { b: 2 } }, theme: "light" });
  const patch = diffProfileDoc(base, current);
  const parts = splitProfilePatch(patch, 450);
  assert.ok(parts.length > 1);
  let result = base;
  for (const part of parts) result = applyProfilePatch(result, part);
  assert.deepEqual(result, current);

  // An oversized object value is replaced member by member.
  const whole = { set: [[["settings", "big"], { p: "a".repeat(300), q: "b".repeat(300) }]] as Array<[string[], unknown]> };
  const wholeParts = splitProfilePatch(whole, 400);
  assert.ok(wholeParts.length >= 2);
  let rebuilt = doc({ big: { old: true } });
  for (const part of wholeParts) rebuilt = applyProfilePatch(rebuilt, part);
  assert.deepEqual(rebuilt.settings.big, { p: "a".repeat(300), q: "b".repeat(300) });
});

test("required rights: name and color are a rename, the rest an edit", () => {
  assert.deepEqual(profilePatchRequiredRights({ set: [[["name"], "B"]] }), ["rename"]);
  assert.deepEqual(profilePatchRequiredRights({ set: [[["settings", "theme"], "x"]], unset: [["color"]] }), ["edit", "rename"]);
});

test("rights are everybody's plus the matching rows; the host itself may do everything", () => {
  const entries = normalizeProfileClientRightsEntries([
    { client: "Tablet@AA:BB:CC:DD:EE:FF", rights: ["create", "edit", "bogus"] },
    { client: "Phone@192.168.1.20", rights: ["delete"] },
    { client: "", rights: ["edit"] },
  ]);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0].rights, ["edit", "create"]);
  assert.deepEqual(
    effectiveProfileClientRights({ kind: "web", id: "aa-bb-cc-dd-ee-ff", mac: "aa-bb-cc-dd-ee-ff", ip: "192.168.1.5" }, ["rename"], entries),
    ["edit", "rename", "create"]
  );
  assert.deepEqual(effectiveProfileClientRights({ kind: "web", id: "192.168.1.20", ip: "192.168.1.20" }, [], entries), ["delete"]);
  assert.deepEqual(effectiveProfileClientRights({ kind: "web", id: "10.0.0.1", ip: "10.0.0.1" }, [], entries), []);
  assert.deepEqual(
    effectiveProfileClientRights({ kind: "ppd", peer: { deviceId: "pp-1", address: "192.168.1.20", transport: "udp" } }, [], entries),
    ["delete"]
  );
  assert.deepEqual(effectiveProfileClientRights({ kind: "local" }, [], []), ["edit", "rename", "create", "delete"]);
});

test("revision string carries host and counter; nothing shared means empty", () => {
  assert.equal(formatSettingsProfilesRev("h1", 7, 2), "h1:7");
  assert.equal(formatSettingsProfilesRev("h1", 7, 0), "");
  // A host sharing nothing still announces itself when a client may create a profile.
  assert.equal(formatSettingsProfilesRev("h1", 7, 0, true), "h1:7");
  assert.equal(profileCreationOffered(["edit"], []), false);
  assert.equal(profileCreationOffered(["create"], []), true);
  assert.equal(profileCreationOffered([], [{ client: "10.0.0.5", rights: ["create"] }]), true);
  assert.deepEqual(parseSettingsProfilesRev("h1:7"), { hostId: "h1", rev: 7 });
  assert.equal(parseSettingsProfilesRev(""), null);
  assert.equal(parseSettingsProfilesRev("h1:x"), null);
});

test("wire validators reject malformed input", () => {
  assert.equal(parseSettingsProfilesQueryResponse({ hostId: "h", hostName: "", rev: 1, rights: [], ids: [] }), null);
  const parsed = parseSettingsProfilesQueryResponse({
    hostId: "h",
    hostName: "Host",
    rev: 3,
    rights: ["edit", "nope"],
    ids: ["a"],
    profiles: [
      { id: "a", rev: 3, share: "edit", doc: doc() },
      { id: "b", rev: 1, share: "weird", doc: doc() },
    ],
  });
  assert.deepEqual(parsed?.rights, ["edit"]);
  assert.equal(parsed?.profiles.length, 1);
  assert.equal(parseSettingsProfileUpdateRequest({ op: "patch", hostId: "h", id: "a", baseRev: 1, patch: { set: [[[], 1]] } }), null);
  assert.ok(parseSettingsProfileUpdateRequest({ op: "delete", hostId: "h", id: "a" }));
  assert.deepEqual(parsePpdProfilesRequest({ kind: "get", id: "a", rev: 2, chunk: 0 }), { kind: "get", id: "a", rev: 2, chunk: 0 });
  assert.equal(parsePpdProfilesRequest({ kind: "get", id: "a", rev: -1, chunk: 0 }), null);
});

test("chunkText splits and rejoins", () => {
  const text = "x".repeat(25);
  assert.deepEqual(chunkText("abc", 10), ["abc"]);
  assert.equal(chunkText(text, 10).length, 3);
  assert.equal(chunkText(text, 10).join(""), text);
});
