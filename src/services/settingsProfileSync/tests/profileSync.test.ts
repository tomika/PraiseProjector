import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { installFakeWindow, type FakeWindow } from "../../../../tests/support/browserEnv";
import type { ProfileSyncRequester, SyncedProfileDoc } from "../../../../common/settings-profiles-sync";
import { PPD_PROTOCOL_VERSION, PpdControlHost, type PpdPeer, type PpdWireMessage } from "../../../../common/ppd-control";
import {
  PPD_PROFILE_CHUNK_SIZE,
  parsePpdProfilesRequest,
  parsePpdProfilesResult,
  parseSettingsProfilesRev,
  type PpdProfilesResult,
  type SettingsProfilesQueryResponse,
} from "../../../../common/settings-profiles-sync";
import {
  getPublishedSettingsProfilesRev,
  handlePpdSettingsProfilesRequest,
  querySettingsProfiles,
  refreshPublishedSettingsProfiles,
  resetSettingsProfilesHostForTests,
  updateSettingsProfile,
} from "../hostPublisher";
import {
  activeHostProfileId,
  connectSettingsProfilesHost,
  connectedSettingsProfilesHost,
  createProfileOnHost,
  cycleVisibleSettingsProfile,
  deleteProfileOnHost,
  flushSettingsProfilesSync,
  getVisibleSettingsProfiles,
  hasLocalProfileChanges,
  mirrorProfileId,
  removeGuestProfilesLocally,
  resetProfileToHost,
  setSettingsProfilesSyncEnabled,
  type SettingsProfilesHostConnection,
  type SettingsProfilesTransport,
} from "../clientSync";
import { ppdSettingsProfilesTransport } from "../transports";
import {
  commitSettingsProfilesState,
  readSettingsProfiles,
  switchSettingsProfile,
  mutateSettingsProfiles,
  readSettingsProfileContent,
} from "../../settingsProfiles";
import { readPersistedSettings, writePersistedSettings } from "../../settingsStore";

let host: FakeWindow;
let client: FakeWindow;
let restoreGlobals: Array<() => void> = [];
let connection: SettingsProfilesHostConnection | null = null;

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

const requester: ProfileSyncRequester = { kind: "web", id: "tablet-ip", ip: "tablet-ip" };

const transport: SettingsProfilesTransport = {
  query: async (since) => on(host, () => querySettingsProfiles(requester, since)),
  update: async (request) => on(host, () => updateSettingsProfile(requester, request)),
};

function seedHost(rights: { all?: string[]; share?: "read" | "edit" } = {}): void {
  on(host, () => {
    writePersistedSettings({ theme: "dark", language: "hu", allClientsProfileRights: (rights.all ?? ["edit"]) as never });
    host.localStorage.setItem(
      "pp-settings-profiles",
      JSON.stringify({
        version: 1,
        activeId: "default",
        profiles: [
          { id: "default", name: "", color: "#000", settings: {}, extras: {} },
          {
            id: "anna",
            name: "Anna",
            color: "#4a7bd0",
            settings: { theme: "light", clientViewListRowFontSize: 18 },
            extras: {},
            share: rights.share ?? "edit",
          },
        ],
        scope: {},
        askAtStartup: false,
      })
    );
    refreshPublishedSettingsProfiles();
  });
}

/** Lets the client follow the host and processes one announcement. */
async function follow(): Promise<void> {
  const rev = on(host, () => getPublishedSettingsProfilesRev());
  on(client, () => {
    connection ??= connectSettingsProfilesHost(transport, "Host PC");
    connection.announce(rev);
  });
  await on(client, () => flushSettingsProfilesSync());
  // flush queued the push behind the sync; wait for both.
  await on(client, () => flushSettingsProfilesSync());
}

function hostProfile(id: string) {
  return on(host, () => readSettingsProfiles().profiles.find((profile) => profile.id === id));
}

