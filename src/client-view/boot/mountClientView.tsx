/**
 * Bootstrap for the client view.
 *
 * This is the ONE place that chooses a ClientApi adapter — here, the canonical
 * RestClientApi. A future Direct (in-process) adapter for the Electron desktop
 * window would be selected here too, without touching the UI or controller.
 */

import { createRoot } from "react-dom/client";
import { RestClientApi } from "../api/rest/RestClientApi";
import type { ClientConfig } from "../api/ClientApi";
import { ClientViewStore } from "../controller/ClientViewStore";
import { ClientViewProvider } from "../controller/ClientViewContext";
import { ClientView } from "../ui/ClientView";
import { assetBase } from "../ui/assets";
import { cloudApiBaseUrl } from "../../config";
import { LocalizationProvider } from "../../localization/LocalizationContext";
import { SettingsProfileStartupPicker } from "../../shared/SettingsProfileStartupPicker";
import { reportPageLoadedSuccessfully } from "../../services/webAppLaunchReport";
import { reportUnsavedChanges } from "../../services/unsavedChangesReport";
import { setMidiSoundfontUrl } from "../../../chordpro/midi";
import { WebAppUpdateActivityBar } from "../../components/WebAppUpdateActivityBar";
import { ShareDialogHost } from "../../components/ShareDialog";
import { getHardwareInputRuntime } from "../../hardware-input/hardwareInputRuntime";
import { startHyphenationModules } from "../../services/hyphenation/hyphenationModules";

function readLaunchConfigFromUrl(): Pick<
  ClientConfig,
  "initialSongId" | "initialPlaylistId" | "initialPlaylistIndex" | "leaderId" | "follow" | "lockedToSession" | "entryMode" | "allowFullEditor"
> {
  if (typeof window === "undefined") return {};
  const params = new URLSearchParams(window.location.search);
  const initialSongId = (params.get("songId") || params.get("s") || "").trim() || undefined;
  const followLeaderId = (params.get("follow") || "").trim() || undefined;
  // Flags that hold whatever launch target the URL names, so they apply to every
  // return below. `ui=client` pins the entry to the client view: the /public.html
  // showcase runs on the cloud catalogue, while the full editor would open on the
  // (initially empty) local database — see ClientConfig.allowFullEditor.
  const entryConfig: Pick<ClientConfig, "leaderId" | "follow" | "lockedToSession" | "entryMode" | "allowFullEditor"> = {
    ...(params.get("ui") === "client" ? { allowFullEditor: false } : {}),
    ...(followLeaderId ? { leaderId: followLeaderId, follow: true, lockedToSession: true, entryMode: "session" as const } : {}),
  };
  const rawPlaylistId = (params.get("listId") || params.get("l") || "").trim();
  if (!rawPlaylistId) return { initialSongId, ...entryConfig };

  const match = /^(.*)@([0-9]+)$/.exec(rawPlaylistId);
  if (!match) return { initialSongId, initialPlaylistId: rawPlaylistId, ...entryConfig };

  return {
    initialSongId,
    initialPlaylistId: match[1],
    initialPlaylistIndex: Number.parseInt(match[2], 10),
    ...entryConfig,
  };
}

export async function mountClientView(rootEl: HTMLElement, config: ClientConfig = {}): Promise<ClientViewStore> {
  const api = new RestClientApi();
  const store = new ClientViewStore(api);
  // Resolve MIDI soundfonts through the shared webapp asset base (assets.ts) —
  // do not re-derive it here, or this copy drifts from icon()'s.
  setMidiSoundfontUrl(`${assetBase()}/soundfont/`);
  // When served by the Electron webserver the entry HTML sets __ppApiBase to the
  // serving origin (root). Otherwise use the base resolved in src/config.ts (the
  // Vite proxy target in dev). Callers may still override via config.
  const baseUrl = window.__ppApiBase || cloudApiBaseUrl;
  // A served mount (the entry HTML sets __ppApiBase to the webserver origin) is a
  // follower by default: auto-follow the desktop leader's current projection. It
  // is also host-gated (servedByHost), which drives the capability model — see
  // RestCore.computeCapabilities. Absent __ppApiBase ⇒ cloud-backed client.
  const served = !!window.__ppApiBase;
  // The webserver injects the host-granted access level as window.__ppAccess so
  // a GUEST viewer's UI is correctly view-only (see RestCore.computeCapabilities).
  await store.init({
    baseUrl,
    follow: served,
    lockedToSession: served,
    servedByHost: served,
    hostAccess: window.__ppAccess,
    fullEditorUrl: window.__ppEditorUrl,
    entryMode: "standalone",
    ...readLaunchConfigFromUrl(),
    ...config,
  });

  // A standalone page hosts only the client view: it is the one active hardware target.
  const runtime = getHardwareInputRuntime();
  runtime.start();
  runtime.setActiveView("client-view");
  startHyphenationModules();

  createRoot(rootEl).render(
    <LocalizationProvider>
      <WebAppUpdateActivityBar />
      <ShareDialogHost />
      <ClientViewProvider store={store}>
        <ClientView />
      </ClientViewProvider>
      <SettingsProfileStartupPicker />
    </LocalizationProvider>
  );

  reportPageLoadedSuccessfully();
  // The page snapshot is persisted. Mounted editors report drafts separately;
  // this clean report cannot clear an Instructions/playlist editor's guard.
  reportUnsavedChanges(false);

  return store;
}
