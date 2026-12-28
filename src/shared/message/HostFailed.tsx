import React from "react";
import { useLocalization } from "../../localization/LocalizationContext";

/** The host did not answer: says so, and asks it again. */
export const HostFailed: React.FC<{ onRetry: () => void }> = ({ onRetry }) => {
  const { t } = useLocalization();
  return (
    <div className="bible-manager-error message-host-failed" role="alert">
      <span>{t("MessageHostFailed")}</span>
      <button type="button" className="message-button" data-tutorial-id="message-host-retry" onClick={onRetry}>
        {t("BibleCatalogRetry")}
      </button>
    </div>
  );
};