beforeEach(() => {
  // The client is installed last: asynchronous continuations run on it, the host
  // is entered synchronously by the transport.
  const installedHost = installFakeWindow();
  const installedClient = installFakeWindow();
  host = installedHost.window;
  client = installedClient.window;
  restoreGlobals = [installedClient.restore, installedHost.restore];
  resetSettingsProfilesHostForTests();
  connection = null;
});

afterEach(() => {
  on(client, () => connection?.disconnect());
  for (const restore of restoreGlobals) restore();
});

test("a shared host profile appears on the client as a marked mirror", async () => {
  seedHost();
  const rev = on(host, () => getPublishedSettingsProfilesRev());
  assert.ok(parseSettingsProfilesRev(rev));
  await follow();
  const hostId = parseSettingsProfilesRev(rev)!.hostId;
  const mirror = on(client, () => readSettingsProfiles().profiles.find((profile) => profile.remote));
  assert.ok(mirror);
  assert.equal(mirror.id, mirrorProfileId(hostId, "anna"));
  assert.equal(mirror.name, "Anna");
  assert.equal(mirror.remote?.share, "edit");
  assert.deepEqual(mirror.remote?.rights, ["edit"]);
  assert.equal(mirror.settings.theme, "light");
  // The client's own default profile stays.
  assert.ok(on(client, () => readSettingsProfiles().profiles.some((profile) => profile.id === "default" && !profile.remote)));
});

test("guest profiles are only listed for the followed host by default, with the active profile kept offline", async () => {
  seedHost();
  await follow();
  const mirror = on(client, () => readSettingsProfiles().profiles.find((profile) => profile.remote))!;
  const otherHost = { ...mirror, id: "other-host-profile", remote: { ...mirror.remote!, hostId: "another-host" } };
  on(client, () => {
    mutateSettingsProfiles((state) => ({ ...state, profiles: [...state.profiles, otherHost] }));
    assert.deepEqual(
      getVisibleSettingsProfiles().map((profile) => profile.id),
      ["default", mirror.id]
    );
    connection?.disconnect();
    connection = null;
    assert.deepEqual(
      getVisibleSettingsProfiles().map((profile) => profile.id),
      ["default"]
    );
    assert.equal(cycleVisibleSettingsProfile(1), false);
    assert.equal(readSettingsProfiles().profiles.length, 3);

    writePersistedSettings({ showDisconnectedGuestProfiles: true });
    assert.deepEqual(
      getVisibleSettingsProfiles().map((profile) => profile.id),
      ["default", mirror.id, otherHost.id]
    );
    assert.equal(cycleVisibleSettingsProfile(1), true);
    writePersistedSettings({ showDisconnectedGuestProfiles: false });
    assert.deepEqual(
      getVisibleSettingsProfiles().map((profile) => profile.id),
      ["default", mirror.id]
    );
    assert.equal(readSettingsProfiles().activeId, mirror.id);
    switchSettingsProfile("default");
    assert.deepEqual(
      getVisibleSettingsProfiles().map((profile) => profile.id),
      ["default"]
    );
  });
  await follow();
  assert.deepEqual(
    on(client, () => getVisibleSettingsProfiles().map((profile) => profile.id)),
    ["default", mirror.id]
  );
});

test("local guest cleanup protects connected and active profiles and repopulates from an unchanged host", async () => {
  seedHost({ share: "read" });
  await follow();
  const mirrorId = on(client, () => getVisibleSettingsProfiles().find((profile) => profile.remote)!.id);
  on(client, () => {
    removeGuestProfilesLocally([mirrorId]);
    assert.equal(readSettingsProfiles().profiles.length, 2);
    switchSettingsProfile(mirrorId);
    writePersistedSettings({ theme: "dark" });
    connection?.disconnect();
    connection = null;
    removeGuestProfilesLocally([mirrorId]);
    assert.equal(readSettingsProfiles().activeId, mirrorId);
    switchSettingsProfile("default");
    assert.equal(hasLocalProfileChanges(mirrorId), true);
    removeGuestProfilesLocally([mirrorId]);
    assert.deepEqual(
      readSettingsProfiles().profiles.map((profile) => profile.id),
      ["default"]
    );
    assert.equal(resetProfileToHost(mirrorId), false);
  });
  assert.equal(hostProfile("anna")?.settings.theme, "light");
  await follow();
  assert.equal(
    on(client, () => readSettingsProfileContent(mirrorId)?.settings.theme),
    "light"
  );
  assert.equal(
    on(client, () => hasLocalProfileChanges(mirrorId)),
    false
  );
});

