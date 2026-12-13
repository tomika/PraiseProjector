import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { installFakeWindow, type FakeWindow } from "../../../../tests/support/browserEnv";
import {
  acceptCloudProfileChange,
  buildCloudProfileDoc,
  parseCloudProfilesSyncRequest,
  parseCloudProfilesSyncResponse,
  type CloudProfilesSyncRequest,
  type CloudProfilesSyncResponse,
} from "../../../../common/settings-profiles-cloud";
import type { SyncedProfileDoc } from "../../../../common/settings-profiles-sync";
import {
  SETTINGS_PROFILE_ACCOUNT_DETACHED_EVENT,
  applySettingsProfilesSync,
  countPendingSettingsProfileChanges,
  listPendingSettingsProfileChanges,
  revertSettingsProfileChange,
  type SettingsProfilesSyncSummary,
  prepareSettingsProfilesSync,
  reconcileSettingsProfilesAccount,
  resetSettingsProfilesAccountForTests,
  trackSettingsProfileChanges,
} from "../accountProfiles";
import {
  createSettingsProfile,
  deleteSettingsProfile,
  mutateSettingsProfiles,
  readSettingsProfiles,
  switchSettingsProfile,
  updateSettingsProfile,
} from "../../settingsProfiles";
import { readPersistedSettings, writePersistedSettings } from "../../settingsStore";

// ── pure parts ───────────────────────────────────────────────────────────────

const doc = (settings: Record<string, unknown>, extras: Record<string, unknown> = {}): SyncedProfileDoc => ({
  name: "Anna",
  color: "#4a7bd0",
  settings,
  extras,
});

test("the uploaded document keeps what this device does not manage", () => {
  const base = { ...doc({ theme: "dark", futureKey: 7, language: "hu" }, { "client-view": { a: 1, newer: true }, other: { x: 1 } }), extra: "v2" };
  const built = buildCloudProfileDoc(doc({ theme: "light" }, { "client-view": { a: 2 } }), base, ["theme", "baseFontSize"], ["client-view"]);
  assert.deepEqual(built.settings, { futureKey: 7, language: "hu", theme: "light" });
  // A known participant's unwritten fields and an unknown participant survive.
  assert.deepEqual(built.extras, { "client-view": { a: 2, newer: true }, other: { x: 1 } });
  assert.equal((built as unknown as Record<string, unknown>).extra, "v2");
});

test("a managed key or participant missing locally is removed (reset to the default)", () => {
  const built = buildCloudProfileDoc(doc({}), doc({ theme: "dark" }, { "client-view": { a: 1 } }), ["theme"], ["client-view"]);
  assert.deepEqual(built.settings, {});
  assert.deepEqual(built.extras, {});
});

test("the server keeps the later change; a future time counts as now", () => {
  assert.equal(acceptCloudProfileChange(undefined, { id: "p", modified: 5, doc: doc({}) }, 100), 5);
  assert.equal(acceptCloudProfileChange(undefined, { id: "p", modified: 5, deleted: true }, 100), null);
  assert.equal(acceptCloudProfileChange({ modified: 5 }, { id: "p", modified: 5, doc: doc({}) }, 100), null);
  assert.equal(acceptCloudProfileChange({ modified: 5 }, { id: "p", modified: 6, deleted: true }, 100), 6);
  assert.equal(acceptCloudProfileChange({ modified: 5 }, { id: "p", modified: 500, doc: doc({}) }, 100), 100);
});

test("malformed wire parts are refused", () => {
  assert.equal(parseCloudProfilesSyncRequest({ since: -1, changes: [] }), null);
  assert.equal(parseCloudProfilesSyncRequest({ since: 0, changes: [{ id: "bad id", modified: 1, deleted: true }] }), null);
  assert.equal(parseCloudProfilesSyncRequest({ since: 0, changes: [{ id: "p", modified: 1 }] }), null);
  assert.ok(parseCloudProfilesSyncRequest({ since: 3, changes: [{ id: "p-1", modified: 1, doc: doc({}) }] }));
  assert.equal(parseCloudProfilesSyncResponse(undefined), null);
});

// ── two devices and an in-memory server ──────────────────────────────────────

/** The server side of `sync_settings_profiles` (server/pp-settings-profiles.ts), in memory. */
class FakeCloud {
  version = 0;
  now = 10 ** 13;
  rows = new Map<string, { modified: number; deleted: boolean; doc?: SyncedProfileDoc; version: number }>();

