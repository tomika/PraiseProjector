/**
 * Installing the pp-conv service on this computer (Electron only): the container engines
 * it can run on and the commands it is built and started with. They follow pp-conv's own
 * `engine.cmd`, `build.cmd` and `run.cmd`, which are Windows-only; the app runs the same
 * engine commands itself on every platform.
 *
 * Shared by the renderer and the Electron main process: no DOM or Node imports.
 */

import { isLoopbackHost } from "./pp-conv";

/** The GitHub repository the service is built from. */
export const PP_CONV_REPOSITORY = "tomika/pp-conv";
export const PP_CONV_REPOSITORY_URL = `https://github.com/${PP_CONV_REPOSITORY}`;
export const PP_CONV_IMAGE = "localhost/pp-conv:latest";
export const PP_CONV_CONTAINER = "pp-conv";
export const PP_CONV_VOLUME = "pp-conv-data";
export const PP_CONV_PORT = 8787;
/** Where the installed service answers (`run.cmd` publishes it on the loopback address only). */
export const PP_CONV_LOCAL_URL = `http://127.0.0.1:${PP_CONV_PORT}`;
/** llama.cpp's CPU-only server image: much smaller than the CUDA default when there is no NVIDIA card. */
export const PP_CONV_CPU_BASE = "ghcr.io/ggml-org/llama.cpp:server";

/** Whether an address is the service this computer runs (where the installer publishes it). */
export function isLocalPpConvService(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    return isLoopbackHost(url.hostname) && url.port === String(PP_CONV_PORT);
  } catch {
    return false;
  }
}

/** In the order `engine.cmd` tries them. */
export const PP_CONV_ENGINES = ["podman", "docker", "wslc"] as const;
export type PpConvEngineId = (typeof PP_CONV_ENGINES)[number];

export function isPpConvEngineId(value: unknown): value is PpConvEngineId {
  return typeof value === "string" && (PP_CONV_ENGINES as readonly string[]).includes(value);
}

export interface PpConvEngineInfo {
  id: PpConvEngineId;
  /** The command found, or null when the engine is not installed. */
  command: string | null;
  /** `<engine> info` answered: the engine (machine, daemon) is running; for wslc, its session answers too. */
  running: boolean;
  version: string;
  /** Why the engine does not answer (e.g. the Podman machine is not started). */
  error: string;
  /**
   * wslc only: `info` answers, but its session does not (it went stale, e.g. WSAEACCES).
   * Restarting it stops every container in it, and wslc cannot tell which ones run, so it is
   * restarted only when the user agrees.
   */
  staleSession?: boolean;
}

export type PpConvContainerState = "running" | "stopped" | "absent" | "unknown";

export interface PpConvLocalState {
  engine: PpConvEngineId;
  image: boolean;
  container: PpConvContainerState;
}

export interface PpConvInstallRecord {
  engine: PpConvEngineId;
  /** Release tag or commit the image was built from ({@link PP_CONV_LOCAL_REF} for a local folder). */
  ref: string;
  /** The release tag built; null: the default branch (older records have only `ref`). */
  tag?: string | null;
  /** The commit built, as the GitHub archive names it (7 or more hex digits). */
  commit?: string;
  gpu: boolean;
  installedAt: string;
  /** The commit of an update the user declined: it is not offered again by itself. */
  declinedUpdate?: string;
}

/** The `ref` of an image built from PP_CONV_SOURCE_DIR: it has no version to compare. */
export const PP_CONV_LOCAL_REF = "local source";

/** A version of pp-conv on GitHub: its release tag (null: the default branch) and commit. */
export interface PpConvVersion {
  tag: string | null;
  commit: string;
}

export type PpConvUpdateCheck =
  | { state: "not-installed" }
  /** Built from a local folder: nothing to compare. */
  | { state: "local" }
  | { state: "current"; installed: PpConvVersion; latest: PpConvVersion }
  | { state: "available"; installed: PpConvVersion | null; latest: PpConvVersion; declined: boolean }
  | { state: "error"; error: string };

export interface PpConvDetection {
  platform: string;
  engines: PpConvEngineInfo[];
  /** NVIDIA cards `nvidia-smi -L` lists. */
  gpus: string[];
  /** The state of the image and the container on the first running engine (or the installed one). */
  local: PpConvLocalState | null;
  installed: PpConvInstallRecord | null;
}