test("a change on the active editable mirror reaches the host as a patch", async () => {
  seedHost();
  await follow();
  const hostId = parseSettingsProfilesRev(on(host, () => getPublishedSettingsProfilesRev()))!.hostId;
  const mirrorId = mirrorProfileId(hostId, "anna");
  on(client, () => switchSettingsProfile(mirrorId));
  assert.equal(
    on(client, () => readPersistedSettings().theme),
    "light"
  );
  const before = on(host, () => getPublishedSettingsProfilesRev());

  on(client, () => writePersistedSettings({ clientViewListRowFontSize: 22 }));
  await on(client, () => flushSettingsProfilesSync());

  assert.equal(hostProfile("anna")?.settings.clientViewListRowFontSize, 22);
  assert.equal(hostProfile("anna")?.settings.theme, "light");
  assert.notEqual(
    on(host, () => getPublishedSettingsProfilesRev()),
    before
  );
  assert.equal(
    on(client, () => hasLocalProfileChanges(mirrorId)),
    false
  );
});

test("the host's change is applied live on the client's active mirror, local edits survive", async () => {
  seedHost({ share: "read" });
  await follow();
  const hostId = parseSettingsProfilesRev(on(host, () => getPublishedSettingsProfilesRev()))!.hostId;
  const mirrorId = mirrorProfileId(hostId, "anna");
  on(client, () => switchSettingsProfile(mirrorId));

  // Read-only: the local change stays local.
  on(client, () => writePersistedSettings({ clientViewKeepOptionsOpenInLandscape: false }));
  await on(client, () => flushSettingsProfilesSync());
  assert.equal(hostProfile("anna")?.settings.clientViewKeepOptionsOpenInLandscape, undefined);
  assert.equal(
    on(client, () => hasLocalProfileChanges(mirrorId)),
    true
  );

  // The host changes another key and the same key: its value wins on the same key.
  on(host, () => {
    mutateSettingsProfiles((state) => ({
      ...state,
      profiles: state.profiles.map((profile) =>
        profile.id === "anna" ? { ...profile, settings: { ...profile.settings, clientViewListRowFontSize: 30, theme: "dark" } } : profile
      ),
    }));
    refreshPublishedSettingsProfiles();
  });
  await follow();
  assert.equal(
    on(client, () => readPersistedSettings().clientViewListRowFontSize),
    30
  );
  assert.equal(
    on(client, () => readPersistedSettings().theme),
    "dark"
  );
  assert.equal(
    on(client, () => readPersistedSettings().clientViewKeepOptionsOpenInLandscape),
    false
  );

  on(client, () => resetProfileToHost(mirrorId));
  assert.equal(
    on(client, () => readPersistedSettings().clientViewKeepOptionsOpenInLandscape),
    undefined
  );
  assert.equal(
    on(client, () => hasLocalProfileChanges(mirrorId)),
    false
  );
});

test("without the edit right the change is not sent", async () => {
  seedHost({ all: [] });
  await follow();
  const hostId = parseSettingsProfilesRev(on(host, () => getPublishedSettingsProfilesRev()))!.hostId;
  const mirrorId = mirrorProfileId(hostId, "anna");
  on(client, () => switchSettingsProfile(mirrorId));
  on(client, () => writePersistedSettings({ clientViewListRowFontSize: 9 }));
  await on(client, () => flushSettingsProfilesSync());
  assert.equal(hostProfile("anna")?.settings.clientViewListRowFontSize, 18);
  // The host refuses a forged patch as well.
  const forged = on(host, () =>
    updateSettingsProfile(requester, {
      op: "patch",
      hostId,
      id: "anna",
      baseRev: 0,
      patch: { set: [[["settings", "clientViewListRowFontSize"], 1]] },
    })
  );
  assert.equal(forged.status, "denied");
});

