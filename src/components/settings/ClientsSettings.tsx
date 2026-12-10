import React, { useCallback, useEffect, useRef, useState } from "react";
import type { WebServerConnectedClient } from "../../../common/webserver-interface";
import {
  PPD_DEFAULT_WATCH_TIMEOUT_SECONDS,
  PPD_MAX_WATCH_TIMEOUT_SECONDS,
  PPD_MIN_WATCH_TIMEOUT_SECONDS,
  normalizePpdWatchTimeoutSeconds,
} from "../../../common/ppd-control";
import { PROFILE_CLIENT_RIGHTS, type ProfileClientRight } from "../../../common/settings-profiles-sync";
import type { Settings } from "../../types";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";
import {
  buildManagedClients,
  getMatchingLeaderEntries,
  toggleClientProfileRight,
  type ManagedClient,
  type ManagedClientProtocol,
} from "../../services/clientManagement";
import { useSettingsProfiles } from "../../hooks/useSettingsProfiles";
import { SettingsProfileBadge } from "../../shared/SettingsProfilesDialog";
import { getHostedPpdClients, onHostedPpdClientsChanged } from "../../services/hostedPpdClients";
import { getWebServerInterface } from "../../services/webServerBridge";

const PROFILE_RIGHT_ICONS: Record<ProfileClientRight, string> = {
  edit: "fa-sliders",
  rename: "fa-pencil",
  create: "fa-plus",
  delete: "fa-trash",
};

const PROFILE_RIGHT_LABELS: Record<ProfileClientRight, StringKey> = {
  edit: "ProfileRightEdit",
  rename: "ProfileRightRename",
  create: "ProfileRightCreate",
  delete: "ProfileRightDelete",
};

const PROFILE_RIGHT_DESCRIPTIONS: Record<ProfileClientRight, StringKey> = {
  edit: "ProfileRightEditDescription",
  rename: "ProfileRightRenameDescription",
  create: "ProfileRightCreateDescription",
  delete: "ProfileRightDeleteDescription",
};

interface ClientsSettingsProps {
  settings: Settings;
  updateSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}

