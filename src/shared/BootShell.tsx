import { useEffect, useState } from "react";
import { useLocalization } from "../localization/LocalizationContext";

/**
 * index.html's loading screen (same markup, styled there), for everything that
 * still runs before the app shows: the storage check, the account's database
 * being opened for the client view, the choice of the view to open. The screen
 * stays as it was from the first paint, without a text of its own flashing in
 * between. `detail` explains a wait only once it lasts `detailAfterMs`.
 */
export function BootShell({ detail, detailAfterMs = 1500 }: { detail?: string; detailAfterMs?: number }) {
  const { t } = useLocalization();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!detail) return;
    const timer = window.setTimeout(() => setSlow(true), detailAfterMs);
    return () => window.clearTimeout(timer);
  }, [detail, detailAfterMs]);
  return (
    <div className="pp-shell" role="status" aria-live="polite" aria-busy="true">
      <div className="pp-shell-card">
        <div className="pp-shell-spinner" aria-hidden="true" />
        <div>
          <div className="pp-shell-title">{t("AppLoading")}</div>
          {slow && detail && <div className="pp-shell-detail">{detail}</div>}
        </div>
      </div>
    </div>
  );
}