test("an unshared profile disappears; the active one stays as a detached copy", async () => {
  seedHost();
  await follow();
  const hostId = parseSettingsProfilesRev(on(host, () => getPublishedSettingsProfilesRev()))!.hostId;
  const mirrorId = mirrorProfileId(hostId, "anna");
  on(client, () => switchSettingsProfile(mirrorId));
  on(host, () => {
    mutateSettingsProfiles((state) => ({
      ...state,
      profiles: state.profiles.map((profile) => (profile.id === "anna" ? { ...profile, share: undefined } : profile)),
    }));
    refreshPublishedSettingsProfiles();
  });
  await follow();
  const profile = on(client, () => readSettingsProfiles().profiles.find((item) => item.id === mirrorId));
  assert.ok(profile);
  assert.equal(profile.remote, undefined);
  assert.equal(profile.detachedFrom, "Host PC");
  assert.equal(
    on(client, () => readPersistedSettings().theme),
    "light"
  );
});

test("create and delete on the host follow the client's rights", async () => {
  seedHost({ all: ["edit", "create", "delete"] });
  await follow();
  const doc: SyncedProfileDoc = { name: "Anna", color: "#123456", settings: { theme: "dark" }, extras: {} };
  const createdId = await on(client, () => createProfileOnHost(doc));
  assert.ok(createdId);
  const created = on(host, () => readSettingsProfiles().profiles.find((profile) => profile.share === "edit" && profile.id !== "anna"));
  assert.ok(created);
  // The name was taken on the host: it got a suffix.
  assert.equal(created.name, "Anna (2)");
  assert.equal(
    on(client, () => readSettingsProfiles().profiles.find((profile) => profile.id === createdId)?.name),
    "Anna (2)"
  );

  assert.equal(await on(client, () => deleteProfileOnHost(createdId)), true);
  assert.equal(hostProfile(created.id), undefined);
  assert.equal(
    on(client, () => readSettingsProfiles().profiles.some((profile) => profile.id === createdId)),
    false
  );
});

test("a host sharing nothing still lets a client with the create right create a profile", async () => {
  on(host, () => {
    writePersistedSettings({ allClientsProfileRights: ["create"] as never });
    refreshPublishedSettingsProfiles();
  });
  assert.ok(parseSettingsProfilesRev(on(host, () => getPublishedSettingsProfilesRev())));
  await follow();
  assert.deepEqual(on(client, () => connectedSettingsProfilesHost())?.rights, ["create"]);

  const doc: SyncedProfileDoc = { name: "Béla", color: "#123456", settings: { theme: "dark" }, extras: {} };
  const createdId = await on(client, () => createProfileOnHost(doc));
  assert.ok(createdId);
  assert.ok(on(host, () => readSettingsProfiles().profiles.some((profile) => profile.name === "Béla" && profile.share === "edit")));

  // Without the create right and the shared profile the host announces nothing; the client forgets the right.
  on(host, () => {
    writePersistedSettings({ allClientsProfileRights: [] as never });
    mutateSettingsProfiles((state) => ({ ...state, profiles: state.profiles.filter((profile) => profile.name !== "Béla") }));
    refreshPublishedSettingsProfiles();
  });
  assert.equal(
    on(host, () => getPublishedSettingsProfilesRev()),
    ""
  );
  await follow();
  assert.deepEqual(on(client, () => connectedSettingsProfilesHost())?.rights, []);
});

