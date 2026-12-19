import React, { useRef, useState } from "react";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";
import { useMessageBox } from "../../contexts/MessageBoxContext";
import { HardwareDialog } from "./hardware/HardwareDialog";
import { SettingsProfileAccountIcon, SettingsProfileBadge, SettingsProfileHostIcon } from "../../shared/SettingsProfilesDialog";
import { FileSaveUnsupportedError, saveGeneratedFile } from "../../services/fileSave";
import { CLIENT_VIEW_PROFILE_PARTICIPANT, readSettingsProfilesAccount } from "../../services/settingsProfiles";
import { removableGuestProfiles } from "../../services/settingsProfileSync/clientSync";
import { SETTINGS_PROFILES_SHARE_SOURCES, type SettingsProfilesShareSource } from "../../../common/settings-profiles-sync";
import {
  DEFAULT_SETTINGS_PROFILE_ID,
  SETTINGS_PROFILE_COLORS,
  hasRemoteProfileRight,
  SETTINGS_PROFILE_NAME_MAX_LENGTH,
  nextSettingsProfileColor,
  parseSettingsProfilesFile,
  uniqueSettingsProfileName,
  validateSettingsProfileName,
  type SettingsProfile,
  type SettingsProfileKey,
  type SettingsProfileSource,
} from "../../services/settingsProfileModel";
import {
  PROFILE_SETTING_DESCRIPTORS,
  PROFILE_SETTING_GROUP_LABELS,
  type ProfileSettingDescriptor,
  type ProfileSettingGroup,
  type ProfileSettingLabel,
} from "./profiles/profileSettingDescriptors";
import type { SettingsProfilesDraftApi } from "./profiles/useSettingsProfilesDraft";
import "./HardwareControlSettings.css";
import "./ProfilesSettings.css";

interface ProfilesSettingsProps {
  draft: SettingsProfilesDraftApi;
  profiles: readonly SettingsProfile[];
  leaders: readonly { id: string; name: string }[];
  currentUser: string | null;
  showDisconnectedGuests: boolean;
  onShowDisconnectedGuestsChange: (show: boolean) => void;
  shareSource: SettingsProfilesShareSource;
  onShareSourceChange: (source: SettingsProfilesShareSource) => void;
}

const SHARE_SOURCE_LABELS: Record<SettingsProfilesShareSource, StringKey> = {
  device: "SettingsProfilesShareSourceDevice",
  account: "SettingsProfilesShareSourceAccount",
  both: "SettingsProfilesShareSourceBoth",
};

interface EditorState {
  /** Undefined while creating. */
  id?: string;
  name: string;
  color: string;
  source: SettingsProfileSource;
  bindUser: string;
  bindLeaderId: string;
  /** A host's profile this device may not rename: name and color are the host's. */
  nameLocked?: boolean;
  /** Store it in the signed-in account (synchronized with the account's other devices). */
  inAccount: boolean;
  /** Whether the profile may be stored in the account at all (not the default profile, not a mirror). */
  accountAllowed: boolean;
}

const GROUP_ORDER: readonly ProfileSettingGroup[] = ["ui", "editor", "songs", "printing", "control", "client-view", "projection"];

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function fileSafeName(name: string): string {
  return (
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "profile"
  );
}

