import { ppConvPageUrl } from "../../../common/pp-conv";
import type { PpConvInstallPhase } from "../../../common/pp-conv-installer";
import type { StringKey } from "../../localization/LocalizationContext";
import { defaultPpConvTransport, PpConvClient } from "./ppConvClient";

/** How Settings and the importer name the installer's phases. */
export const PP_CONV_PHASE_KEYS: Record<PpConvInstallPhase, StringKey> = {
  source: "PpConvInstallPhaseSource",
  build: "PpConvInstallPhaseBuild",
  machine: "PpConvInstallPhaseMachine",
  run: "PpConvInstallPhaseRun",
  wait: "PpConvInstallPhaseWait",
  done: "PpConvInstallPhaseDone",
};

export function formatInstallerDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Opens a tab of the service's own page (in Electron in the browser, like every outside link). */
export function openPpConvPage(baseUrl: string, tab: "jobs" | "models" | "settings"): void {
  window.open(ppConvPageUrl(baseUrl, tab), "_blank", "noopener");
}

/**
 * Opens the service's model page when no vision model is downloaded yet (a new installation
 * has none, and without one the service reads only scores). True when it opened the page.
 */
export async function openPpConvModelsIfMissing(url: string, token = ""): Promise<boolean> {
  const models = await new PpConvClient(url, token, defaultPpConvTransport()).models().catch(() => null);
  if (models && models.installed > 0) return false;
  openPpConvPage(url, "models");
  return true;
}