  sync(request: CloudProfilesSyncRequest): CloudProfilesSyncResponse {
    const since = request.since > this.version ? 0 : request.since;
    let wrote = false;
    for (const change of request.changes) {
      const row = this.rows.get(change.id);
      if (row?.deleted && change.deleted) continue;
      const modified = acceptCloudProfileChange(row, change, this.now);
      if (modified === null) continue;
      if (!wrote) this.version++;
      wrote = true;
      this.rows.set(change.id, {
        modified,
        deleted: !!change.deleted,
        doc: change.doc ? JSON.parse(JSON.stringify(change.doc)) : undefined,
        version: this.version,
      });
    }
    const uploaded = new Set(request.changes.map((change) => change.id));
    const profiles = [...this.rows.entries()]
      .filter(([id, row]) => row.version > since || uploaded.has(id))
      .map(([id, row]) => (row.deleted ? { id, modified: row.modified, deleted: true as const } : { id, modified: row.modified, doc: row.doc! }));
    return JSON.parse(JSON.stringify({ version: this.version, profiles }));
  }
}

const LOGIN = "anna@example";
let cloud: FakeCloud;
let laptop: FakeWindow;
let tablet: FakeWindow;
let restores: Array<() => void> = [];

function on<T>(target: FakeWindow, work: () => T): T {
  const globals = globalThis as Record<string, unknown>;
  const previous = { window: globals.window, localStorage: globals.localStorage };
  globals.window = target;
  globals.localStorage = target.localStorage;
  try {
    return work();
  } finally {
    globals.window = previous.window;
    globals.localStorage = previous.localStorage;
  }
}

/** Signs `login` in on a device (the account module is per process: re-entered for every device). */
function signIn(device: FakeWindow, login = LOGIN): void {
  on(device, () => reconcileSettingsProfilesAccount(login));
}

function sync(device: FakeWindow, options: { oldServer?: boolean; skip?: ReadonlySet<string> } = {}): SettingsProfilesSyncSummary {
  return on(device, () => {
    reconcileSettingsProfilesAccount(LOGIN);
    const request = prepareSettingsProfilesSync(LOGIN, options.skip);
    assert.ok(request);
    const response = cloud.sync(request);
    return applySettingsProfilesSync(LOGIN, request, options.oldServer ? null : response);
  });
}

function profileNamed(device: FakeWindow, name: string) {
  return on(device, () => readSettingsProfiles().profiles.find((profile) => profile.name === name));
}

function createAccountProfile(device: FakeWindow, name: string, theme: string, now: number): string {
  return on(device, () => {
    const id = createSettingsProfile({ name, color: "#4a7bd0", source: "defaults", activate: false });
    mutateSettingsProfiles((state) => ({
      ...state,
      profiles: state.profiles.map((profile) => (profile.id === id ? { ...profile, settings: { theme: theme as never } } : profile)),
    }));
    trackSettingsProfileChanges(now);
    return id;
  });
}

function setTheme(device: FakeWindow, id: string, theme: string, now: number): void {
  on(device, () => {
    mutateSettingsProfiles((state) => ({
      ...state,
      profiles: state.profiles.map((profile) =>
        profile.id === id ? { ...profile, settings: { ...profile.settings, theme: theme as never } } : profile
      ),
    }));
    trackSettingsProfileChanges(now);
  });
}

beforeEach(() => {
  cloud = new FakeCloud();
  const a = installFakeWindow();
  const b = installFakeWindow();
  laptop = a.window;
  tablet = b.window;
  restores = [b.restore, a.restore];
  resetSettingsProfilesAccountForTests();
});

afterEach(() => {
  resetSettingsProfilesAccountForTests();
  for (const restore of restores) restore();
});

test("an account profile created on one device appears on the other", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  assert.equal(profileNamed(laptop, "Anna")?.account, LOGIN);
  sync(laptop);
  signIn(tablet);
  sync(tablet);
  const copy = profileNamed(tablet, "Anna");
  assert.equal(copy?.id, id);
  assert.equal(copy?.account, LOGIN);
  assert.equal(copy?.settings.theme, "light");
  // Nothing is pending on either side afterwards.
  assert.deepEqual(on(tablet, () => prepareSettingsProfilesSync(LOGIN))?.changes, []);
  assert.deepEqual(on(laptop, () => prepareSettingsProfilesSync(LOGIN))?.changes, []);
});

test("device profiles stay on their device", () => {
  signIn(laptop);
  on(laptop, () => createSettingsProfile({ name: "Projector", color: "#000", source: "defaults", activate: false, account: null }));
  sync(laptop);
  signIn(tablet);
  sync(tablet);
  assert.equal(profileNamed(tablet, "Projector"), undefined);
});

