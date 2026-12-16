import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  formatPpConvVersion,
  installedPpConvVersion,
  PP_CONV_REPOSITORY_URL,
  type PpConvContainerState,
  type PpConvDetection,
  type PpConvEngineId,
  type PpConvEngineInfo,
  type PpConvInstallResult,
  type PpConvUpdateCheck,
} from "../../../common/pp-conv-installer";
import { useMessageBox } from "../../contexts/MessageBoxContext";
import { usePpConvInstallerTask, type PpConvInstaller } from "../../hooks/usePpConvInstallerTask";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";
import { formatInstallerDuration, openPpConvModelsIfMissing, PP_CONV_PHASE_KEYS } from "../../services/ppConv/ppConvLocalService";

interface PictureConversionInstallerProps {
  installer: PpConvInstaller;
  isActive: boolean;
  /** The service answers at `url` after an installation or a start. */
  onServiceReady: (url: string) => void;
  /** Start the installed service without asking when it is needed, stop it at exit. */
  autoStart: boolean;
  onAutoStartChange: (enabled: boolean) => void;
}

const ENGINE_NAMES: Record<PpConvEngineId, string> = { podman: "Podman", docker: "Docker", wslc: "wslc" };
const CONTAINER_KEYS: Record<PpConvContainerState, StringKey> = {
  running: "PpConvInstallContainerRunning",
  stopped: "PpConvInstallContainerStopped",
  absent: "PpConvInstallContainerAbsent",
  unknown: "PpConvInstallContainerUnknown",
};

/** The tasks that leave the service running (the session restart has its own handler). */
type ServiceTaskKind = "install" | "start";

function fill(text: string, ...args: string[]): string {
  return args.reduce((result, arg, index) => result.replace(`{${index}}`, arg), text);
}

/**
 * Settings → New songs and importing, Electron only: finds Podman, Docker or wslc and installs
 * (builds and starts) pp-conv from its GitHub repository with the one the user picks; shows
 * the installed version against the latest one and the automatic start and stop option.
 */
