/**
 * SettingsProfilesDialog — the shared settings profile manager: switch between the
 * profiles of the people sharing this device, create, rename, recolor and delete them.
 *
 * Host-independent like the other `src/shared/` dialogs: no Electron imports, data
 * from `services/settingsProfiles`, the look chosen by `variant` ("desktop" base look,
 * "cv" reskin) and `isDark`. The host supplies the delete confirmation. The client view
 * opens it from its More menu, the full view from its user button; `onManage` makes the
 * hint's "Settings → Profiles" a link to that page of the full view.
 */

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useLocalization } from "../localization/LocalizationContext";
import { useSettingsProfiles } from "../hooks/useSettingsProfiles";
import { createSettingsProfile, deleteSettingsProfile, switchSettingsProfile, updateSettingsProfile } from "../services/settingsProfiles";
import {
  DEFAULT_SETTINGS_PROFILE_ID,
  SETTINGS_PROFILE_COLORS,
  SETTINGS_PROFILE_NAME_MAX_LENGTH,
  nextSettingsProfileColor,
  settingsProfileInitial,
  validateSettingsProfileName,
  type SettingsProfile,
  type SettingsProfileSource,
} from "../services/settingsProfileModel";
import "./SettingsProfilesDialog.css";

/** The localized display name (the built-in default profile has no stored name). */
export function useSettingsProfileName(): (profile: SettingsProfile) => string {
  const { t } = useLocalization();
  return (profile) => profile.name || t("SettingsProfileDefaultName");
}

/** The colored circle with the profile's initial. */
export function SettingsProfileBadge({ profile, name, className }: { profile: SettingsProfile; name: string; className?: string }) {
  return (
    <span
      className={`settings-profile-badge${className ? ` ${className}` : ""}`}
      style={{ backgroundColor: profile.color } as CSSProperties}
      aria-hidden="true"
    >
      {settingsProfileInitial(name)}
    </span>
  );
}

interface EditorState {
  /** Undefined while creating a new profile. */
  id?: string;
  name: string;
  color: string;
  source: SettingsProfileSource;
}

export interface SettingsProfilesDialogProps {
  variant: "desktop" | "cv";
  isDark: boolean;
  onClose: () => void;
  /** Asks before deleting a profile; resolves true to delete it. */
  confirmDelete: (profile: SettingsProfile, name: string) => Promise<boolean>;
  /** Opens Settings → Profiles in the full view (every setting of every profile); without it the hint names the page as plain text. */
  onManage?: () => void;
}

