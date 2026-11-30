import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatPpConvVersion,
  installedPpConvVersion,
  isLocalPpConvService,
  isPpConvEngineId,
  isPpConvInstalledHere,
  isSamePpConvCommit,
  ppConvUpdateCheck,
  type PpConvDetection,
  type PpConvInstallRecord,
  parseNvidiaSmiList,
  parsePpConvContainerState,
  ppConvArchiveCommit,
  ppConvArchivePath,
  ppConvBuildArgs,
  ppConvEngineMessage,
  hasWslcCliSession,
  ppConvRunArgs,
  PP_CONV_CPU_BASE,
  PP_CONV_IMAGE,
} from "../pp-conv-installer";

test("the image is built from the source folder, CPU-only without a graphics card", () => {
  assert.deepEqual(ppConvBuildArgs(".", true), ["build", "-t", PP_CONV_IMAGE, "."]);
  assert.deepEqual(ppConvBuildArgs(".", false), ["build", "-t", PP_CONV_IMAGE, "--build-arg", `BASE=${PP_CONV_CPU_BASE}`, "."]);
});

test("the container starts like run.cmd for every engine", () => {
  const common = ["-p", "127.0.0.1:8787:8787", "-v", "pp-conv-data:/data"];
  assert.deepEqual(ppConvRunArgs("podman", "win32", true), [
    "run",
    "-d",
    "--name",
    "pp-conv",
    "--init",
    "--restart",
    "unless-stopped",
    ...common,
    "--device",
    "/dev/dxg",
    "-v",
    "/usr/lib/wsl:/usr/lib/wsl:ro",
    PP_CONV_IMAGE,
  ]);
  assert.deepEqual(ppConvRunArgs("podman", "linux", true).slice(-3), ["--device", "nvidia.com/gpu=all", PP_CONV_IMAGE]);
  assert.deepEqual(ppConvRunArgs("docker", "win32", true).slice(-3), ["--gpus", "all", PP_CONV_IMAGE]);
  // wslc has no --init and only the restart policies no and always.
  const wslc = ppConvRunArgs("wslc", "win32", true);
  assert.deepEqual(wslc.slice(4, 6), ["--restart", "always"]);
  assert.ok(!wslc.includes("--init"));
  assert.deepEqual(wslc.slice(-3), ["--gpus", "all", PP_CONV_IMAGE]);
  assert.deepEqual(ppConvRunArgs("docker", "linux", false).slice(-5), [...common, PP_CONV_IMAGE]);
});

test("engine ids from the renderer are checked", () => {
  assert.equal(isPpConvEngineId("podman"), true);
  assert.equal(isPpConvEngineId("wslc"), true);
  assert.equal(isPpConvEngineId("cmd.exe"), false);
  assert.equal(isPpConvEngineId(undefined), false);
});

test("nvidia-smi lists the card names", () => {
  assert.deepEqual(parseNvidiaSmiList("GPU 0: NVIDIA GeForce RTX 5060 Ti (UUID: GPU-1234)\r\nGPU 1: Tesla T4 (UUID: GPU-5678)\n"), [
    "NVIDIA GeForce RTX 5060 Ti",
    "Tesla T4",
  ]);
  assert.deepEqual(parseNvidiaSmiList("NVIDIA-SMI has failed because it couldn't communicate with the NVIDIA driver."), []);
});

test("the container state comes from inspect output", () => {
  assert.equal(parsePpConvContainerState('[{"State":{"Status":"running","Running":true}}]'), "running");
  assert.equal(parsePpConvContainerState('[{"State":{"Status":"exited","Running":false}}]'), "stopped");
  assert.equal(parsePpConvContainerState('[{"State":"running"}]'), "running");
  assert.equal(parsePpConvContainerState("pp-conv exited"), "unknown");
});

test("archive entries lose their top folder and may not leave the source folder", () => {
  assert.equal(ppConvArchivePath("tomika-pp-conv-0a1b2c3/Dockerfile"), "Dockerfile");
  assert.equal(ppConvArchivePath("tomika-pp-conv-0a1b2c3/ppconv/static/app.js"), "ppconv/static/app.js");
  assert.equal(ppConvArchivePath("tomika-pp-conv-0a1b2c3\\ppconv\\api.py"), "ppconv/api.py");
  assert.equal(ppConvArchivePath("tomika-pp-conv-0a1b2c3/"), null);
  assert.equal(ppConvArchivePath("Dockerfile"), null);
  assert.equal(ppConvArchivePath("top/../../evil"), null);
  assert.equal(ppConvArchivePath("top/C:/evil"), null);
  assert.equal(ppConvArchiveCommit("tomika-pp-conv-0a1b2c3/Dockerfile"), "0a1b2c3");
  assert.equal(ppConvArchiveCommit("something/Dockerfile"), "");
});

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "fedcba9876543210fedcba9876543210fedcba98";

function record(fields: Partial<PpConvInstallRecord>): PpConvInstallRecord {
  return { engine: "podman", ref: "", gpu: true, installedAt: "2026-12-01T00:00:00.000Z", ...fields };
}

test("the installed version comes from the record, older records included", () => {
  assert.deepEqual(installedPpConvVersion(record({ ref: "v1.0", tag: "v1.0", commit: "0123456" })), { tag: "v1.0", commit: "0123456" });
  assert.deepEqual(installedPpConvVersion(record({ ref: "0123456" })), { tag: null, commit: "0123456" });
  assert.deepEqual(installedPpConvVersion(record({ ref: "v0.9" })), { tag: "v0.9", commit: "" });
  assert.equal(installedPpConvVersion(record({ ref: "local source" })), "local");
  assert.equal(installedPpConvVersion(record({ ref: "default branch" })), null);
});

