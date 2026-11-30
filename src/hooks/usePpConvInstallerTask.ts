import { useCallback, useEffect, useRef, useState } from "react";
import type { PpConvInstallPhase, PpConvInstallResult } from "../../common/pp-conv-installer";

export type PpConvInstaller = NonNullable<NonNullable<Window["electronAPI"]>["ppConvInstaller"]>;
export type PpConvTaskKind = "install" | "start";

const LOG_LINES = 12;

/**
 * Runs one installer task (install/update or start) of the desktop app's pp-conv installer
 * and follows it: the phase, the last lines of the engine's output and the elapsed time.
 * Progress that arrives while this hook runs no task (another page's task) is ignored.
 */
export function usePpConvInstallerTask(installer: PpConvInstaller | undefined) {
  const [task, setTask] = useState<{ kind: PpConvTaskKind; started: number } | null>(null);
  const [phase, setPhase] = useState<PpConvInstallPhase | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [now, setNow] = useState(0);
  const runningRef = useRef(false);

  useEffect(
    () =>
      installer?.onProgress((progress) => {
        if (!runningRef.current) return;
        setPhase(progress.phase);
        if (progress.line) setLog((lines) => [...lines, progress.line as string].slice(-LOG_LINES));
      }),
    [installer]
  );

  useEffect(() => {
    if (!task) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [task]);

  const run = useCallback(async (kind: PpConvTaskKind, action: () => Promise<PpConvInstallResult>): Promise<PpConvInstallResult> => {
    const started = Date.now();
    runningRef.current = true;
    setTask({ kind, started });
    setNow(started);
    setPhase(null);
    setLog([]);
    try {
      return await action();
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      runningRef.current = false;
      setTask(null);
    }
  }, []);

  return { task, phase, log, elapsedMs: task ? Math.max(0, now - task.started) : 0, run };
}
