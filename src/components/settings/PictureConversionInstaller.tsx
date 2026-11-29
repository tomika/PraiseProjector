import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  PP_CONV_REPOSITORY_URL,
  type PpConvContainerState,
  type PpConvDetection,
  type PpConvEngineId,
  type PpConvInstallPhase,
  type PpConvInstallResult,
} from "../../../common/pp-conv-installer";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";

type Installer = NonNullable<NonNullable<Window["electronAPI"]>["ppConvInstaller"]>;

interface PictureConversionInstallerProps {
  installer: Installer;
  isActive: boolean;
  /** The service answers at `url` after an installation or a start. */
  onServiceReady: (url: string) => void;
}

const ENGINE_NAMES: Record<PpConvEngineId, string> = { podman: "Podman", docker: "Docker", wslc: "wslc" };
const PHASE_KEYS: Record<PpConvInstallPhase, StringKey> = {
  source: "PpConvInstallPhaseSource",
  build: "PpConvInstallPhaseBuild",
  run: "PpConvInstallPhaseRun",
  wait: "PpConvInstallPhaseWait",
  done: "PpConvInstallPhaseDone",
};
const CONTAINER_KEYS: Record<PpConvContainerState, StringKey> = {
  running: "PpConvInstallContainerRunning",
  stopped: "PpConvInstallContainerStopped",
  absent: "PpConvInstallContainerAbsent",
  unknown: "PpConvInstallContainerUnknown",
};
const LOG_LINES = 12;

function fill(text: string, ...args: string[]): string {
  return args.reduce((result, arg, index) => result.replace(`{${index}}`, arg), text);
}

function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Settings → Picture conversion, Electron only: finds Podman, Docker or wslc and installs
 * (builds and starts) pp-conv from its GitHub repository with the one the user picks.
 */
