import { useId, useState, type ReactNode } from "react";
import { useTooltips } from "../../localization/TooltipContext";
import "./SettingInfo.css";

/**
 * A setting's label (`children`) with an info button beside it, which shows or
 * hides the setting's longer explanation under the label. The settings search
 * skips the button: its name is the same for every setting.
 */
export function SettingInfo({ description, children }: { description: string; children: ReactNode }) {
  const { tt, tl } = useTooltips();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <div className="setting-info-row">
        {children}
        <button
          type="button"
          className="btn btn-link p-0 setting-info-btn"
          title={tt("setting_info")}
          aria-label={tl("setting_info")}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          data-settings-search-skip
          onClick={() => setOpen((value) => !value)}
        >
          <i className="fa fa-info-circle" aria-hidden="true" />
        </button>
      </div>
      {open && (
        <small id={id} className="form-text text-muted d-block">
          {description}
        </small>
      )}
    </>
  );
}
