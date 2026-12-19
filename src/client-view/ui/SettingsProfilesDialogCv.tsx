/**
 * Client view host of the shared settings profile manager (More menu → Profiles), in its
 * compact look (icons instead of the title, the hint and the "New profile" label).
 * Embedded in the full app (`onHome`), its gear button switches to the full view and
 * opens Settings → Profiles; the standalone client view has no full view.
 */

import { useCallback } from "react";
import { useClientViewState, useClientViewStore } from "../controller/ClientViewContext";
import { SettingsProfilesDialog } from "../../shared/SettingsProfilesDialog";
import { icon } from "./assets";
import type { SettingsProfile } from "../../services/settingsProfileModel";

export function SettingsProfilesDialogCv({ onHome }: { onHome?: () => void }) {
  const store = useClientViewStore();
  const state = useClientViewState();
  const close = useCallback(() => store.closeSettingsProfiles(), [store]);
  const confirmDelete = useCallback(
    (profile: SettingsProfile) =>
      store.confirmMessage(
        "SettingsProfileDelete",
        profile.remote
          ? "SettingsProfileDeleteFromHostConfirm"
          : profile.account
            ? "SettingsProfileDeleteFromAccountConfirm"
            : "SettingsProfileDeleteConfirm",
        { confirmKey: "Delete", danger: true }
      ),
    [store]
  );
  const confirmRemoveGuests = useCallback(
    (names: readonly string[]) =>
      store.confirmMessage("SettingsProfilesRemoveGuests", "SettingsProfilesRemoveGuestsConfirm", {
        confirmKey: "Delete",
        danger: true,
        values: [names.join("\n")],
      }),
    [store]
  );
  const manage = useCallback(() => {
    if (!onHome) return;
    store.closeSettingsProfiles();
    store.syncHostSelectionToFullView();
    onHome();
    window.dispatchEvent(new CustomEvent("pp-open-settings", { detail: { tab: "profiles" } }));
  }, [onHome, store]);
  return (
    <SettingsProfilesDialog
      variant="cv"
      isDark={state.isDark}
      onClose={close}
      confirmDelete={confirmDelete}
      confirmRemoveGuests={confirmRemoveGuests}
      onManage={onHome ? manage : undefined}
      titleIcon={icon("user.svg")}
      manageIcon={icon("gear.svg")}
    />
  );
}