const PictureConversionInstaller: React.FC<PictureConversionInstallerProps> = ({ installer, isActive, onServiceReady }) => {
  const { t } = useLocalization();
  const [detection, setDetection] = useState<PpConvDetection | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [engine, setEngine] = useState<PpConvEngineId | "">("");
  const [useGpu, setUseGpu] = useState(true);
  const [busy, setBusy] = useState<{ kind: "install" | "start"; started: number } | null>(null);
  const [phase, setPhase] = useState<PpConvInstallPhase | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [now, setNow] = useState(0);
  const [outcome, setOutcome] = useState<{ text: string; failed: boolean } | null>(null);
  const detectedOnce = useRef(false);

  const load = useCallback(() => {
    void installer
      .detect()
      .then((found) => {
        setDetection(found);
        const running = found.engines.filter((candidate) => candidate.running).map((candidate) => candidate.id);
        setEngine((current) =>
          current && running.includes(current) ? current : (running.find((id) => id === found.installed?.engine) ?? running[0] ?? "")
        );
        setUseGpu(found.installed ? found.installed.gpu && found.gpus.length > 0 : found.gpus.length > 0);
      })
      .catch((error) => setOutcome({ text: fill(t("PpConvInstallFailed"), error instanceof Error ? error.message : String(error)), failed: true }))
      .finally(() => setDetecting(false));
  }, [installer, t]);

  const refresh = useCallback(() => {
    setDetecting(true);
    load();
  }, [load]);

  // The first search runs when the page is first shown (until it answers, "looking for engines" shows).
  useEffect(() => {
    if (!isActive || detectedOnce.current) return;
    detectedOnce.current = true;
    load();
  }, [isActive, load]);

  useEffect(
    () =>
      installer.onProgress((progress) => {
        setPhase(progress.phase);
        if (progress.line) setLog((lines) => [...lines, progress.line as string].slice(-LOG_LINES));
      }),
    [installer]
  );

  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  const finish = (result: PpConvInstallResult, kind: "install" | "start") => {
    setBusy(null);
    if (result.ok) {
      const done = kind === "install" ? fill(t("PpConvInstallDone"), result.ref, result.url) : fill(t("PpConvInstallStarted"), result.url);
      setOutcome({ text: result.note ? `${done} ${fill(t("PpConvInstallNoGpuNote"), result.note)}` : done, failed: false });
      onServiceReady(result.url);
    } else {
      setOutcome({ text: result.cancelled ? t("PpConvInstallCancelled") : fill(t("PpConvInstallFailed"), result.error), failed: !result.cancelled });
    }
    refresh();
  };

  const run = (kind: "install" | "start") => {
    if (!engine) return;
    const started = Date.now();
    setBusy({ kind, started });
    setNow(started);
    setPhase(null);
    setLog([]);
    setOutcome(null);
    const task = kind === "install" ? installer.install({ engine, gpu: useGpu }) : installer.start(engine);
    void task.then(
      (result) => finish(result, kind),
      (error) => finish({ ok: false, error: error instanceof Error ? error.message : String(error) }, kind)
    );
  };

  const engines = detection?.engines ?? [];
  const runningEngines = engines.filter((candidate) => candidate.running);
  const local = detection?.local;
  const installedHere = !!local && (local.image || local.container !== "absent");
  const canStart = !!local && local.engine === engine && (local.container === "stopped" || local.container === "unknown");

  return (
    <div className="mt-4">
      <h6 className="mb-1">{t("PpConvInstallTitle")}</h6>
      <p className="text-muted small mb-2">
        {t("PpConvInstallIntro")}{" "}
        <a href={PP_CONV_REPOSITORY_URL} target="_blank" rel="noreferrer">
          {PP_CONV_REPOSITORY_URL.replace(/^https:\/\//, "")}
        </a>
      </p>

      {!detection && !outcome && <div className="small text-muted mb-2">{t("PpConvInstallDetecting")}</div>}
      {detection && (
        <ul className="small mb-2 ps-3">
          {engines.map((candidate) => (
            <li key={candidate.id} className={candidate.running ? "" : "text-muted"}>
              {candidate.running
                ? fill(t("PpConvInstallEngineRunning"), ENGINE_NAMES[candidate.id], candidate.version)
                : candidate.command
                  ? fill(t("PpConvInstallEngineStopped"), ENGINE_NAMES[candidate.id], candidate.error || candidate.version)
                  : fill(t("PpConvInstallEngineMissing"), ENGINE_NAMES[candidate.id])}
            </li>
          ))}
          <li>{detection.gpus.length ? fill(t("PpConvInstallGpuFound"), detection.gpus.join(", ")) : t("PpConvInstallGpuNone")}</li>
          {installedHere && local && (
            <li>
              {fill(
                t("PpConvInstallState"),
                detection.installed?.ref || "?",
                ENGINE_NAMES[local.engine],
                local.image ? t(CONTAINER_KEYS[local.container]) : t("PpConvInstallNoImage")
              )}
            </li>
          )}
        </ul>
      )}
      {detection && !runningEngines.length && <div className="small text-danger mb-2">{t("PpConvInstallNoEngine")}</div>}

      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        {runningEngines.length > 0 && (
          <>
            <label htmlFor="ppConvEngine" className="mb-0 small">
              {t("PpConvInstallEngine")}
            </label>
            <select
              id="ppConvEngine"
              className="form-select form-select-sm"
              style={{ width: "auto" }}
              value={engine}
              disabled={!!busy}
              onChange={(event) => setEngine(event.target.value as PpConvEngineId)}
            >
              {runningEngines.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {ENGINE_NAMES[candidate.id]}
                </option>
              ))}
            </select>
            <div className="form-check mb-0">
              <input
                type="checkbox"
                className="form-check-input"
                id="ppConvUseGpu"
                checked={useGpu && !!detection?.gpus.length}
                disabled={!!busy || !detection?.gpus.length}
                onChange={(event) => setUseGpu(event.target.checked)}
              />
              <label className="form-check-label small" htmlFor="ppConvUseGpu">
                {t("PpConvInstallUseGpu")}
              </label>
            </div>
          </>
        )}
      </div>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!!busy || !engine} onClick={() => run("install")}>
          {installedHere ? t("PpConvInstallUpdateButton") : t("PpConvInstallButton")}
        </button>
        {canStart && (
          <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!!busy} onClick={() => run("start")}>
            {t("PpConvInstallStartButton")}
          </button>
        )}
        <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!!busy || detecting} onClick={refresh}>
          {t("PpConvInstallRefresh")}
        </button>
        {busy && (
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => installer.cancel()}>
            {t("Cancel")}
          </button>
        )}
      </div>

      {busy && (
        <div className="small mb-1" role="status">
          {phase ? t(PHASE_KEYS[phase]) : t("PpConvInstallDetecting")} · {formatDuration(now - busy.started)}
        </div>
      )}
      {log.length > 0 && (
        <pre className="small border rounded p-2 mb-2" style={{ maxHeight: "12em", overflow: "auto", whiteSpace: "pre-wrap" }}>
          {log.join("\n")}
        </pre>
      )}
      {outcome && (
        <div role={outcome.failed ? "alert" : "status"} className={`small mb-2 ${outcome.failed ? "text-danger" : "text-success"}`}>
          {outcome.text}
        </div>
      )}
    </div>
  );
};

export default PictureConversionInstaller;
