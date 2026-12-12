import { useCallback, useEffect, useRef, useState } from "react";
import { formatPpConvVersion, isLocalPpConvService, isPpConvInstalledHere } from "../../../common/pp-conv-installer";
import type { PpConvStatus } from "../../hooks/usePpConvService";
import { usePpConvInstallerTask } from "../../hooks/usePpConvInstallerTask";
import { useLocalization } from "../../localization/LocalizationContext";
import type { PpConvClient } from "../../services/ppConv/ppConvClient";
import { openPpConvPage } from "../../services/ppConv/ppConvLocalService";

export interface ServicePrompt {
  title: string;
  message: string;
  confirmText: string;
  /** A third button between the two. */
  noText?: string;
  /** Without it the prompt is a notice with one button. */
  cancelText?: string;
}

export type ServicePromptAnswer = "confirm" | "no" | "cancel";

interface ServiceFlowOptions {
  client: PpConvClient | null;
  status: PpConvStatus;
  /** Asks the service again (after it was started or updated). */
  check: () => Promise<PpConvStatus>;
  /** Settings → New songs and importing: start the installed service without asking. */
  autoStart: boolean;
  enableAutoStart: () => void;
  ask: (prompt: ServicePrompt, signal?: AbortSignal) => Promise<ServicePromptAnswer>;
}

/** "Later" on the missing model question holds until the app restarts (per service address). */
const modelQuestionPostponed = new Set<string>();

function fill(text: string, ...args: string[]): string {
  return args.reduce((result, arg, index) => result.replace(`{${index}}`, arg), text);
}

/**
 * What the importer does with the pp-conv service when it opens, once:
 * 1. desktop app, the service installed on this computer does not answer: starts it (asks
 *    first unless automatic start is on; the answer can turn automatic start on). When its
 *    wslc session stopped answering, it always asks, and restarts the session first;
 * 2. desktop app: a newer release (or default branch commit) on GitHub is offered as an
 *    update; a declined version is not offered again by itself.
 * `pending` is true until this is over: dropped files that use pp-conv wait for it.
 */
