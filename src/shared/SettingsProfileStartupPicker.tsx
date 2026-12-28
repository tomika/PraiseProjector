/**
 * SettingsProfileStartupPicker — "Who is using the device?" at app start, when the
 * device asks for it (Settings → Profiles) and has more than one settings profile.
 * Asked once per app session; a reload does not ask again. Shared by the full app
 * root and the standalone client view; no Electron imports.
 */

import { useEffect, useState } from "react";
import { useLocalization } from "../localization/LocalizationContext";
import { useSettingsProfiles, useVisibleSettingsProfiles } from "../hooks/useSettingsProfiles";
import { markSettingsProfileStartupAsked, shouldAskSettingsProfileAtStartup, switchSettingsProfile } from "../services/settingsProfiles";
import { readThemeSetting } from "../services/settingsStore";
import { SettingsProfileBadge, useSettingsProfileName } from "./SettingsProfilesDialog";
import "./SettingsProfilesDialog.css";
import { useBackLayer } from "../utils/useBackLayer";

function prefersDark(): boolean {
  const theme = readThemeSetting();
  if (theme !== "auto") return theme === "dark";
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;
}

export function SettingsProfileStartupPicker() {
  const { t } = useLocalization();
  const state = useSettingsProfiles();
  const profiles = useVisibleSettingsProfiles(state);
  const displayName = useSettingsProfileName();
  const [open, setOpen] = useState(() => shouldAskSettingsProfileAtStartup(profiles.length));

  const choose = (id: string) => {
    markSettingsProfileStartupAsked();
    setOpen(false);
    switchSettingsProfile(id);
  };

  useBackLayer(() => choose(state.activeId), { open: open && profiles.length >= 2 });
  useEffect(() => {
    if (!open || profiles.length < 2) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      choose(state.activeId);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  if (!open || profiles.length < 2) return null;
  return (
    <div
      className={`settings-profiles-backdrop settings-profiles-startup${prefersDark() ? " settings-profiles--dark" : ""}`}
      data-tutorial-id="settings-profile-startup"
    >
      <div className="settings-profiles-dialog" role="dialog" aria-modal="true" aria-label={t("SettingsProfilesStartupTitle")}>
        <h2 className="settings-profiles-title">{t("SettingsProfilesStartupTitle")}</h2>
        <div className="settings-profiles-tiles">
          {profiles.map((profile) => {
            const name = displayName(profile);
            return (
              <button
                key={profile.id}
                type="button"
                className={`settings-profiles-tile${profile.id === state.activeId ? " is-active" : ""}`}
                autoFocus={profile.id === state.activeId}
                aria-pressed={profile.id === state.activeId}
                title={name}
                onClick={() => choose(profile.id)}
              >
                <SettingsProfileBadge profile={profile} name={name} className="settings-profiles-tile-badge" />
                {profile.id === state.activeId && (
                  <span className="settings-profiles-tile-check" aria-hidden="true">
                    ✓
                  </span>
                )}
                <span className="settings-profiles-tile-name">{name}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
