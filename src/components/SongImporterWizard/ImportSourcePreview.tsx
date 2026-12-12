import React, { useCallback, useEffect, useRef, useState } from "react";
import { DocumentImporter, loadPdfJs } from "../../services/DocumentImporter";
import { isPictureFile, recordingKind } from "../../services/ppConv/ppConvImport";
import { useLocalization } from "../../localization/LocalizationContext";

/**
 * The importer's original file beside the song editor, in a panel whose width the splitter sets.
 */

export type ImportSourceKind = "picture" | "pdf" | "text" | "audio" | "video";

const TEXT_SUFFIXES = [".txt", ".chp", ".abc", ".htm", ".html", ".docx"];
const MAX_PDF_PAGES = 30;
/** PDF pages are drawn this wide once; zooming scales the drawn page. */
const PDF_PAGE_WIDTH = 1600;
const ZOOM_STEPS = [50, 75, 100, 125, 150, 200, 250, 300, 400];
const MIN_WIDTH_PERCENT = 20;
const MAX_WIDTH_PERCENT = 75;

/** What the source view can show of a file; null: nothing useful (e.g. MusicXML, which the editor shows itself). */
export function importSourceKind(file: File, fromRecording: boolean): ImportSourceKind | null {
  if (fromRecording) return recordingKind(file.name, file.type) ?? "audio";
  const suffix = file.name.substring(file.name.lastIndexOf(".")).toLowerCase();
  if (isPictureFile(file.name)) return "picture";
  if (suffix === ".pdf") return "pdf";
  return TEXT_SUFFIXES.includes(suffix) ? "text" : null;
}

type SourceContent =
  | { kind: "pages"; urls: string[]; loading: boolean; hiddenPages: number }
  | { kind: "text"; text: string }
  | { kind: "audio" | "video"; url: string }
  | { kind: "error"; message: string | null };

interface ImportSourcePreviewProps {
  file: File;
  kind: ImportSourceKind;
  /** The panel's share of the container's width, in percent. */
  widthPercent: number;
  /** While the splitter is dragged. */
  onWidthChange: (percent: number) => void;
  /** The drag ended: the width may be kept. */
  onWidthCommit: () => void;
  /** The element holding the editor and this panel side by side. */
  containerRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}