export interface PpConvInstallOptions {
  engine: PpConvEngineId;
  /** Build a CUDA image and hand the NVIDIA card to the container. */
  gpu: boolean;
}

/**
 * `machine`: the engine is started first (the Podman machine), or the wslc session that stopped
 * answering is restarted; `run`: the container is started (or created again).
 */
export type PpConvInstallPhase = "source" | "build" | "machine" | "run" | "wait" | "done";

export interface PpConvInstallProgress {
  phase: PpConvInstallPhase;
  /** A line of the engine's output or of the installer. */
  line?: string;
}

export type PpConvTaskFailure = { ok: false; error: string; cancelled?: boolean };

/** The answer of a task that only prepares the engine (restarting the wslc session). */
export type PpConvTaskResult = { ok: true } | PpConvTaskFailure;

/** `restarted`: false when the wslc session answered again by itself and was left alone. */
export type PpConvSessionRestartResult = { ok: true; restarted: boolean } | PpConvTaskFailure;

export type PpConvInstallResult = { ok: true; url: string; ref: string; gpu: boolean; note?: string } | PpConvTaskFailure;

/** Whether pp-conv was installed on this computer (a record, an image or a container). */
export function isPpConvInstalledHere(detection: PpConvDetection): boolean {
  const local = detection.local;
  return !!detection.installed || (!!local && (local.image || local.container !== "absent"));
}

/** The installed version from the record; null when it is not known, "local" for a local folder. */
export function installedPpConvVersion(record: PpConvInstallRecord): PpConvVersion | null | "local" {
  if (record.ref === PP_CONV_LOCAL_REF) return "local";
  if (record.commit) return { tag: record.tag ?? null, commit: record.commit };
  // Older records: the ref is the release tag, or the commit of the default branch.
  if (/^[0-9a-f]{7,40}$/.test(record.ref)) return { tag: null, commit: record.ref };
  if (record.ref && record.ref !== "default branch") return { tag: record.ref, commit: "" };
  return null;
}

/** The same commit, also when one of them is abbreviated (as GitHub's archive names it). */
export function isSamePpConvCommit(a: string, b: string): boolean {
  if (a.length < 7 || b.length < 7) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return long.toLowerCase().startsWith(short.toLowerCase());
}

/** Compares the installed version with the latest one on GitHub. */
export function ppConvUpdateCheck(record: PpConvInstallRecord | null, latest: PpConvVersion): PpConvUpdateCheck {
  if (!record) return { state: "not-installed" };
  const installed = installedPpConvVersion(record);
  if (installed === "local") return { state: "local" };
  const current =
    !!installed &&
    (installed.commit && latest.commit
      ? isSamePpConvCommit(installed.commit, latest.commit)
      : installed.tag !== null && installed.tag === latest.tag);
  if (current) return { state: "current", installed, latest };
  const declined = !!record.declinedUpdate && isSamePpConvCommit(record.declinedUpdate, latest.commit);
  return { state: "available", installed, latest, declined };
}

/** "v1.2 (0a1b2c3)", or the short commit of the default branch. */
export function formatPpConvVersion(version: PpConvVersion): string {
  const commit = version.commit.substring(0, 7);
  if (!version.tag) return commit || "?";
  return commit ? `${version.tag} (${commit})` : version.tag;
}

/** `<engine> build` arguments for a source folder. */
export function ppConvBuildArgs(contextDir: string, gpu: boolean): string[] {
  return ["build", "-t", PP_CONV_IMAGE, ...(gpu ? [] : ["--build-arg", `BASE=${PP_CONV_CPU_BASE}`]), contextDir];
}

/** How an engine hands the NVIDIA card to the container (as run.cmd, plus CDI for Podman on Linux). */
export function ppConvGpuArgs(engine: PpConvEngineId, platform: string): string[] {
  if (engine !== "podman") return ["--gpus", "all"];
  // Podman on Windows runs in WSL: the card is WSL's /dev/dxg with its libraries; no NVIDIA toolkit is needed.
  if (platform === "win32") return ["--device", "/dev/dxg", "-v", "/usr/lib/wsl:/usr/lib/wsl:ro"];
  return ["--device", "nvidia.com/gpu=all"];
}

