import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { HYPHENATION_MODULES, hyphenationModuleById, hyphenationModuleSize, type HyphenationModule } from "../../../common/hyphenation/modules";
import { songLanguageName } from "../../../common/song-language";
import { useLocalization } from "../../localization/LocalizationContext";
import {
  HyphenationDownloadError,
  installedHyphenationModuleIds,
  installHyphenationModule,
  removeHyphenationModule,
  subscribeHyphenationModules,
} from "../../services/hyphenation/hyphenationModules";
import { SongLanguageLabel } from "../SongLanguageSelect";
import "./HyphenationModulesField.css";
import { useBackLayer } from "../../utils/useBackLayer";

function ModuleLabel({ module }: { module: HyphenationModule }) {
  return (
    <>
      <SongLanguageLabel code={module.language} />
      {module.variant && <span className="hyphenation-module-variant">{module.variant}</span>}
    </>
  );
}

/**
 * Settings row of the optional hyphenation modules on this device: the
 * installed ones as removable chips, and a dialog to download more.
 */
export function HyphenationModulesField() {
  const { t, language } = useLocalization();
  const installed = useSyncExternalStore(subscribeHyphenationModules, installedHyphenationModuleIds, installedHyphenationModuleIds);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [removeError, setRemoveError] = useState(false);
  const remove = (id: string) => {
    setRemoveError(false);
    removeHyphenationModule(id).catch((error: unknown) => {
      console.warn("Hyphenation", `Could not remove the ${id} module`, error);
      setRemoveError(true);
    });
  };
  const moduleName = (module: HyphenationModule) => `${songLanguageName(module.language, language)}${module.variant ? ` ${module.variant}` : ""}`;

  return (
    <div
      className="chordpro-styles-field hyphenation-modules-field"
      role="group"
      aria-label={t("HyphenationModules")}
      data-settings-search-id="HyphenationModules"
      title={t("HyphenationModulesHelp")}
    >
      <span>{t("HyphenationModules")}</span>
      <div className="hyphenation-modules-row">
        {installed.length === 0 && <span className="hyphenation-modules-none">{t("HyphenationModulesNone")}</span>}
        {installed.map((id) => {
          const module = hyphenationModuleById(id);
          if (!module) return null;
          const removeLabel = t("HyphenationModulesRemove").replace("{0}", moduleName(module));
          return (
            <span className="hyphenation-module-chip" key={id}>
              <ModuleLabel module={module} />
              <button type="button" className="hyphenation-module-remove" title={removeLabel} aria-label={removeLabel} onClick={() => remove(id)}>
                ×
              </button>
            </span>
          );
        })}
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setDialogOpen(true)}>
          {t("HyphenationModulesAdd")}
        </button>
      </div>
      {removeError && <div className="alert alert-danger py-1 px-2 mt-1 mb-0 small">{t("HyphenationModulesErrorRemove")}</div>}
      {dialogOpen && <HyphenationModulesDialog installed={installed} onClose={() => setDialogOpen(false)} />}
    </div>
  );
}

function HyphenationModulesDialog({ installed, onClose }: { installed: readonly string[]; onClose: () => void }) {
  const { t, language } = useLocalization();
  const titleId = useId();
  const opener = useRef<Element | null>(document.activeElement);
  const filterInput = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    filterInput.current?.focus();
    const previous = opener.current as HTMLElement | null;
    return () => {
      abort.current?.abort();
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  const query = filter.trim().toLocaleLowerCase(language);
  const visible = useMemo(
    () =>
      HYPHENATION_MODULES.filter(
        (module) =>
          !query ||
          `${module.id} ${module.language} ${songLanguageName(module.language, language)} ${module.variant ?? ""}`
            .toLocaleLowerCase(language)
            .includes(query)
      ).sort(
        (a, b) => songLanguageName(a.language, language).localeCompare(songLanguageName(b.language, language), language) || a.id.localeCompare(b.id)
      ),
    [query, language]
  );

  const download = async (module: HyphenationModule) => {
    const controller = new AbortController();
    abort.current = controller;
    setBusy(module.id);
    setError(null);
    try {
      await installHyphenationModule(module.id, controller.signal);
    } catch (caught) {
      if (controller.signal.aborted) return;
      const reason = caught instanceof HyphenationDownloadError ? caught.reason : "network";
      setError(
        t(
          reason === "integrity"
            ? "HyphenationModulesErrorIntegrity"
            : reason === "storage"
              ? "HyphenationModulesErrorStorage"
              : "HyphenationModulesErrorNetwork"
        )
      );
      console.warn("Hyphenation", `Could not install the ${module.id} module`, caught);
    } finally {
      if (abort.current === controller) abort.current = null;
      setBusy((current) => (current === module.id ? null : current));
    }
  };

  useBackLayer(onClose);
  const closeOnOutside = (event: React.MouseEvent) => {
    if (event.target === event.currentTarget) onClose();
  };

  return createPortal(
    <div className="modal-backdrop show hyphenation-dialog-backdrop" onMouseDown={closeOnOutside}>
      <div
        className="modal d-block"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onMouseDown={closeOnOutside}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
      >
        <div className="modal-dialog modal-dialog-centered modal-dialog-scrollable hyphenation-dialog">
          <div className="modal-content">
            <div className="modal-header">
              <h5 className="modal-title" id={titleId}>
                {t("HyphenationModulesDialogTitle")}
              </h5>
              <button type="button" className="btn-close" aria-label={t("Close")} onClick={onClose} />
            </div>
            <div className="modal-body">
              <p className="hyphenation-dialog-notice">{t("HyphenationModulesNotice")}</p>
              <input
                ref={filterInput}
                className="form-control form-control-sm"
                type="search"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder={t("HyphenationModulesFilter")}
                aria-label={t("HyphenationModulesFilter")}
              />
              <div className="hyphenation-dialog-list">
                {visible.map((module) => {
                  const isInstalled = installed.includes(module.id);
                  return (
                    <div className="hyphenation-dialog-row" key={module.id}>
                      <span className="hyphenation-dialog-name">
                        <ModuleLabel module={module} />
                      </span>
                      <span className="hyphenation-dialog-meta" title={`${module.copyright} · ${module.licence || t("HyphenationModulesNoLicence")}`}>
                        {Math.max(1, Math.round(hyphenationModuleSize(module) / 1024))} KB · {module.licence || t("HyphenationModulesNoLicence")} ·{" "}
                        {module.copyright}
                      </span>
                      {isInstalled ? (
                        <span className="hyphenation-dialog-installed">✓ {t("HyphenationModulesInstalled")}</span>
                      ) : (
                        <button type="button" className="btn btn-sm btn-primary" disabled={busy !== null} onClick={() => void download(module)}>
                          {busy === module.id ? t("HyphenationModulesDownloading") : t("HyphenationModulesDownload")}
                        </button>
                      )}
                    </div>
                  );
                })}
                {visible.length === 0 && <div className="hyphenation-dialog-empty">{t("HyphenationModulesNoMatch")}</div>}
              </div>
              {error && <div className="alert alert-danger py-1 px-2 mt-2 mb-0 small">{error}</div>}
            </div>
            <div className="modal-footer">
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
}