test("the later change wins on both devices, whichever syncs first", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  signIn(tablet);
  sync(tablet);

  setTheme(tablet, id, "dark", 3000); // later
  setTheme(laptop, id, "auto", 2000); // earlier, but uploaded first
  sync(laptop);
  sync(tablet);
  sync(laptop);
  assert.equal(profileNamed(laptop, "Anna")?.settings.theme, "dark");
  assert.equal(profileNamed(tablet, "Anna")?.settings.theme, "dark");
});

test("an earlier local change loses to a newer one already on the server", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  signIn(tablet);
  sync(tablet);

  setTheme(tablet, id, "dark", 3000);
  sync(tablet);
  setTheme(laptop, id, "auto", 2000);
  sync(laptop);
  assert.equal(profileNamed(laptop, "Anna")?.settings.theme, "dark");
  assert.deepEqual(on(laptop, () => prepareSettingsProfilesSync(LOGIN))?.changes, []);
});

test("a deletion reaches the other device", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  signIn(tablet);
  sync(tablet);

  on(laptop, () => {
    assert.ok(deleteSettingsProfile(id));
    trackSettingsProfileChanges(2000);
  });
  sync(laptop);
  assert.equal(cloud.rows.get(id)?.deleted, true);
  sync(tablet);
  assert.equal(profileNamed(tablet, "Anna"), undefined);
});

test("reverting to the last synced value during an upload stays pending", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  setTheme(laptop, id, "dark", 2000);
  const sent = on(laptop, () => prepareSettingsProfilesSync(LOGIN))!;
  // Another device synced an edit before this upload was handled.
  cloud.sync({ since: 0, changes: [{ id, modified: 2500, doc: doc({ theme: "auto" }) }] });
  const response = cloud.sync(sent);

  setTheme(laptop, id, "light", 3000);
  on(laptop, () => applySettingsProfilesSync(LOGIN, sent, response));

  assert.equal(profileNamed(laptop, "Anna")?.settings.theme, "light");
  assert.equal(on(laptop, () => prepareSettingsProfilesSync(LOGIN))?.changes[0]?.modified, 3000);
  sync(laptop);
  assert.equal(cloud.rows.get(id)?.doc?.settings.theme, "light");
  assert.deepEqual(on(laptop, () => prepareSettingsProfilesSync(LOGIN))?.changes, []);
});

test("deleting a new profile during its first upload also deletes the cloud copy", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  const sent = on(laptop, () => prepareSettingsProfilesSync(LOGIN))!;
  cloud.sync(sent);
  cloud.sync({ since: 0, changes: [{ id, modified: 1500, doc: doc({ theme: "dark" }) }] });
  const response = cloud.sync(sent);

  on(laptop, () => {
    assert.ok(deleteSettingsProfile(id));
    trackSettingsProfileChanges(2000);
    applySettingsProfilesSync(LOGIN, sent, response);
  });

  assert.equal(profileNamed(laptop, "Anna"), undefined);
  assert.deepEqual(on(laptop, () => prepareSettingsProfilesSync(LOGIN))?.changes, [{ id, modified: 2000, deleted: true }]);
  sync(laptop);
  assert.equal(cloud.rows.get(id)?.deleted, true);
  assert.equal(profileNamed(laptop, "Anna"), undefined);
});

test("a retried deletion clears if an interrupted creation never reached the server", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  on(laptop, () => {
    assert.equal(prepareSettingsProfilesSync(LOGIN)?.changes.length, 1);
    assert.ok(deleteSettingsProfile(id));
    trackSettingsProfileChanges(2000);
    assert.deepEqual(prepareSettingsProfilesSync(LOGIN)?.changes, [{ id, modified: 2000, deleted: true }]);
  });
  sync(laptop);
  assert.deepEqual(on(laptop, () => prepareSettingsProfilesSync(LOGIN))?.changes, []);
  assert.equal(cloud.rows.size, 0);
});

test("an edit made after the deletion brings the profile back", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  signIn(tablet);
  sync(tablet);

  on(laptop, () => {
    deleteSettingsProfile(id);
    trackSettingsProfileChanges(2000);
  });
  sync(laptop);
  setTheme(tablet, id, "dark", 3000); // edited offline, after the deletion
  sync(tablet);
  assert.equal(cloud.rows.get(id)?.deleted, false);
  sync(laptop);
  assert.equal(profileNamed(laptop, "Anna")?.settings.theme, "dark");
});

