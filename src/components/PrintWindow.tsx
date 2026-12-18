import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Song } from "../../db-common/Song";
import { useLocalization, type StringKey } from "../localization/LocalizationContext";
import { useSettings } from "../contexts/SettingsContext";
import { UnicodeSymbol } from "../../common/symbols";
import { CHORDSEL_MARKUP } from "../client-view/ui/SongView";
import { localizeChordSelectorLabels } from "../shared/chordSelectorLabels";
import { SONG_META_LAYOUT_CHOICES } from "../shared/metaLayoutSetting";
import { followSelectedSong, readStoredPrintData } from "../services/printHandoff";
import { PRINT_DATA_KEY, printNetShift, type PrintData } from "../services/printData";
import { createPrintSurface, layoutPrint, type PrintSurface } from "../services/printLayout";
import {
  PRINT_MAX_COLUMNS,
  PRINT_MAX_FONT_PT,
  PRINT_MAX_MARGIN_MM,
  PRINT_MIN_COLUMNS,
  PRINT_MIN_FONT_PT,
  PRINT_PAPER_SIZES,
  normalizePrintSettings,
  pageContentPx,
  pageCssSize,
  pageSizeMm,
  printJobFromPaper,
  type PrintInstructionsMode,
  type PrintMargins,
  type PrintSettings,
} from "../services/printSettings";
import { readPrintSettings, writePrintSettings } from "../services/printSettingsStore";
import "./PrintWindow.css";

/** The preview scales a fit mode or the zoom buttons choose from, smallest first. */
const ZOOM_STEPS: readonly number[] = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const MIN_SCALE = ZOOM_STEPS[0];
const MAX_SCALE = ZOOM_STEPS[ZOOM_STEPS.length - 1];
/** The fit modes never grow a sheet beyond this scale, however large the window. */
const MAX_FIT_SCALE = 2;
/** Wheel movement (px) that makes one zoom step with Ctrl held. */
const WHEEL_STEP_DELTA = 50;
/** Which settings groups are folded, by their tutorial id (a preference of the window, not a print setting). */
const FOLDED_GROUPS_KEY = "pp-print-folded-groups";
/** Settings changes within this time share one layout. */
const RENDER_DEBOUNCE_MS = 100;

const CHORD_MODE_CHOICES: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: "Am" },
  { value: 1, label: "am" },
  { value: 3, label: "a" },
  { value: 256, label: "VI" },
  { value: 512, label: `${UnicodeSymbol.flat}VI` },
];

type Update = (change: (settings: PrintSettings) => PrintSettings) => void;

const percent = (scale: number) => `${Math.round(scale * 100)} %`;

/** A number box that keeps what is being typed and commits only values within range. */
const NumberField: React.FC<{
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  tutorialId?: string;
  onCommit: (value: number) => void;
}> = ({ id, label, value, min, max, step = 1, tutorialId, onCommit }) => {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    // The stored value changed from outside: show it.
    setText(String(value));
  }, [value]);
  return (
    <input
      id={id}
      type="number"
      className="form-control form-control-sm print-number"
      aria-label={label}
      data-tutorial-id={tutorialId}
      min={min}
      max={max}
      step={step}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const next = e.target.valueAsNumber;
        if (Number.isFinite(next) && next >= min && next <= max) onCommit(next);
      }}
      onBlur={() => setText(String(value))}
    />
  );
};

const Check: React.FC<{
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  tutorialId?: string;
  onChange: (checked: boolean) => void;
}> = ({ id, label, checked, disabled, tutorialId, onChange }) => (
  <div className="form-check print-field">
    <input
      className="form-check-input"
      type="checkbox"
      id={id}
      checked={checked}
      disabled={disabled}
      data-tutorial-id={tutorialId}
      onChange={(e) => onChange(e.target.checked)}
    />
    <label className="form-check-label" htmlFor={id}>
      {label}
    </label>
  </div>
);

const Field: React.FC<{ id: string; label: string; children: React.ReactNode }> = ({ id, label, children }) => (
  <div className="print-field print-field-row">
    <label htmlFor={id}>{label}</label>
    {children}
  </div>
);

type ZoomMode = "fitWidth" | "fitPage" | number;

const readFoldedGroups = (): ReadonlySet<string> => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(FOLDED_GROUPS_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
};

const GroupFoldContext = React.createContext<{ folded: ReadonlySet<string>; toggle: (id: string) => void }>({
  folded: new Set(),
  toggle: () => undefined,
});

/** A settings group; its heading folds and unfolds it. */
const Group: React.FC<{ title: string; tutorialId: string; children: React.ReactNode }> = ({ title, tutorialId, children }) => {
  const { folded, toggle } = React.useContext(GroupFoldContext);
  const isFolded = folded.has(tutorialId);
  const bodyId = `${tutorialId}-body`;
  return (
    <section className={`print-group${isFolded ? " print-group-folded" : ""}`} data-tutorial-id={tutorialId}>
      <h3 className="print-group-title">
        <button
          type="button"
          className="print-group-toggle"
          data-print-group-toggle={tutorialId}
          aria-expanded={!isFolded}
          aria-controls={bodyId}
          onClick={() => toggle(tutorialId)}
        >
          <i className={`fa fa-chevron-${isFolded ? "right" : "down"} print-group-chevron`} aria-hidden="true"></i>
          {title}
        </button>
      </h3>
      <div className="print-group-body" id={bodyId} hidden={isFolded}>
        {children}
      </div>
    </section>
  );
};

