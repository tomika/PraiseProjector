import { requestHostDevicePpdSettingsProfiles } from "../hostDevicePpd";
import { connectSettingsProfilesHost, type SettingsProfilesHostConnection } from "./clientSync";
import { ppdSettingsProfilesTransport } from "./transports";

/**
 * Profile synchronization with a followed PPD host, over the PPD control plane.
 * It works on every PPD transport (UDP, Nearby); the host's webserver is not
 * used, because Electron's proxy and the Android cloud transport do not reach
 * LAN addresses. Call `announce` with every received display's
 * `settingsProfilesRev` and `retry` when the session access arrives.
 */
export function connectPpdSettingsProfilesHost(hostName: string): SettingsProfilesHostConnection {
  return connectSettingsProfilesHost(ppdSettingsProfilesTransport(requestHostDevicePpdSettingsProfiles), hostName);
}