test("an edit made before the deletion does not survive it", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  signIn(tablet);
  sync(tablet);

  setTheme(tablet, id, "dark", 1500);
  on(laptop, () => {
    deleteSettingsProfile(id);
    trackSettingsProfileChanges(2000);
  });
  sync(laptop);
  sync(tablet);
  assert.equal(profileNamed(tablet, "Anna"), undefined);
  assert.equal(cloud.rows.get(id)?.deleted, true);
});

test("the active profile deleted elsewhere stays here as a device profile", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  signIn(tablet);
  sync(tablet);
  on(tablet, () => switchSettingsProfile(id));
  on(tablet, () => trackSettingsProfileChanges(1100));

  on(laptop, () => {
    deleteSettingsProfile(id);
    trackSettingsProfileChanges(2000);
  });
  sync(laptop);
  sync(tablet);
  const kept = profileNamed(tablet, "Anna");
  assert.ok(kept);
  assert.equal(kept.account, undefined);
  assert.equal(kept.detachedFromAccount, LOGIN);
  assert.ok(tablet.events.includes(SETTINGS_PROFILE_ACCOUNT_DETACHED_EVENT));
  assert.equal(
    on(tablet, () => readSettingsProfiles().activeId),
    id
  );
  // The device copy is not uploaded again.
  assert.deepEqual(on(tablet, () => prepareSettingsProfilesSync(LOGIN))?.changes, []);
});

test("making a profile a device profile deletes it from the account", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  on(laptop, () => {
    updateSettingsProfile(id, { account: null });
    trackSettingsProfileChanges(2000);
  });
  sync(laptop);
  assert.equal(cloud.rows.get(id)?.deleted, true);
  assert.ok(profileNamed(laptop, "Anna"));
});

test("a later cloud deletion leaves a device-only copy alone", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  on(laptop, () => {
    updateSettingsProfile(id, { account: null });
    trackSettingsProfileChanges(2000);
  });
  sync(laptop);

  cloud.sync({ since: 0, changes: [{ id, modified: 3000, doc: doc({ theme: "dark" }) }] });
  cloud.sync({ since: 0, changes: [{ id, modified: 4000, deleted: true }] });
  sync(laptop);
  assert.equal(profileNamed(laptop, "Anna")?.settings.theme, "light");
  assert.equal(profileNamed(laptop, "Anna")?.account, undefined);
});

test("signing out parks the account's profiles; signing in brings them back active", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  on(laptop, () => {
    writePersistedSettings({ theme: "auto" });
    switchSettingsProfile(id);
  });
  assert.equal(
    on(laptop, () => readPersistedSettings().theme),
    "light"
  );

  signIn(laptop, "");
  assert.equal(profileNamed(laptop, "Anna"), undefined);
  assert.equal(
    on(laptop, () => readSettingsProfiles().activeId),
    "default"
  );
  assert.equal(
    on(laptop, () => readPersistedSettings().theme),
    "auto"
  );

  // Another account does not see them either, and they are not deleted from the account.
  signIn(laptop, "bob");
  assert.equal(profileNamed(laptop, "Anna"), undefined);

  signIn(laptop);
  assert.equal(profileNamed(laptop, "Anna")?.id, id);
  assert.equal(
    on(laptop, () => readSettingsProfiles().activeId),
    id
  );
  assert.equal(
    on(laptop, () => readPersistedSettings().theme),
    "light"
  );
  sync(laptop);
  assert.equal(cloud.rows.get(id)?.deleted, false);
});

test("an older server leaves the changes pending", () => {
  signIn(laptop);
  createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop, { oldServer: true });
  assert.equal(on(laptop, () => prepareSettingsProfilesSync(LOGIN))?.changes.length, 1);
});

test("an unknown setting from a newer version survives an edit here", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  // A newer version on another device adds a key this version does not know.
  const row = cloud.rows.get(id)!;
  cloud.version++;
  cloud.rows.set(id, { ...row, modified: 1500, version: cloud.version, doc: { ...row.doc!, settings: { ...row.doc!.settings, futureKey: 42 } } });
  sync(laptop);
  setTheme(laptop, id, "dark", 2000);
  sync(laptop);
  assert.deepEqual(cloud.rows.get(id)?.doc?.settings, { theme: "dark", futureKey: 42 });
});

// ── what the synchronization dialog shows and decides ───────────────────────

