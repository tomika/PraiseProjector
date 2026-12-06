import { app, ipcMain, type WebContents } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { unzipSync } from "fflate";
import {
  isPpConvEngineId,
  isSamePpConvCommit,
  parseNvidiaSmiList,
  parsePpConvContainerState,
  ppConvArchiveCommit,
  ppConvArchivePath,
  ppConvBuildArgs,
  ppConvEngineMessage,
  hasWslcCliSession,
  ppConvRunArgs,
  ppConvUpdateCheck,
  PP_CONV_CONTAINER,
  PP_CONV_ENGINES,
  PP_CONV_IMAGE,
  PP_CONV_LOCAL_REF,
  PP_CONV_LOCAL_URL,
  PP_CONV_REPOSITORY,
  type PpConvDetection,
  type PpConvEngineId,
  type PpConvEngineInfo,
  type PpConvInstallProgress,
  type PpConvInstallRecord,
  type PpConvInstallResult,
  type PpConvSessionRestartResult,
  type PpConvTaskFailure,
  type PpConvTaskResult,
  type PpConvLocalState,
  type PpConvUpdateCheck,
  type PpConvVersion,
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
const MACHINE_START_TIMEOUT_MS = 5 * 60_000;
/**
 * A wslc command that has to start the session (after a restart of the computer or of the
 * session) waits this long for it: a slow start is not taken for a stale session.
 */
const SESSION_START_TIMEOUT_MS = 2 * 60_000;
/** GitHub answers 60 anonymous requests an hour: the latest version is asked at most this often. */
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60_000;
/** After a failed check (offline, rate limited) GitHub is asked again only after this. */
const UPDATE_RETRY_INTERVAL_MS = 30 * 60_000;
const UPDATE_CHECK_TIMEOUT_MS = 10_000;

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
  // A cancelled task starts nothing more (an aborted signal fires no further abort event).
  if (options.signal?.aborted) return Promise.resolve({ code: null, stdout: "", stderr: "Cancelled", missing: false });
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
    // A character split between two chunks is decoded whole.
    const decoders = { stdout: new StringDecoder("utf8"), stderr: new StringDecoder("utf8") };
    const collect = (chunk: Buffer, toStdout: boolean) => {
      const text = (toStdout ? decoders.stdout : decoders.stderr).write(chunk);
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

/** The commands found for the engines in this session (stopping the service at exit needs no search). */
const engineCommands = new Map<PpConvEngineId, string>();

/** The command of an engine: on its PATH, or wslc at its standard place (as engine.cmd looks for it). */
async function findEngine(id: PpConvEngineId): Promise<{ command: string; version: string } | null> {
  const candidates: string[] = [id];
  if (id === "wslc" && process.platform === "win32") candidates.push(path.join(process.env.ProgramFiles || "C:\\Program Files", "WSL", "wslc.exe"));
  if (id === "wslc" && process.platform !== "win32") return null;
  for (const command of candidates) {
    const result = await runCommand(command, ["--version"], { timeoutMs: PROBE_TIMEOUT_MS });
    if (!result.missing && result.code !== null) {
      engineCommands.set(id, command);
      return { command, version: ppConvEngineMessage(result.stdout || result.stderr) };
    }
  }
  return null;
}

/** Why a command failed, in one line: its message, or that it did not answer in time. */
function failureOf(result: RunResult, timeoutMs: number): string {
  return (
    ppConvEngineMessage(result.stderr || result.stdout) || (result.code === null ? `no answer in ${timeoutMs / 1000} s` : `exit code ${result.code}`)
  );
}

/**
 * Whether wslc's own session answers: null when it has none (nothing to check, and a build
 * starts one), otherwise the answer of `image ls`. `wslc info` and `system session list` answer
 * from Windows even when the session's virtual machine refuses every connection (WSAEACCES once
 * the session went stale), and then every build, run and image command fails the same way. Only
 * a session that is there is asked, so looking for the engines never starts a virtual machine.
 */
async function checkWslcSession(command: string, timeoutMs: number): Promise<RunResult | null> {
  const sessions = await runCommand(command, ["system", "session", "list"], { timeoutMs: PROBE_TIMEOUT_MS });
  if (sessions.code !== 0 || !hasWslcCliSession(sessions.stdout)) return null;
  return runCommand(command, ["image", "ls"], { timeoutMs });
}

/**
 * The answer of work that takes no signal, or Cancelled as soon as the task is cancelled
 * (the work itself finishes in the background).
 */
function unlessCancelled<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Cancelled());
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new Cancelled());
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/** `sessionTimeoutMs`: how long wslc's session may take to answer before it counts as stale. */
async function probeEngine(id: PpConvEngineId, sessionTimeoutMs = PROBE_TIMEOUT_MS): Promise<PpConvEngineInfo> {
  const found = await findEngine(id);
  if (!found) return { id, command: null, running: false, version: "", error: "" };
  const info = await runCommand(found.command, ["info"], { timeoutMs: PROBE_TIMEOUT_MS });
  if (info.code !== 0)
    return { id, command: found.command, running: false, version: found.version, error: ppConvEngineMessage(info.stderr || info.stdout) };
  // wslc's info answers without its session: the session must answer too. It is not restarted
  // here: that stops every container in it, so only the user may ask for it (restartSession).
  if (id === "wslc") {
    const session = await checkWslcSession(found.command, sessionTimeoutMs);
    if (session && session.code !== 0)
      return {
        id,
        command: found.command,
        running: false,
        version: found.version,
        error: failureOf(session, sessionTimeoutMs),
        staleSession: true,
      };
  }
  return { id, command: found.command, running: true, version: found.version, error: "" };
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
  const [engines, gpus] = await Promise.all([Promise.all(PP_CONV_ENGINES.map((id) => probeEngine(id))), detectGpus()]);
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

async function githubFetch(url: string, signal: AbortSignal, accept = "application/vnd.github+json"): Promise<Response> {
  const token = githubToken();
  // The token goes to the API only; fetch drops it on the redirect to codeload.github.com, whose URL carries its own.
  const response = await fetch(url, {
    headers: {
      Accept: accept,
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

/**
 * A private (or missing) repository answers 404 to everything: say so before asking for its
 * release. Returns the default branch.
 */
async function checkRepository(signal: AbortSignal): Promise<string> {
  const response = await githubFetch(GITHUB_API, signal);
  if (response.status === 404) {
    throw new Error(
      githubToken()
        ? `GitHub: ${PP_CONV_REPOSITORY} was not found, or PP_CONV_GITHUB_TOKEN cannot read it`
        : `GitHub: ${PP_CONV_REPOSITORY} was not found; it is not public yet`
    );
  }
  if (!response.ok) throw githubError(response);
  const repository = (await response.json()) as { default_branch?: unknown };
  return typeof repository.default_branch === "string" && repository.default_branch ? repository.default_branch : "master";
}

/** The commit a tag or branch names now. */
async function commitOf(ref: string, signal: AbortSignal): Promise<string> {
  const response = await githubFetch(`${GITHUB_API}/commits/${encodeURIComponent(ref)}`, signal, "application/vnd.github.sha");
  if (!response.ok) throw githubError(response);
  const sha = (await response.text()).trim();
  if (!/^[0-9a-f]{40}$/i.test(sha)) throw new Error(`GitHub: no commit for ${ref}`);
  return sha;
}

/** The version the installer would build now: the latest release, or the head of the default branch. */
async function latestVersion(signal: AbortSignal): Promise<PpConvVersion> {
  const branch = await checkRepository(signal);
  const tag = await latestRelease(signal);
  return { tag, commit: await commitOf(tag ?? branch, signal) };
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

interface PreparedSource {
  dir: string;
  /** Release tag or commit (what older records keep). */
  ref: string;
  tag: string | null;
  commit: string;
}

/** Downloads and unpacks the source into a fresh folder. */
async function downloadSource(target: string, signal: AbortSignal, report: (line: string) => void): Promise<PreparedSource> {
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
  return { dir: target, ref: tag ?? (commit || "default branch"), tag, commit };
}

/** The folder to build: PP_CONV_SOURCE_DIR as it is, or the downloaded source. */
async function prepareSource(signal: AbortSignal, report: (line: string) => void): Promise<PreparedSource> {
  const local = localSourceDir();
  if (local) {
    if (!fs.existsSync(path.join(local, "Dockerfile"))) throw new Error(`PP_CONV_SOURCE_DIR has no Dockerfile: ${local}`);
    report(`Building the local source of PP_CONV_SOURCE_DIR: ${local}`);
    return { dir: local, ref: PP_CONV_LOCAL_REF, tag: null, commit: "" };
  }
  return downloadSource(path.join(installDir(), "source"), signal, report);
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

type Progress = (update: PpConvInstallProgress) => void;

function progressTo(sender: WebContents): Progress {
  return (update) => {
    if (!sender.isDestroyed()) sender.send("pp-conv-installer:progress", update);
  };
}

/** Creates and starts the container like run.cmd; without a usable GPU hand-over, on the processor. */
async function runContainer(
  command: string,
  engineId: PpConvEngineId,
  wantGpu: boolean,
  signal: AbortSignal,
  progress: Progress
): Promise<{ ok: true; gpu: boolean; note?: string } | { ok: false; error: string }> {
  progress({ phase: "run", line: `Starting the ${PP_CONV_CONTAINER} container` });
  await runCommand(command, ["rm", "-f", PP_CONV_CONTAINER], { timeoutMs: PROBE_TIMEOUT_MS });
  let gpu = wantGpu;
  let note: string | undefined;
  let run = await runCommand(command, ppConvRunArgs(engineId, process.platform, gpu), { signal, onLine: (line) => progress({ phase: "run", line }) });
  if (signal.aborted) throw new Cancelled();
  if (run.code !== 0 && gpu) {
    // Like run.cmd's advice: without a usable GPU hand-over, start it on the processor.
    note = ppConvEngineMessage(run.stderr || run.stdout);
    progress({ phase: "run", line: `The graphics card could not be handed over (${note}); starting without it` });
    await runCommand(command, ["rm", "-f", PP_CONV_CONTAINER], { timeoutMs: PROBE_TIMEOUT_MS });
    gpu = false;
    run = await runCommand(command, ppConvRunArgs(engineId, process.platform, false), { signal, onLine: (line) => progress({ phase: "run", line }) });
  }
  if (signal.aborted) throw new Cancelled();
  if (run.code !== 0)
    return { ok: false, error: `The container did not start: ${ppConvEngineMessage(run.stderr || run.stdout) || `exit code ${run.code}`}` };
  return { ok: true, gpu, note };
}

async function install(sender: WebContents, engineId: PpConvEngineId, wantGpu: boolean, signal: AbortSignal): Promise<PpConvInstallResult> {
  const progress = progressTo(sender);
  const engine = await unlessCancelled(probeEngine(engineId), signal);
  if (!engine.command) return { ok: false, error: `${engineId} is not installed` };
  if (!engine.running) return { ok: false, error: `${engineId} does not answer${engine.error ? `: ${engine.error}` : ""}` };
  const command = engine.command;
  const check = () => {
    if (signal.aborted) throw new Cancelled();
  };

  const { dir: source, ref, tag, commit } = await prepareSource(signal, (line) => progress({ phase: "source", line }));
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
    return { ok: false, error: `The image was not built: ${ppConvEngineMessage(build.stderr || build.stdout) || `exit code ${build.code}`}` };

  const run = await runContainer(command, engineId, wantGpu, signal, progress);
  check();
  if (!run.ok) return run;
  const { gpu, note } = run;

  progress({ phase: "wait", line: `Waiting for ${PP_CONV_LOCAL_URL}` });
  if (!(await waitForHealth(signal))) return { ok: false, error: `The container runs, but ${PP_CONV_LOCAL_URL} does not answer` };
  writeInstallRecord({ engine: engineId, ref, tag, commit, gpu, installedAt: new Date().toISOString() });
  updateCache = null;
  progress({ phase: "done", line: `pp-conv ${ref} runs with ${engineId}: ${PP_CONV_LOCAL_URL}` });
  return { ok: true, url: PP_CONV_LOCAL_URL, ref, gpu, note: wantGpu && !gpu ? note : undefined };
}

/**
 * Starts the installed service: the Podman machine first when it is stopped (after a restart
 * of the computer), the container again from the image when it was removed.
 */
async function start(sender: WebContents, engineId: PpConvEngineId, signal: AbortSignal): Promise<PpConvInstallResult> {
  const progress = progressTo(sender);
  let engine = await unlessCancelled(probeEngine(engineId), signal);
  if (engine.command && !engine.running && engineId === "podman") {
    progress({ phase: "machine", line: "podman machine start" });
    const machine = await runCommand(engine.command, ["machine", "start"], {
      timeoutMs: MACHINE_START_TIMEOUT_MS,
      signal,
      onLine: (line) => progress({ phase: "machine", line }),
    });
    if (signal.aborted) throw new Cancelled();
    engine = await unlessCancelled(probeEngine(engineId), signal);
    if (!engine.running && machine.code !== 0)
      return {
        ok: false,
        error: `The Podman machine did not start: ${ppConvEngineMessage(machine.stderr || machine.stdout) || `exit code ${machine.code}`}`,
      };
  }
  if (!engine.command || !engine.running) return { ok: false, error: `${engineId} does not answer${engine.error ? `: ${engine.error}` : ""}` };
  const command = engine.command;
  const record = readInstallRecord();
  const local = await localState(engine);
  if (local?.container === "absent") {
    if (!local.image) return { ok: false, error: `pp-conv is not installed with ${engineId}` };
    const run = await runContainer(command, engineId, record?.gpu ?? false, signal, progress);
    if (!run.ok) return run;
  } else {
    progress({ phase: "run", line: `${engineId} start ${PP_CONV_CONTAINER}` });
    const result = await runCommand(command, ["start", PP_CONV_CONTAINER], { timeoutMs: 60_000, signal });
    if (signal.aborted) throw new Cancelled();
    if (result.code !== 0) return { ok: false, error: ppConvEngineMessage(result.stderr || result.stdout) || `exit code ${result.code}` };
  }
  progress({ phase: "wait", line: `Waiting for ${PP_CONV_LOCAL_URL}` });
  if (!(await waitForHealth(signal))) return { ok: false, error: `The container runs, but ${PP_CONV_LOCAL_URL} does not answer` };
  progress({ phase: "done" });
  return { ok: true, url: PP_CONV_LOCAL_URL, ref: record?.ref ?? "", gpu: record?.gpu ?? false };
}

/**
 * Restarts the wslc session that stopped answering, as `wslc system session terminate` does by
 * hand: every container in it stops, images and volumes stay, and the next command starts a new
 * session. Only when the user asked for it (the renderer asks first, telling that every container
 * of the session stops); a session that answers again is left alone.
 */
async function restartSession(sender: WebContents, engineId: PpConvEngineId, signal: AbortSignal): Promise<PpConvSessionRestartResult> {
  if (engineId !== "wslc") return { ok: false, error: `${engineId} has no session to restart` };
  const progress = progressTo(sender);
  // Before stopping every container of the session, it gets the longer time a starting session needs.
  const engine = await unlessCancelled(probeEngine(engineId, SESSION_START_TIMEOUT_MS), signal);
  if (!engine.command) return { ok: false, error: "wslc is not installed" };
  if (engine.running) {
    progress({ phase: "done", line: "The wslc session answers again" });
    return { ok: true, restarted: false };
  }
  if (!engine.staleSession) return { ok: false, error: `wslc does not answer${engine.error ? `: ${engine.error}` : ""}` };
  progress({ phase: "machine", line: "wslc system session terminate" });
  const stop = await runCommand(engine.command, ["system", "session", "terminate"], {
    timeoutMs: PROBE_TIMEOUT_MS,
    signal,
    onLine: (line) => progress({ phase: "machine", line }),
  });
  if (signal.aborted) throw new Cancelled();
  if (stop.code !== 0) return { ok: false, error: `The wslc session did not stop: ${failureOf(stop, PROBE_TIMEOUT_MS)}` };
  const session = await runCommand(engine.command, ["image", "ls"], { timeoutMs: SESSION_START_TIMEOUT_MS, signal });
  if (signal.aborted) throw new Cancelled();
  if (session.code !== 0) return { ok: false, error: `The new wslc session does not answer: ${failureOf(session, SESSION_START_TIMEOUT_MS)}` };
  progress({ phase: "done", line: "The wslc session was restarted" });
  return { ok: true, restarted: true };
}

// ------------------------------------------------------------------------------ updates

/** The last answer of GitHub, a failure too: the importer must not wait for GitHub every time it opens. */
let updateCache: { at: number; latest: PpConvVersion } | { at: number; error: string } | null = null;
let updateQuestion: Promise<void> | null = null;

/** The installed version against the latest on GitHub (asked at most every few hours unless forced). */
async function checkUpdate(force: boolean): Promise<PpConvUpdateCheck> {
  const record = readInstallRecord();
  if (!record) return { state: "not-installed" };
  if (record.ref === PP_CONV_LOCAL_REF) return { state: "local" };
  const maxAge = updateCache && "error" in updateCache ? UPDATE_RETRY_INTERVAL_MS : UPDATE_CHECK_INTERVAL_MS;
  if (force || !updateCache || Date.now() - updateCache.at > maxAge) {
    // Settings and the importer may ask at the same time: one question to GitHub.
    updateQuestion ??= latestVersion(AbortSignal.timeout(UPDATE_CHECK_TIMEOUT_MS))
      .then(
        (latest) => {
          updateCache = { at: Date.now(), latest };
        },
        (error: unknown) => {
          updateCache = { at: Date.now(), error: error instanceof Error ? error.message : String(error) };
        }
      )
      .finally(() => {
        updateQuestion = null;
      });
    await updateQuestion;
  }
  const answer = updateCache;
  if (!answer) return { state: "error", error: "GitHub did not answer" };
  return "error" in answer ? { state: "error", error: answer.error } : ppConvUpdateCheck(record, answer.latest);
}

/** The user does not want this version: it is not offered again by itself. */
function declineUpdate(commit: unknown): void {
  const record = readInstallRecord();
  if (!record || typeof commit !== "string" || !/^[0-9a-f]{7,40}$/i.test(commit)) return;
  if (record.declinedUpdate && isSamePpConvCommit(record.declinedUpdate, commit)) return;
  writeInstallRecord({ ...record, declinedUpdate: commit });
}

// ------------------------------------------------------------------------------ stop at exit

let stopOnQuit = false;

/** Settings → New songs and importing: the app starts the service when it needs it and stops it at exit. */
export function setPpConvAutoStart(enabled: boolean): void {
  stopOnQuit = enabled;
}

/**
 * Stops the installed service when the app quits (automatic start and stop is on). The
 * engine's stop runs on its own, so quitting does not wait for it.
 */
export function stopPpConvOnQuit(): void {
  if (!stopOnQuit) return;
  const record = readInstallRecord();
  if (!record) return;
  const command =
    engineCommands.get(record.engine) ??
    (record.engine === "wslc" && process.platform === "win32"
      ? path.join(process.env.ProgramFiles || "C:\\Program Files", "WSL", "wslc.exe")
      : record.engine);
  try {
    const child = spawn(command, ["stop", PP_CONV_CONTAINER], { detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // The engine is gone: nothing to stop.
  }
}

export function initializePpConvInstaller(): void {
  let running: AbortController | null = null;

  const exclusive = async <R extends PpConvTaskResult>(task: (signal: AbortSignal) => Promise<R>): Promise<R | PpConvTaskFailure> => {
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
  ipcMain.handle("pp-conv-installer:start", (event, engine: unknown) => {
    if (!isPpConvEngineId(engine)) return { ok: false, error: "Unknown container engine" };
    return exclusive((signal) => start(event.sender, engine, signal));
  });
  ipcMain.handle("pp-conv-installer:restart-session", (event, engine: unknown) => {
    if (!isPpConvEngineId(engine)) return { ok: false, error: "Unknown container engine" };
    return exclusive((signal) => restartSession(event.sender, engine, signal));
  });
  ipcMain.handle("pp-conv-installer:check-update", (_event, force: unknown) => checkUpdate(force === true));
  ipcMain.on("pp-conv-installer:decline-update", (_event, commit: unknown) => declineUpdate(commit));
  ipcMain.on("pp-conv-installer:cancel", () => running?.abort());
}
