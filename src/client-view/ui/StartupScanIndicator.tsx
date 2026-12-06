import { icon, makeEmbeddedSvgTransparent } from "./assets";
import { useLocalization } from "../../localization/LocalizationContext";

export function StartupScanIndicator({ address }: { address?: string }) {
  const { t } = useLocalization();
  return (
    <div className="cv-startup-scan" aria-live="polite" aria-label={t("CvScanningSessions")}>
      <object
        type="image/svg+xml"
        data={icon("scan.svg")}
        aria-label={t("SessionsScanning")}
        onLoad={(e) => makeEmbeddedSvgTransparent(e.currentTarget)}
      />
      {address && <span>{address}</span>}
    </div>
  );
}
