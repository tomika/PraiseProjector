import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { SyncedProfileDoc } from "../../common/settings-profiles-sync";
import { useLocalization, type StringKey } from "../localization/LocalizationContext";
import { diffProfileDocs, diffProfileValue, isExpandableProfileValue, type ProfileDocDiffRow } from "../services/settingsProfileCloud/profileDocDiff";
import { CLIENT_VIEW_PROFILE_PARTICIPANT } from "../services/settingsProfiles";
import { PROFILE_SETTING_DESCRIPTORS, type ProfileSettingLabel } from "./settings/profiles/profileSettingDescriptors";
import { createProfileValueLabels } from "./settings/profiles/profileValueLabels";
import "./SettingsProfileCompareDialog.css";
import { useBackLayer } from "../utils/useBackLayer";

/**
 * Two versions of an account settings profile side by side (the database
 * synchronization's compare window). With `leftAction` / `rightAction` the user
 * picks one of them; without them the window only shows the difference.
 * A complex value (an object, a list of objects) is a group of rows, one per
 * field, so only the fields that differ stand out. The window can be resized.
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

const MAX_VALUE_TEXT = 160;
const COLOR_TEXT = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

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
  useBackLayer(onClose);
  const [showUnchanged, setShowUnchanged] = useState(false);
  const rows = useMemo(() => diffProfileDocs(left, right), [left, right]);
  const visible = showUnchanged ? rows : rows.filter((row) => row.changed);

  const label = (value: ProfileSettingLabel) => (typeof value === "string" ? t(value as StringKey) : value.map((key) => t(key)).join(": "));

  const valueLabels = useMemo(() => createProfileValueLabels(t), [t]);

  const rowLabel = (row: ProfileDocDiffRow): string => {
    if (row.kind === "name") return t("SyncSettingsProfileFieldName");
    if (row.kind === "color") return t("SyncSettingsProfileFieldColor");
    if (row.kind === "setting") {
      const descriptor = PROFILE_SETTING_DESCRIPTORS.find((item) => item.key === row.key);
      return descriptor ? label(descriptor.label) : row.key;
    }
    const participant = row.participant === CLIENT_VIEW_PROFILE_PARTICIPANT ? t("SettingsPageClientView") : row.participant;
    return row.field ? `${participant}: ${valueLabels.fieldLabel(row.field)}` : participant;
  };

  const colorText = (value: string) => (
    <span className="sp-compare-color">
      <span className="sp-compare-swatch" {...{ style: { "--sp-compare-swatch": value } as React.CSSProperties }} aria-hidden="true" />
      {value}
    </span>
  );

  const clipped = (text: string): React.ReactNode =>
    text.length <= MAX_VALUE_TEXT ? text : <span title={text}>{text.slice(0, MAX_VALUE_TEXT - 1)}…</span>;

  /** A plain value as text: yes/no, a colour swatch, a list joined with commas. */
  const plainText = (value: unknown): React.ReactNode => {
    if (value === undefined) return <span className="text-muted">—</span>;
    if (value === null) return <span className="text-muted">{t("None")}</span>;
    if (typeof value === "boolean") return t(value ? "Yes" : "No");
    if (typeof value === "string") return COLOR_TEXT.test(value) ? colorText(value) : clipped(value);
    if (Array.isArray(value) && value.every((item) => item === null || typeof item !== "object")) {
      return value.length === 0 ? <span className="text-muted">{t("None")}</span> : clipped(value.map((item) => String(item)).join(", "));
    }
    if (typeof value === "object") return clipped(JSON.stringify(value));
    return String(value);
  };

  /** The setting or participant field a row's value belongs to (the root of its leaves' paths). */
  const rootKeyOf = (row: ProfileDocDiffRow) => (row.kind === "extra" ? (row.field ?? row.participant) : row.key);

  /** A leaf of a complex value: its readable name when it has one, else as it is. */
  const leafText = (row: ProfileDocDiffRow, path: readonly string[], value: unknown, root: unknown): React.ReactNode => {
    const named = valueLabels.valueText(rootKeyOf(row), path, value, root);
    return named !== undefined ? clipped(named) : plainText(value);
  };

  const valueText = (row: ProfileDocDiffRow, value: unknown, doc: SyncedProfileDoc | undefined): React.ReactNode => {
    if (!doc) return <span className="text-muted">—</span>;
    if (value === undefined) return <span className="text-muted">{t("ProfileSettingDefault")}</span>;
    if (row.kind === "color" && typeof value === "string") return colorText(value);
    if (row.kind === "extra" && row.field) return leafText(row, [row.field], value, value);
    if (row.kind === "setting") {
      const descriptor = PROFILE_SETTING_DESCRIPTORS.find((item) => item.key === row.key);
      if (descriptor?.kind === "select") {
        const option = descriptor.options.find((item) => item.value === value);
        if (option) return option.text ?? (option.label ? label(option.label) : String(option.value));
      }
    }
    return plainText(value);
  };

  /** The rows of one setting: a single row, or a group header and one row per field of a complex value. */
  const renderRow = (row: ProfileDocDiffRow): React.ReactNode => {
    const rowKey = `${row.kind}:${row.key}`;
    if (!isExpandableProfileValue(row.left) && !isExpandableProfileValue(row.right)) {
      return (
        <tr key={rowKey} className={row.changed ? "sp-compare-changed" : undefined}>
          <th scope="row">{rowLabel(row)}</th>
          <td>{valueText(row, row.left, left)}</td>
          <td>{valueText(row, row.right, right)}</td>
        </tr>
      );
    }
    const leaves = diffProfileValue(row.left, row.right, valueLabels.naming(rootKeyOf(row))).filter((leaf) => showUnchanged || leaf.changed);
    // A side without the value (default or missing document) is said once, on the group's row.
    const groupSide = (value: unknown, doc: SyncedProfileDoc | undefined) => (value === undefined ? valueText(row, value, doc) : null);
    const leafSide = (path: readonly string[], value: unknown, whole: unknown) => (whole === undefined ? null : leafText(row, path, value, whole));
    return (
      <React.Fragment key={rowKey}>
        <tr className={`sp-compare-group${row.changed ? " sp-compare-changed" : ""}`}>
          <th scope="row">{rowLabel(row)}</th>
          <td>{groupSide(row.left, left)}</td>
          <td>{groupSide(row.right, right)}</td>
        </tr>
        {leaves.map((leaf) => (
          <tr key={`${rowKey}${leaf.key}`} className={`sp-compare-leaf${leaf.changed ? " sp-compare-changed" : ""}`}>
            <th scope="row">
              {leaf.labels.map((segment, index) => (
                <React.Fragment key={index}>
                  {index > 0 && <span className="sp-compare-path-sep"> › </span>}
                  {segment}
                </React.Fragment>
              ))}
            </th>
            <td>{leafSide(leaf.path, leaf.left, row.left)}</td>
            <td>{leafSide(leaf.path, leaf.right, row.right)}</td>
          </tr>
        ))}
      </React.Fragment>
    );
  };

  return createPortal(
    <div className="modal-backdrop show sp-compare-backdrop">
      <div className="modal d-block">
        <div className="modal-dialog modal-dialog-centered modal-dialog-scrollable sp-compare-dialog" onClick={(e) => e.stopPropagation()}>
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
                  <colgroup>
                    <col className="sp-compare-col-label" />
                    <col />
                    <col />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">{t("SyncSettingsProfileSetting")}</th>
                      <th scope="col">{leftLabel}</th>
                      <th scope="col">{rightLabel}</th>
                    </tr>
                  </thead>
                  <tbody>{visible.map(renderRow)}</tbody>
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
