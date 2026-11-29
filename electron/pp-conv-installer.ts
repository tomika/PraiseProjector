import { app, ipcMain, type WebContents } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";
import {
  isPpConvEngineId,
  parseNvidiaSmiList,
  parsePpConvContainerState,
  ppConvArchiveCommit,
  ppConvArchivePath,
  ppConvBuildArgs,
  ppConvRunArgs,
  PP_CONV_CONTAINER,
  PP_CONV_ENGINES,
  PP_CONV_IMAGE,
  PP_CONV_LOCAL_URL,
  PP_CONV_REPOSITORY,
  type PpConvDetection,
  type PpConvEngineId,
  type PpConvEngineInfo,
  type PpConvInstallProgress,
  type PpConvInstallRecord,
  type PpConvInstallResult,
  type PpConvLocalState,
} from "../common/pp-conv-installer";

/**
 * Installs the pp-conv picture conversion service on this computer: finds Podman, Docker
 * or wslc, downloads the source of the latest release (or of the default branch) from
 * GitHub, builds the image with the engine and starts the container like pp-conv's
 * run.cmd. The image itself downloads its pinned dependencies while it is built; the
 * vision models are downloaded later by the service.
 */

const GITHUB_API = `https://api.github.com/repos/${PP_CONV_REPOSITORY}`;
const GITHUB_HOSTS = new Set(["api.github.com", "codeload.github.com", "github.com"]);
const MAX_SOURCE_BYTES = 50 * 1024 * 1024;
const PROBE_TIMEOUT_MS = 30_000;
const HEALTH_TIMEOUT_MS = 120_000;

class Cancelled extends Error {}

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  /** ENOENT: the command does not exist. */
  missing: boolean;
}

interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
  onLine?: (line: string) => void;
  signal?: AbortSignal;
}

function runCommand(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let pending = "";
    let settled = false;
    const finish = (result: RunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", kill);
      if (pending.trim()) options.onLine?.(pending.trim());
      resolve(result);
    };
    const child = spawn(command, args, {
      cwd: options.cwd,
      windowsHide: true,
      // wslc (WSL) writes UTF-16 to a pipe unless asked for UTF-8, as engine.cmd does.
      env: { ...process.env, WSL_UTF8: "1" },
    });
    const kill = () => child.kill();
    const timer = options.timeoutMs ? setTimeout(kill, options.timeoutMs) : undefined;
    options.signal?.addEventListener("abort", kill, { once: true });
    const collect = (chunk: Buffer, toStdout: boolean) => {
      const text = chunk.toString("utf8");
      if (toStdout) stdout += text;
      else stderr += text;
      if (stdout.length > 1_000_000) stdout = stdout.slice(-500_000);
      if (stderr.length > 1_000_000) stderr = stderr.slice(-500_000);
      if (!options.onLine) return;
      pending += text;
      const lines = pending.split(/\r\n|\r|\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) options.onLine(line.trimEnd());
    };
    child.stdout?.on("data", (chunk: Buffer) => collect(chunk, true));
    child.stderr?.on("data", (chunk: Buffer) => collect(chunk, false));
    child.on("error", (error: NodeJS.ErrnoException) =>
      finish({ code: null, stdout, stderr: stderr || error.message, missing: error.code === "ENOENT" })
    );
    child.on("close", (code) => finish({ code, stdout, stderr, missing: false }));
  });
}

function lastLine(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines[lines.length - 1] ?? "";
}

/** The command of an engine: on its PATH, or wslc at its standard place (as engine.cmd looks for it). */
async function findEngine(id: PpConvEngineId): Promise<{ command: string; version: string } | null> {
  const candidates: string[] = [id];
  if (id === "wslc" && process.platform === "win32") candidates.push(path.join(process.env.ProgramFiles || "C:\\Program Files", "WSL", "wslc.exe"));
  if (id === "wslc" && process.platform !== "win32") return null;
  for (const command of candidates) {
    const result = await runCommand(command, ["--version"], { timeoutMs: PROBE_TIMEOUT_MS });
    if (!result.missing && result.code !== null) return { command, version: lastLine(result.stdout || result.stderr) };
  }
  return null;
}

