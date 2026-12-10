import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createStoreFixture, tick } from "../../../../tests/support/clientViewStoreFixture";
import {
  CLIENT_VIEW_PROFILE_PARTICIPANT,
  createSettingsProfile,
  mutateSettingsProfiles,
  switchSettingsProfile,
} from "../../../services/settingsProfiles";
import { DEFAULT_SETTINGS_PROFILE_ID } from "../../../services/settingsProfileModel";

type Fixture = Awaited<ReturnType<typeof createStoreFixture>>;
let fixture: Fixture | null = null;
afterEach(() => {
  fixture?.dispose();
  fixture = null;
});

const lamp = (f: Fixture) => {
  const { highlightOn, highlightControl } = f.state();
  return highlightControl ? "control" : highlightOn ? "on" : "off";
};

test("leader mode and the highlight lamp belong to the settings profile", async () => {
  const f = (fixture = await createStoreFixture({ capabilities: { leaderModeAvailable: true, canControlDisplay: true } }));
  f.store.toggleLeaderMode(true);
  f.store.toggleHighlight();
  assert.equal(lamp(f), "control");

  createSettingsProfile({ name: "B", color: "#123456", source: "defaults", account: null });
  assert.equal(f.state().leaderMode, false);
  assert.equal(lamp(f), "off");
  assert.deepEqual(f.fake.callsTo("setLeaderMode").at(-1), [false]);

  switchSettingsProfile(DEFAULT_SETTINGS_PROFILE_ID);
  assert.equal(f.state().leaderMode, true);
  assert.equal(lamp(f), "control");
  assert.deepEqual(f.fake.callsTo("setLeaderMode").at(-1), [true]);
});

test("a follower's stored highlight control is only re-verified silently on a switch", async () => {
  const f = (fixture = await createStoreFixture({ mode: "Client", capabilities: { leaderModeAvailable: true } }));
  const id = createSettingsProfile({ name: "B", color: "#123456", source: "defaults", account: null, activate: false });
  mutateSettingsProfiles((state) => ({
    ...state,
    profiles: state.profiles.map((profile) =>
      profile.id === id
        ? { ...profile, extras: { [CLIENT_VIEW_PROFILE_PARTICIPANT]: { leaderMode: true, highlightOn: true, highlightControl: true } } }
        : profile
    ),
  }));

  switchSettingsProfile(id);
  await tick();
  assert.equal(f.state().leaderMode, true);
  // The fake leader grants nothing: the lamp stays on without control, and the
  // leader was never asked (verifyOnly).
  assert.equal(lamp(f), "on");
  assert.deepEqual(f.fake.callsTo("auth.requestHighlightPermission"), [[true]]);
});

for (const snapshot of [undefined, { version: 3, settingsProfileId: "active", leaderMode: false, highlightOn: false }]) {
  test(`client-view entry uses the active profile ${snapshot ? "over an outdated snapshot of the same profile" : "without a previous view snapshot"}`, async () => {
    const f = (fixture = await createStoreFixture({
      ...(snapshot ? { preferences: { "client-view-state": JSON.stringify(snapshot) } } : {}),
      window: {
        storage: {
          "pp-settings-profiles": JSON.stringify({
            version: 1,
            activeId: "active",
            profiles: [
              {
                id: "active",
                name: "Anna",
                color: "#123456",
                extras: { [CLIENT_VIEW_PROFILE_PARTICIPANT]: { leaderMode: true, highlightOn: true } },
              },
            ],
          }),
        },
      },
    }));
    assert.equal(f.state().leaderMode, true);
    assert.equal(lamp(f), "on");
  });
}

test("a highlight grant requested by one profile does not turn on the next profile's lamp", async () => {
  const f = (fixture = await createStoreFixture({ mode: "Client" }));
  let grant = (_granted: boolean) => {};
  f.fake.api.auth.requestHighlightPermission = () => new Promise<boolean>((resolve) => (grant = resolve));
  const request = f.store.requestHighlightPermission();
  assert.equal(f.state().highlightPending, true);

  createSettingsProfile({ name: "B", color: "#123456", source: "defaults", account: null });
  assert.equal(f.state().highlightPending, false);
  grant(true);
  await request;
  assert.equal(lamp(f), "off");
});

test("switching leader mode on after the highlight puts the highlight in control", async () => {
  const f = (fixture = await createStoreFixture({ mode: "Client", capabilities: { leaderModeAvailable: true } }));
  f.store.toggleHighlight();
  assert.equal(lamp(f), "on");

  f.store.toggleLeaderMode(true);
  f.fake.emitCapabilities({ canControlDisplay: true });
  assert.equal(lamp(f), "control");

  // Losing the right keeps control only with the leader's grant (silent verify).
  f.store.toggleLeaderMode(false);
  f.fake.emitCapabilities({ canControlDisplay: false });
  await tick();
  assert.equal(lamp(f), "on");
  assert.deepEqual(f.fake.callsTo("auth.requestHighlightPermission").at(-1), [true]);
});

test("a profile restoring a visible highlight where the display may be controlled restores control", async () => {
  const f = (fixture = await createStoreFixture({ mode: "Client", capabilities: { leaderModeAvailable: true, canControlDisplay: true } }));
  const id = createSettingsProfile({ name: "B", color: "#123456", source: "defaults", account: null, activate: false });
  mutateSettingsProfiles((state) => ({
    ...state,
    profiles: state.profiles.map((profile) =>
      profile.id === id
        ? { ...profile, extras: { [CLIENT_VIEW_PROFILE_PARTICIPANT]: { leaderMode: true, highlightOn: true, highlightControl: false } } }
        : profile
    ),
  }));

  switchSettingsProfile(id);
  await tick();
  assert.equal(lamp(f), "control");
  assert.deepEqual(f.fake.callsTo("auth.requestHighlightPermission"), []);
});

for (const highlightControl of [false, true]) {
  test(`a reload restoring the highlight (control: ${highlightControl}) in leader mode starts in control`, async () => {
    const f = (fixture = await createStoreFixture({
      mode: "Client",
      capabilities: { leaderModeAvailable: true, canControlDisplay: true },
      preferences: {
        "client-view-state": JSON.stringify({ version: 3, leaderMode: true, highlightOn: true, highlightControl }),
      },
    }));
    await tick();
    assert.equal(lamp(f), "control");
  });
}