test("the pending changes are listed by kind and counted", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  on(laptop, () => {
    assert.equal(countPendingSettingsProfileChanges(), 1);
    const [pending] = listPendingSettingsProfileChanges(LOGIN);
    assert.equal(pending.kind, "new");
    assert.equal(pending.name, "Anna");
    assert.equal(pending.synced, undefined);
  });
  sync(laptop);
  on(laptop, () => assert.equal(countPendingSettingsProfileChanges(), 0));

  setTheme(laptop, id, "dark", 2000);
  on(laptop, () => {
    const [pending] = listPendingSettingsProfileChanges(LOGIN);
    assert.equal(pending.kind, "changed");
    assert.equal(pending.synced?.settings.theme, "light");
    assert.equal(pending.local?.settings.theme, "dark");
    assert.ok(deleteSettingsProfile(id));
    const [deleted] = listPendingSettingsProfileChanges(LOGIN);
    assert.equal(deleted.kind, "deleted");
    assert.equal(deleted.local, undefined);
    assert.equal(deleted.name, "Anna");
  });
  // Another account's view lists nothing.
  on(laptop, () => assert.deepEqual(listPendingSettingsProfileChanges("someone@else"), []));
});

test("reverting a change restores the last synchronized document", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  setTheme(laptop, id, "dark", 2000);
  on(laptop, () => {
    assert.ok(revertSettingsProfileChange(LOGIN, id, 2500));
    trackSettingsProfileChanges(2600);
    assert.equal(countPendingSettingsProfileChanges(), 0);
  });
  assert.equal(profileNamed(laptop, "Anna")?.settings.theme, "light");
});

test("reverting a deletion brings the profile back; a new profile cannot be reverted", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  on(laptop, () => {
    assert.ok(deleteSettingsProfile(id));
    trackSettingsProfileChanges(2000);
    assert.ok(revertSettingsProfileChange(LOGIN, id, 2500));
    trackSettingsProfileChanges(2600);
    assert.equal(countPendingSettingsProfileChanges(), 0);
  });
  assert.equal(profileNamed(laptop, "Anna")?.account, LOGIN);
  assert.equal(profileNamed(laptop, "Anna")?.settings.theme, "light");

  const fresh = createAccountProfile(laptop, "Béla", "dark", 3000);
  on(laptop, () => assert.equal(revertSettingsProfileChange(LOGIN, fresh), false));
});

test("reverting a change that may have reached the server uploads the restored document", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop);
  setTheme(laptop, id, "dark", 2000);
  // The request reaches the server, its answer is lost.
  on(laptop, () => cloud.sync(prepareSettingsProfilesSync(LOGIN)!));
  assert.equal(cloud.rows.get(id)?.doc?.settings.theme, "dark");
  on(laptop, () => assert.ok(revertSettingsProfileChange(LOGIN, id, 3000)));
  sync(laptop);
  assert.equal(cloud.rows.get(id)?.doc?.settings.theme, "light");
  assert.equal(profileNamed(laptop, "Anna")?.settings.theme, "light");
});

test("a skipped change stays pending and is not sent", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  sync(laptop, { skip: new Set([id]) });
  assert.equal(cloud.rows.has(id), false);
  on(laptop, () => assert.equal(countPendingSettingsProfileChanges(), 1));
  sync(laptop);
  assert.equal(cloud.rows.has(id), true);
});

test("the summary reports uploads, downloads with the previous version, and removals", () => {
  signIn(laptop);
  const id = createAccountProfile(laptop, "Anna", "light", 1000);
  const first = sync(laptop);
  assert.deepEqual(first.uploaded, [{ id, name: "Anna", deleted: false }]);
  assert.deepEqual(first.downloaded, []);

  signIn(tablet);
  const arrived = sync(tablet);
  assert.equal(arrived.downloaded.length, 1);
  assert.equal(arrived.downloaded[0].previous, undefined);

  setTheme(laptop, id, "dark", 2000);
  sync(laptop);
  const changed = sync(tablet);
  assert.equal(changed.downloaded[0].previous?.settings.theme, "light");
  assert.equal(changed.downloaded[0].current.settings.theme, "dark");

  on(laptop, () => {
    assert.ok(deleteSettingsProfile(id));
    trackSettingsProfileChanges(3000);
  });
  assert.deepEqual(sync(laptop).uploaded, [{ id, name: "Anna", deleted: true }]);
  assert.deepEqual(sync(tablet).removed, [{ id, name: "Anna", keptAsDeviceProfile: false }]);
  // Nothing new: an empty report.
  assert.deepEqual(sync(tablet), { uploaded: [], downloaded: [], removed: [] });
});
