import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { SyncedProfileDoc } from "../../common/settings-profiles-sync";
import { useLocalization, type StringKey } from "../localization/LocalizationContext";
import { diffProfileDocs, type ProfileDocDiffRow } from "../services/settingsProfileCloud/profileDocDiff";
import { CLIENT_VIEW_PROFILE_PARTICIPANT } from "../services/settingsProfiles";
import { PROFILE_SETTING_DESCRIPTORS, type ProfileSettingLabel } from "./settings/profiles/profileSettingDescriptors";
import "./SettingsProfileCompareDialog.css";

/**
 * Two versions of an account settings profile side by side (the database
 * synchronization's compare window). With `leftAction` / `rightAction` the user
 * picks one of them; without them the window only shows the difference.
 */
interface SettingsProfileCompareDialogProps {
  name: string;
  left?: SyncedProfileDoc;
  right?: SyncedProfileDoc;
  leftLabel: string;
  rightLabel: string;
  leftAction?: string;
  rightAction?: string;
  onPick?: (side: "left" | "right") => void;
  onClose: () => void;
}

const MAX_VALUE_TEXT = 80;

const SettingsProfileCompareDialog: React.FC<SettingsProfileCompareDialogProps> = ({
  name,
  left,
  right,
  leftLabel,
  rightLabel,
  leftAction,
  rightAction,
  onPick,
  onClose,
}) => {
  const { t } = useLocalization();
  const [showUnchanged, setShowUnchanged] = useState(false);
  const rows = useMemo(() => diffProfileDocs(left, right), [left, right]);
  const visible = showUnchanged ? rows : rows.filter((row) => row.changed);

  const label = (value: ProfileSettingLabel) => (typeof value === "string" ? t(value as StringKey) : value.map((key) => t(key)).join(": "));

  const rowLabel = (row: ProfileDocDiffRow): string => {
    if (row.kind === "name") return t("SyncSettingsProfileFieldName");
    if (row.kind === "color") return t("SyncSettingsProfileFieldColor");
    if (row.kind === "setting") {
      const descriptor = PROFILE_SETTING_DESCRIPTORS.find((item) => item.key === row.key);
      return descriptor ? label(descriptor.label) : row.key;
    }
    const participant = row.participant === CLIENT_VIEW_PROFILE_PARTICIPANT ? t("ProfileSettingClientViewDisplay") : row.participant;
    return row.field ? `${participant}: ${row.field}` : participant;
  };

  const valueText = (row: ProfileDocDiffRow, value: unknown, doc: SyncedProfileDoc | undefined): React.ReactNode => {
    if (!doc) return <span className="text-muted">—</span>;
    if (value === undefined) return <span className="text-muted">{t("ProfileSettingDefault")}</span>;
    if (row.kind === "color" && typeof value === "string") {
      return (
        <span className="sp-compare-color">
          <span className="sp-compare-swatch" {...{ style: { "--sp-compare-swatch": value } as React.CSSProperties }} aria-hidden="true" />
          {value}
        </span>
      );
    }
    if (typeof value === "boolean") return t(value ? "Yes" : "No");
    if (row.kind === "setting") {
      const descriptor = PROFILE_SETTING_DESCRIPTORS.find((item) => item.key === row.key);
      if (descriptor?.kind === "select") {
        const option = descriptor.options.find((item) => item.value === value);
        if (option) return option.text ?? (option.label ? label(option.label) : String(option.value));
      }
    }
    const text = typeof value === "string" ? value : JSON.stringify(value);
    if (text.length <= MAX_VALUE_TEXT) return text;
    return <span title={text}>{text.slice(0, MAX_VALUE_TEXT - 1)}…</span>;
  };

  return createPortal(
    <div className="modal-backdrop show sp-compare-backdrop">
      <div className="modal d-block">
        <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable" onClick={(e) => e.stopPropagation()}>
          <div className="modal-content">
            <div className="modal-header">
              <h5 className="modal-title">{t("SyncSettingsProfileCompareTitle").replace("{0}", name)}</h5>
              <button type="button" className="btn-close" aria-label={t("Close")} onClick={onClose}></button>
            </div>
            <div className="modal-body">
              <div className="form-check mb-2">
                <input
                  id="sp-compare-show-unchanged"
                  type="checkbox"
                  className="form-check-input"
                  checked={showUnchanged}
                  onChange={(e) => setShowUnchanged(e.target.checked)}
                />
                <label className="form-check-label" htmlFor="sp-compare-show-unchanged">
                  {t("SyncSettingsProfileShowUnchanged")}
                </label>
              </div>
              {visible.length === 0 ? (
                <p className="text-muted mb-0">{t("SyncSettingsProfileNoDifferences")}</p>
              ) : (
                <table className="table table-sm sp-compare-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("SyncSettingsProfileSetting")}</th>
                      <th scope="col">{leftLabel}</th>
                      <th scope="col">{rightLabel}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((row) => (
                      <tr key={`${row.kind}:${row.key}`} className={row.changed ? "sp-compare-changed" : undefined}>
                        <th scope="row">{rowLabel(row)}</th>
                        <td>{valueText(row, row.left, left)}</td>
                        <td>{valueText(row, row.right, right)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="modal-footer">
              {onPick && leftAction && (
                <button type="button" className="btn btn-outline-primary" onClick={() => onPick("left")}>
                  {leftAction}
                </button>
              )}
              {onPick && rightAction && (
                <button type="button" className="btn btn-outline-primary" onClick={() => onPick("right")}>
                  {rightAction}
                </button>
              )}
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                {t("Close")}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default SettingsProfileCompareDialog;
