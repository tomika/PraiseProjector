import type { WebServerApiRequest } from "../../../common/webserver-interface";
import { parseSettingsProfileUpdateRequest, type ProfileSyncRequester } from "../../../common/settings-profiles-sync";
import { querySettingsProfiles, updateSettingsProfile } from "./hostPublisher";

/** Paths of the profile endpoints both webservers forward to the renderer. */
export const SETTINGS_PROFILES_QUERY_PATH = "/settings_profiles_query";
export const SETTINGS_PROFILE_UPDATE_PATH = "/settings_profile_update";

type ApiResult = { status: number; data: unknown; headers?: Record<string, string> };

const json = (status: number, data: unknown): ApiResult => ({ status, data, headers: { "Content-Type": "application/json" } });

/**
 * The requester as the webserver identified it. The native server sets
 * `request.client` itself (never from client headers), so it cannot be forged;
 * without it the request is refused.
 */
function requesterOf(request: WebServerApiRequest): ProfileSyncRequester | null {
  const client = request.client;
  if (!client) return null;
  if (client.local) return { kind: "local" };
  if (!client.id) return null;
  return { kind: "web", id: client.id, ip: client.ip, mac: client.mac, deviceName: client.deviceName };
}

/** Serves the settings profile endpoints; null for any other request. */
export function handleSettingsProfilesApiRequest(request: WebServerApiRequest): ApiResult | null {
  const isQuery = request.method === "GET" && request.path === SETTINGS_PROFILES_QUERY_PATH;
  const isUpdate = request.method === "POST" && request.path === SETTINGS_PROFILE_UPDATE_PATH;
  if (!isQuery && !isUpdate) return null;
  const requester = requesterOf(request);
  if (!requester) return json(403, { error: "Unidentified client" });

  if (isQuery) {
    const since = Number(request.query.since ?? 0);
    return json(200, querySettingsProfiles(requester, Number.isInteger(since) && since >= 0 ? since : 0));
  }
  const update = parseSettingsProfileUpdateRequest(request.body);
  if (!update) return json(400, { status: "invalid" });
  // The outcome travels in the body (`status`), so the client reads refusals like answers.
  return json(200, updateSettingsProfile(requester, update));
}