/** `<engine> run` arguments that start the service like run.cmd does. */
export function ppConvRunArgs(engine: PpConvEngineId, platform: string, gpu: boolean): string[] {
  // wslc has no --init and knows only the restart policies no and always.
  const options = engine === "wslc" ? ["--restart", "always"] : ["--init", "--restart", "unless-stopped"];
  return [
    "run",
    "-d",
    "--name",
    PP_CONV_CONTAINER,
    ...options,
    "-p",
    `127.0.0.1:${PP_CONV_PORT}:${PP_CONV_PORT}`,
    "-v",
    `${PP_CONV_VOLUME}:/data`,
    ...(gpu ? ppConvGpuArgs(engine, platform) : []),
    PP_CONV_IMAGE,
  ];
}

/**
 * A line of WSL's (wslc's) error code: "Error code: WSAEACCES", "Hibakód: Wsl/Service/E_ACCESSDENIED",
 * "Error code: Wsl/Service/CreateInstance/CreateVm/HCS/0x80370102".
 */
const WSL_ERROR_CODE_LINE = /^[^:]{1,40}:\s*((?:[\w-]+\/)*(?:(?:WSAE|E_|ERROR_|HCS_E_|WSL_E_)[A-Z0-9_]+|0x[0-9a-f]{8}))$/i;

/**
 * What an engine said about a failure, in one line: its last line, except that wslc ends with
 * WSL's issue-tracker advice and puts the error code on a line of its own, so the message and
 * its code are shown ("… forbidden by its access permissions. (WSAEACCES)").
 */
export function ppConvEngineMessage(output: string): string {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/github\.com\/microsoft\/WSL\/issues/i.test(line));
  const last = lines[lines.length - 1] ?? "";
  const code = WSL_ERROR_CODE_LINE.exec(last)?.[1];
  return code && lines.length > 1 ? `${lines[lines.length - 2]} (${code})` : last;
}

/**
 * Whether `wslc system session list` lists wslc's own session (`wslc-cli-<user>`, the one its
 * commands use). Its heading is localized; a row is "<id>  <creator pid>  <name>".
 */
export function hasWslcCliSession(sessionList: string): boolean {
  return /^\s*\d+\s+\d+\s+wslc-cli-\S/im.test(sessionList);
}

/** The card names of `nvidia-smi -L` ("GPU 0: NVIDIA GeForce RTX 4070 (UUID: …)"). */
export function parseNvidiaSmiList(output: string): string[] {
  const names: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^GPU \d+:\s*(.+?)\s*(?:\(UUID:.*\))?\s*$/.exec(line.trim());
    if (match) names.push(match[1]);
  }
  return names;
}

/** The state of `<engine> container inspect pp-conv` output (a JSON array in Docker and Podman). */
export function parsePpConvContainerState(inspectOutput: string): PpConvContainerState {
  try {
    const data = JSON.parse(inspectOutput) as Array<{ State?: { Running?: boolean; Status?: string } | string }>;
    const state = Array.isArray(data) ? data[0]?.State : undefined;
    if (typeof state === "string") return state.toLowerCase() === "running" ? "running" : "stopped";
    if (state && typeof state === "object") return state.Running || state.Status === "running" ? "running" : "stopped";
  } catch {
    // Another format: the container exists, its state is not known.
  }
  return "unknown";
}

/**
 * The path of a GitHub archive entry inside the source folder: the archive's single top
 * folder (`owner-repo-sha/`) removed. Null for that folder itself and for anything that
 * would leave the source folder.
 */
export function ppConvArchivePath(entryName: string): string | null {
  const parts = entryName.replace(/\\/g, "/").split("/");
  if (parts.length < 2) return null;
  const rest = parts.slice(1).filter((part) => part !== "");
  if (!rest.length || rest.some((part) => part === "." || part === ".." || part.includes(":") || part.includes("\0"))) return null;
  return rest.join("/");
}

/** The commit of a GitHub archive's top folder (`owner-repo-<sha>/`), or "". */
export function ppConvArchiveCommit(entryName: string): string {
  const top = entryName.replace(/\\/g, "/").split("/")[0] ?? "";
  return /-([0-9a-f]{7,40})$/.exec(top)?.[1] ?? "";
}