const PictureConversionInstaller: React.FC<PictureConversionInstallerProps> = ({
  installer,
  isActive,
  onServiceReady,
  autoStart,
  onAutoStartChange,
}) => {
  const { t } = useLocalization();
  const { showConfirmAsync } = useMessageBox();
  const [detection, setDetection] = useState<PpConvDetection | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [update, setUpdate] = useState<PpConvUpdateCheck | null>(null);
  const [engine, setEngine] = useState<PpConvEngineId | "">("");
  const [useGpu, setUseGpu] = useState(true);
  const { task: busy, phase, log, elapsedMs, run: runTask } = usePpConvInstallerTask(installer);
  const [outcome, setOutcome] = useState<{ text: string; failed: boolean } | null>(null);
  const detectedOnce = useRef(false);
  const logRef = useRef<HTMLPreElement | null>(null);
  /** The log follows new lines until the user scrolls away from its end; scrolling back to the end resumes it. */
  const followLog = useRef(true);

  useLayoutEffect(() => {
    if (!log.length) {
      followLog.current = true;
      return;
    }
    const box = logRef.current;
    if (box && followLog.current) box.scrollTop = box.scrollHeight;
  }, [log]);

  const onLogScroll = () => {
    const box = logRef.current;
    if (box) followLog.current = box.scrollHeight - box.scrollTop - box.clientHeight < 4;
  };

  /** Looks for the engines and the installation; GitHub is asked again only when forced (it limits anonymous requests). */
  const load = useCallback(
    (forceUpdateCheck: boolean) => {
      void installer.checkUpdate(forceUpdateCheck).then(setUpdate, () => setUpdate(null));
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
    },
    [installer, t]
  );

  const refresh = useCallback(
    (forceUpdateCheck: boolean) => {
      setDetecting(true);
      load(forceUpdateCheck);
    },
    [load]
  );

  // The first search runs when the page is first shown (until it answers, "looking for engines" shows).
  useEffect(() => {
    if (!isActive || detectedOnce.current) return;
    detectedOnce.current = true;
    load(false);
  }, [isActive, load]);

  const finish = async (result: PpConvInstallResult, kind: ServiceTaskKind) => {
    if (result.ok) {
      let done = kind === "install" ? fill(t("PpConvInstallDone"), result.ref, result.url) : fill(t("PpConvInstallStarted"), result.url);
      if (result.note) done += ` ${fill(t("PpConvInstallNoGpuNote"), result.note)}`;
      onServiceReady(result.url);
      if (kind === "install" && (await openPpConvModelsIfMissing(result.url))) done += ` ${t("PpConvInstallModelsOpened")}`;
      setOutcome({ text: done, failed: false });
    } else {
      setOutcome({ text: result.cancelled ? t("PpConvInstallCancelled") : fill(t("PpConvInstallFailed"), result.error), failed: !result.cancelled });
    }
    refresh(false);
  };

  const run = (kind: ServiceTaskKind, target: PpConvEngineId | "" = engine) => {
    if (!target) return;
    setOutcome(null);
    void runTask(kind, () => (kind === "install" ? installer.install({ engine: target, gpu: useGpu }) : installer.start(target))).then((result) =>
      finish(result, kind)
    );
  };

  /**
   * The wslc session that stopped answering: restarting it stops every container in it, and wslc
   * cannot tell which ones run, so the user decides.
   */
  const restartSession = async (target: PpConvEngineInfo) => {
    const agreed = await showConfirmAsync(t("PpConvSessionRestart"), fill(t("PpConvSessionRestartMessage"), target.error), {
      confirmText: t("PpConvSessionRestartConfirm"),
      confirmDanger: true,
    });
    if (!agreed) return;
    setOutcome(null);
    const result = await runTask("restart-session", () => installer.restartSession(target.id));
    if (result.ok) setOutcome({ text: t(result.restarted ? "PpConvSessionRestarted" : "PpConvSessionAnswersAgain"), failed: false });
    else
      setOutcome({
        text: result.cancelled ? t("PpConvInstallCancelled") : fill(t("PpConvSessionRestartFailed"), result.error),
        failed: !result.cancelled,
      });
    refresh(false);
  };

  const engines = detection?.engines ?? [];
  const runningEngines = engines.filter((candidate) => candidate.running);
  const staleEngine = engines.find((candidate) => candidate.staleSession && candidate.command);
  const local = detection?.local;
  const installedHere = !!local && (local.image || local.container !== "absent");
  // A stopped container on the chosen engine; or, after a restart of the computer, the installation's
  // stopped Podman machine (starting the service starts the machine first).
  const installedEngine = engines.find((candidate) => candidate.id === detection?.installed?.engine);
  const startEngine: PpConvEngineId | null =
    !!local && local.engine === engine && (local.container === "stopped" || local.container === "unknown")
      ? local.engine
      : installedEngine?.id === "podman" && installedEngine.command && !installedEngine.running
        ? installedEngine.id
        : null;
  const installedVersion = detection?.installed ? installedPpConvVersion(detection.installed) : null;
  const installedLabel =
    installedVersion === "local"
      ? t("PpConvInstallLocalSource")
      : installedVersion
        ? formatPpConvVersion(installedVersion)
        : detection?.installed?.ref || "?";
  const updateText =
    update?.state === "available"
      ? fill(t("PpConvInstallUpdateAvailable"), formatPpConvVersion(update.latest))
      : update?.state === "current"
        ? t("PpConvInstallUpToDate")
        : update?.state === "error"
          ? fill(t("PpConvInstallUpdateCheckFailed"), update.error)
          : "";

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
                : candidate.staleSession
                  ? fill(t("PpConvInstallEngineSessionStale"), ENGINE_NAMES[candidate.id], candidate.error)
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
                installedLabel,
                ENGINE_NAMES[local.engine],
                local.image ? t(CONTAINER_KEYS[local.container]) : t("PpConvInstallNoImage")
              )}
            </li>
          )}
          {(installedHere || detection.installed) && updateText && (
            <li className={update?.state === "available" ? "fw-semibold" : update?.state === "error" ? "text-muted" : ""}>{updateText}</li>
          )}
        </ul>
      )}
      {detection && !runningEngines.length && !startEngine && !staleEngine && (
        <div className="small text-danger mb-2">{t("PpConvInstallNoEngine")}</div>
      )}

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
        {staleEngine && (
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm"
            disabled={!!busy || detecting}
            onClick={() => void restartSession(staleEngine)}
          >
            {t("PpConvSessionRestart")}
          </button>
        )}
        {startEngine && (
          <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!!busy} onClick={() => run("start", startEngine)}>
            {t("PpConvInstallStartButton")}
          </button>
        )}
        <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!!busy || detecting} onClick={() => refresh(true)}>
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
          {phase ? t(PP_CONV_PHASE_KEYS[phase]) : t("PpConvInstallDetecting")} · {formatInstallerDuration(elapsedMs)}
        </div>
      )}
      {log.length > 0 && (
        <pre
          ref={logRef}
          onScroll={onLogScroll}
          className="small border rounded p-2 mb-2"
          style={{ maxHeight: "12em", overflow: "auto", whiteSpace: "pre-wrap" }}
        >
          {log.join("\n")}
        </pre>
      )}
      {outcome && (
        <div role={outcome.failed ? "alert" : "status"} className={`small mb-2 ${outcome.failed ? "text-danger" : "text-success"}`}>
          {outcome.text}
        </div>
      )}

      {(installedHere || !!detection?.installed) && (
        <div className="mt-3">
          <div className="form-check mb-1">
            <input
              type="checkbox"
              className="form-check-input"
              id="ppConvAutoStart"
              checked={autoStart}
              onChange={(event) => onAutoStartChange(event.target.checked)}
            />
            <label className="form-check-label" htmlFor="ppConvAutoStart">
              {t("PpConvAutoStart")}
            </label>
          </div>
          <div className="text-muted small">{t("PpConvAutoStartHint")}</div>
        </div>
      )}
    </div>
  );
};

export default PictureConversionInstaller;
