import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isPpConvEngineId,
  parseNvidiaSmiList,
  parsePpConvContainerState,
  ppConvArchiveCommit,
  ppConvArchivePath,
  ppConvBuildArgs,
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