async function probeEngine(id: PpConvEngineId): Promise<PpConvEngineInfo> {
  const found = await findEngine(id);
  if (!found) return { id, command: null, running: false, version: "", error: "" };
  const info = await runCommand(found.command, ["info"], { timeoutMs: PROBE_TIMEOUT_MS });
  return {
    id,
    command: found.command,
    running: info.code === 0,
    version: found.version,
    error: info.code === 0 ? "" : lastLine(info.stderr || info.stdout),
  };
}

async function detectGpus(): Promise<string[]> {
  const result = await runCommand("nvidia-smi", ["-L"], { timeoutMs: PROBE_TIMEOUT_MS });
  return result.code === 0 ? parseNvidiaSmiList(result.stdout) : [];
}

async function localState(engine: PpConvEngineInfo): Promise<PpConvLocalState | null> {
  if (!engine.command || !engine.running) return null;
  const [image, container] = await Promise.all([
    runCommand(engine.command, ["image", "inspect", PP_CONV_IMAGE], { timeoutMs: PROBE_TIMEOUT_MS }),
    runCommand(engine.command, ["container", "inspect", PP_CONV_CONTAINER], { timeoutMs: PROBE_TIMEOUT_MS }),
  ]);
  return { engine: engine.id, image: image.code === 0, container: container.code === 0 ? parsePpConvContainerState(container.stdout) : "absent" };
}

function installDir(): string {
  return path.join(app.getPath("userData"), "pp-conv");
}

function readInstallRecord(): PpConvInstallRecord | null {
  try {
    const record = JSON.parse(fs.readFileSync(path.join(installDir(), "install.json"), "utf8")) as PpConvInstallRecord;
    return isPpConvEngineId(record.engine) ? record : null;
  } catch {
    return null;
  }
}

function writeInstallRecord(record: PpConvInstallRecord): void {
  fs.mkdirSync(installDir(), { recursive: true });
  fs.writeFileSync(path.join(installDir(), "install.json"), JSON.stringify(record, null, 2), "utf8");
}

async function detect(): Promise<PpConvDetection> {
  const [engines, gpus] = await Promise.all([Promise.all(PP_CONV_ENGINES.map(probeEngine)), detectGpus()]);
  const installed = readInstallRecord();
  const engine =
    engines.find((candidate) => candidate.id === installed?.engine && candidate.running) ?? engines.find((candidate) => candidate.running);
  return { platform: process.platform, engines, gpus, local: engine ? await localState(engine) : null, installed };
}

// ------------------------------------------------------------------------------ source

/*
 * Developer switches, read from the app's environment and never shown on the page:
 *   PP_CONV_GITHUB_TOKEN  a GitHub token that can read the repository while it is private
 *   PP_CONV_SOURCE_DIR    build this local pp-conv source folder (its public/) instead of downloading
 */
function githubToken(): string {
  return (process.env.PP_CONV_GITHUB_TOKEN ?? "").trim();
}

function localSourceDir(): string {
  const dir = (process.env.PP_CONV_SOURCE_DIR ?? "").trim();
  return dir ? path.resolve(dir) : "";
}

async function githubFetch(url: string, signal: AbortSignal): Promise<Response> {
  const token = githubToken();
  // The token goes to the API only; fetch drops it on the redirect to codeload.github.com, whose URL carries its own.
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "PraiseProjector",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(token && url.startsWith(GITHUB_API) ? { Authorization: `Bearer ${token}` } : {}),
    },
    signal,
  });
  if (!GITHUB_HOSTS.has(new URL(response.url || url).hostname)) throw new Error(`Unexpected download address: ${response.url}`);
  return response;
}