/**
 * The preview size: a button showing the scale, opening a short menu of the fit
 * modes and the zoom steps. A native select would show the long name of a fit mode.
 */
const ZoomMenu: React.FC<{ mode: ZoomMode; scale: number; onChoose: (mode: ZoomMode) => void }> = ({ mode, scale, onChoose }) => {
  const { t } = useLocalization();
  const [menuAt, setMenuAt] = useState<{ top: number; right: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const open = menuAt !== null;
  const modeName = mode === "fitWidth" ? t("PrintZoomFit") : mode === "fitPage" ? t("PrintZoomPage") : percent(mode);
  const choices: ReadonlyArray<{ mode: ZoomMode; label: string }> = [
    { mode: "fitWidth", label: t("PrintZoomFit") },
    { mode: "fitPage", label: t("PrintZoomPage") },
    ...ZOOM_STEPS.map((step) => ({ mode: step, label: percent(step) })),
  ];

  const close = useCallback((refocus: boolean) => {
    setMenuAt(null);
    if (refocus) buttonRef.current?.focus();
  }, []);

  const toggle = () => {
    if (open) {
      close(false);
      return;
    }
    // Fixed, as the toolbar clips what overflows it.
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setMenuAt({ top: rect.bottom + 2, right: Math.max(4, window.innerWidth - rect.right) });
  };

  useEffect(() => {
    if (!open) return;
    // A pinch may have left a scale that is not on the list: then the first item.
    (
      menuRef.current?.querySelector<HTMLButtonElement>("[aria-checked='true']") ??
      menuRef.current?.querySelector<HTMLButtonElement>("[role='menuitemradio']")
    )?.focus();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) close(false);
    };
    const onResize = () => close(false);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onResize);
    };
  }, [open, close]);

  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("[role='menuitemradio']") ?? []);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const focusAt = (next: number) => items[(next + items.length) % items.length]?.focus();
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      close(event.key === "Escape");
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      focusAt(index + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusAt(index - 1);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusAt(event.key === "Home" ? 0 : items.length - 1);
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="btn btn-sm btn-outline-secondary print-zoom-button"
        data-tutorial-id="print-zoom"
        aria-haspopup="menu"
        aria-expanded={open}
        title={`${t("PrintZoom")}: ${modeName}`}
        aria-label={`${t("PrintZoom")}: ${percent(scale)}, ${modeName}`}
        onClick={toggle}
      >
        {percent(scale)}
        <i className="fa fa-caret-down" aria-hidden="true"></i>
      </button>
      {menuAt && (
        <div
          ref={menuRef}
          className="print-zoom-menu"
          role="menu"
          aria-label={t("PrintZoom")}
          style={{ top: menuAt.top, right: menuAt.right }}
          onKeyDown={onMenuKeyDown}
        >
          {choices.map((choice, index) => (
            <React.Fragment key={String(choice.mode)}>
              {index === 2 && <div className="print-zoom-menu-divider" role="separator" />}
              <button
                type="button"
                role="menuitemradio"
                aria-checked={choice.mode === mode}
                className="print-zoom-menu-item"
                onClick={() => {
                  onChoose(choice.mode);
                  close(true);
                }}
              >
                <i className={`fa fa-check${choice.mode === mode ? "" : " invisible"}`} aria-hidden="true"></i>
                {choice.label}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </>
  );
};

/** One sheet of paper: the page's copy of the song inside the margins. */
const Sheet: React.FC<{ content: HTMLElement; label: string }> = ({ content, label }) => {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current?.replaceChildren(content);
  }, [content]);
  return <div className="print-sheet-content" ref={ref} role="img" aria-label={label} />;
};

/**
 * PrintWindow - the standalone page (`#/print`) in which a song is set up for paper.
 *
 * A hidden host lays the song out with the shared renderer (as the client view
 * does); the preview shows its pages as sheets of paper, and the same sheets are
 * what prints: Electron through a native print job, the web through window.print().
 */
const PrintWindow: React.FC = () => {
  const { t } = useLocalization();
  const { settings: appSettings } = useSettings();
  const styles = appSettings?.chordProStyles ?? null;
  const settingsReady = appSettings !== null;

  const [data, setData] = useState<PrintData | null>(() => readStoredPrintData());
  const [settings, setSettings] = useState<PrintSettings>(() => readPrintSettings());
  /** The settings as last stored: the window opens with them next time. */
  const [savedSettings, setSavedSettings] = useState<PrintSettings>(() => readPrintSettings());
  const [saveOnPrint, setSaveOnPrint] = useState(true);
  // On a phone the panel covers the preview (see the CSS), so the window opens on the preview.
  const [panelOpen, setPanelOpen] = useState(() => !window.matchMedia("(max-width: 599.98px)").matches);
  const [zoomMode, setZoomMode] = useState<ZoomMode>("fitWidth");
  /** The preview area's room for the sheets (inside its padding), in px. */
  const [previewBox, setPreviewBox] = useState({ width: 0, height: 0 });
  const [foldedGroups, setFoldedGroups] = useState<ReadonlySet<string>>(readFoldedGroups);
  const [toolbarCompact, setToolbarCompact] = useState(false);
  const [pages, setPages] = useState<HTMLElement[]>([]);
  const [busy, setBusy] = useState(true);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  const [exporting, setExporting] = useState(false);

  const previewRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  /** The toolbar's width with every label shown, measured when it last overflowed. */
  const toolbarFullWidthRef = useRef(0);
  const hostRef = useRef<HTMLDivElement>(null);
  const chordSelectorRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<PrintSurface | null>(null);
  const generationRef = useRef(0);

  /** Whatever layout is running no longer counts. */
  const supersedeLayouts = useCallback(() => {
    generationRef.current++;
  }, []);

  const update: Update = useCallback((change) => setSettings((current) => normalizePrintSettings(change(current))), []);

  const song = useMemo(() => (data ? new Song(data.songText, data.chordSystem) : null), [data]);
  const songTitle = data?.songTitle || song?.Title || "";

  // The window follows the song selected in the full view (its text, transposition,
  // capo and instructions included). A song printed again from the full view is
  // stored as well: announced by `storage`, and read again when the window is
  // focused in case that event was missed (an Electron window is only brought to
  // the front). The settings in the panel stay.
  useEffect(() => {
    const show = (next: PrintData) => setData((current) => (current && JSON.stringify(current) === JSON.stringify(next) ? current : next));
    // The stored song is the one printed last: taken over only when it changes, so
    // focusing the window does not bring it back over a song followed since.
    let lastStored = JSON.stringify(readStoredPrintData());
    const reload = () => {
      const next = readStoredPrintData();
      const text = JSON.stringify(next);
      if (!next || text === lastStored) return;
      lastStored = text;
      show(next);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === PRINT_DATA_KEY) reload();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", reload);
    const stopFollowing = followSelectedSong(show);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", reload);
      stopFollowing();
    };
  }, []);

  // The window follows the app's theme; the sheets are paper, light in every theme
  // (see PrintWindow.css and the renderer's light mode in printLayout.ts).
  useEffect(() => {
    document.title = songTitle ? `${t("PrintWindowTitle")} - ${songTitle}` : t("PrintWindowTitle");
  }, [t, songTitle]);

  useEffect(() => {
    if (chordSelectorRef.current) localizeChordSelectorLabels(chordSelectorRef.current, t);
  }, [t]);

  // The renderer host, bound once: a newer song is loaded into the same surface.
  const hasData = data !== null;
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !hasData) return;
    const surface = createPrintSurface(host);
    surfaceRef.current = surface;
    return () => {
      supersedeLayouts();
      surface.api.dispose();
      if (surfaceRef.current === surface) surfaceRef.current = null;
    };
  }, [hasData, supersedeLayouts]);

  // Lay the song out whenever a setting changes; a newer layout supersedes an older one.
  useEffect(() => {
    if (!data || !settingsReady) return;
    const generation = ++generationRef.current;
    const isCancelled = () => generationRef.current !== generation;
    setBusy(true);
    const timer = window.setTimeout(() => {
      const surface = surfaceRef.current;
      if (!surface) return;
      void (async () => {
        try {
          const layout = await layoutPrint(surface, data, settings, styles, isCancelled);
          if (layout && !isCancelled()) {
            // Copies are taken now, before another layout can change the host.
            setPages(Array.from({ length: layout.pages }, (_, index) => layout.buildPage(index)));
          }
        } catch (error) {
          // A disposed renderer rejects its waiters; the next mounted surface owns the result.
          console.debug("Print", "Layout did not finish", error);
        } finally {
          if (!isCancelled()) setBusy(false);
        }
      })();
    }, RENDER_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [data, settingsReady, settings, styles]);

  // The preview area's size decides the fit zooms.
  useEffect(() => {
    const area = previewRef.current;
    if (!area || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const style = getComputedStyle(area);
      const width = area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const height = area.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      setPreviewBox((current) => (current.width === width && current.height === height ? current : { width, height }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    measure();
    return () => observer.disconnect();
  }, [hasData]);

  // The toolbar stays one row: when its buttons with labels do not fit, they show only their symbols.
  const fitToolbar = useCallback(() => {
    const bar = toolbarRef.current;
    if (!bar) return;
    if (!bar.classList.contains("print-toolbar-compact")) {
      if (bar.scrollWidth > bar.clientWidth + 1) {
        toolbarFullWidthRef.current = bar.scrollWidth;
        setToolbarCompact(true);
      }
    } else if (bar.clientWidth >= toolbarFullWidthRef.current) {
      setToolbarCompact(false);
    }
  }, []);
  useLayoutEffect(() => fitToolbar());
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fitToolbar);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [hasData, fitToolbar]);

  const toggleGroup = useCallback((id: string) => {
    setFoldedGroups((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      try {
        localStorage.setItem(FOLDED_GROUPS_KEY, JSON.stringify([...next]));
      } catch {
        // Not remembered: the groups open unfolded next time.
      }
      return next;
    });
  }, []);
  const groupFold = useMemo(() => ({ folded: foldedGroups, toggle: toggleGroup }), [foldedGroups, toggleGroup]);

  const pageMm = pageSizeMm(settings.paper);
  const content = pageContentPx(settings.paper);
  const pagePx = { width: (pageMm.width * 96) / 25.4, height: (pageMm.height * 96) / 25.4 };
  const fitScale = (mode: "fitWidth" | "fitPage") => {
    if (previewBox.width <= 0) return 1;
    const byWidth = previewBox.width / pagePx.width;
    const raw = mode === "fitWidth" || previewBox.height <= 0 ? byWidth : Math.min(byWidth, previewBox.height / pagePx.height);
    return Math.max(MIN_SCALE, Math.min(MAX_FIT_SCALE, raw));
  };
  const scale = typeof zoomMode === "number" ? zoomMode : fitScale(zoomMode);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  /** Where the zoom keeps the preview still: a point of the area and its place in the content. */
  const zoomAnchorRef = useRef<{ x: number; y: number; fx: number; fy: number } | null>(null);

  const changeZoom = useCallback((next: ZoomMode, at?: { x: number; y: number }) => {
    const area = previewRef.current;
    if (area) {
      const x = at?.x ?? area.clientWidth / 2;
      const y = at?.y ?? area.clientHeight / 2;
      zoomAnchorRef.current = {
        x,
        y,
        fx: (area.scrollLeft + x) / Math.max(1, area.scrollWidth),
        fy: (area.scrollTop + y) / Math.max(1, area.scrollHeight),
      };
    }
    setZoomMode(next);
  }, []);

  /** One zoom step in or out from the scale shown now. */
  const zoomStep = useCallback(
    (direction: 1 | -1, at?: { x: number; y: number }) => {
      const current = scaleRef.current;
      const next =
        direction > 0 ? ZOOM_STEPS.find((step) => step > current + 0.005) : [...ZOOM_STEPS].reverse().find((step) => step < current - 0.005);
      if (next !== undefined) changeZoom(next, at);
    },
    [changeZoom]
  );

  // The point under the zoom stays where it was.
  useLayoutEffect(() => {
    const area = previewRef.current;
    const anchor = zoomAnchorRef.current;
    zoomAnchorRef.current = null;
    if (!area || !anchor) return;
    area.scrollLeft = anchor.fx * area.scrollWidth - anchor.x;
    area.scrollTop = anchor.fy * area.scrollHeight - anchor.y;
  }, [scale]);

  // Ctrl + wheel (and a touchpad pinch) zooms the preview, not the whole window.
  useEffect(() => {
    const area = previewRef.current;
    if (!area) return;
    // A wheel notch is one step; the many small deltas of a pinch add up to one.
    let pending = 0;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      pending += event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : event.deltaY * 100;
      if (Math.abs(pending) < WHEEL_STEP_DELTA) return;
      const direction = pending < 0 ? 1 : -1;
      pending = 0;
      const rect = area.getBoundingClientRect();
      zoomStep(direction, { x: event.clientX - rect.left, y: event.clientY - rect.top });
    };
    area.addEventListener("wheel", onWheel, { passive: false });
    return () => area.removeEventListener("wheel", onWheel);
  }, [hasData, zoomStep]);

  // Two fingers zoom the preview smoothly: the spot between them stays under them,
  // and moving both fingers pans. The page itself does not zoom (touch-action in the CSS).
  useEffect(() => {
    const area = previewRef.current;
    if (!area) return;
    let pinch: { distance: number; scale: number; fx: number; fy: number } | null = null;
    let frame = 0;
    let latest: { scale: number; x: number; y: number } | null = null;
    const geometry = (touches: TouchList) => {
      const rect = area.getBoundingClientRect();
      const [a, b] = [touches[0], touches[1]];
      return {
        distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
        x: (a.clientX + b.clientX) / 2 - rect.left,
        y: (a.clientY + b.clientY) / 2 - rect.top,
      };
    };
    const apply = () => {
      frame = 0;
      if (!pinch || !latest) return;
      zoomAnchorRef.current = { x: latest.x, y: latest.y, fx: pinch.fx, fy: pinch.fy };
      if (Math.abs(latest.scale - scaleRef.current) < 0.001) {
        // Only the fingers moved: pan.
        area.scrollLeft = pinch.fx * area.scrollWidth - latest.x;
        area.scrollTop = pinch.fy * area.scrollHeight - latest.y;
        zoomAnchorRef.current = null;
        return;
      }
      setZoomMode(latest.scale);
    };
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) {
        pinch = null;
        return;
      }
      const g = geometry(event.touches);
      pinch = {
        distance: g.distance,
        scale: scaleRef.current,
        fx: (area.scrollLeft + g.x) / Math.max(1, area.scrollWidth),
        fy: (area.scrollTop + g.y) / Math.max(1, area.scrollHeight),
      };
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      const g = geometry(event.touches);
      const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, (pinch.scale * g.distance) / pinch.distance));
      latest = { scale: Math.round(next * 1000) / 1000, x: g.x, y: g.y };
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) pinch = null;
    };
    area.addEventListener("touchstart", onTouchStart, { passive: true });
    area.addEventListener("touchmove", onTouchMove, { passive: false });
    area.addEventListener("touchend", onTouchEnd);
    area.addEventListener("touchcancel", onTouchEnd);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      area.removeEventListener("touchstart", onTouchStart);
      area.removeEventListener("touchmove", onTouchMove);
      area.removeEventListener("touchend", onTouchEnd);
      area.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [hasData]);
  const margins = settings.paper.marginsMm;
  const job = useMemo(() => printJobFromPaper(settings.paper), [settings.paper]);
  const canSavePdf = typeof window.electronAPI?.print?.savePdf === "function";
  // The desktop app's print window has a native title bar with the title and its own close button.
  const nativeTitleBar = typeof window.electronAPI?.print?.printSheets === "function";

  const saveSettings = useCallback(() => {
    writePrintSettings(settings);
    setSavedSettings(settings);
  }, [settings]);
  const unsaved = useMemo(() => JSON.stringify(settings) !== JSON.stringify(savedSettings), [settings, savedSettings]);

  const persistIfAsked = useCallback(() => {
    if (saveOnPrint) saveSettings();
  }, [saveOnPrint, saveSettings]);

  const handlePrint = useCallback(async () => {
    persistIfAsked();
    setStatus(null);
    const printApi = window.electronAPI?.print;
    if (printApi?.printSheets) {
      const result = await printApi.printSheets(job);
      if (result.ok) window.close();
      else if (!result.cancelled) setStatus({ text: t("PrintFailed").replace("{0}", result.error ?? ""), error: true });
      return;
    }
    // The browser reports no outcome: the sheet stays so another try is possible.
    window.print();
  }, [job, persistIfAsked, t]);

  const handleSavePdf = useCallback(async () => {
    const printApi = window.electronAPI?.print;
    if (!printApi?.savePdf) return;
    persistIfAsked();
    setStatus(null);
    setExporting(true);
    try {
      const result = await printApi.savePdf({ ...job, suggestedName: songTitle || "song" });
      if (result.ok) setStatus({ text: t("PrintPdfSaved"), error: false });
      else if (!result.cancelled) setStatus({ text: t("PrintFailed").replace("{0}", result.error ?? ""), error: true });
    } finally {
      setExporting(false);
    }
  }, [job, persistIfAsked, songTitle, t]);

  if (!data || !song) {
    return (
      <div className="print-window d-flex align-items-center justify-content-center">
        <p className="text-muted">{t("NoSongSelected")}</p>
      </div>
    );
  }

  const { chords, view } = settings;
  const fixedSizing = settings.sizing.mode === "fixed";
  const marginField = (side: keyof PrintMargins, labelKey: StringKey) => (
    <div className="print-margin">
      <label htmlFor={`print-margin-${side}`}>{t(labelKey)}</label>
      <NumberField
        id={`print-margin-${side}`}
        label={t(labelKey)}
        value={margins[side]}
        min={0}
        max={PRINT_MAX_MARGIN_MM}
        step={1}
        onCommit={(value) => update((s) => ({ ...s, paper: { ...s.paper, marginsMm: { ...s.paper.marginsMm, [side]: value } } }))}
      />
    </div>
  );
  const setView = (patch: Partial<PrintSettings["view"]>) => update((s) => ({ ...s, view: { ...s.view, ...patch } }));
  const setChords = (patch: Partial<PrintSettings["chords"]>) => update((s) => ({ ...s, chords: { ...s.chords, ...patch } }));
  const instructionChoices: ReadonlyArray<{ value: PrintInstructionsMode; label: string }> = [
    { value: "off", label: t("None") },
    { value: "comments", label: t("PrintInstructionsComments") },
    { value: "instructions", label: t("PrintInstructionsApply") },
  ];
  const netShift = printNetShift(data);

  return (
    <div className="print-window">
      {/* The page box of the sheets; the margins are padding inside each sheet. */}
      <style>{`@page { size: ${pageCssSize(settings.paper)}; margin: 0; }`}</style>

      <div className={`print-toolbar${toolbarCompact ? " print-toolbar-compact" : ""}`} ref={toolbarRef} data-tutorial-id="print-toolbar">
        <button
          type="button"
          className={`btn btn-sm btn-outline-secondary${panelOpen ? " active" : ""}`}
          data-tutorial-id="print-settings-toggle"
          aria-pressed={panelOpen}
          title={panelOpen ? t("PrintHideSettings") : t("PrintShowSettings")}
          aria-label={panelOpen ? t("PrintHideSettings") : t("PrintShowSettings")}
          onClick={() => setPanelOpen((open) => !open)}
        >
          <i className="fa fa-sliders" aria-hidden="true"></i>
          <span className="print-btn-label">{t("PrintSettings")}</span>
        </button>
        {!nativeTitleBar && (
          <span className="print-toolbar-title" title={songTitle || undefined}>
            {t("PrintWindowTitle")}
            {songTitle && <span className="print-toolbar-song"> - {songTitle}</span>}
          </span>
        )}
        <span className="print-toolbar-info" data-tutorial-id="print-page-count" role="status">
          {busy ? t("PrintRendering") : t("PrintPageCount").replace("{0}", String(pages.length))}
        </span>
        {status && (
          <span className={`print-toolbar-status${status.error ? " print-toolbar-status-error" : ""}`} role="status" title={status.text}>
            {status.text}
          </span>
        )}

        <div className="print-toolbar-actions">
          <ZoomMenu mode={zoomMode} scale={scale} onChoose={(next) => changeZoom(next)} />
          {canSavePdf && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              data-tutorial-id="print-save-pdf"
              title={t("PrintSavePdf")}
              aria-label={t("PrintSavePdf")}
              disabled={busy || exporting || pages.length === 0}
              onClick={() => void handleSavePdf()}
            >
              <i className="fa fa-file-pdf-o" aria-hidden="true"></i>
              <span className="print-btn-label">{t("PrintSavePdf")}</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-primary"
            data-tutorial-id="print-button"
            title={t("PrintButton")}
            aria-label={t("PrintButton")}
            disabled={busy || pages.length === 0}
            onClick={() => void handlePrint()}
          >
            <i className="fa fa-print" aria-hidden="true"></i>
            <span className="print-btn-label">{t("PrintButton")}</span>
          </button>
          {!nativeTitleBar && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              data-tutorial-id="print-close"
              title={t("Close")}
              aria-label={t("Close")}
              onClick={() => window.close()}
            >
              <i className="fa fa-times" aria-hidden="true"></i>
            </button>
          )}
        </div>
      </div>

      <div className="print-body">
        {panelOpen && (
          <GroupFoldContext.Provider value={groupFold}>
            <aside className="print-settings-side" data-tutorial-id="print-settings-panel" aria-label={t("PrintSettings")}>
              <Group title={t("PrintGroupPaper")} tutorialId="print-group-paper">
                <Field id="print-paper-size" label={t("PrintPaperSize")}>
                  <select
                    id="print-paper-size"
                    className="form-select form-select-sm"
                    value={settings.paper.size}
                    onChange={(e) => update((s) => ({ ...s, paper: { ...s.paper, size: e.target.value as PrintSettings["paper"]["size"] } }))}
                  >
                    {PRINT_PAPER_SIZES.map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field id="print-orientation" label={t("PrintOrientation")}>
                  <select
                    id="print-orientation"
                    className="form-select form-select-sm"
                    value={settings.paper.orientation}
                    onChange={(e) =>
                      update((s) => ({ ...s, paper: { ...s.paper, orientation: e.target.value as PrintSettings["paper"]["orientation"] } }))
                    }
                  >
                    <option value="portrait">{t("PrintPortrait")}</option>
                    <option value="landscape">{t("PrintLandscape")}</option>
                  </select>
                </Field>
                <div className="print-field">
                  <div className="print-field-caption">{t("PrintMargins")}</div>
                  <div className="print-margins">
                    {marginField("top", "PrintMarginTop")}
                    {marginField("right", "PrintMarginRight")}
                    {marginField("bottom", "PrintMarginBottom")}
                    {marginField("left", "PrintMarginLeft")}
                  </div>
                </div>
              </Group>

              <Group title={t("PrintGroupSize")} tutorialId="print-group-size">
                <Field id="print-sizing-mode" label={t("PrintSizingMode")}>
                  <select
                    id="print-sizing-mode"
                    className="form-select form-select-sm"
                    data-tutorial-id="print-sizing-mode"
                    value={settings.sizing.mode}
                    onChange={(e) => update((s) => ({ ...s, sizing: { ...s.sizing, mode: e.target.value as PrintSettings["sizing"]["mode"] } }))}
                  >
                    <option value="fitPage">{t("PrintSizingFitPage")}</option>
                    <option value="fixed">{t("PrintSizingFixed")}</option>
                  </select>
                </Field>
                {fixedSizing && (
                  <Field id="print-font-size" label={t("PrintFontSize")}>
                    <NumberField
                      id="print-font-size"
                      label={t("PrintFontSize")}
                      tutorialId="print-font-size"
                      value={settings.sizing.fontSizePt}
                      min={PRINT_MIN_FONT_PT}
                      max={PRINT_MAX_FONT_PT}
                      step={0.5}
                      onCommit={(value) => update((s) => ({ ...s, sizing: { ...s.sizing, fontSizePt: value } }))}
                    />
                  </Field>
                )}
              </Group>

              <Group title={t("PrintGroupColumns")} tutorialId="print-group-columns">
                {!fixedSizing && (
                  <Field id="print-columns-mode" label={t("PrintColumnsMode")}>
                    <select
                      id="print-columns-mode"
                      className="form-select form-select-sm"
                      data-tutorial-id="print-columns-mode"
                      value={settings.columns.mode}
                      onChange={(e) => update((s) => ({ ...s, columns: { ...s.columns, mode: e.target.value as PrintSettings["columns"]["mode"] } }))}
                    >
                      <option value="auto">{t("PrintColumnsAuto")}</option>
                      <option value="fixed">{t("PrintColumnsFixed")}</option>
                    </select>
                  </Field>
                )}
                <Field id="print-column-count" label={fixedSizing ? t("PrintColumnsMode") : t("PrintColumnCount")}>
                  <select
                    id="print-column-count"
                    className="form-select form-select-sm"
                    data-tutorial-id="print-column-count"
                    value={settings.columns.count}
                    onChange={(e) => update((s) => ({ ...s, columns: { ...s.columns, count: Number(e.target.value) } }))}
                  >
                    {Array.from({ length: PRINT_MAX_COLUMNS - PRINT_MIN_COLUMNS + 1 }, (_, i) => PRINT_MIN_COLUMNS + i).map((count) => (
                      <option key={count} value={count}>
                        {count}
                      </option>
                    ))}
                  </select>
                </Field>
                {fixedSizing && <div className="print-hint">{t("PrintColumnsFixedHint")}</div>}
                <Check
                  id="print-column-break-line"
                  label={t("CvColumnBreakLine")}
                  checked={view.columnBreak === "LINE"}
                  disabled={settings.columns.count < 2}
                  onChange={(checked) => setView({ columnBreak: checked ? "LINE" : "SECTION" })}
                />
              </Group>

              <Group title={t("PrintGroupTitleMeta")} tutorialId="print-group-title-meta">
                <Check
                  id="print-show-title"
                  label={t("PrintTitle")}
                  checked={!view.hideTitle}
                  onChange={(checked) => setView({ hideTitle: !checked })}
                />
                <Check
                  id="print-show-meta"
                  label={t("ShowOtherMetadata")}
                  checked={!view.hideMeta}
                  onChange={(checked) => setView({ hideMeta: !checked })}
                />
                <Check
                  id="print-show-music-meta"
                  label={t("CvKeyTimeTempo")}
                  checked={!view.hideMusicMeta}
                  onChange={(checked) => setView({ hideMusicMeta: !checked })}
                />
                <Field id="print-meta-layout" label={t("MetaLayoutPanel")}>
                  <select
                    id="print-meta-layout"
                    className="form-select form-select-sm"
                    value={view.metaLayout}
                    onChange={(e) => setView({ metaLayout: e.target.value as PrintSettings["view"]["metaLayout"] })}
                  >
                    {SONG_META_LAYOUT_CHOICES.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {t(choice.label)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Check
                  id="print-music-beside-title"
                  label={t("MetaMusicBesideTitle")}
                  checked={view.musicBesideTitle}
                  onChange={(checked) => setView({ musicBesideTitle: checked })}
                />
                <Check
                  id="print-hide-meta-labels"
                  label={t("MetaHideLabels")}
                  checked={view.hideMetaLabels}
                  onChange={(checked) => setView({ hideMetaLabels: checked })}
                />
              </Group>

              <Group title={t("PrintGroupSectionLabels")} tutorialId="print-group-section-labels">
                <Field id="print-tag-mode" label={t("PrintSectionLabels")}>
                  <select
                    id="print-tag-mode"
                    className="form-select form-select-sm"
                    value={view.tagMode}
                    onChange={(e) => setView({ tagMode: e.target.value as PrintSettings["view"]["tagMode"] })}
                  >
                    <option value="VISIBLE">{t("CvTagFull")}</option>
                    <option value="ABBREV">{t("CvTagShort")}</option>
                    <option value="HIDDEN">{t("CvTagNone")}</option>
                  </select>
                </Field>
                <Check
                  id="print-tag-inline"
                  label={t("CvSectionTagsInline")}
                  checked={view.tagInline}
                  disabled={view.tagMode === "HIDDEN"}
                  onChange={(checked) => setView({ tagInline: checked })}
                />
              </Group>

              <Group title={t("PrintGroupLayout")} tutorialId="print-group-layout">
                <Field id="print-wrap-mode" label={t("PrintWrapMode")}>
                  <select
                    id="print-wrap-mode"
                    className="form-select form-select-sm"
                    value={view.wrapMode}
                    onChange={(e) => setView({ wrapMode: e.target.value as PrintSettings["view"]["wrapMode"] })}
                  >
                    <option value="NONE">{t("CvWrapNone")}</option>
                    <option value="WRAP">{t("CvWrapLong")}</option>
                    <option value="REFLOW">{t("CvWrapReflow")}</option>
                  </select>
                </Field>
                {fixedSizing && view.wrapMode === "NONE" && <div className="print-hint">{t("PrintWrapAlwaysOnPaper")}</div>}
                <Field id="print-abc-mode" label={t("PrintAbcMode")}>
                  <select
                    id="print-abc-mode"
                    className="form-select form-select-sm"
                    value={view.abcMode}
                    onChange={(e) => setView({ abcMode: e.target.value as PrintSettings["view"]["abcMode"] })}
                  >
                    <option value="NOTATION">{t("PrintAbcNotation")}</option>
                    <option value="CHORDS">{t("CvAbcChordsToggle")}</option>
                  </select>
                </Field>
              </Group>

              <Group title={t("PrintGroupInstructions")} tutorialId="print-group-instructions">
                <Field id="print-instructions" label={t("PrintInstructions")}>
                  <select
                    id="print-instructions"
                    className="form-select form-select-sm"
                    data-tutorial-id="print-instructions"
                    value={settings.instructions}
                    onChange={(e) => update((s) => ({ ...s, instructions: e.target.value as PrintInstructionsMode }))}
                  >
                    {instructionChoices.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Check
                  id="print-use-colours"
                  label={t("UseSongTextColours")}
                  tutorialId="print-use-colours"
                  checked={settings.useColours}
                  onChange={(checked) => update((s) => ({ ...s, useColours: checked }))}
                />
              </Group>

              <Group title={t("PrintGroupChords")} tutorialId="print-group-chords">
                <Field id="print-chord-diagrams" label={t("CvChordBox")}>
                  <select
                    id="print-chord-diagrams"
                    className="form-select form-select-sm"
                    data-tutorial-id="print-chord-diagrams"
                    value={chords.chordBoxType}
                    onChange={(e) => setChords({ chordBoxType: e.target.value as PrintSettings["chords"]["chordBoxType"] })}
                  >
                    <option value="">{t("CvChordsInline")}</option>
                    <option value="GUITAR">{t("CvChordsGuitar")}</option>
                    <option value="PIANO">{t("CvChordsPiano")}</option>
                    <option value="NO_CHORDS">{t("CvChordsNone")}</option>
                  </select>
                </Field>
                <Field id="print-chord-mode" label={t("PrintChordNotation")}>
                  <select
                    id="print-chord-mode"
                    className="form-select form-select-sm"
                    value={chords.chordMode}
                    onChange={(e) => setChords({ chordMode: Number(e.target.value) })}
                  >
                    {CHORD_MODE_CHOICES.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Check
                  id="print-subscript"
                  label={t("SuperscriptChords")}
                  checked={chords.subscript}
                  onChange={(checked) => setChords({ subscript: checked })}
                />
                <Check
                  id="print-bb"
                  label={t("ProfileSettingPrintEnglishNoteNames")}
                  checked={chords.bb}
                  onChange={(checked) => setChords({ bb: checked })}
                />
                <Check
                  id="print-simplified"
                  label={t("CvSimplifyChords")}
                  checked={chords.simplified}
                  onChange={(checked) => setChords({ simplified: checked })}
                />
                <Check
                  id="print-no-sec-dup"
                  label={t("CvNoSectionChordRepeat")}
                  checked={chords.noSecChordDup}
                  onChange={(checked) => setChords({ noSecChordDup: checked })}
                />
                <Check
                  id="print-auto-tone"
                  label={t("PrintAutoTone")}
                  checked={chords.autoTone}
                  onChange={(checked) => setChords({ autoTone: checked })}
                />
                {(data.transpose !== 0 || data.capo !== 0) && (
                  <div className="print-hint" data-tutorial-id="print-transpose-info">
                    {t("PrintTransposeReadout")
                      .replace("{0}", `${data.transpose > 0 ? "+" : ""}${data.transpose}`)
                      .replace("{1}", String(data.capo))
                      .replace("{2}", `${netShift > 0 ? "+" : ""}${netShift}`)}
                  </div>
                )}
              </Group>

              <Group title={t("PrintGroupSaving")} tutorialId="print-group-defaults">
                <Check
                  id="print-save-on-print"
                  label={canSavePdf ? t("PrintSaveOnPrintOrPdf") : t("PrintSaveOnPrint")}
                  checked={saveOnPrint}
                  tutorialId="print-save-on-print"
                  onChange={setSaveOnPrint}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary print-save-now"
                  data-tutorial-id="print-save-now"
                  disabled={!unsaved}
                  onClick={saveSettings}
                >
                  <i className={`fa ${unsaved ? "fa-save" : "fa-check"}`} aria-hidden="true"></i>
                  {unsaved ? t("PrintSaveNow") : t("PrintSettingsSaved")}
                </button>
                <div className="print-hint">{t("PrintSavedSettingsHint")}</div>
              </Group>
            </aside>
          </GroupFoldContext.Provider>
        )}

        <div className="print-preview-area" ref={previewRef} data-tutorial-id="print-preview">
          <div className={`print-sheets${busy ? " print-sheets-busy" : ""}`}>
            {pages.map((page, index) => (
              <div
                key={index}
                className="print-sheet-slot"
                data-print-page={index + 1}
                style={
                  {
                    "--print-scale": scale,
                    "--page-w": `${pageMm.width}mm`,
                    "--page-h": `${pageMm.height}mm`,
                    "--margin-top": `${margins.top}mm`,
                    "--margin-right": `${margins.right}mm`,
                    "--margin-bottom": `${margins.bottom}mm`,
                    "--margin-left": `${margins.left}mm`,
                  } as React.CSSProperties
                }
              >
                <div className="print-sheet">
                  <Sheet content={page} label={t("PrintPageLabel").replace("{0}", String(index + 1))} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* The renderer host: off screen with a real layout width, never display:none. */}
      <div
        className="print-source editor-iframe-container"
        aria-hidden="true"
        style={{ width: `${Math.round(content.width)}px`, height: `${Math.round(content.height)}px` }}
      >
        <div className="editor print-editor-area" ref={hostRef} tabIndex={-1} />
        <div ref={chordSelectorRef} dangerouslySetInnerHTML={{ __html: CHORDSEL_MARKUP }} />
      </div>
    </div>
  );
};

export default PrintWindow;
