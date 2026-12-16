import React, { useState, useCallback, useRef, useEffect } from "react";
import { useLocalization } from "../localization/LocalizationContext";
import { useAuth } from "../contexts/AuthContext";
import { useSettings } from "../contexts/SettingsContext";
import { buildCloudUrl, useSessionUrl } from "../hooks/useSessionUrl";
import { cloudApi } from "../../common/cloudApi";
import { OnlineSessionEntry } from "../../common/pp-types";
import { P2PSessionInfo } from "../types/electron.d";
import {
  getHostDeviceDiscoveredSessions,
  getLocalBroadcastAddresses,
  initHostDevicePpd,
  isHostDevicePpdAvailable,
  onHostDeviceSessionsChanged,
  scanHostDeviceSessions,
  stopHostDeviceNearbyDiscovery,
} from "../services/hostDevicePpd";
import { SessionsForm as SharedSessionsForm, classifyOnlineSession, type SessionKind, type SessionRow } from "../shared/SessionsForm";
import { filterOwnSessionEntries } from "../shared/sessionList";
import { icon } from "../client-view/ui/assets";
import { isWebServerRuntimeAvailable } from "../services/webServerBridge";
import { openLanSessionUrl } from "../services/sessionNavigation";
import { getAssetPath } from "../utils/assetPath";
import { useOnlineSession } from "../contexts/OnlineSessionContext";

interface SessionsFormProps {
  onClose: () => void;
  cloudHostBasePath: string;
  onConnect?: (
    sessionId: string,
    sessionUrl: string,
    sessionType: "local" | "cloud",
    udpDetails?: { address: string; port: number; hostId: string }
  ) => void;
}

// Unified session type for display
interface SessionDisplay {
  /** Unique presentation key. One discovered host can expose separate web + PPD rows. */
  rowId: string;
  id: string;
  name: string;
  /** Connect path: local = UDP/PPD peer (carries udpDetails); cloud = followed via cloudApi. */
  type: "local" | "cloud";
  /** Type-column classification (ppd / webclient / online). */
  kind: SessionKind;
  url: string;
  // For local sessions
  address?: string;
  port?: number;
  hostId?: string; // hostname from offer's "id" field
  // For cloud sessions
  lastUpdate?: string;
}

/** Local (UDP/Nearby) scan cadence while the dialog is open. */
const LOCAL_SCAN_MS = 1000;
/** Cloud session-list cadence. Deliberately slower and on its OWN timer: it used to
 *  share a tick (and an in-flight guard) with the local scan, so a slow or timing-out
 *  cloud request stalled local discovery for seconds at a time. */
const CLOUD_FETCH_MS = 5000;
/** Extra wide scans right after opening, so the first result does not wait a full
 *  scan period. Offsets in ms from mount. */
const OPENING_BURST_MS = [0, 250, 750];

/**
 * Desktop GUI sessions hub. Thin wrapper over the shared <SessionsForm>: owns the
 * data wiring (continuous local-UDP scan + cloud online-session fetch, host
 * controls, broadcast address) and feeds the shared presentational form, which
 * renders the desktop skin.
 */