function githubError(response: Response): Error {
  if (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")
    return new Error("GitHub: too many requests from this address; try again later");
  return new Error(`GitHub: ${response.status} ${response.statusText}`);
}

/** A private (or missing) repository answers 404 to everything: say so before asking for its release. */
async function checkRepository(signal: AbortSignal): Promise<void> {
  const response = await githubFetch(GITHUB_API, signal);
  if (response.status === 404) {
    throw new Error(
      githubToken()
        ? `GitHub: ${PP_CONV_REPOSITORY} was not found, or PP_CONV_GITHUB_TOKEN cannot read it`
        : `GitHub: ${PP_CONV_REPOSITORY} was not found; it is not public yet`
    );
  }
  if (!response.ok) throw githubError(response);
}

/** The release tag to build, or null when the repository has no release yet (the default branch is built then). */
async function latestRelease(signal: AbortSignal): Promise<string | null> {
  const response = await githubFetch(`${GITHUB_API}/releases/latest`, signal);
  if (response.status === 404) return null;
  if (!response.ok) throw githubError(response);
  const release = (await response.json()) as { tag_name?: unknown };
  return typeof release.tag_name === "string" && release.tag_name ? release.tag_name : null;
}

async function readBody(response: Response, limit: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw new Error("The source archive is too large");
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** Downloads and unpacks the source into a fresh folder; returns the release tag or the commit. */
async function downloadSource(target: string, signal: AbortSignal, report: (line: string) => void): Promise<string> {
  report(`Downloading the source from GitHub (${PP_CONV_REPOSITORY}${githubToken() ? ", with PP_CONV_GITHUB_TOKEN" : ""})`);
  await checkRepository(signal);
  const tag = await latestRelease(signal);
  report(tag ? `Release ${tag} of ${PP_CONV_REPOSITORY}` : `No release yet: the default branch of ${PP_CONV_REPOSITORY}`);
  const response = await githubFetch(`${GITHUB_API}/zipball${tag ? `/${encodeURIComponent(tag)}` : ""}`, signal);
  if (!response.ok) throw githubError(response);
  const archive = await readBody(response, MAX_SOURCE_BYTES);
  const entries = unzipSync(archive);
  const names = Object.keys(entries);
  const commit = names.length ? ppConvArchiveCommit(names[0]) : "";
  await fs.promises.rm(target, { recursive: true, force: true });
  let files = 0;
  for (const name of names) {
    const relative = ppConvArchivePath(name);
    if (!relative || name.endsWith("/")) continue;
    const destination = path.join(target, ...relative.split("/"));
    if (!destination.startsWith(target + path.sep)) continue;
    await fs.promises.mkdir(path.dirname(destination), { recursive: true });
    await fs.promises.writeFile(destination, entries[name]);
    files++;
  }
  if (!fs.existsSync(path.join(target, "Dockerfile"))) throw new Error("The downloaded source has no Dockerfile");
  report(`${files} files unpacked${commit ? ` (commit ${commit})` : ""}`);
  return tag ?? (commit || "default branch");
}

/** The folder to build: PP_CONV_SOURCE_DIR as it is, or the downloaded source. */
async function prepareSource(signal: AbortSignal, report: (line: string) => void): Promise<{ dir: string; ref: string }> {
  const local = localSourceDir();
  if (local) {
    if (!fs.existsSync(path.join(local, "Dockerfile"))) throw new Error(`PP_CONV_SOURCE_DIR has no Dockerfile: ${local}`);
    report(`Building the local source of PP_CONV_SOURCE_DIR: ${local}`);
    return { dir: local, ref: "local source" };
  }
  const dir = path.join(installDir(), "source");
  return { dir, ref: await downloadSource(dir, signal, report) };
}

// ------------------------------------------------------------------------------ install

async function waitForHealth(signal: AbortSignal): Promise<boolean> {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (signal.aborted) throw new Cancelled();
    try {
      const response = await fetch(`${PP_CONV_LOCAL_URL}/api/health`, { signal: AbortSignal.timeout(5_000) });
      if (response.ok) return true;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
  return false;
}

async function install(sender: WebContents, engineId: PpConvEngineId, wantGpu: boolean, signal: AbortSignal): Promise<PpConvInstallResult> {
  const progress = (update: PpConvInstallProgress) => {
    if (!sender.isDestroyed()) sender.send("pp-conv-installer:progress", update);
  };
  const engine = await probeEngine(engineId);
  if (!engine.command) return { ok: false, error: `${engineId} is not installed` };
  if (!engine.running) return { ok: false, error: `${engineId} does not answer${engine.error ? `: ${engine.error}` : ""}` };
  const command = engine.command;
  const check = () => {
    if (signal.aborted) throw new Cancelled();
  };

  const { dir: source, ref } = await prepareSource(signal, (line) => progress({ phase: "source", line }));
  check();

  progress({ phase: "build", line: `${engineId} ${ppConvBuildArgs(source, wantGpu).join(" ")}` });
  // The absolute source folder is the context, as build.cmd passes it.
  const build = await runCommand(command, ppConvBuildArgs(source, wantGpu), {
    cwd: source,
    signal,
    onLine: (line) => progress({ phase: "build", line }),
  });
  check();
  if (build.code !== 0)
    return { ok: false, error: `The image was not built: ${lastLine(build.stderr || build.stdout) || `exit code ${build.code}`}` };

  progress({ phase: "run", line: `Starting the ${PP_CONV_CONTAINER} container` });
  await runCommand(command, ["rm", "-f", PP_CONV_CONTAINER], { timeoutMs: PROBE_TIMEOUT_MS });
  let gpu = wantGpu;
  let note: string | undefined;
  let run = await runCommand(command, ppConvRunArgs(engineId, process.platform, gpu), { signal, onLine: (line) => progress({ phase: "run", line }) });
  if (run.code !== 0 && gpu) {
    // Like run.cmd's advice: without a usable GPU hand-over, start it on the processor.
    note = lastLine(run.stderr || run.stdout);
    progress({ phase: "run", line: `The graphics card could not be handed over (${note}); starting without it` });
    await runCommand(command, ["rm", "-f", PP_CONV_CONTAINER], { timeoutMs: PROBE_TIMEOUT_MS });
    gpu = false;
    run = await runCommand(command, ppConvRunArgs(engineId, process.platform, false), { signal, onLine: (line) => progress({ phase: "run", line }) });
  }
  check();
  if (run.code !== 0) return { ok: false, error: `The container did not start: ${lastLine(run.stderr || run.stdout) || `exit code ${run.code}`}` };

  progress({ phase: "wait", line: `Waiting for ${PP_CONV_LOCAL_URL}` });
  if (!(await waitForHealth(signal))) return { ok: false, error: `The container runs, but ${PP_CONV_LOCAL_URL} does not answer` };
  writeInstallRecord({ engine: engineId, ref, gpu, installedAt: new Date().toISOString() });
  progress({ phase: "done", line: `pp-conv ${ref} runs with ${engineId}: ${PP_CONV_LOCAL_URL}` });
  return { ok: true, url: PP_CONV_LOCAL_URL, ref, gpu, note: wantGpu && !gpu ? note : undefined };
}

async function start(engineId: PpConvEngineId, signal: AbortSignal): Promise<PpConvInstallResult> {
  const engine = await probeEngine(engineId);
  if (!engine.command || !engine.running) return { ok: false, error: `${engineId} does not answer${engine.error ? `: ${engine.error}` : ""}` };
  const result = await runCommand(engine.command, ["start", PP_CONV_CONTAINER], { timeoutMs: 60_000, signal });
  if (result.code !== 0) return { ok: false, error: lastLine(result.stderr || result.stdout) || `exit code ${result.code}` };
  if (!(await waitForHealth(signal))) return { ok: false, error: `The container runs, but ${PP_CONV_LOCAL_URL} does not answer` };
  const record = readInstallRecord();
  return { ok: true, url: PP_CONV_LOCAL_URL, ref: record?.ref ?? "", gpu: record?.gpu ?? false };
}

export function initializePpConvInstaller(): void {
  let running: AbortController | null = null;

  const exclusive = async (task: (signal: AbortSignal) => Promise<PpConvInstallResult>): Promise<PpConvInstallResult> => {
    if (running) return { ok: false, error: "An installation is already running" };
    const controller = new AbortController();
    running = controller;
    try {
      return await task(controller.signal);
    } catch (error) {
      if (error instanceof Cancelled || controller.signal.aborted) return { ok: false, error: "Cancelled", cancelled: true };
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      running = null;
    }
  };

  ipcMain.handle("pp-conv-installer:detect", () => detect());
  ipcMain.handle("pp-conv-installer:install", (event, options: unknown) => {
    const { engine, gpu } = (options ?? {}) as { engine?: unknown; gpu?: unknown };
    if (!isPpConvEngineId(engine)) return { ok: false, error: "Unknown container engine" };
    return exclusive((signal) => install(event.sender, engine, gpu === true, signal));
  });
  ipcMain.handle("pp-conv-installer:start", (_event, engine: unknown) => {
    if (!isPpConvEngineId(engine)) return { ok: false, error: "Unknown container engine" };
    return exclusive((signal) => start(engine, signal));
  });
  ipcMain.on("pp-conv-installer:cancel", () => running?.abort());
}