export function usePpConvServiceFlow({ client, status, check, autoStart, enableAutoStart, ask }: ServiceFlowOptions) {
  const { t } = useLocalization();
  const installer = typeof window !== "undefined" ? window.electronAPI?.ppConvInstaller : undefined;
  const runner = usePpConvInstallerTask(installer);
  const [done, setDone] = useState(false);
  const startedRef = useRef(false);
  // Cancel between two installer tasks (the session restart and the start) reaches no task in main.
  const cancelledRef = useRef(false);
  // The flow runs across awaits: it reads the current callbacks and texts, not those of its first render.
  const latest = useRef({ client, check, autoStart, enableAutoStart, ask, t, run: runner.run });
  useEffect(() => {
    latest.current = { client, check, autoStart, enableAutoStart, ask, t, run: runner.run };
  });

  const answered = status.state !== "checking" && status.state !== "off" && status.state !== "invalid-url";
  useEffect(() => {
    if (startedRef.current || !answered) return;
    startedRef.current = true;

    const flow = async (initial: PpConvStatus) => {
      const current = latest.current;
      const service = current.client;
      if (!service) return;
      const tr = current.t;
      const local = !!installer && isLocalPpConvService(service.baseUrl);
      let state = initial;

      if (local && installer && state.state === "error" && (state.error.kind === "unreachable" || state.error.kind === "timeout")) {
        const detection = await installer.detect().catch(() => null);
        const engine = detection?.installed?.engine ?? detection?.local?.engine;
        if (detection && engine && isPpConvInstalledHere(detection)) {
          // A wslc session that stopped answering is restarted only on the user's word, also with
          // automatic start: every container in it stops, and wslc cannot tell which ones run.
          const stale = detection.engines.find((candidate) => candidate.id === engine && candidate.staleSession);
          let start = latest.current.autoStart && !stale;
          if (!start) {
            const answer = await latest.current.ask(
              stale
                ? {
                    title: tr("PpConvStartTitle"),
                    message: fill(tr("PpConvStartStaleSessionMessage"), stale.error),
                    confirmText: tr("PpConvSessionRestartConfirm"),
                    cancelText: tr("PpConvStartLater"),
                  }
                : {
                    title: tr("PpConvStartTitle"),
                    message: tr("PpConvStartMessage"),
                    confirmText: tr("PpConvStartConfirm"),
                    noText: tr("PpConvStartAlways"),
                    cancelText: tr("PpConvStartLater"),
                  }
            );
            if (answer === "no") latest.current.enableAutoStart();
            start = answer !== "cancel";
          }
          if (start) {
            cancelledRef.current = false;
            const result = await latest.current.run("start", async () => {
              if (stale) {
                const restarted = await installer.restartSession(engine);
                if (!restarted.ok) return restarted;
                if (cancelledRef.current) return { ok: false as const, error: "Cancelled", cancelled: true };
              }
              return installer.start(engine);
            });
            if (result.ok) state = await latest.current.check();
            else if (!result.cancelled)
              await latest.current.ask({
                title: tr("PpConvStartTitle"),
                message: fill(tr("PpConvStartFailed"), result.error),
                confirmText: tr("OK"),
              });
          }
        }
      }
      if (state.state !== "ready") return;

      if (local && installer) {
        const update = await installer.checkUpdate(false).catch(() => null);
        if (update?.state === "available" && !update.declined) {
          const answer = await latest.current.ask({
            title: tr("PpConvUpdateTitle"),
            message: fill(
              tr("PpConvUpdateMessage"),
              update.installed ? formatPpConvVersion(update.installed) : "?",
              formatPpConvVersion(update.latest)
            ),
            confirmText: tr("PpConvUpdateConfirm"),
            cancelText: tr("PpConvUpdateLater"),
          });
          if (answer === "confirm") {
            const detection = await installer.detect().catch(() => null);
            const record = detection?.installed;
            const engine = record?.engine ?? detection?.local?.engine;
            if (detection && engine) {
              const gpu = record ? record.gpu : detection.gpus.length > 0;
              const result = await latest.current.run("install", () => installer.install({ engine, gpu }));
              if (result.ok) await latest.current.check();
              else if (!result.cancelled)
                await latest.current.ask({
                  title: tr("PpConvUpdateTitle"),
                  message: fill(tr("PpConvInstallFailed"), result.error),
                  confirmText: tr("OK"),
                });
            }
          } else {
            installer.declineUpdate(update.latest.commit);
          }
        }
      }
    };

    void flow(status)
      .catch((error) => console.error("Import", "pp-conv service check failed", error))
      .finally(() => setDone(true));
  }, [answered, installer, status]);

  const checkVisionModel = useCallback(
    async (signal: AbortSignal): Promise<boolean> => {
      if (!client || modelQuestionPostponed.has(client.baseUrl)) return !signal.aborted;
      const models = await client.models(signal).catch(() => null);
      if (signal.aborted) return false;
      if (!models || models.installed > 0) return true;
      const answer = await ask(
        {
          title: t("PpConvNoModelTitle"),
          message: t(models.downloading ? "PpConvModelDownloadingMessage" : "PpConvNoModelMessage"),
          confirmText: t("PpConvOpenModels"),
          cancelText: t("PpConvNoModelLater"),
        },
        signal
      );
      if (signal.aborted) return false;
      if (answer === "confirm") {
        openPpConvPage(client.baseUrl, "models");
        return false;
      }
      modelQuestionPostponed.add(client.baseUrl);
      return true;
    },
    [ask, client, t]
  );

  return {
    /** Files for pp-conv and Next wait while the service is started, checked or updated. */
    pending: !done && status.state !== "off" && status.state !== "invalid-url",
    checkVisionModel,
    task: runner.task,
    phase: runner.phase,
    log: runner.log,
    elapsedMs: runner.elapsedMs,
    cancel: () => {
      cancelledRef.current = true;
      installer?.cancel();
    },
  };
}