const ProfilesSettings: React.FC<ProfilesSettingsProps> = ({
  draft,
  profiles,
  leaders,
  currentUser,
  showDisconnectedGuests,
  onShowDisconnectedGuestsChange,
  shareSource,
  onShareSourceChange,
}) => {
  const { t } = useLocalization();
  const { showMessage, showConfirmAsync } = useMessageBox();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [filter, setFilter] = useState("");
  const importRef = useRef<HTMLInputElement>(null);
  const { state } = draft;
  const removableGuestIds = new Set(
    removableGuestProfiles(state)
      .map((profile) => profile.id)
      .filter((id) => !draft.guestCopiesToRemove.has(id))
  );

  const label = (value: ProfileSettingLabel) => (typeof value === "string" ? t(value as StringKey) : value.map((key) => t(key)).join(": "));
  const displayName = (profile: SettingsProfile) => profile.name || t("SettingsProfileDefaultName");
  /** The signed-in cloud account whose profiles are listed ("" when none). */
  const account = readSettingsProfilesAccount();

  // ── profile list actions ──────────────────────────────────────────────────────

  const openCreate = () =>
    setEditor({
      name: "",
      color: nextSettingsProfileColor(state),
      source: "current",
      bindUser: "",
      bindLeaderId: "",
      inAccount: !!account,
      accountAllowed: true,
    });
  const openEdit = (profile: SettingsProfile) =>
    setEditor({
      id: profile.id,
      name: profile.name,
      color: profile.color,
      source: "current",
      bindUser: profile.bindUser ?? "",
      bindLeaderId: profile.bindLeaderId ?? "",
      nameLocked: !!profile.remote && !hasRemoteProfileRight(profile.remote, "rename"),
      inAccount: !!profile.account,
      accountAllowed: !profile.remote && profile.id !== DEFAULT_SETTINGS_PROFILE_ID,
    });

  const nameError = editor ? validateSettingsProfileName(state, editor.name, editor.id) : null;
  const allowEmptyName = editor?.id === DEFAULT_SETTINGS_PROFILE_ID;
  const canSubmit = editor !== null && (nameError === null || (nameError === "empty" && allowEmptyName));

  const submitEditor = () => {
    if (!editor || !canSubmit) return;
    let id = editor.id;
    if (!id) id = draft.create({ name: editor.name, color: editor.color, source: editor.source });
    draft.update(id, {
      ...(editor.nameLocked ? {} : { name: editor.name, color: editor.color }),
      bindUser: editor.bindUser,
      bindLeaderId: editor.bindLeaderId,
      ...(editor.accountAllowed && account ? { account: editor.inAccount ? account : null } : {}),
    });
    setEditor(null);
  };

  const remove = async (profile: SettingsProfile) => {
    const message = t(profile.account ? "SettingsProfileDeleteFromAccountConfirm" : "SettingsProfileDeleteConfirm");
    const confirmed = await showConfirmAsync(t("SettingsProfileDelete"), message, {
      confirmText: t("Delete"),
      confirmDanger: true,
    });
    if (confirmed) draft.remove(profile.id);
  };

  const removeGuests = async (ids: readonly string[]) => {
    const names = state.profiles.filter((profile) => ids.includes(profile.id)).map(displayName);
    const confirmed = await showConfirmAsync(
      t("SettingsProfilesRemoveGuests"),
      t("SettingsProfilesRemoveGuestsConfirm").replace("{0}", names.join("\n")),
      {
        confirmText: t("Delete"),
        confirmDanger: true,
      }
    );
    if (confirmed) draft.queueGuestCopyRemoval(ids);
  };

  const saveExport = async (ids: readonly string[], fileName: string) => {
    const file = draft.exportFile(ids, displayName);
    try {
      const result = await saveGeneratedFile(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }), fileName);
      if (result === "saved") showMessage(t("SettingsProfilesExport"), t("SettingsProfilesExportDone"));
    } catch (error) {
      showMessage(t("SettingsProfilesExport"), error instanceof FileSaveUnsupportedError ? t("FileSaveUnsupported") : String(error));
    }
  };

  const exportOne = (profile: SettingsProfile) => void saveExport([profile.id], `praiseprojector-profile-${fileSafeName(displayName(profile))}.json`);
  const exportAll = () =>
    void saveExport(
      state.profiles.filter((profile) => !draft.guestCopiesToRemove.has(profile.id)).map((profile) => profile.id),
      `praiseprojector-profiles-${new Date().toISOString().slice(0, 10)}.json`
    );

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    const parsed = parseSettingsProfilesFile(await file.text());
    if (!parsed.ok) {
      showMessage(t("SettingsProfilesImport"), t(parsed.error === "empty" ? "SettingsProfilesImportEmpty" : "SettingsProfilesImportInvalid"));
      return;
    }
    draft.importProfiles(parsed.profiles);
    showMessage(t("SettingsProfilesImport"), t("SettingsProfilesImportDone").replace("{0}", String(parsed.profiles.length)));
  };

  // ── table ─────────────────────────────────────────────────────────────────────

  const needle = filter.trim().toLocaleLowerCase();
  const rows = GROUP_ORDER.map((group) => ({
    group,
    descriptors: PROFILE_SETTING_DESCRIPTORS.filter(
      (descriptor) => descriptor.group === group && (!needle || label(descriptor.label).toLocaleLowerCase().includes(needle))
    ),
  })).filter((entry) => entry.descriptors.length > 0);
  const cvDisplayLabel = t("ProfileSettingClientViewDisplay");
  const showCvDisplayRow = !needle || cvDisplayLabel.toLocaleLowerCase().includes(needle);

  const renderEditor = (descriptor: ProfileSettingDescriptor, profileId: string, idSuffix: string) => {
    const value = draft.valueOf(profileId, descriptor.key);
    const set = (next: unknown) => draft.setValue(profileId, descriptor.key, next);
    const id = `profile-setting-${descriptor.key}-${idSuffix}`;
    const aria = label(descriptor.label);
    switch (descriptor.kind) {
      case "boolean":
        return (
          <input
            id={id}
            type="checkbox"
            className="form-check-input"
            aria-label={aria}
            checked={value === true}
            onChange={(e) => set(e.target.checked)}
          />
        );
      case "select": {
        const index = descriptor.options.findIndex((option) => option.value === value);
        return (
          <select
            id={id}
            className="form-select form-select-sm"
            aria-label={aria}
            value={index < 0 ? "" : String(index)}
            onChange={(e) => set(descriptor.options[Number(e.target.value)]?.value)}
          >
            {index < 0 && <option value="">—</option>}
            {descriptor.options.map((option, optionIndex) => (
              <option key={String(option.value)} value={String(optionIndex)}>
                {option.text ?? (option.label ? label(option.label) : String(option.value))}
              </option>
            ))}
          </select>
        );
      }
      case "number":
        return (
          <input
            id={id}
            type="number"
            className="form-control form-control-sm"
            aria-label={aria}
            min={descriptor.min}
            max={descriptor.max}
            step={descriptor.step ?? 1}
            value={typeof value === "number" ? value : ""}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              if (e.target.value !== "" && Number.isFinite(parsed)) set(Math.min(descriptor.max, Math.max(descriptor.min, parsed)));
            }}
          />
        );
      case "color":
        return (
          <input
            id={id}
            type="color"
            className="form-control form-control-sm form-control-color"
            aria-label={aria}
            value={typeof value === "string" ? value : "#000000"}
            onChange={(e) => set(e.target.value)}
          />
        );
      case "text":
        return (
          <input
            id={id}
            type="text"
            className="form-control form-control-sm"
            aria-label={aria}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => set(e.target.value)}
          />
        );
      case "complex": {
        const custom = !sameValue(value, draft.defaultOf(descriptor.key));
        return (
          <span className="profiles-complex">
            <span className="text-muted small">{t(custom ? "ProfileSettingCustom" : "ProfileSettingDefault")}</span>
            {profileId !== draft.editingId && (
              <button
                type="button"
                className="btn btn-link btn-sm p-0"
                title={t("ProfileSettingEditInTabs")}
                aria-label={t("ProfileSettingEditInTabs")}
                onClick={() => draft.setEditing(profileId)}
              >
                <i className="fa fa-sliders" aria-hidden="true"></i>
              </button>
            )}
          </span>
        );
      }
    }
  };

  const renderCell = (descriptor: ProfileSettingDescriptor, profile: SettingsProfile) => {
    const atDefault = sameValue(draft.valueOf(profile.id, descriptor.key), draft.defaultOf(descriptor.key));
    return (
      <td key={profile.id} className={profile.id === draft.editingId ? "profiles-col-editing" : undefined}>
        <div className="profiles-cell">
          {renderEditor(descriptor, profile.id, profile.id)}
          {!atDefault && (
            <button
              type="button"
              className="btn btn-link btn-sm p-0 profiles-reset"
              title={t("ProfileSettingReset")}
              aria-label={t("ProfileSettingReset")}
              onClick={() => draft.setValue(profile.id, descriptor.key, draft.defaultOf(descriptor.key))}
            >
              <i className="fa fa-undo" aria-hidden="true"></i>
            </button>
          )}
        </div>
      </td>
    );
  };

  const renderRow = (descriptor: ProfileSettingDescriptor) => {
    const scope = draft.scopeOf(descriptor.key);
    return (
      <tr key={descriptor.key} data-profile-setting={descriptor.key}>
        <th scope="row" className="profiles-setting-label">
          <span>{label(descriptor.label)}</span>
          {scope === "profile" && profiles.length > 1 && (
            <button
              type="button"
              className="btn btn-link btn-sm p-0 ms-1"
              title={t("ProfileSettingCopyToAll")}
              aria-label={t("ProfileSettingCopyToAll")}
              onClick={() => draft.copyValueToProfiles(draft.editingId, descriptor.key, profiles)}
            >
              <i className="fa fa-clone" aria-hidden="true"></i>
            </button>
          )}
        </th>
        <td>
          <select
            className="form-select form-select-sm profiles-scope"
            aria-label={t("ProfileSettingScope")}
            title={t("ProfileSettingScope")}
            value={scope}
            onChange={(e) => draft.setScope(descriptor.key as SettingsProfileKey, e.target.value === "device" ? "device" : "profile")}
          >
            <option value="profile">{t("ProfileSettingScopeProfile")}</option>
            <option value="device">{t("ProfileSettingScopeDevice")}</option>
          </select>
        </td>
        {scope === "device" ? (
          <td colSpan={profiles.length} className="profiles-shared-cell">
            <div className="profiles-cell">{renderEditor(descriptor, draft.editingId, "device")}</div>
          </td>
        ) : (
          profiles.map((profile) => renderCell(descriptor, profile))
        )}
      </tr>
    );
  };

  const renderCvDisplayRow = () => (
    <tr data-profile-setting="client-view-display">
      <th scope="row" className="profiles-setting-label">
        <span>{cvDisplayLabel}</span>
        {profiles.length > 1 && (
          <button
            type="button"
            className="btn btn-link btn-sm p-0 ms-1"
            title={t("ProfileSettingCopyToAllFromActive")}
            aria-label={t("ProfileSettingCopyToAllFromActive")}
            onClick={() => {
              const value = draft.extrasOf(draft.activeId, CLIENT_VIEW_PROFILE_PARTICIPANT);
              for (const profile of profiles) if (profile.id !== draft.activeId) draft.setExtras(profile.id, CLIENT_VIEW_PROFILE_PARTICIPANT, value);
            }}
          >
            <i className="fa fa-clone" aria-hidden="true"></i>
          </button>
        )}
      </th>
      <td className="text-muted small">{t("ProfileSettingScopeProfile")}</td>
      {profiles.map((profile) => {
        const custom = draft.extrasOf(profile.id, CLIENT_VIEW_PROFILE_PARTICIPANT) !== undefined;
        return (
          <td key={profile.id}>
            <div className="profiles-cell">
              <span className="text-muted small">{t(custom ? "ProfileSettingCustom" : "ProfileSettingDefault")}</span>
              {custom && profile.id !== draft.activeId && (
                <button
                  type="button"
                  className="btn btn-link btn-sm p-0 profiles-reset"
                  title={t("ProfileSettingReset")}
                  aria-label={t("ProfileSettingReset")}
                  onClick={() => draft.setExtras(profile.id, CLIENT_VIEW_PROFILE_PARTICIPANT, undefined)}
                >
                  <i className="fa fa-undo" aria-hidden="true"></i>
                </button>
              )}
            </div>
          </td>
        );
      })}
    </tr>
  );

  return (
    <div className="container-fluid profiles-settings">
      <p className="text-muted small">{t("SettingsProfilesPageHint")}</p>

      <div className="d-flex flex-wrap gap-2 mb-2">
        <button type="button" className="btn btn-sm btn-primary" data-tutorial-id="settings-profiles-new" onClick={openCreate}>
          <i className="fa fa-plus me-1" aria-hidden="true"></i>
          {t("SettingsProfileNew")}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-outline-secondary"
          data-tutorial-id="settings-profiles-import"
          onClick={() => importRef.current?.click()}
        >
          <i className="fa fa-upload me-1" aria-hidden="true"></i>
          {t("SettingsProfilesImport")}
        </button>
        <button type="button" className="btn btn-sm btn-outline-secondary" data-tutorial-id="settings-profiles-export-all" onClick={exportAll}>
          <i className="fa fa-download me-1" aria-hidden="true"></i>
          {t("SettingsProfilesExportAll")}
        </button>
        <input
          ref={importRef}
          type="file"
          accept=".json,application/json"
          className="d-none"
          onChange={(e) => {
            void importFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      <ul className="profiles-list" data-tutorial-id="settings-profiles-list">
        {profiles.map((profile) => {
          const active = profile.id === draft.activeId;
          const removableGuest = removableGuestIds.has(profile.id);
          const pending = profile.id === draft.pendingActiveId;
          const editing = profile.id === draft.editingId;
          const leaderName = profile.bindLeaderId ? leaders.find((leader) => leader.id === profile.bindLeaderId)?.name : undefined;
          return (
            <li key={profile.id} className={`profiles-row${editing ? " is-editing" : ""}`}>
              <SettingsProfileBadge profile={profile} name={displayName(profile)} />
              <span className="profiles-row-name">{displayName(profile)}</span>
              {profile.account && (
                <span
                  className="profiles-row-marker"
                  data-profile-marker="account"
                  title={t("SettingsProfileInAccount").replace("{0}", profile.account)}
                >
                  <SettingsProfileAccountIcon />
                </span>
              )}
              {profile.remote && (
                <span
                  className="profiles-row-marker"
                  title={t(profile.remote.share === "edit" ? "SettingsProfileFromHostEditable" : "SettingsProfileFromHostReadOnly").replace(
                    "{0}",
                    profile.remote.hostName
                  )}
                >
                  <SettingsProfileHostIcon />
                </span>
              )}
              {profile.detachedFrom && (
                <span className="profiles-row-marker" title={t("SettingsProfileDetached").replace("{0}", profile.detachedFrom)}>
                  <SettingsProfileHostIcon crossed />
                </span>
              )}
              {profile.detachedFromAccount && (
                <span className="profiles-row-marker" title={t("SettingsProfileDetachedFromAccount").replace("{0}", profile.detachedFromAccount)}>
                  <SettingsProfileAccountIcon crossed />
                </span>
              )}
              {active && <span className="badge bg-success">{t("SettingsProfileActive")}</span>}
              {pending && !active && <span className="badge bg-warning text-dark">{t("SettingsProfileActivatesOnOk")}</span>}
              {editing && <span className="badge bg-info text-dark">{t("SettingsProfileEditing")}</span>}
              {profile.bindUser && (
                <span className="badge bg-secondary" title={t("SettingsProfileBindUser")}>
                  <i className="fa fa-user me-1" aria-hidden="true"></i>
                  {profile.bindUser}
                </span>
              )}
              {profile.bindLeaderId && (
                <span className="badge bg-secondary" title={t("SettingsProfileBindLeader")}>
                  <i className="fa fa-users me-1" aria-hidden="true"></i>
                  {leaderName ?? profile.bindLeaderId}
                </span>
              )}
              <span className="profiles-row-actions">
                {!profile.remote && (
                  <select
                    className={`form-select form-select-sm profiles-share${profile.share ? " is-shared" : ""}`}
                    data-tutorial-id="settings-profile-share"
                    aria-label={t("SettingsProfileShare")}
                    title={t("SettingsProfileShare")}
                    value={profile.share ?? ""}
                    onChange={(e) =>
                      draft.update(profile.id, { share: e.target.value === "read" || e.target.value === "edit" ? e.target.value : null })
                    }
                  >
                    <option value="">{t("SettingsProfileShareOff")}</option>
                    <option value="read">{t("SettingsProfileShareRead")}</option>
                    <option value="edit">{t("SettingsProfileShareEdit")}</option>
                  </select>
                )}
                {!pending && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-success"
                    title={t("SettingsProfileSwitch")}
                    aria-label={t("SettingsProfileSwitch")}
                    onClick={() => draft.setPendingActive(profile.id)}
                  >
                    <i className="fa fa-check" aria-hidden="true"></i>
                  </button>
                )}
                {!editing && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    title={t("SettingsProfileEditSettings")}
                    aria-label={t("SettingsProfileEditSettings")}
                    onClick={() => draft.setEditing(profile.id)}
                  >
                    <i className="fa fa-sliders" aria-hidden="true"></i>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  title={t("SettingsProfileEdit")}
                  aria-label={t("SettingsProfileEdit")}
                  onClick={() => openEdit(profile)}
                >
                  <i className="fa fa-pencil" aria-hidden="true"></i>
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  title={t("SettingsProfileDuplicate")}
                  aria-label={t("SettingsProfileDuplicate")}
                  onClick={() => draft.duplicate(profile.id, uniqueSettingsProfileName(state, displayName(profile)))}
                >
                  <i className="fa fa-clone" aria-hidden="true"></i>
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  title={t("SettingsProfileExport")}
                  aria-label={t("SettingsProfileExport")}
                  onClick={() => exportOne(profile)}
                >
                  <i className="fa fa-download" aria-hidden="true"></i>
                </button>
                {!active && (!profile.remote || removableGuest) && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-danger"
                    title={t(removableGuest ? "SettingsProfileRemoveGuest" : "SettingsProfileDelete")}
                    aria-label={t(removableGuest ? "SettingsProfileRemoveGuest" : "SettingsProfileDelete")}
                    onClick={() => void (removableGuest ? removeGuests([profile.id]) : remove(profile))}
                  >
                    <i className="fa fa-trash" aria-hidden="true"></i>
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>

      <div className="form-check my-3">
        <input
          className="form-check-input"
          type="checkbox"
          id="settingsProfilesAskAtStartup"
          checked={state.askAtStartup}
          onChange={(e) => draft.setAskAtStartup(e.target.checked)}
        />
        <label className="form-check-label" htmlFor="settingsProfilesAskAtStartup">
          {t("SettingsProfilesAskAtStartup")}
        </label>
        <small className="form-text text-muted d-block">{t("SettingsProfilesAskAtStartupDescription")}</small>
      </div>

      <div className="mb-3" data-tutorial-id="settings-profiles-show-disconnected-guests">
        <div className="form-check">
          <input
            className="form-check-input"
            type="checkbox"
            id="settingsProfilesShowDisconnectedGuests"
            checked={showDisconnectedGuests}
            onChange={(e) => onShowDisconnectedGuestsChange(e.target.checked)}
          />
          <label className="form-check-label" htmlFor="settingsProfilesShowDisconnectedGuests">
            {t("SettingsProfilesShowDisconnectedGuests")}
          </label>
        </div>
        {removableGuestIds.size > 0 && (
          <button
            type="button"
            className="btn btn-outline-danger btn-sm mt-2"
            data-tutorial-id="settings-profiles-remove-guests"
            onClick={() => void removeGuests([...removableGuestIds])}
          >
            {t("SettingsProfilesRemoveGuests")} ({removableGuestIds.size})
          </button>
        )}
        {draft.guestCopiesToRemove.size > 0 && (
          <small className="form-text text-muted d-block" role="status">
            {t("SettingsProfilesRemoveGuestsOnSave")}
          </small>
        )}
      </div>

      <div className="mb-3" data-tutorial-id="settings-profiles-share-source">
        <label className="form-label mb-1" htmlFor="settingsProfilesShareSource">
          {t("SettingsProfilesShareSource")}
        </label>
        <select
          id="settingsProfilesShareSource"
          className="form-select form-select-sm profiles-share-source"
          value={shareSource}
          onChange={(e) => {
            const value = SETTINGS_PROFILES_SHARE_SOURCES.find((source) => source === e.target.value);
            if (value) onShareSourceChange(value);
          }}
        >
          {SETTINGS_PROFILES_SHARE_SOURCES.map((source) => (
            <option key={source} value={source}>
              {t(SHARE_SOURCE_LABELS[source])}
            </option>
          ))}
        </select>
        <small className="form-text text-muted d-block">{t("SettingsProfilesShareSourceDescription")}</small>
      </div>

      <h6 className="mt-3">{t("SettingsProfilesTableTitle")}</h6>
      <p className="text-muted small">{t("SettingsProfilesTableHint")}</p>
      <input
        type="search"
        className="form-control form-control-sm mb-2 profiles-filter"
        placeholder={t("SettingsProfilesFilter")}
        aria-label={t("SettingsProfilesFilter")}
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <div className="profiles-table-wrap">
        <table className="table table-sm profiles-table" data-tutorial-id="settings-profiles-table">
          <thead>
            <tr>
              <th scope="col">{t("ProfileSettingColumnSetting")}</th>
              <th scope="col">{t("ProfileSettingScope")}</th>
              {profiles.map((profile) => (
                <th scope="col" key={profile.id} className={profile.id === draft.editingId ? "profiles-col-editing" : undefined}>
                  <span className="profiles-col-head">
                    <SettingsProfileBadge profile={profile} name={displayName(profile)} />
                    <span>{displayName(profile)}</span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ group, descriptors }) => (
              <React.Fragment key={group}>
                <tr className="profiles-group-row">
                  <th colSpan={2 + profiles.length} scope="rowgroup">
                    {t(PROFILE_SETTING_GROUP_LABELS[group])}
                  </th>
                </tr>
                {descriptors.map(renderRow)}
                {group === "client-view" && showCvDisplayRow && renderCvDisplayRow()}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {editor && (
        <HardwareDialog
          title={editor.id ? t("SettingsProfileEdit") : t("SettingsProfileNew")}
          closeLabel={t("Close")}
          className="profiles-editor-dialog"
          onClose={() => setEditor(null)}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setEditor(null)}>
                {t("Cancel")}
              </button>
              <button type="button" className="btn btn-primary" disabled={!canSubmit} onClick={submitEditor}>
                {editor.id ? t("OK") : t("SettingsProfileCreate")}
              </button>
            </>
          }
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitEditor();
            }}
          >
            <div className="mb-2">
              <label className="form-label" htmlFor="settingsProfileName">
                {t("SettingsProfileName")}
              </label>
              <input
                id="settingsProfileName"
                className="form-control"
                autoFocus
                disabled={editor.nameLocked}
                maxLength={SETTINGS_PROFILE_NAME_MAX_LENGTH}
                placeholder={allowEmptyName ? t("SettingsProfileDefaultName") : ""}
                value={editor.name}
                onChange={(e) => setEditor({ ...editor, name: e.target.value })}
              />
              {nameError === "taken" && <div className="text-danger small">{t("SettingsProfileNameTaken")}</div>}
            </div>
            <div className="mb-2">
              <div className="form-label">{t("SettingsProfileColor")}</div>
              <div className="profiles-colors" role="radiogroup" aria-label={t("SettingsProfileColor")}>
                {SETTINGS_PROFILE_COLORS.map((color, index) => (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={editor.color === color}
                    aria-label={`${t("SettingsProfileColor")} ${index + 1}`}
                    className={`profiles-color${editor.color === color ? " is-selected" : ""}`}
                    disabled={editor.nameLocked}
                    style={{ backgroundColor: color }}
                    onClick={() => setEditor({ ...editor, color })}
                  />
                ))}
              </div>
            </div>
            {editor.accountAllowed && (
              <div className="form-check mb-2" data-tutorial-id="settings-profile-in-account">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="settingsProfileInAccount"
                  disabled={!account}
                  checked={!!account && editor.inAccount}
                  onChange={(e) => setEditor({ ...editor, inAccount: e.target.checked })}
                />
                <label className="form-check-label" htmlFor="settingsProfileInAccount">
                  {account ? t("SettingsProfileStoreInAccount").replace("{0}", account) : t("SettingsProfileStoreInAccountSignedOut")}
                </label>
                <small className="form-text text-muted d-block">{t("SettingsProfileStoreInAccountDescription")}</small>
              </div>
            )}
            {!editor.id && (
              <fieldset className="mb-2">
                <legend className="form-label fs-6">{t("SettingsProfileStartFrom")}</legend>
                <div className="form-check">
                  <input
                    className="form-check-input"
                    type="radio"
                    id="settingsProfileSourceCurrent"
                    checked={editor.source === "current"}
                    onChange={() => setEditor({ ...editor, source: "current" })}
                  />
                  <label className="form-check-label" htmlFor="settingsProfileSourceCurrent">
                    {t("SettingsProfileCopyEdited")}
                  </label>
                </div>
                <div className="form-check">
                  <input
                    className="form-check-input"
                    type="radio"
                    id="settingsProfileSourceDefaults"
                    checked={editor.source === "defaults"}
                    onChange={() => setEditor({ ...editor, source: "defaults" })}
                  />
                  <label className="form-check-label" htmlFor="settingsProfileSourceDefaults">
                    {t("SettingsProfileFactoryDefaults")}
                  </label>
                </div>
              </fieldset>
            )}
            <div className="mb-2">
              <label className="form-label" htmlFor="settingsProfileBindUser">
                {t("SettingsProfileBindUser")}
              </label>
              <div className="input-group">
                <input
                  id="settingsProfileBindUser"
                  className="form-control"
                  value={editor.bindUser}
                  onChange={(e) => setEditor({ ...editor, bindUser: e.target.value })}
                />
                {currentUser && (
                  <button type="button" className="btn btn-outline-secondary" onClick={() => setEditor({ ...editor, bindUser: currentUser })}>
                    {t("SettingsProfileBindCurrentUser")}
                  </button>
                )}
              </div>
              <small className="form-text text-muted">{t("SettingsProfileBindUserDescription")}</small>
            </div>
            <div className="mb-2">
              <label className="form-label" htmlFor="settingsProfileBindLeader">
                {t("SettingsProfileBindLeader")}
              </label>
              <select
                id="settingsProfileBindLeader"
                className="form-select"
                value={editor.bindLeaderId}
                onChange={(e) => setEditor({ ...editor, bindLeaderId: e.target.value })}
              >
                <option value="">{t("SettingsProfileBindNone")}</option>
                {editor.bindLeaderId && !leaders.some((leader) => leader.id === editor.bindLeaderId) && (
                  <option value={editor.bindLeaderId}>{editor.bindLeaderId}</option>
                )}
                {leaders.map((leader) => (
                  <option key={leader.id} value={leader.id}>
                    {leader.name}
                  </option>
                ))}
              </select>
              <small className="form-text text-muted">{t("SettingsProfileBindLeaderDescription")}</small>
            </div>
          </form>
        </HardwareDialog>
      )}
    </div>
  );
};

export default ProfilesSettings;