const SessionsForm: React.FC<SessionsFormProps> = ({ onClose, cloudHostBasePath, onConnect }) => {
  const { t } = useLocalization();
  const { user, authStatus } = useAuth();
  const { settings, updateSettingWithAutoSave } = useSettings();
  const { state: onlineSessionState, setStarting: setOnlineSessionStarting, setDisabled: setOnlineSessionDisabled } = useOnlineSession();
  const cloudSessionUrl = useSessionUrl("cloud");
  const localSessionUrl = useSessionUrl("local");
  const selfId = user?.leaderId || "";

  const [sessions, setSessions] = useState<SessionDisplay[]>([]);
  const [broadcastAddress, setBroadcastAddress] = useState("255.255.255.255");
  const [addressError, setAddressError] = useState(false);
  const [addressOptions, setAddressOptions] = useState<{ value: string; label: string }[]>([]);
  const [scanAddress, setScanAddress] = useState<string | null>(null);
  const [hasHostDevicePpd, setHasHostDevicePpd] = useState(false);
  // Host-supplied default broadcast address, used to (re)seed and to reset to.
  const defaultAddressRef = useRef("255.255.255.255");

  // Detect the HostDevice PPD bridge on mount (gates local discovery + hosting).
  useEffect(() => {
    const checkElectron = () => {
      const hasHostDevice = isHostDevicePpdAvailable();
      setHasHostDevicePpd(hasHostDevice);
      console.debug("App", `SessionsForm: HostDevice PPD: ${hasHostDevice}`);
    };
    checkElectron();
    // Also check after a short delay in case APIs are loaded async
    const timeout = setTimeout(checkElectron, 100);
    return () => clearTimeout(timeout);
  }, []);

  // Bluetooth/BLE discovery runs only while this dialog is open — it is expensive to
  // leave scanning. Mount-scoped on purpose: the scan-timer effect below re-runs on
  // every address change, and tearing discovery down there would restart it constantly.
  useEffect(() => stopHostDeviceNearbyDiscovery, []);

  // Live values for the scan loops. Held in refs (not deps) so that typing in the
  // address field — or the first resolved scan address — does not tear down and
  // restart the timers on every keystroke.
  const localScanInFlightRef = useRef(false);
  const cloudFetchInFlightRef = useRef(false);
  const broadcastAddressRef = useRef(broadcastAddress);
  broadcastAddressRef.current = broadcastAddress;
  const scanAddressRef = useRef(scanAddress);
  scanAddressRef.current = scanAddress;
  const hasHostDevicePpdRef = useRef(hasHostDevicePpd);
  hasHostDevicePpdRef.current = hasHostDevicePpd;

  // Initialize the broadcast address + the picker's options from the host bridge
  // (Electron multi-NIC lister / Android info), falling back to the global broadcast.
  useEffect(() => {
    const initBroadcastAddress = async () => {
      if (isHostDevicePpdAvailable()) await initHostDevicePpd();
      const { options, default: def } = await getLocalBroadcastAddresses();
      const addr = def || "255.255.255.255";
      defaultAddressRef.current = addr;
      setAddressOptions(options);
      setBroadcastAddress(addr);
      setScanAddress(addr);
    };
    void initBroadcastAddress();
  }, []);

  // Update online session list (matching C# UpdateOnlineSessionList)
  const updateOnlineSessionList = useCallback(
    (onlineSessions: OnlineSessionEntry[]) => {
      setSessions((prevSessions) => {
        // Filter out self and create a map of online sessions.
        const onlineMap = new Map<string, OnlineSessionEntry>();
        for (const session of filterOwnSessionEntries(onlineSessions, selfId)) {
          onlineMap.set(session.id, session);
        }

        // Keep local sessions, remove outdated cloud sessions, add new cloud sessions
        const localSessions = prevSessions.filter((s) => s.type === "local");
        const existingCloudIds = new Set(prevSessions.filter((s) => s.type === "cloud").map((s) => s.id));

        // Remove cloud sessions no longer in the list
        const updatedCloudSessions = prevSessions.filter((s) => s.type === "cloud" && onlineMap.has(s.id));

        // Add new cloud sessions
        for (const [id, session] of onlineMap) {
          if (!existingCloudIds.has(id)) {
            updatedCloudSessions.push({
              rowId: `cloud:${session.id}`,
              id: session.id,
              name: session.name,
              type: "cloud",
              // An http(s) localUrl is a LAN web client; an nrb://|udp:// one is a
              // nearby PPD peer; no localUrl is a cloud (online) session.
              kind: classifyOnlineSession(session.localUrl),
              url: session.localUrl || buildCloudUrl(session.id, cloudHostBasePath),
              lastUpdate: session.lastUpdate,
            });
          }
        }

        return [...localSessions, ...updatedCloudSessions];
      });
    },
    [selfId, cloudHostBasePath]
  );

  // Update local session list from UDP scan results
  const updateLocalSessionList = useCallback((localSessions: P2PSessionInfo[]) => {
    setSessions((prevSessions) => {
      // Liveness is owned by hostDevicePpd (transport-specific windows, applied in
      // getHostDeviceDiscoveredSessions). Re-applying a threshold here meant a peer
      // had to satisfy two independent expiry clocks to stay visible.
      const localMap = new Map<string, P2PSessionInfo>();
      for (const session of localSessions) {
        localMap.set(session.id, session);
      }

      // Keep cloud sessions, replace local sessions with fresh data
      const cloudSessions = prevSessions.filter((s) => s.type === "cloud");

      const newLocalSessions: SessionDisplay[] = [];
      for (const [, session] of localMap) {
        const common = {
          id: session.id,
          name: session.name,
          type: "local" as const,
          address: session.address,
          port: session.port,
          hostId: session.hostId,
        };
        const hasWebConnection = /^https?:\/\//i.test(session.url);
        // A bluetooth/nearby peer is followed through its endpoint ID and has no port
        // at all — requiring one would leave every Bluetooth-only session unconnectable.
        const isNearbyPeer = session.transport === "bluetooth";
        const hasPpdConnection = !session.id.startsWith("web_") && !!session.deviceId && !!session.address && (!!session.port || isNearbyPeer);

        if (hasWebConnection) {
          newLocalSessions.push({
            ...common,
            rowId: `web:${session.id}`,
            kind: "webclient",
            url: session.url,
          });
        }

        if (hasPpdConnection) {
          newLocalSessions.push({
            ...common,
            rowId: `ppd:${session.id}`,
            kind: "ppd",
            // Keep the nrb:// URL the offer produced for a nearby peer; synthesizing a
            // udp:// one would print `:undefined` for its (nonexistent) port.
            url: isNearbyPeer ? session.url : `udp://${session.address}:${session.port}/${session.deviceId}`,
          });
        } else if (!hasWebConnection) {
          newLocalSessions.push({
            ...common,
            rowId: `ppd:${session.id}`,
            kind: classifyOnlineSession(session.url),
            url: session.url,
          });
        }
      }

      return [...newLocalSessions, ...cloudSessions];
    });
  }, []);

  // Publish whatever discovery currently knows. Driven by hostDevicePpd's change
  // events, so an offer shows up as soon as it lands rather than on the next tick.
  const publishLocalSessions = useCallback(() => {
    updateLocalSessionList(getHostDeviceDiscoveredSessions());
  }, [updateLocalSessionList]);

  // Emit one local (UDP + Nearby) scan round. This only SENDS; the replies surface
  // through the change subscription below.
  const runLocalScan = useCallback(
    async (broad: boolean) => {
      if (!hasHostDevicePpdRef.current || localScanInFlightRef.current) return;
      localScanInFlightRef.current = true;
      try {
        const tryAddress = broadcastAddressRef.current;
        const result = await scanHostDeviceSessions(tryAddress, { broad });

        if (result.success) {
          if (result.address && result.address !== scanAddressRef.current) {
            setScanAddress(result.address);
            setAddressError(false);
          }
        } else if (tryAddress !== scanAddressRef.current) {
          setAddressError(true);
        }
      } finally {
        localScanInFlightRef.current = false;
      }
    },
    // Every input is read through a ref, so the loop below is never rebuilt.
    []
  );

  // Local discovery: subscribe first, then burst, then settle into a steady cadence.
  useEffect(() => {
    const unsubscribe = onHostDeviceSessionsChanged(publishLocalSessions);
    publishLocalSessions();

    // Widen the very first rounds: finding peers quickly matters more on open than
    // the extra broadcast frames it costs.
    const burstTimers = OPENING_BURST_MS.map((delay) => setTimeout(() => void runLocalScan(true), delay));
    const timer = setInterval(() => void runLocalScan(false), LOCAL_SCAN_MS);

    return () => {
      unsubscribe();
      for (const burstTimer of burstTimers) clearTimeout(burstTimer);
      clearInterval(timer);
    };
    // hasHostDevicePpd is detected asynchronously on mount; re-running here replays
    // the opening burst the moment the bridge shows up, instead of waiting for the
    // next steady-cadence tick.
  }, [publishLocalSessions, runLocalScan, hasHostDevicePpd]);

  // Cloud session list — an INDEPENDENT loop. Its request can take seconds (up to
  // the 3 s timeout) or fail outright; sharing a tick with local discovery meant an
  // unreachable cloud froze the local list past its liveness window, so rows kept
  // dropping out and reappearing.
  useEffect(() => {
    let cancelled = false;
    const fetchOnline = async () => {
      if (cloudFetchInFlightRef.current) return;
      cloudFetchInFlightRef.current = true;
      try {
        const onlineSessions = await cloudApi.fetchOnlineSessions({ timeoutMs: 3_000 });
        if (cancelled) return;
        console.debug("App", `SessionsForm: Fetched online sessions: ${onlineSessions.length}`);
        updateOnlineSessionList(onlineSessions);
      } catch (error) {
        console.error("App", "Failed to fetch online sessions", error);
      } finally {
        cloudFetchInFlightRef.current = false;
      }
    };

    void fetchOnline();
    const timer = setInterval(() => void fetchOnline(), CLOUD_FETCH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [updateOnlineSessionList]);

  // Connect to a specific session row (the per-row plug button). Enables "watch
  // mode" for that session (matching C# SessionsForm Connect).
  const handleConnect = (id: string) => {
    const session = sessions.find((s) => s.rowId === id);
    if (session) {
      console.info("App", `Connecting to session: ${session.id} ${session.url} ${session.type}`);

      if (session.kind === "webclient" && /^https?:\/\//i.test(session.url)) {
        openLanSessionUrl(session.url);
        onClose();
        return;
      }

      if (onConnect) {
        // A nearby peer has an endpoint ID in `address` and no port; requiring a
        // truthy port here dropped its watch details and sent it down the cloud path.
        const isNearbyPeer = session.kind === "ppd" && !session.port;
        const watchDetails =
          session.type === "local" && session.address && session.hostId && (session.port || isNearbyPeer)
            ? { address: session.address, port: session.port ?? 0, hostId: session.hostId }
            : undefined;
        onConnect(session.id, session.url, session.type, watchDetails);
      }
    }
    onClose();
  };

  const handleAddressChange = (value: string) => {
    setBroadcastAddress(value);

    // Validate IP address format
    const ipPattern = /^(\d{1,3}\.){3}\d{1,3}$/;
    if (!ipPattern.test(value)) {
      setAddressError(true);
    } else {
      const parts = value.split(".").map(Number);
      const valid = parts.every((p) => p >= 0 && p <= 255);
      setAddressError(!valid);
    }
  };

  const handleResetAddress = () => {
    setBroadcastAddress(defaultAddressRef.current);
    setAddressError(false);
  };

  // Dialog accessible name with the resolved scan address (no visible title bar).
  const title = scanAddress ? `${t("SessionsTitle")} - ${scanAddress}` : t("SessionsTitle");

  const sessionKindIcon: Record<SessionKind, string> = {
    online: icon("www.svg"),
    webclient: icon("wifi.svg"),
    ppd: icon("tablet.svg"),
  };
  // Stable order. Left to discovery order the rows re-shuffle whenever an offer
  // arrives in a different sequence, which reads as rows vanishing and returning.
  const KIND_ORDER: Record<SessionKind, number> = { ppd: 0, webclient: 1, online: 2 };
  const rows: SessionRow[] = sessions
    .map((s) => ({ id: s.rowId, name: s.name, kind: s.kind, icon: sessionKindIcon[s.kind] }))
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  const hasWebServerBackend = isWebServerRuntimeAvailable();
  const onlineStatusText =
    onlineSessionState.phase === "starting"
      ? t("OnlineSessionStarting")
      : onlineSessionState.phase === "active"
        ? t("OnlineSessionActive")
        : onlineSessionState.phase === "error"
          ? t(
              onlineSessionState.error === "NO_SESSION"
                ? "OnlineSessionNoSession"
                : onlineSessionState.error === "UNAUTHORIZED"
                  ? "OnlineSessionUnauthorized"
                  : onlineSessionState.error === "UNKNOWN_LEADER"
                    ? "OnlineSessionUnknownLeader"
                    : "OnlineSessionError"
            )
          : undefined;

  return (
    <SharedSessionsForm
      variant="desktop"
      title={title}
      emptyLabel={t("NoSessionsFound")}
      sessions={rows}
      onConnect={handleConnect}
      connectHeading={t("SessionsConnectHeading")}
      shareHeading={t("SessionsShareHeading")}
      connectLabel={t("SessionsConnect")}
      // Discovery runs continuously for as long as the dialog is open, so the
      // indicator reflects that state. Toggling it per scan round instead just
      // restarted the animation ~once a second without telling the user anything.
      scanning={hasHostDevicePpd}
      scanIcon={icon("radar.svg")}
      scanningLabel={t("SessionsScanning")}
      copyUrlLabel={t("CopyUrl")}
      webModeNotice={hasHostDevicePpd ? null : `🌐 ${t("WebModeSessionsNotice") || "Local network sessions are only available in the desktop app."}`}
      details={
        hasHostDevicePpd
          ? {
              addressLabel: t("SessionsAddress"),
              resetLabel: t("SessionsResetAddress"),
              address: broadcastAddress,
              addressError,
              addressOptions,
              pickLabel: "⮟",
              onAddressChange: handleAddressChange,
              onResetAddress: handleResetAddress,
            }
          : undefined
      }
      sessionToggles={
        settings
          ? [
              {
                id: "cloud-session",
                title: t("SessionsCloudToggleTitle"),
                description: t("SessionsCloudToggleDescription"),
                icon: getAssetPath("assets/cloud-session.png"),
                qrUrl: cloudSessionUrl,
                qrLabel: t("SessionsCloudToggleTitle"),
                isFeatureEnabled: settings.externalWebDisplayEnabled,
                isControlDisabled: authStatus === "offline" || (authStatus === "authenticated" && !user?.leaderId),
                statusText: onlineStatusText,
                statusTone: onlineSessionState.phase === "error" ? "error" : onlineSessionState.phase === "active" ? "success" : "progress",
                onToggle: (nextFeatureEnabled) => {
                  if (nextFeatureEnabled) setOnlineSessionStarting();
                  else setOnlineSessionDisabled();
                  updateSettingWithAutoSave("externalWebDisplayEnabled", nextFeatureEnabled);
                },
              },
              {
                id: "iweb-session",
                title: t("SessionsIWebToggleTitle"),
                description: t("SessionsIWebToggleDescription"),
                icon: getAssetPath("assets/iweb-session.png"),
                qrUrl: localSessionUrl,
                qrLabel: t("SessionsIWebToggleTitle"),
                isFeatureEnabled: hasWebServerBackend && settings.iWebEnabled,
                isControlDisabled: !hasWebServerBackend,
                onToggle: (nextFeatureEnabled) => updateSettingWithAutoSave("iWebEnabled", nextFeatureEnabled),
              },
              {
                id: "ppd-session",
                title: t("SessionsPpdToggleTitle"),
                description: t("SessionsPpdToggleDescription"),
                icon: getAssetPath("assets/ppd-session.png"),
                isFeatureEnabled: hasHostDevicePpd && settings.ppdSessionEnabled,
                isControlDisabled: !hasHostDevicePpd,
                onToggle: (nextFeatureEnabled) => updateSettingWithAutoSave("ppdSessionEnabled", nextFeatureEnabled),
              },
            ]
          : undefined
      }
      closeLabel={t("Close")}
      onClose={onClose}
    />
  );
};

export default SessionsForm;
