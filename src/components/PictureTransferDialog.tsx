import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { picturesOfInstructions } from "../../chordpro/instruction-pictures";
import { messagePictures } from "../../common/message-pictures";
import { PicturePackageError } from "../../common/picture-package";
import { useLocalization } from "../localization/LocalizationContext";
import { FileSaveUnsupportedError, saveGeneratedFile } from "../services/fileSave";
import { formatBytes, getAllImages, listImages, type StoredImage } from "../services/ImageStorage";
import {
  createPicturePackage,
  importPicturePackage,
  selectPlannedPictures,
  type IsCancelled,
  type PackageImportReport,
  type PictureSelection,
  type ReportProgress,
} from "../services/picturePackage";
import { registerPictureTransferOpener, type PictureTransferRequest } from "../services/pictureTransferBridge";
import { markCategoriesShared, messageCategories } from "../shared/message/messageCategories";
import { historyDocument, readMessageHistory } from "../shared/message/messageHistory";
import "./PictureTransferDialog.css";
import { useBackLayer } from "../utils/useBackLayer";

interface PictureTransferDialogProps {
  request: PictureTransferRequest;
  /** The instructions of the current playlist's songs. */
  listInstructions: readonly string[];
  onClose: () => void;
}

const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
};

/** The library's pictures to choose some of. */
const LibraryGrid: React.FC<{ version: number; chosen: ReadonlySet<string>; onToggle: (id: string) => void }> = ({ version, chosen, onToggle }) => {
  const [images, setImages] = useState<StoredImage[]>([]);
  useEffect(() => {
    let current = true;
    void getAllImages().then((all) => {
      if (current) setImages(all);
    });
    return () => {
      current = false;
    };
  }, [version]);
  return (
    <div className="picture-transfer-grid" data-tutorial-id="picture-transfer-grid">
      {images.map(({ id, name, dataUrl }) => (
        <button key={id} type="button" title={name} aria-label={name} aria-pressed={chosen.has(id)} onClick={() => onToggle(id)}>
          <img src={dataUrl} alt="" loading="lazy" decoding="async" />
          {chosen.has(id) && <i className="fa fa-check" />}
        </button>
      ))}
    </div>
  );
};

/**
 * Saves background pictures and earlier messages into a file for another device, and takes them over
 * from such a file. It offers the same from wherever it is opened, only the first ticks differ.
 */