test("commits match when one of them is abbreviated", () => {
  assert.equal(isSamePpConvCommit("0123456", SHA), true);
  assert.equal(isSamePpConvCommit(SHA.toUpperCase(), SHA), true);
  assert.equal(isSamePpConvCommit("012345", SHA), false);
  assert.equal(isSamePpConvCommit("0123456", OTHER), false);
});

test("an update is offered for another commit or tag, unless it was declined", () => {
  const latest = { tag: "v1.1", commit: SHA };
  assert.deepEqual(ppConvUpdateCheck(null, latest), { state: "not-installed" });
  assert.deepEqual(ppConvUpdateCheck(record({ ref: "local source" }), latest), { state: "local" });
  assert.equal(ppConvUpdateCheck(record({ ref: "v1.1", tag: "v1.1", commit: "0123456" }), latest).state, "current");
  // An old record knows only the tag.
  assert.equal(ppConvUpdateCheck(record({ ref: "v1.1" }), latest).state, "current");
  const available = ppConvUpdateCheck(record({ ref: "v1.0", tag: "v1.0", commit: OTHER.substring(0, 7) }), latest);
  assert.deepEqual(available, { state: "available", installed: { tag: "v1.0", commit: "fedcba9" }, latest, declined: false });
  const declined = ppConvUpdateCheck(record({ ref: "v1.0", tag: "v1.0", commit: OTHER, declinedUpdate: "0123456" }), latest);
  assert.equal(declined.state === "available" && declined.declined, true);
  // A version unknown to the record is offered.
  assert.equal(ppConvUpdateCheck(record({ ref: "default branch" }), latest).state, "available");
});

test("versions show the tag with the short commit", () => {
  assert.equal(formatPpConvVersion({ tag: "v1.1", commit: SHA }), "v1.1 (0123456)");
  assert.equal(formatPpConvVersion({ tag: null, commit: SHA }), "0123456");
  assert.equal(formatPpConvVersion({ tag: "v1.0", commit: "" }), "v1.0");
});

test("only the loopback address on the installer's port is the local service", () => {
  assert.equal(isLocalPpConvService("http://127.0.0.1:8787"), true);
  assert.equal(isLocalPpConvService("http://localhost:8787"), true);
  assert.equal(isLocalPpConvService("http://192.168.1.10:8787"), false);
  assert.equal(isLocalPpConvService("http://127.0.0.1:9000"), false);
  assert.equal(isLocalPpConvService("not a url"), false);
});

test("an installation is recognised by its record, image or container", () => {
  const detection = (fields: Partial<PpConvDetection>): PpConvDetection => ({
    platform: "win32",
    engines: [],
    gpus: [],
    local: null,
    installed: null,
    ...fields,
  });
  assert.equal(isPpConvInstalledHere(detection({})), false);
  assert.equal(isPpConvInstalledHere(detection({ installed: record({ ref: "v1.0" }) })), true);
  assert.equal(isPpConvInstalledHere(detection({ local: { engine: "docker", image: true, container: "absent" } })), true);
  assert.equal(isPpConvInstalledHere(detection({ local: { engine: "docker", image: false, container: "stopped" } })), true);
  assert.equal(isPpConvInstalledHere(detection({ local: { engine: "docker", image: false, container: "absent" } })), false);
});

test("an engine's failure is one line: wslc's message with its error code, without WSL's issue-tracker advice", () => {
  const wslc = [
    "A szoftvercsatornához a hozzáférési engedélyeket megsértő módon történt hozzáférés. ",
    "Hibakód: WSAEACCES",
    "Ha ez a hiba váratlanul jelentkezett, kérjük, keressen rá a meglévő problémák között, vagy nyisson egy új problémát a https://github.com/microsoft/WSL/issues oldalon.",
    "",
  ].join("\r\n");
  assert.equal(ppConvEngineMessage(wslc), "A szoftvercsatornához a hozzáférési engedélyeket megsértő módon történt hozzáférés. (WSAEACCES)");
  assert.equal(
    ppConvEngineMessage(
      "Failed to start the session.\nError code: Wsl/Service/E_ACCESSDENIED\nIf this error is unexpected, see https://github.com/microsoft/WSL/issues"
    ),
    "Failed to start the session. (Wsl/Service/E_ACCESSDENIED)"
  );
  // A hexadecimal code after WSL's component path.
  assert.equal(
    ppConvEngineMessage("Please enable the Virtual Machine Platform.\nError code: Wsl/Service/CreateInstance/CreateVm/HCS/0x80370102\n"),
    "Please enable the Virtual Machine Platform. (Wsl/Service/CreateInstance/CreateVm/HCS/0x80370102)"
  );
  // Other engines: the last line, also when it has a colon.
  assert.equal(
    ppConvEngineMessage('STEP 1/9\nError: building at STEP "RUN make": exit status 2\n'),
    'Error: building at STEP "RUN make": exit status 2'
  );
  assert.equal(ppConvEngineMessage("wslc 3.0.5.0\n"), "wslc 3.0.5.0");
  assert.equal(ppConvEngineMessage(""), "");
});

test("wslc's own session is found in its session list, whatever language the heading is in", () => {
  const hu = "Azonosító   Létrehozó folyamatazonosítója   Megjelenítendő név\r\n2           30508                           wslc-cli-Tomika\r\n";
  assert.equal(hasWslcCliSession(hu), true);
  assert.equal(hasWslcCliSession("[wslc] Found 1 session\nID   Creator PID   Display name\n7    1234          wslc-cli-John Doe\n"), true);
  // No session yet, or only another application's session: nothing to check.
  assert.equal(hasWslcCliSession("ID   Creator PID   Display name\n"), false);
  assert.equal(hasWslcCliSession("ID   Creator PID   Display name\n3    4321          vscode-devcontainers\n"), false);
});