test("turning off host sync stops queued changes and clears the active profile report", async () => {
  seedHost({ all: ["edit", "create", "delete"] });
  await follow();
  const mirrorId = on(client, () => readSettingsProfiles().profiles.find((profile) => profile.remote)?.id);
  assert.ok(mirrorId);
  on(client, () => {
    switchSettingsProfile(mirrorId);
    assert.equal(activeHostProfileId(), "anna");
    writePersistedSettings({ clientViewListRowFontSize: 28 });
  });
  const pending = on(client, () => {
    const pushed = flushSettingsProfilesSync();
    setSettingsProfilesSyncEnabled(false);
    assert.equal(activeHostProfileId(), "");
    switchSettingsProfile("default");
    return pushed;
  });
  await pending;
  assert.equal(hostProfile("anna")?.settings.clientViewListRowFontSize, 18);
  assert.equal(await on(client, () => deleteProfileOnHost(mirrorId)), false);
  assert.ok(hostProfile("anna"));
});

test("PPD documents come in chunks and a changed revision is reported stale", () => {
  seedHost();
  on(host, () => {
    mutateSettingsProfiles((state) => ({
      ...state,
      profiles: state.profiles.map((profile) =>
        profile.id === "anna" ? { ...profile, extras: { big: "x".repeat(PPD_PROFILE_CHUNK_SIZE * 2) } } : profile
      ),
    }));
  });
  const manifest = on(host, () => handlePpdSettingsProfilesRequest(requester, { kind: "query", since: 0 }));
  assert.equal(manifest.kind, "manifest");
  const header = manifest.kind === "manifest" ? manifest.manifest.changed[0] : undefined;
  assert.ok(header);
  let text = "";
  let count = 1;
  for (let chunk = 0; chunk < count; chunk++) {
    const result: PpdProfilesResult = on(
      host,
      (): PpdProfilesResult => handlePpdSettingsProfilesRequest(requester, { kind: "get", id: header.id, rev: header.rev, chunk })
    );
    assert.equal(result.kind, "chunk");
    if (result.kind !== "chunk") return;
    count = result.count;
    text += result.data;
  }
  assert.ok(count >= 3);
  assert.equal((JSON.parse(text) as SyncedProfileDoc).extras.big, "x".repeat(PPD_PROFILE_CHUNK_SIZE * 2));
  const stale = on(host, () => handlePpdSettingsProfilesRequest(requester, { kind: "get", id: header.id, rev: header.rev + 100, chunk: 0 }));
  assert.equal(stale.kind, "stale");
});

test("the host's unnamed default profile is published under a name", () => {
  seedHost();
  on(host, () => {
    mutateSettingsProfiles((state) => ({
      ...state,
      profiles: state.profiles.map((profile) => (profile.id === "default" ? { ...profile, share: "read" } : profile)),
    }));
  });
  const response: SettingsProfilesQueryResponse = on(host, () => querySettingsProfiles(requester, 0));
  assert.deepEqual(response.ids, ["default", "anna"]);
  // The active (default) profile publishes its live settings.
  const published = response.profiles.find((entry) => entry.id === "default");
  assert.equal(published?.doc.settings.theme, "dark");
  assert.equal(on(host, () => readSettingsProfileContent("default"))?.name, "");
});

test("saving the Settings dialog keeps the changes synchronization made meanwhile", async () => {
  seedHost();
  await follow();
  const hostId = parseSettingsProfilesRev(on(host, () => getPublishedSettingsProfilesRev()))!.hostId;
  const mirrorId = mirrorProfileId(hostId, "anna");
  // The dialog opens: its draft starts from this state.
  const base = on(client, () => readSettingsProfiles());
  // Meanwhile the host changes the profile and the client receives it.
  on(host, () => {
    mutateSettingsProfiles((state) => ({
      ...state,
      profiles: state.profiles.map((profile) =>
        profile.id === "anna" ? { ...profile, settings: { ...profile.settings, clientViewListRowFontSize: 30 } } : profile
      ),
    }));
    refreshPublishedSettingsProfiles();
  });
  await follow();
  assert.equal(
    on(client, () => readSettingsProfiles().profiles.find((profile) => profile.id === mirrorId)?.settings.clientViewListRowFontSize),
    30
  );
  // The dialog changed another value of the same profile and saves.
  const draft = {
    ...base,
    profiles: base.profiles.map((profile) =>
      profile.id === mirrorId ? { ...profile, settings: { ...profile.settings, theme: "dark" as const } } : profile
    ),
  };
  on(client, () => commitSettingsProfilesState(draft, new Set(), base));
  const saved = on(client, () => readSettingsProfiles().profiles.find((profile) => profile.id === mirrorId));
  assert.equal(saved?.settings.clientViewListRowFontSize, 30);
  assert.equal(saved?.settings.theme, "dark");
  assert.ok(saved?.remote);
});

