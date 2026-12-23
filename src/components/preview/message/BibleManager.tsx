import React, { useEffect, useRef, useState } from "react";
import type { BibleInfo } from "../../../../common/bible";
import { useMessageBox } from "../../../contexts/MessageBoxContext";
import { useLocalization, type StringKey } from "../../../localization/LocalizationContext";
import { useTooltips } from "../../../localization/TooltipContext";
import { catalogText, type BibleDownload } from "../../../services/bible/bibleCatalog";
import { BibleModuleError, type BibleModuleProblem } from "../../../services/bible/bibleModule";
import { BibleDownloadError, downloadBible, fetchBibleCatalog, importBibles, removeBible } from "../../../services/bible/bibleStore";

const PROBLEMS: Record<BibleModuleProblem, StringKey> = {
  "unknown-format": "BibleErrorFormat",
  "no-bible": "BibleErrorNoBible",
  "too-large": "BibleErrorTooLarge",
  damaged: "BibleErrorDamaged",
};

function problemText(error: unknown): StringKey {
  if (error instanceof BibleModuleError) return PROBLEMS[error.problem];
  if (error instanceof BibleDownloadError) return error.reason === "network" ? "BibleErrorNetwork" : "BibleErrorIntegrity";
  return "BibleErrorStorage";
}

interface BibleManagerProps {
  bibles: readonly BibleInfo[];
  /** Opens a Bible that has just been added. */
  onAdded: (id: string) => void;
}

/** The Bibles of the device: the free ones to download, files to import, and what is already there. */
export const BibleManager: React.FC<BibleManagerProps> = ({ bibles, onAdded }) => {
  const { t, language } = useLocalization();
  const { tt, tl } = useTooltips();
  const { showConfirm } = useMessageBox();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<StringKey | null>(null);
  /** What the site offers; "failed" when it could not be asked. */
  const [catalog, setCatalog] = useState<readonly BibleDownload[] | "loading" | "failed">("loading");
  const fileInput = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (catalog !== "loading") return;
    const controller = new AbortController();
    fetchBibleCatalog(controller.signal).then(setCatalog, (failure) => {
      if (controller.signal.aborted) return;
      console.warn("Bible", "Could not read the list of downloads", failure);
      setCatalog("failed");
    });
    return () => controller.abort();
  }, [catalog]);

  const add = async (task: string, run: (signal: AbortSignal) => Promise<BibleInfo[]>) => {
    const controller = new AbortController();
    abort.current = controller;
    setBusy(task);
    setError(null);
    try {
      const [first] = await run(controller.signal);
      if (!controller.signal.aborted) onAdded(first.id);
    } catch (failure) {
      if (controller.signal.aborted) return;
      console.warn("Bible", "Not added", failure);
      setError(problemText(failure));
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  };

  const downloads = (typeof catalog === "string" ? [] : catalog).filter(({ id }) => !bibles.some((bible) => bible.id === id));
  return (
    <div className="message-side-scroll bible-manager" data-tutorial-id="message-bible-manager">
      {bibles.length === 0 && (
        <div className="bible-manager-intro">
          <i className="fa fa-book" />
          <p>{t("BibleIntro")}</p>
        </div>
      )}
      {catalog === "loading" && (
        <div className="bible-manager-catalog" role="status">
          <i className="fa fa-spinner fa-spin" />
        </div>
      )}
      {catalog === "failed" && (
        <div className="bible-manager-catalog" role="status">
          {t("BibleCatalogUnavailable")}{" "}
          <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => setCatalog("loading")}>
            {t("BibleCatalogRetry")}
          </button>
        </div>
      )}
      {downloads.map((download) => {
        const { title, about, notice } = download;
        return (
          <button
            key={download.id}
            type="button"
            className="bible-manager-card"
            disabled={!!busy}
            onClick={() => void add(download.id, (signal) => downloadBible(download, signal))}
          >
            <i className={`fa ${busy === download.id ? "fa-spinner fa-spin" : "fa-download"}`} />
            <span>
              <b>{catalogText(title, language)}</b>
              <small>
                {about && `${catalogText(about, language)} · `}
                {t("BibleDownloadInfo").replace("{size}", (download.size / 1e6).toFixed(1))}
              </small>
              {notice && <small className="bible-manager-notice">{catalogText(notice, language)}</small>}
            </span>
          </button>
        );
      })}
      <button type="button" className="bible-manager-card" disabled={!!busy} onClick={() => fileInput.current?.click()}>
        <i className={`fa ${busy === "import" ? "fa-spinner fa-spin" : "fa-folder-open-o"}`} />
        <span>
          <b>{t("BibleImport")}</b>
          <small>{t("BibleImportInfo")}</small>
        </span>
      </button>
      {/* No `accept`: Android offers no file whose type it does not know */}
      <input
        ref={fileInput}
        type="file"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void add("import", async () => importBibles(new Uint8Array(await file.arrayBuffer()), file.name));
        }}
      />
      {error && (
        <div className="bible-manager-error" role="alert">
          {t(error)}
        </div>
      )}
      <p className="bible-manager-note">{t("BibleRightsNote")}</p>
      {bibles.length > 0 && (
        <ul className="bible-manager-list">
          {bibles.map((bible) => (
            <li key={bible.id}>
              <span>
                <b>{bible.abbreviation}</b>
                <small>{bible.title}</small>
                {bible.rights && (
                  <details className="bible-manager-rights">
                    <summary>{t("BibleRights")}</summary>
                    <p>{bible.rights}</p>
                  </details>
                )}
              </span>
              <button
                type="button"
                className="message-tool"
                title={tt("bible_remove")}
                aria-label={tl("bible_remove")}
                disabled={!!busy}
                onClick={() =>
                  showConfirm(t("BibleRemoveTitle"), t("BibleRemoveQuestion").replace("{title}", bible.title), () => {
                    void removeBible(bible.id).catch((failure) => {
                      console.warn("Bible", "Not removed", failure);
                      setError("BibleErrorStorage");
                    });
                  })
                }
              >
                <i className="fa fa-trash-o" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
