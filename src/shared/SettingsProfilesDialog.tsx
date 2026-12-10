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
import {
  createSettingsProfile,
  deleteSettingsProfile,
  readSettingsProfileContent,
  switchSettingsProfile,
  updateSettingsProfile,
} from "../services/settingsProfiles";
import {
  createProfileOnHost,
  deleteProfileOnHost,
  resetProfileToHost,
  setSettingsProfilesSyncEnabled,
} from "../services/settingsProfileSync/clientSync";
import { useSettingsProfilesSyncInfo } from "../services/settingsProfileSync/useSettingsProfilesSyncInfo";
import {
  DEFAULT_SETTINGS_PROFILE_ID,
  canEditRemoteProfile,
  hasRemoteProfileRight,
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

/** The small monitor marking a profile kept on a host (crossed: a copy of one no longer shared). */
export function SettingsProfileHostIcon({ className, crossed }: { className?: string; crossed?: boolean }) {
  return (
    <svg className={`settings-profile-host-icon${className ? ` ${className}` : ""}`} viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <rect x="1.5" y="2" width="13" height="9" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5.5 14h5M8 11v3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      {crossed && <path d="M2 15L14 1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />}
    </svg>
  );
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
  /** Create it on the followed host (needs the host's create right). */
  onHost: boolean;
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
  const [busy, setBusy] = useState(false);
  /** Creating on the host failed (not reachable or refused). */
  const [hostError, setHostError] = useState(false);
  const sync = useSettingsProfilesSyncInfo();
  const nameInputRef = useRef<HTMLInputElement>(null);

  const editorKey = editor ? (editor.id ?? "new") : null;
  useEffect(() => {
    setHostError(false);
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

  const canCreateOnHost = !!sync.host && sync.enabled && sync.host.rights.includes("create");
  const startCreate = () => setEditor({ name: "", color: nextSettingsProfileColor(state), source: "current", onHost: false });
  const startEdit = (profile: SettingsProfile) =>
    setEditor({ id: profile.id, name: profile.name, color: profile.color, source: "current", onHost: false });

  const submit = async () => {
    if (!editor || !canSubmit || busy) return;
    if (editor.id) updateSettingsProfile(editor.id, { name: editor.name, color: editor.color });
    else if (editor.onHost && canCreateOnHost) {
      const current = editor.source === "current" ? readSettingsProfileContent(state.activeId) : null;
      setBusy(true);
      try {
        const id = await createProfileOnHost({
          name: editor.name.trim(),
          color: editor.color,
          settings: current?.settings ?? {},
          extras: current?.extras ?? {},
        });
        if (!id) {
          setHostError(true);
          return;
        }
        switchSettingsProfile(id);
      } finally {
        setBusy(false);
      }
    } else createSettingsProfile({ name: editor.name, color: editor.color, source: editor.source });
    setEditor(null);
  };

  /** A mirror is deleted on its host (with the right), any other profile here. */
  const canDelete = (profile: SettingsProfile) =>
    profile.remote ? !!sync.host && sync.host.hostId === profile.remote.hostId && hasRemoteProfileRight(profile.remote, "delete") : true;
  const canRename = (profile: SettingsProfile) => !profile.remote || hasRemoteProfileRight(profile.remote, "rename");

  const remove = async (profile: SettingsProfile) => {
    setConfirming(true);
    try {
      if (!(await confirmDelete(profile, displayName(profile)))) return;
      if (profile.remote) await deleteProfileOnHost(profile.id);
      else deleteSettingsProfile(profile.id);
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
                const remote = profile.remote;
                // Changes kept only here: a read-only profile's local override (editable ones are sent to the host).
                const overridden = !!remote && !canEditRemoteProfile(remote) && sync.hasLocalChanges(profile.id);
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
                      {remote && (
                        <span
                          className="settings-profiles-marker"
                          data-tutorial-id="settings-profile-host-marker"
                          title={t(remote.share === "edit" ? "SettingsProfileFromHostEditable" : "SettingsProfileFromHostReadOnly").replace(
                            "{0}",
                            remote.hostName
                          )}
                        >
                          <SettingsProfileHostIcon />
                        </span>
                      )}
                      {overridden && (
                        <span className="settings-profiles-marker settings-profiles-marker--changed" title={t("SettingsProfileLocallyModified")}>
                          ●
                        </span>
                      )}
                      {profile.detachedFrom && (
                        <span
                          className="settings-profiles-marker settings-profiles-marker--detached"
                          data-tutorial-id="settings-profile-detached-marker"
                          title={t("SettingsProfileDetached").replace("{0}", profile.detachedFrom)}
                        >
                          <SettingsProfileHostIcon crossed />
                        </span>
                      )}
                      {active && <span className="settings-profiles-check">✓</span>}
                    </button>
                    {overridden && (
                      <button
                        type="button"
                        className="settings-profiles-icon"
                        data-tutorial-id="settings-profile-reset-to-host"
                        aria-label={t("SettingsProfileResetToHost")}
                        title={t("SettingsProfileResetToHost")}
                        onClick={() => resetProfileToHost(profile.id)}
                      >
                        ↺
                      </button>
                    )}
                    {canRename(profile) && (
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
                    )}
                    {!active && state.profiles.length > 1 && canDelete(profile) && (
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
            {(sync.host || !sync.enabled || state.profiles.some((profile) => profile.remote)) && (
              <label className="settings-profiles-sync" data-tutorial-id="settings-profiles-sync-toggle">
                <input type="checkbox" checked={sync.enabled} onChange={(event) => setSettingsProfilesSyncEnabled(event.target.checked)} />{" "}
                {sync.host ? t("SettingsProfilesSyncWithHostNamed").replace("{0}", sync.host.hostName) : t("SettingsProfilesSyncWithHost")}
              </label>
            )}
          </>
        )}

        {editor && (
          <form
            className="settings-profiles-editor"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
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

            {!editor.id && canCreateOnHost && sync.host && (
              <label className="settings-profiles-sync" data-tutorial-id="settings-profile-create-on-host">
                <input type="checkbox" checked={editor.onHost} onChange={(event) => setEditor({ ...editor, onHost: event.target.checked })} />{" "}
                {t("SettingsProfileCreateOnHost").replace("{0}", sync.host.hostName)}
              </label>
            )}
            {hostError && <p className="settings-profiles-error">{t("SettingsProfileHostRequestFailed")}</p>}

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
              <button type="submit" className="settings-profiles-button settings-profiles-button--primary" disabled={!canSubmit || busy}>
                {editor.id ? t("Save") : t("SettingsProfileCreate")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