test("turning synchronization back on synchronizes at once", async () => {
  seedHost();
  on(client, () => setSettingsProfilesSyncEnabled(false));
  await follow();
  assert.ok(!on(client, () => readSettingsProfiles().profiles.some((profile) => profile.remote)));
  on(client, () => setSettingsProfilesSyncEnabled(true));
  await on(client, () => flushSettingsProfilesSync());
  await on(client, () => flushSettingsProfilesSync());
  assert.ok(on(client, () => readSettingsProfiles().profiles.some((profile) => profile.remote)));
});

test("over the PPD control plane a following device without leader access gets the shared profiles", async () => {
  seedHost();
  const peer: PpdPeer = { deviceId: "tablet", address: "10.0.0.7", transport: "udp" };
  // The host side exactly as hostDevicePpd wires it, the wire messages through JSON.
  const controlHost = new PpdControlHost({
    getHostId: () => "host-device",
    isLeaderAllowed: () => false,
    requestHighlightAccess: () => false,
    applyDisplayUpdate: () => undefined,
    applyHighlight: () => undefined,
    getSongData: () => undefined,
    handleSettingsProfiles: (from, payload) =>
      on(host, () => {
        const request = parsePpdProfilesRequest(payload);
        return request ? handlePpdSettingsProfilesRequest({ kind: "ppd", peer: from }, request) : null;
      }),
  });
  let sequence = 0;
  const transport = ppdSettingsProfilesTransport(async (request) => {
    const message: PpdWireMessage = JSON.parse(
      JSON.stringify({
        op: "command",
        version: PPD_PROTOCOL_VERSION,
        requestId: `r${++sequence}`,
        device: "tablet",
        command: "settings_profiles",
        profiles: request,
      })
    );
    let answer: PpdWireMessage | undefined;
    await controlHost.handle(message, peer, (response) => {
      answer = JSON.parse(JSON.stringify(response));
    });
    assert.equal(answer?.status, "ok");
    const parsed = parsePpdProfilesResult(answer?.profiles);
    assert.ok(parsed);
    return parsed;
  });
  const rev = on(host, () => getPublishedSettingsProfilesRev());
  const ppdConnection = on(client, () => connectSettingsProfilesHost(transport, "Host PC"));
  try {
    on(client, () => ppdConnection.announce(rev));
    await on(client, () => flushSettingsProfilesSync());
    const mirror = on(client, () => readSettingsProfiles().profiles.find((profile) => profile.remote));
    assert.equal(mirror?.name, "Anna");
    assert.equal(mirror?.settings.clientViewListRowFontSize, 18);
  } finally {
    on(client, () => ppdConnection.disconnect());
  }
});

test("a synchronization that failed before the session access is repeated by retry", async () => {
  seedHost();
  let available = false;
  const gated: SettingsProfilesTransport = {
    query: async (since) => {
      if (!available) throw new Error("PPD settings profiles are not available");
      return transport.query(since);
    },
    update: transport.update,
  };
  const rev = on(host, () => getPublishedSettingsProfilesRev());
  connection = on(client, () => connectSettingsProfilesHost(gated, "Host PC"));
  on(client, () => connection!.announce(rev));
  await on(client, () => flushSettingsProfilesSync());
  assert.ok(!on(client, () => readSettingsProfiles().profiles.some((profile) => profile.remote)));
  available = true;
  on(client, () => connection!.retry());
  await on(client, () => flushSettingsProfilesSync());
  assert.ok(on(client, () => readSettingsProfiles().profiles.some((profile) => profile.remote)));
});