const ImportSourcePreview: React.FC<ImportSourcePreviewProps> = ({
  file,
  kind,
  widthPercent,
  onWidthChange,
  onWidthCommit,
  containerRef,
  onClose,
}) => {
  const { t } = useLocalization();
  const [content, setContent] = useState<SourceContent | null>(null);
  const [zoom, setZoom] = useState(100);
  const dragging = useRef(false);

  // The parent mounts a new panel for each file, so the first state is always "loading".
  useEffect(() => {
    const controller = new AbortController();
    const created: string[] = [];
    let destroyPdf: (() => Promise<void>) | null = null;
    const failed = (error: unknown) => {
      if (!controller.signal.aborted) setContent({ kind: "error", message: error instanceof Error ? error.message : String(error) });
    };
    const load = async () => {
      if (kind === "audio" || kind === "video") {
        const url = URL.createObjectURL(file);
        created.push(url);
        setContent({ kind, url });
        return;
      }
      if (kind === "picture") {
        const url = URL.createObjectURL(file);
        created.push(url);
        // Chromium cannot show every picture the service reads (e.g. TIFF).
        const image = new Image();
        image.src = url;
        const shown = await image.decode().then(
          () => true,
          () => false
        );
        if (controller.signal.aborted) return;
        setContent(shown ? { kind: "pages", urls: [url], loading: false, hiddenPages: 0 } : { kind: "error", message: null });
        return;
      }
      if (kind === "text") {
        const text = await new DocumentImporter().readDocumentText(file, controller.signal);
        if (!controller.signal.aborted) setContent({ kind: "text", text });
        return;
      }
      const pdfjsLib = await loadPdfJs();
      const data = await file.arrayBuffer();
      if (controller.signal.aborted) return;
      const task = pdfjsLib.getDocument({ data });
      destroyPdf = () => task.destroy();
      const pdf = await task.promise;
      const count = Math.min(pdf.numPages, MAX_PDF_PAGES);
      const urls: string[] = [];
      for (let number = 1; number <= count && !controller.signal.aborted; number++) {
        const page = await pdf.getPage(number);
        const viewport = page.getViewport({ scale: PDF_PAGE_WIDTH / page.getViewport({ scale: 1 }).width });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, viewport }).promise;
        page.cleanup();
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
        if (!blob || controller.signal.aborted) continue;
        const url = URL.createObjectURL(blob);
        created.push(url);
        urls.push(url);
        setContent({ kind: "pages", urls: [...urls], loading: number < count, hiddenPages: pdf.numPages - count });
      }
      destroyPdf = null;
      await task.destroy();
    };
    load().catch(failed);
    return () => {
      controller.abort();
      void destroyPdf?.().catch(() => undefined);
      for (const url of created) URL.revokeObjectURL(url);
    };
  }, [file, kind]);

  const zoomBy = (direction: 1 | -1) =>
    setZoom((current) => {
      const index = ZOOM_STEPS.indexOf(current);
      return ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, index + direction))];
    });

  const onSplitterPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }, []);

  const onSplitterPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const container = containerRef.current;
      if (!dragging.current || !container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const percent = ((rect.right - event.clientX) / rect.width) * 100;
      onWidthChange(Math.round(Math.max(MIN_WIDTH_PERCENT, Math.min(MAX_WIDTH_PERCENT, percent))));
    },
    [containerRef, onWidthChange]
  );

  const onSplitterPointerUp = useCallback(() => {
    if (!dragging.current) return;
    dragging.current = false;
    onWidthCommit();
  }, [onWidthCommit]);

  const isRecording = kind === "audio" || kind === "video";
  const playbackFailed = () => setContent({ kind: "error", message: t("SongImportSourceCannotPlay") });

  return (
    <>
      <div
        className="import-source-splitter"
        role="separator"
        aria-orientation="vertical"
        aria-valuenow={widthPercent}
        aria-valuemin={MIN_WIDTH_PERCENT}
        aria-valuemax={MAX_WIDTH_PERCENT}
        aria-label={t("SongImportSourceResize")}
        title={t("SongImportSourceResize")}
        onPointerDown={onSplitterPointerDown}
        onPointerMove={onSplitterPointerMove}
        onPointerUp={onSplitterPointerUp}
        onPointerCancel={onSplitterPointerUp}
      />
      <section className="import-source-panel" style={{ flexBasis: `${widthPercent}%` }} aria-label={t("SongImportSourceTitle")}>
        <div className="import-source-toolbar">
          <span className="import-source-name" title={file.name}>
            {file.name}
          </span>
          {!isRecording && (
            <>
              <button type="button" onClick={() => zoomBy(-1)} disabled={zoom <= ZOOM_STEPS[0]} title={t("SongImportSourceZoomOut")}>
                <i className="fa fa-search-minus" aria-hidden="true" />
              </button>
              <button type="button" onClick={() => setZoom(100)} title={t("SongImportSourceZoomFit")}>
                {zoom}%
              </button>
              <button
                type="button"
                onClick={() => zoomBy(1)}
                disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                title={t("SongImportSourceZoomIn")}
              >
                <i className="fa fa-search-plus" aria-hidden="true" />
              </button>
            </>
          )}
          <button type="button" onClick={onClose} title={t("Close")} aria-label={t("Close")}>
            ×
          </button>
        </div>
        <div className="import-source-view">
          {!content && <p className="import-source-status">{t("SongImportSourceLoading")}</p>}
          {content?.kind === "audio" && (
            <audio className="import-source-media" src={content.url} controls preload="metadata" onError={playbackFailed} />
          )}
          {content?.kind === "video" && (
            <video className="import-source-media" src={content.url} controls playsInline preload="metadata" onError={playbackFailed} />
          )}
          {content?.kind === "error" && (
            <p className="import-source-status import-source-error" role="alert">
              {content.message ?? t("SongImportSourceCannotShow")}
            </p>
          )}
          {content?.kind === "text" && (
            <pre className="import-source-text" style={{ fontSize: `${zoom / 100}em` }}>
              {content.text}
            </pre>
          )}
          {content?.kind === "pages" && (
            <div className="import-source-pages" style={{ width: `${zoom}%` }}>
              {content.urls.map((url, index) => (
                <img key={url} src={url} alt={content.urls.length > 1 ? `${file.name} ${index + 1}` : file.name} draggable={false} />
              ))}
              {content.loading && <p className="import-source-status">{t("SongImportSourceLoading")}</p>}
              {content.hiddenPages > 0 && (
                <p className="import-source-status">{t("SongImportSourceMorePages").replace("{0}", String(content.hiddenPages))}</p>
              )}
            </div>
          )}
        </div>
      </section>
    </>
  );
};

export default ImportSourcePreview;