const PictureTransferDialog: React.FC<PictureTransferDialogProps> = ({ request, listInstructions, onClose }) => {
  const { t } = useLocalization();
  const [history, setHistory] = useState(readMessageHistory);
  const [categories, setCategories] = useState(messageCategories);
  const pinned = useMemo(() => history.filter((entry) => entry.pinned), [history]);
  const [images, setImages] = useState<Awaited<ReturnType<typeof listImages>>>([]);
  /** Counts the changes of the library made here. */
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [takeList, setTakeList] = useState(request.take === "playlist");
  const [takeMessages, setTakeMessages] = useState(request.take === "messages");
  /** Which messages: "all", "pinned", or the id of a category. */
  const [scope, setScope] = useState(pinned.length > 0 ? "pinned" : "all");
  const [takeLibrary, setTakeLibrary] = useState(request.take === "library");
  const [onlyChosen, setOnlyChosen] = useState(!!request.images?.length);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(request.images));
  const [selection, setSelection] = useState<PictureSelection | null>(null);
  const [progress, setProgress] = useState<{ label: string; done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ text: string; problem?: boolean } | null>(null);
  const cancelled = useRef(false);
  const file = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);

  const ofList = useMemo(() => {
    const planned = listInstructions.flatMap((text) => picturesOfInstructions(text).map(({ picture }) => [picture.reference, picture] as const));
    return [...new Map(planned).values()];
  }, [listInstructions]);
  const noMessages = !history.length && !categories.length;
  const messages = useMemo(
    () => (!takeMessages ? [] : scope === "pinned" ? pinned : scope === "all" ? history : []),
    [takeMessages, scope, history, pinned]
  );
  const takenCategories = useMemo(
    () => (!takeMessages ? [] : categories.filter(({ id }) => scope === "all" || scope === id)),
    [takeMessages, scope, categories]
  );
  const taken = useMemo(() => [...messages, ...takenCategories.flatMap(({ entries }) => entries)], [messages, takenCategories]);

  useEffect(() => {
    listImages().then(setImages, (error: unknown) => console.error("PictureTransfer", "Images not listed", error));
  }, [libraryVersion]);
  useEffect(() => {
    const before = document.activeElement;
    dialog.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  useEffect(() => {
    let current = true;
    const planned = [...(takeList ? ofList : []), ...taken.flatMap((entry) => messagePictures(historyDocument(entry)))];
    const ofLibrary = takeLibrary ? images.filter(({ id }) => !onlyChosen || chosen.has(id)) : [];
    setSelection(null);
    selectPlannedPictures(planned).then(
      ({ pictures, ...others }) => {
        if (current) setSelection({ ...others, pictures: new Map([...ofLibrary.map(({ id }) => [id, []] as const), ...pictures]) });
      },
      (error: unknown) => console.error("PictureTransfer", "Pictures not collected", error)
    );
    return () => {
      current = false;
    };
  }, [takeList, ofList, taken, takeLibrary, onlyChosen, chosen, images]);

  const toggleChosen = (id: string) =>
    setChosen((before) => {
      const next = new Set(before);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const busy = progress !== null;
  const close = () => {
    if (busy) cancelled.current = true;
    else onClose();
  };
  useBackLayer(close);
  const latestClose = useRef(close);
  useEffect(() => {
    latestClose.current = close;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      latestClose.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  /** Runs a longer work with its progress on show; what it returns, or its failure, is what the user reads at the end. */
  const work = async (
    label: string,
    run: (onProgress: ReportProgress, isCancelled: IsCancelled) => Promise<{ text: string; problem?: boolean } | null>
  ) => {
    cancelled.current = false;
    setResult(null);
    setProgress({ label, done: 0, total: 0 });
    try {
      setResult(
        await run(
          (done, total) => setProgress({ label, done, total }),
          () => cancelled.current
        )
      );
    } catch (error) {
      const text =
        error instanceof PicturePackageError
          ? t(error.problem === "newer" ? "PictureTransferNewer" : "PictureTransferUnknown")
          : error instanceof FileSaveUnsupportedError
            ? t("FileSaveUnsupported")
            : `${t("PictureTransferFailed")} ${error instanceof Error ? error.message : String(error)}`;
      console.error("PictureTransfer", error);
      setResult({ text, problem: true });
    } finally {
      setProgress(null);
    }
  };

  const exportPackage = () =>
    work(t("PictureTransferExporting"), async (onProgress, isCancelled) => {
      if (!selection) return null;
      const made = await createPicturePackage(selection.pictures, { messages, categories: takenCategories }, onProgress, isCancelled);
      if (!made || (await saveGeneratedFile(made.file, `praiseprojector-pictures-${today()}.zip`)) !== "saved") return null;
      try {
        if (takenCategories.length > 0) markCategoriesShared(takenCategories);
      } catch (error) {
        // Only a later import would tell their versions apart less well
        console.warn("PictureTransfer", "The categories were not marked as taken", error);
      }
      return {
        text: t("PictureTransferExported").replace("{pictures}", String(made.pictures)).replace("{messages}", String(taken.length)),
      };
    });

  const describe = (report: PackageImportReport) => {
    const lines = [
      t("PictureTransferImported")
        .replace("{pictures}", String(report.added))
        .replace("{known}", String(report.known))
        .replace("{messages}", String(report.messagesAdded)),
      report.categoriesTaken && t("PictureTransferCategoriesImported").replace("{n}", String(report.categoriesTaken)),
      report.categoriesBeside.length && t("PictureTransferCategoriesBeside").replace("{names}", () => report.categoriesBeside.join(", ")),
      report.failed && t("PictureTransferFailedPictures").replace("{n}", String(report.failed)),
      report.full && t("PictureTransferFull"),
      report.cancelled && t("PictureTransferCancelled"),
      report.messagesLeftOut && t("PictureTransferMessagesLeftOut").replace("{n}", String(report.messagesLeftOut)),
    ];
    return { text: lines.filter(Boolean).join("\n"), problem: report.failed > 0 || report.full };
  };

  const importPackage = (chosen: File) =>
    work(t("PictureTransferImporting"), async (onProgress, isCancelled) => {
      try {
        return describe(await importPicturePackage(chosen, onProgress, isCancelled));
      } finally {
        setHistory(readMessageHistory());
        setCategories(messageCategories());
        setLibraryVersion((version) => version + 1);
      }
    });

  const size = images.reduce((sum, image) => sum + (selection?.pictures.has(image.id) ? image.size : 0), selection?.folderBytes ?? 0);
  const nothing = !!selection && selection.pictures.size === 0 && messages.length === 0 && takenCategories.length === 0;

  return createPortal(
    <div className="modal-backdrop show picture-transfer-backdrop">
      <div className="modal show d-block" role="dialog" aria-modal="true" aria-labelledby="picture-transfer-title" tabIndex={-1} ref={dialog}>
        <div className="modal-dialog modal-dialog-scrollable modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <h5 className="modal-title" id="picture-transfer-title">
                {t("PictureTransferTitle")}
              </h5>
              <button type="button" className="btn-close" disabled={busy} onClick={onClose} aria-label={t("Close")}></button>
            </div>
            <div className="modal-body">
              <p className="text-muted small">{t("PictureTransferIntro")}</p>
              <fieldset disabled={busy}>
                <h6>{t("PictureTransferExport")}</h6>
                <div className="picture-transfer-row">
                  <div className="form-check">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="pictureTransferList"
                      data-tutorial-id="picture-transfer-list"
                      disabled={!ofList.length}
                      checked={takeList && ofList.length > 0}
                      onChange={(event) => setTakeList(event.target.checked)}
                    />
                    <label className="form-check-label" htmlFor="pictureTransferList">
                      {t("PictureTransferOfList")}
                    </label>
                  </div>
                  <span className="text-muted small">{ofList.length || t("PictureTransferNoneInList")}</span>
                </div>
                <div className="picture-transfer-row">
                  <div className="form-check">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="pictureTransferMessages"
                      data-tutorial-id="picture-transfer-messages"
                      disabled={noMessages}
                      checked={takeMessages && !noMessages}
                      onChange={(event) => setTakeMessages(event.target.checked)}
                    />
                    <label className="form-check-label" htmlFor="pictureTransferMessages">
                      {t("PictureTransferMessages")}
                    </label>
                  </div>
                  <select
                    className="form-select form-select-sm"
                    data-tutorial-id="picture-transfer-message-scope"
                    aria-label={t("PictureTransferMessages")}
                    disabled={!takeMessages || noMessages}
                    value={scope}
                    onChange={(event) => setScope(event.target.value)}
                  >
                    <option value="pinned">{`${t("PictureTransferPinned")} (${pinned.length})`}</option>
                    <option value="all">{`${t("PictureTransferAll")} (${history.length + categories.reduce((sum, { entries }) => sum + entries.length, 0)})`}</option>
                    {categories.map(({ id, name, entries }) => (
                      <option key={id} value={id}>
                        {`${t("PictureTransferCategory").replace("{name}", () => name)} (${entries.length})`}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="picture-transfer-row">
                  <div className="form-check">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="pictureTransferLibrary"
                      data-tutorial-id="picture-transfer-library"
                      disabled={!images.length}
                      checked={takeLibrary && images.length > 0}
                      onChange={(event) => setTakeLibrary(event.target.checked)}
                    />
                    <label className="form-check-label" htmlFor="pictureTransferLibrary">
                      {t("PictureTransferLibrary")}
                    </label>
                  </div>
                  <select
                    className="form-select form-select-sm"
                    data-tutorial-id="picture-transfer-library-scope"
                    aria-label={t("PictureTransferLibrary")}
                    disabled={!takeLibrary || !images.length}
                    value={onlyChosen ? "chosen" : "all"}
                    onChange={(event) => setOnlyChosen(event.target.value === "chosen")}
                  >
                    <option value="chosen">{`${t("PictureTransferChosen")} (${images.filter(({ id }) => chosen.has(id)).length})`}</option>
                    <option value="all">{`${t("PictureTransferAll")} (${images.length})`}</option>
                  </select>
                </div>
                {takeLibrary && onlyChosen && images.length > 0 && <LibraryGrid version={libraryVersion} chosen={chosen} onToggle={toggleChosen} />}
                {!!selection?.lost.length && (
                  <div className="alert alert-warning py-2 mb-2" data-tutorial-id="picture-transfer-lost">
                    {t("PictureTransferLost").replace("{names}", selection.lost.join(", "))}
                  </div>
                )}
                <div className="picture-transfer-row">
                  <span data-tutorial-id="picture-transfer-summary">
                    {selection
                      ? t("PictureTransferSummary")
                          .replace("{pictures}", String(selection.pictures.size))
                          .replace("{size}", formatBytes(size))
                          .replace("{messages}", String(taken.length))
                      : t("PictureTransferCollecting")}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    data-tutorial-id="picture-transfer-export"
                    disabled={!selection || nothing}
                    onClick={() => void exportPackage()}
                  >
                    {t("PictureTransferSave")}
                  </button>
                </div>
                <hr />
                <h6>{t("PictureTransferImport")}</h6>
                <div className="picture-transfer-row">
                  <span className="text-muted small">{t("PictureTransferImportHelp")}</span>
                  <input
                    ref={file}
                    type="file"
                    accept=".zip,application/zip"
                    hidden
                    onChange={(event) => {
                      const chosen = event.target.files?.[0];
                      event.target.value = "";
                      if (chosen) void importPackage(chosen);
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-primary"
                    data-tutorial-id="picture-transfer-import"
                    onClick={() => file.current?.click()}
                  >
                    {t("PictureTransferOpen")}
                  </button>
                </div>
              </fieldset>
              {progress && (
                <div className="alert alert-info picture-transfer-row py-2 mt-3 mb-0">
                  <div className="flex-grow-1" role="status">
                    {progress.label} {progress.total > 0 && `${progress.done}/${progress.total}`}
                    <progress
                      className="picture-transfer-progress"
                      aria-label={progress.label}
                      {...(progress.total > 0 && { value: progress.done, max: progress.total })}
                    />
                  </div>
                  <button type="button" className="btn btn-sm btn-secondary" data-tutorial-id="picture-transfer-cancel" onClick={close}>
                    {t("Cancel")}
                  </button>
                </div>
              )}
              {result && (
                <div
                  className={`alert ${result.problem ? "alert-warning" : "alert-success"} py-2 mt-3 mb-0 picture-transfer-result`}
                  role="status"
                  data-tutorial-id="picture-transfer-result"
                >
                  {result.text}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

interface PictureTransferHostProps {
  /** Read when the window opens. */
  getListInstructions: () => string[];
}

/** Renders the window for whoever asks for it with `openPictureTransfer`. */
export const PictureTransferHost: React.FC<PictureTransferHostProps> = ({ getListInstructions }) => {
  const [opened, setOpened] = useState<{ request: PictureTransferRequest; listInstructions: string[]; closed: () => void } | null>(null);
  const open = useCallback(
    (request: PictureTransferRequest) => new Promise<void>((closed) => setOpened({ request, listInstructions: getListInstructions(), closed })),
    [getListInstructions]
  );
  useEffect(() => registerPictureTransferOpener(open), [open]);
  if (!opened) return null;
  return (
    <PictureTransferDialog
      request={opened.request}
      listInstructions={opened.listInstructions}
      onClose={() => {
        setOpened(null);
        opened.closed();
      }}
    />
  );
};