const ClientsSettings: React.FC<ClientsSettingsProps> = ({ settings, updateSetting }) => {
  const { t } = useLocalization();
  const profilesState = useSettingsProfiles();
  const [clients, setClients] = useState<ManagedClient[]>([]);
  const [pendingRevokedClients, setPendingRevokedClients] = useState<Set<string>>(new Set());
  const refreshSequence = useRef(0);

  const refreshClients = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    let webClients: WebServerConnectedClient[] = [];
    const webServer = getWebServerInterface();
    if (webServer) {
      try {
        const result = await webServer.query({ kind: "clients", projectingOnly: false });
        if (result.kind === "clients") webClients = result.clients;
      } catch (error) {
        console.error("Failed to get web clients:", error);
      }
    }
    if (sequence !== refreshSequence.current) return;

    const current = buildManagedClients(
      settings.leaderModeClients,
      webClients,
      getHostedPpdClients(),
      settings.allClientsCanUseLeaderMode,
      settings.profileClientRights
    );
    setClients((previous) => {
      const merged = new Map(current.map((client) => [client.key, client]));
      const previousByKey = new Map(previous.map((client) => [client.key, client]));
      // The webserver still uses the last saved settings until OK is pressed. Keep
      // a just-revoked offline row visible as Guest instead of making it vanish.
      for (const key of pendingRevokedClients) {
        if (!merged.has(key)) {
          const oldClient = previousByKey.get(key);
          const representedByActivePpdRow = oldClient?.ppdPeers.some((oldPeer) =>
            current.some((client) => client.ppdPeers.some((peer) => peer.deviceId === oldPeer.deviceId))
          );
          if (oldClient && !representedByActivePpdRow) {
            merged.set(key, { ...oldClient, isConnected: false, isLeaderModeClient: false });
          }
        }
      }
      return [...merged.values()];
    });
  }, [pendingRevokedClients, settings.allClientsCanUseLeaderMode, settings.leaderModeClients, settings.profileClientRights]);

  useEffect(() => {
    const initialRefresh = window.setTimeout(() => void refreshClients(), 0);
    const interval = window.setInterval(() => void refreshClients(), 5000);
    const unsubscribePpd = onHostedPpdClientsChanged(() => void refreshClients());
    return () => {
      window.clearTimeout(initialRefresh);
      window.clearInterval(interval);
      unsubscribePpd();
    };
  }, [refreshClients]);

  const toggleClientLeaderMode = (client: ManagedClient) => {
    if (settings.allClientsCanUseLeaderMode) return;
    const matchingEntries = getMatchingLeaderEntries(client, settings.leaderModeClients);
    if (matchingEntries.length > 0) {
      const revoked = new Set(matchingEntries);
      updateSetting(
        "leaderModeClients",
        settings.leaderModeClients.filter((entry) => !revoked.has(entry))
      );
      setPendingRevokedClients((previous) => new Set(previous).add(client.key));
      setClients((previous) => previous.map((row) => (row.key === client.key ? { ...row, isLeaderModeClient: false } : row)));
      return;
    }

    updateSetting("leaderModeClients", [...settings.leaderModeClients, client.id]);
    setPendingRevokedClients((previous) => {
      const next = new Set(previous);
      next.delete(client.key);
      return next;
    });
    setClients((previous) => previous.map((row) => (row.key === client.key ? { ...row, isLeaderModeClient: true } : row)));
  };

  const toggleClientProfileRightSetting = (client: ManagedClient, right: ProfileClientRight) => {
    const enabled = !client.profileRights.includes(right);
    updateSetting("profileClientRights", toggleClientProfileRight(client, settings.profileClientRights, right, enabled));
    setClients((previous) =>
      previous.map((row) =>
        row.key === client.key
          ? {
              ...row,
              profileRights: PROFILE_CLIENT_RIGHTS.filter((item) => (item === right ? enabled : row.profileRights.includes(item))),
            }
          : row
      )
    );
  };

  const toggleAllClientsProfileRight = (right: ProfileClientRight) => {
    const current = settings.allClientsProfileRights;
    const enabled = !current.includes(right);
    updateSetting(
      "allClientsProfileRights",
      PROFILE_CLIENT_RIGHTS.filter((item) => (item === right ? enabled : current.includes(item)))
    );
  };

  const renderActiveProfile = (client: ManagedClient) => {
    const profile = client.activeProfileId ? profilesState.profiles.find((item) => item.id === client.activeProfileId) : undefined;
    if (!profile) return null;
    const name = profile.name || t("SettingsProfileDefaultName");
    return (
      <span className="client-active-profile" title={t("ClientActiveProfile").replace("{0}", name)}>
        <SettingsProfileBadge profile={profile} name={name} />
      </span>
    );
  };

  const protocolLabel = (protocol: ManagedClientProtocol): string => {
    if (protocol === "web") return t("ClientProtocolWeb");
    if (protocol === "ppd-nearby") return t("ClientProtocolPpdNearby");
    return t("ClientProtocolPpdUdp");
  };

  return (
    <div className="container-fluid">
      <h5>{t("SettingsSessionHosting")}</h5>
      <div className="form-check">
        <input
          className="form-check-input"
          type="checkbox"
          id="enableExternalWebDisplay"
          checked={settings.externalWebDisplayEnabled}
          onChange={(e) => updateSetting("externalWebDisplayEnabled", e.target.checked)}
        />
        <label className="form-check-label" htmlFor="enableExternalWebDisplay">
          {t("SettingsExternalWebDisplay")}
        </label>
      </div>

      <div className="form-group mt-3">
        <label className="form-label" htmlFor="remoteHighlightActivityTimeoutSeconds">
          {t("SettingsRemoteHighlightActivityTimeout")}
        </label>
        <input
          className="form-control"
          type="number"
          id="remoteHighlightActivityTimeoutSeconds"
          min={1}
          max={86400}
          step={1}
          value={settings.remoteHighlightActivityTimeoutSeconds}
          onChange={(e) => {
            const value = Number.parseInt(e.target.value, 10);
            if (Number.isFinite(value)) {
              updateSetting("remoteHighlightActivityTimeoutSeconds", Math.max(1, Math.min(86400, value)));
            }
          }}
        />
        <small className="text-muted d-block mt-1">{t("SettingsRemoteHighlightActivityTimeoutHelp")}</small>
      </div>
      <hr />
      <h5>{t("ClientViewSessionSettings")}</h5>
      <div className="form-group mt-2">
        <label htmlFor="clientViewAutoScanSessions">{t("SettingsClientViewAutoScanSessions")}</label>
        <select
          id="clientViewAutoScanSessions"
          className="form-control"
          value={settings.clientViewAutoScanSessions}
          onChange={(event) => updateSetting("clientViewAutoScanSessions", event.target.value as Settings["clientViewAutoScanSessions"])}
        >
          <option value="off">{t("SettingsClientViewAutoScanSessionsOff")}</option>
          <option value="web">{t("SettingsClientViewAutoScanSessionsWeb")}</option>
          <option value="local">{t("SettingsClientViewAutoScanSessionsLocal")}</option>
          <option value="both">{t("SettingsClientViewAutoScanSessionsBoth")}</option>
        </select>
        <small className="form-text text-muted">{t("SettingsClientViewAutoScanSessionsDescription")}</small>
      </div>
      <div className="form-group mt-2">
        <label htmlFor="clientViewSessionsFoundPopup">{t("SettingsClientViewSessionsFoundPopup")}</label>
        <select
          id="clientViewSessionsFoundPopup"
          className="form-control"
          value={settings.clientViewSessionsFoundPopup}
          onChange={(event) => updateSetting("clientViewSessionsFoundPopup", event.target.value as Settings["clientViewSessionsFoundPopup"])}
        >
          <option value="off">{t("SettingsClientViewAutoScanSessionsOff")}</option>
          <option value="web">{t("SettingsClientViewAutoScanSessionsWeb")}</option>
          <option value="local">{t("SettingsClientViewAutoScanSessionsLocal")}</option>
          <option value="both">{t("SettingsClientViewAutoScanSessionsBoth")}</option>
        </select>
        <small className="form-text text-muted">{t("SettingsClientViewSessionsFoundPopupDescription")}</small>
      </div>
      <div className="form-group mt-2">
        <label htmlFor="ppdWatchTimeoutSeconds">{t("SettingsPpdWatchTimeout")}</label>
        <input
          id="ppdWatchTimeoutSeconds"
          className="form-control"
          type="number"
          min={PPD_MIN_WATCH_TIMEOUT_SECONDS}
          max={PPD_MAX_WATCH_TIMEOUT_SECONDS}
          step={1}
          value={settings.ppdWatchTimeoutSeconds}
          onChange={(event) => {
            const value = parseInt(event.target.value || String(PPD_DEFAULT_WATCH_TIMEOUT_SECONDS), 10);
            updateSetting("ppdWatchTimeoutSeconds", normalizePpdWatchTimeoutSeconds(value));
          }}
        />
        <small className="form-text text-muted">{t("SettingsPpdWatchTimeoutDescription")}</small>
      </div>

      <hr />
      <h5>{t("SettingsClientPermissions")}</h5>
      <div className="form-check">
        <input
          className="form-check-input"
          type="checkbox"
          id="allClientsAdmin"
          checked={settings.allClientsCanUseLeaderMode}
          onChange={(event) => updateSetting("allClientsCanUseLeaderMode", event.target.checked)}
        />
        <label className="form-check-label" htmlFor="allClientsAdmin">
          {t("AllClientsAreAdmins")}
        </label>
      </div>

      <div className="mt-3" data-tutorial-id="settings-clients-profile-rights-all">
        <div className="form-label mb-1">{t("ProfileRightsForAll")}</div>
        <div className="client-profile-rights">
          {PROFILE_CLIENT_RIGHTS.map((right) => {
            const on = settings.allClientsProfileRights.includes(right);
            return (
              <button
                key={right}
                type="button"
                className={`btn btn-sm ${on ? "btn-success" : "btn-outline-secondary"}`}
                aria-pressed={on}
                title={t(PROFILE_RIGHT_DESCRIPTIONS[right])}
                onClick={() => toggleAllClientsProfileRight(right)}
              >
                <i className={`fa ${PROFILE_RIGHT_ICONS[right]} me-1`} aria-hidden="true"></i>
                {t(PROFILE_RIGHT_LABELS[right])}
              </button>
            );
          })}
        </div>
        <small className="form-text text-muted d-block">{t("ProfileRightsDescription")}</small>
      </div>

      <div className={`client-access-list mt-3 ${settings.allClientsCanUseLeaderMode ? "disabled" : ""}`}>
        <div className="d-flex justify-content-between align-items-center mb-2">
          <label className="form-label mb-0">{t("AdminClients")}</label>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => void refreshClients()} title={t("Refresh")}>
            <i className="fa fa-refresh"></i>
          </button>
        </div>
        <p className="text-muted small">{t("ClientsDescription")}</p>

        <div className="admin-clients-list clients-settings-list border rounded mb-2">
          {clients.length === 0 ? (
            <div className="text-muted p-2 text-center small">{t("NoAdminClients")}</div>
          ) : (
            <table className="table table-sm table-hover mb-0">
              <thead>
                <tr>
                  <th className="small text-center client-state-col"></th>
                  <th className="small">{t("DeviceName")}</th>
                  <th className="small">{t("ClientProtocol")}</th>
                  <th className="small">{t("Identifier")}</th>
                  <th className="small text-center">{t("ClientProfilesColumn")}</th>
                  <th className="small text-center">{t("Status")}</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((client) => (
                  <tr key={client.key}>
                    <td className="small text-center align-middle" title={client.isConnected ? t("ClientConnected") : t("ClientDisconnected")}>
                      <i className={`fa fa-circle ${client.isConnected ? "text-success" : "text-secondary"}`} aria-hidden="true"></i>
                    </td>
                    <td className="small">{client.deviceName || "-"}</td>
                    <td className="small">
                      <span className="client-protocol-badges">
                        {client.protocols.length > 0 ? (
                          client.protocols.map((protocol) => (
                            <span key={protocol} className="badge bg-secondary">
                              {protocolLabel(protocol)}
                            </span>
                          ))
                        ) : (
                          <span className="text-muted">{t("ClientProtocolSaved")}</span>
                        )}
                      </span>
                    </td>
                    <td className="small">
                      <code>{client.identifier}</code>
                      {client.ppdPeers
                        .filter((peer) => peer.deviceId !== client.identifier)
                        .map((peer) => (
                          <div key={peer.deviceId} className="text-muted client-address">
                            {t("ClientPpdDeviceId")}: {peer.deviceId}
                          </div>
                        ))}
                      {client.address && client.address !== client.identifier && <div className="text-muted client-address">{client.address}</div>}
                    </td>
                    <td className="small text-center" data-tutorial-id="settings-clients-profile-rights">
                      <span className="client-profile-rights client-profile-rights--row">
                        {renderActiveProfile(client)}
                        {PROFILE_CLIENT_RIGHTS.map((right) => {
                          const own = client.profileRights.includes(right);
                          const everyone = settings.allClientsProfileRights.includes(right);
                          const label = t(PROFILE_RIGHT_LABELS[right]);
                          return (
                            <button
                              key={right}
                              type="button"
                              className={`btn btn-sm client-profile-right ${own || everyone ? "btn-success" : "btn-outline-secondary"}`}
                              aria-pressed={own || everyone}
                              aria-label={label}
                              title={everyone ? `${label} — ${t("ProfileRightGrantedToAll")}` : label}
                              disabled={everyone}
                              onClick={() => toggleClientProfileRightSetting(client, right)}
                            >
                              <i className={`fa ${PROFILE_RIGHT_ICONS[right]}`} aria-hidden="true"></i>
                            </button>
                          );
                        })}
                      </span>
                    </td>
                    <td className="small text-center">
                      <button
                        type="button"
                        className={`badge border-0 admin-client-badge ${client.isLeaderModeClient ? "bg-success" : "bg-secondary"}`}
                        disabled={settings.allClientsCanUseLeaderMode}
                        title={t("ClientToggleLeaderMode")}
                        onClick={() => toggleClientLeaderMode(client)}
                      >
                        {client.isLeaderModeClient ? t("Admin") : t("Guest")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

export default ClientsSettings;
