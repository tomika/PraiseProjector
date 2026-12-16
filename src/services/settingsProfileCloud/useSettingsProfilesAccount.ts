import { useEffect } from "react";
import { Database } from "../../../db-common/Database";
import { reconcileSettingsProfilesAccount, startSettingsProfilesAccountTracking } from "./accountProfiles";

/**
 * Keeps the listed settings profiles in step with the signed-in account: the
 * account of the open database (the guest database lists no account profiles).
 * Mounted once by the full app, which also hosts the embedded client view.
 * At startup waitForReady() resolves with the account the auth context opens,
 * never with a guest database opened meanwhile (Database.holdInitialOpen):
 * reconciling with one would park the account's profiles and recreate the
 * default profile when no device profile is left.
 */
export function useSettingsProfilesAccount(): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    let disposed = false;
    const stopTracking = startSettingsProfilesAccountTracking();
    const reconcile = () => {
      if (!disposed && Database.isReady()) reconcileSettingsProfilesAccount(Database.getCurrentUsername());
    };
    void Database.waitForReady().then(reconcile, () => undefined);
    window.addEventListener("pp-database-switched", reconcile);
    return () => {
      disposed = true;
      stopTracking();
      window.removeEventListener("pp-database-switched", reconcile);
    };
  }, []);
}
