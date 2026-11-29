/**
 * Installing the pp-conv service on this computer (Electron only): the container engines
 * it can run on and the commands it is built and started with. They follow pp-conv's own
 * `engine.cmd`, `build.cmd` and `run.cmd`, which are Windows-only; the app runs the same
 * engine commands itself on every platform.
 *
 * Shared by the renderer and the Electron main process: no DOM or Node imports.
 */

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
  /** `<engine> info` answered: the engine (machine, daemon) is running. */
  running: boolean;
  version: string;
  /** Why `info` failed (e.g. the Podman machine is not started). */
  error: string;
}

export type PpConvContainerState = "running" | "stopped" | "absent" | "unknown";

export interface PpConvLocalState {
  engine: PpConvEngineId;
  image: boolean;
  container: PpConvContainerState;
}

export interface PpConvInstallRecord {
  engine: PpConvEngineId;
  /** Release tag or commit the image was built from. */
  ref: string;
  gpu: boolean;
  installedAt: string;
}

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

export type PpConvInstallPhase = "source" | "build" | "run" | "wait" | "done";

export interface PpConvInstallProgress {
  phase: PpConvInstallPhase;
  /** A line of the engine's output or of the installer. */
  line?: string;
}

export type PpConvInstallResult =
  | { ok: true; url: string; ref: string; gpu: boolean; note?: string }
  | { ok: false; error: string; cancelled?: boolean };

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