export function SettingsProfilesDialog({ variant, isDark, onClose, confirmDelete, onManage }: SettingsProfilesDialogProps) {
  const { t } = useLocalization();
  const state = useSettingsProfiles();
  const displayName = useSettingsProfileName();
  const [editor, setEditor] = useState<EditorState | null>(null);
  /** The host's delete confirmation is open (it handles the keyboard meanwhile). */
  const [confirming, setConfirming] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const editorKey = editor ? (editor.id ?? "new") : null;
  useEffect(() => {
    if (editorKey) nameInputRef.current?.focus();
  }, [editorKey]);

  useEffect(() => {
    if (confirming) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (editor) setEditor(null);
      else onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [editor, onClose, confirming]);

  const nameError = editor ? validateSettingsProfileName(state, editor.name, editor.id) : null;
  // The default profile may have an empty name: it then shows its localized one.
  const allowEmptyName = editor?.id === DEFAULT_SETTINGS_PROFILE_ID;
  const canSubmit = editor !== null && (nameError === null || (nameError === "empty" && allowEmptyName));

  const startCreate = () => setEditor({ name: "", color: nextSettingsProfileColor(state), source: "current" });
  const startEdit = (profile: SettingsProfile) => setEditor({ id: profile.id, name: profile.name, color: profile.color, source: "current" });

  const submit = () => {
    if (!editor || !canSubmit) return;
    if (editor.id) updateSettingsProfile(editor.id, { name: editor.name, color: editor.color });
    else createSettingsProfile({ name: editor.name, color: editor.color, source: editor.source });
    setEditor(null);
  };

  const remove = async (profile: SettingsProfile) => {
    setConfirming(true);
    try {
      if (await confirmDelete(profile, displayName(profile))) deleteSettingsProfile(profile.id);
    } finally {
      setConfirming(false);
    }
  };

  const classes = [
    "settings-profiles-backdrop",
    variant === "cv" ? "settings-profiles--cv" : "settings-profiles--desktop",
    isDark ? "settings-profiles--dark" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={classes} onClick={onClose}>
      <div
        className="settings-profiles-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("SettingsProfiles")}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="settings-profiles-head">
          <h2 className="settings-profiles-title">
            {editor ? (editor.id ? t("SettingsProfileEdit") : t("SettingsProfileNew")) : t("SettingsProfiles")}
          </h2>
          <button type="button" className="settings-profiles-x" aria-label={t("Close")} title={t("Close")} onClick={onClose}>
            &times;
          </button>
        </div>

        {!editor && (
          <>
            <p className="settings-profiles-hint">
              {(() => {
                const [before, after = ""] = t("SettingsProfilesHint").split("{0}");
                const page = t("SettingsProfilesPageLink");
                return (
                  <>
                    {before}
                    {onManage ? (
                      <button type="button" className="settings-profiles-link" data-tutorial-id="settings-profile-manage" onClick={onManage}>
                        {page}
                      </button>
                    ) : (
                      page
                    )}
                    {after}
                  </>
                );
              })()}
            </p>
            <ul className="settings-profiles-list" data-tutorial-id="settings-profiles-list">
              {state.profiles.map((profile) => {
                const active = profile.id === state.activeId;
                const name = displayName(profile);
                return (
                  <li key={profile.id} className={`settings-profiles-row${active ? " is-active" : ""}`}>
                    <button
                      type="button"
                      className="settings-profiles-pick"
                      data-profile-id={profile.id}
                      aria-pressed={active}
                      title={active ? t("SettingsProfileActive") : t("SettingsProfileSwitch")}
                      onClick={() => switchSettingsProfile(profile.id)}
                    >
                      <SettingsProfileBadge profile={profile} name={name} />
                      <span className="settings-profiles-name">{name}</span>
                      {active && <span className="settings-profiles-check">✓</span>}
                    </button>
                    <button
                      type="button"
                      className="settings-profiles-icon"
                      data-tutorial-id="settings-profile-edit"
                      aria-label={t("SettingsProfileEdit")}
                      title={t("SettingsProfileEdit")}
                      onClick={() => startEdit(profile)}
                    >
                      ✎
                    </button>
                    {!active && state.profiles.length > 1 && (
                      <button
                        type="button"
                        className="settings-profiles-icon"
                        data-tutorial-id="settings-profile-delete"
                        aria-label={t("SettingsProfileDelete")}
                        title={t("SettingsProfileDelete")}
                        onClick={() => void remove(profile)}
                      >
                        &times;
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="settings-profiles-actions">
              <button type="button" className="settings-profiles-button" data-tutorial-id="settings-profile-new" onClick={startCreate}>
                + {t("SettingsProfileNew")}
              </button>
            </div>
          </>
        )}

        {editor && (
          <form
            className="settings-profiles-editor"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <label className="settings-profiles-label">
              {t("SettingsProfileName")}
              <input
                ref={nameInputRef}
                className="settings-profiles-input"
                value={editor.name}
                maxLength={SETTINGS_PROFILE_NAME_MAX_LENGTH}
                placeholder={allowEmptyName ? t("SettingsProfileDefaultName") : ""}
                onChange={(event) => setEditor({ ...editor, name: event.target.value })}
              />
            </label>
            {nameError === "taken" && <p className="settings-profiles-error">{t("SettingsProfileNameTaken")}</p>}

            <div className="settings-profiles-label">
              {t("SettingsProfileColor")}
              <div className="settings-profiles-colors" role="radiogroup" aria-label={t("SettingsProfileColor")}>
                {SETTINGS_PROFILE_COLORS.map((color, index) => (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={editor.color === color}
                    aria-label={`${t("SettingsProfileColor")} ${index + 1}`}
                    className={`settings-profiles-color${editor.color === color ? " is-selected" : ""}`}
                    style={{ backgroundColor: color }}
                    onClick={() => setEditor({ ...editor, color })}
                  />
                ))}
              </div>
            </div>

            {!editor.id && (
              <fieldset className="settings-profiles-source">
                <legend>{t("SettingsProfileStartFrom")}</legend>
                <label>
                  <input type="radio" checked={editor.source === "current"} onChange={() => setEditor({ ...editor, source: "current" })} />{" "}
                  {t("SettingsProfileCopyCurrent")}
                </label>
                <label>
                  <input type="radio" checked={editor.source === "defaults"} onChange={() => setEditor({ ...editor, source: "defaults" })} />{" "}
                  {t("SettingsProfileFactoryDefaults")}
                </label>
              </fieldset>
            )}

            <div className="settings-profiles-actions">
              <button type="button" className="settings-profiles-button" onClick={() => setEditor(null)}>
                {t("Cancel")}
              </button>
              <button type="submit" className="settings-profiles-button settings-profiles-button--primary" disabled={!canSubmit}>
                {editor.id ? t("Save") : t("SettingsProfileCreate")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
