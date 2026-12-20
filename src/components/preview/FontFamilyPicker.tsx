import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { buildFontRows, type FontRow } from "../../../common/system-fonts";
import { useLocalization } from "../../localization/LocalizationContext";
import "./FontFamilyPicker.css";

/** Row height in px; the list is windowed, so only the rows in view are drawn (and load their font). */
const ROW_HEIGHT = 32;
const OVERSCAN = 4;
const MAX_LIST_HEIGHT = 288;
const SEARCH_HEIGHT = 44;
const SCREEN_MARGIN = 8;
const MIN_POPUP_WIDTH = 240;

interface FontFamilyPickerProps {
  value: string;
  /** Bundled and well-known families, shown first. */
  recommended: readonly string[];
  /** Every family known (includes the recommended ones). */
  all: readonly string[];
  onChange: (family: string) => void;
  /** Called while the list opens, inside the user's gesture (a browser may then ask for font access). */
  onOpen?: () => void;
  className?: string;
}

interface PopupPlacement {
  left: number;
  width: number;
  /** Distance from the top of the viewport; absent when the popup opens upwards. */
  top?: number;
  /** Distance from the bottom of the viewport; present when the popup opens upwards. */
  bottom?: number;
  listHeight: number;
}

/** CSS font-family value for one family name, with a generic fallback. */
export function fontFamilyStyle(family: string): string {
  return `"${family.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}", sans-serif`;
}

function isSelectable(row: FontRow | undefined): boolean {
  return row !== undefined && (row.kind === "font" || row.kind === "typed");
}

/** What the highlight is tied to: a font, or the typed name; stays put when the rows around it change. */
function rowKey(row: FontRow | undefined): string | null {
  if (row?.kind === "font") return `font:${row.family.toLowerCase()}`;
  if (row?.kind === "typed") return "typed";
  return null;
}

function placePopup(anchor: HTMLElement, rowCount: number): PopupPlacement {
  const rect = anchor.getBoundingClientRect();
  const width = Math.min(Math.max(rect.width, MIN_POPUP_WIDTH), window.innerWidth - 2 * SCREEN_MARGIN);
  const left = Math.max(SCREEN_MARGIN, Math.min(rect.left, window.innerWidth - width - SCREEN_MARGIN));
  const wanted = Math.min(MAX_LIST_HEIGHT, rowCount * ROW_HEIGHT);
  const below = window.innerHeight - rect.bottom - SCREEN_MARGIN - SEARCH_HEIGHT;
  const above = rect.top - SCREEN_MARGIN - SEARCH_HEIGHT;
  if (below >= Math.min(wanted, 4 * ROW_HEIGHT) || below >= above) {
    return { left, width, top: rect.bottom + 2, listHeight: Math.max(ROW_HEIGHT, Math.min(wanted, below)) };
  }
  return { left, width, bottom: window.innerHeight - rect.top + 2, listHeight: Math.max(ROW_HEIGHT, Math.min(wanted, above)) };
}

/**
 * Font family chooser with a search box: a button showing the current font in its own face, and a
 * popup listing the recommended fonts first, then every other one. Typing narrows the list (any
 * order of words, accents ignored); a name the list does not know can be used as typed.
 */
export const FontFamilyPicker: React.FC<FontFamilyPickerProps> = ({ value, recommended, all, onChange, onOpen, className }) => {
  const { t } = useLocalization();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [placement, setPlacement] = useState<PopupPlacement | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => buildFontRows(recommended, all, query), [recommended, all, query]);
  const activeIndex = useMemo(() => (activeKey === null ? -1 : rows.findIndex((row) => rowKey(row) === activeKey)), [activeKey, rows]);

  const firstSelectable = useCallback((list: readonly FontRow[]) => list.findIndex((row) => isSelectable(row)), []);
  const currentIndex = useCallback(
    (list: readonly FontRow[]) => list.findIndex((row) => row.kind === "font" && row.family.toLowerCase() === value.toLowerCase()),
    [value]
  );

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  }, []);

  const openList = useCallback(() => {
    onOpen?.();
    setQuery("");
    const initial = buildFontRows(recommended, all, "");
    const selected = currentIndex(initial);
    setActiveKey(rowKey(initial[selected >= 0 ? selected : firstSelectable(initial)]));
    // Start with the current font in the middle of the view
    setScrollTop(selected >= 0 ? Math.max(0, selected * ROW_HEIGHT - MAX_LIST_HEIGHT / 2) : 0);
    setOpen(true);
  }, [all, currentIndex, firstSelectable, onOpen, recommended]);

  // Place the popup before it is painted, and again when the window or the list changes size
  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    const update = () => buttonRef.current && setPlacement(placePopup(buttonRef.current, rows.length));
    // A scrolling panel moves the button: the popup follows (its own list scrolling does not count)
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && popupRef.current?.contains(event.target))) update();
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, rows.length]);

  const popupVisible = open && placement !== null;

  // The search box exists only once the popup is placed, so it takes the focus then
  useEffect(() => {
    if (popupVisible) inputRef.current?.focus({ preventScroll: true });
  }, [popupVisible]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (popupRef.current?.contains(target) || buttonRef.current?.contains(target))) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  // Apply the remembered scroll position once the list exists (it is not rendered while closed)
  useLayoutEffect(() => {
    if (open && placement && listRef.current) listRef.current.scrollTop = scrollTop;
    // Only when the popup appears: later scrolling comes from the list itself
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, placement === null]);

  const keepVisible = useCallback((index: number) => {
    const list = listRef.current;
    if (!list || index < 0) return;
    const top = index * ROW_HEIGHT;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + ROW_HEIGHT > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW_HEIGHT - list.clientHeight;
  }, []);

  // The list may grow while open (a browser lists the installed fonts once allowed): the highlighted
  // font keeps its highlight and stays in view
  useLayoutEffect(() => {
    if (open) keepVisible(activeIndex);
    // Only when the rows change: moving the highlight scrolls by itself
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  const moveActive = useCallback(
    (delta: number | "first" | "last") => {
      const selectable = rows.map((row, index) => (isSelectable(row) ? index : -1)).filter((index) => index >= 0);
      if (selectable.length === 0) return;
      const position = selectable.indexOf(activeIndex);
      let next: number;
      if (delta === "first") next = 0;
      else if (delta === "last") next = selectable.length - 1;
      else next = Math.max(0, Math.min(selectable.length - 1, (position < 0 ? (delta > 0 ? -1 : selectable.length) : position) + delta));
      setActiveKey(rowKey(rows[selectable[next]]));
      keepVisible(selectable[next]);
    },
    [activeIndex, keepVisible, rows]
  );

  const choose = useCallback(
    (row: FontRow | undefined) => {
      if (!row || (row.kind !== "font" && row.kind !== "typed")) return;
      onChange(row.family);
      close(true);
    },
    [close, onChange]
  );

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const pageSize = Math.max(1, Math.floor(MAX_LIST_HEIGHT / ROW_HEIGHT) - 1);
    switch (event.key) {
      case "ArrowDown":
        moveActive(1);
        break;
      case "ArrowUp":
        moveActive(-1);
        break;
      case "PageDown":
        moveActive(pageSize);
        break;
      case "PageUp":
        moveActive(-pageSize);
        break;
      case "Home":
        if (event.ctrlKey) moveActive("first");
        else return;
        break;
      case "End":
        if (event.ctrlKey) moveActive("last");
        else return;
        break;
      case "Enter":
        choose(rows[activeIndex]);
        break;
      case "Escape":
        close(true);
        break;
      case "Tab":
        close(false);
        return;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const onQueryChange = (text: string) => {
    setQuery(text);
    const next = buildFontRows(recommended, all, text);
    // A search puts its best match first; clearing it goes back to the current font
    setActiveKey(rowKey(next[text.trim() ? firstSelectable(next) : Math.max(currentIndex(next), firstSelectable(next))]));
    setScrollTop(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  const onButtonKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openList();
    }
  };

  const listHeight = placement?.listHeight ?? MAX_LIST_HEIGHT;
  const firstRow = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const lastRow = Math.min(rows.length, Math.ceil((scrollTop + listHeight) / ROW_HEIGHT) + OVERSCAN);
  const optionId = (index: number) => `${id}-option-${index}`;

  const renderRow = (row: FontRow, index: number) => {
    const style: React.CSSProperties = { top: index * ROW_HEIGHT, height: ROW_HEIGHT };
    switch (row.kind) {
      case "header":
        return (
          <div key={`header-${row.section}`} className="font-picker-heading" role="presentation" style={style}>
            {row.section === "recommended" ? t("FontRecommended") : t("FontAllFonts")}
          </div>
        );
      case "empty":
        return (
          <div key="empty" className="font-picker-empty" role="presentation" style={style}>
            {t("FontNoMatch")}
          </div>
        );
      case "typed":
        return (
          <div
            key="typed"
            id={optionId(index)}
            role="option"
            aria-selected={false}
            className={`font-picker-option font-picker-typed${index === activeIndex ? " active" : ""}`}
            style={style}
            onMouseMove={() => index !== activeIndex && setActiveKey(rowKey(row))}
            onClick={() => choose(row)}
          >
            <i className="fa fa-pencil" aria-hidden="true" />
            <span className="font-picker-name">{t("FontUseTyped").replace("{0}", row.family)}</span>
          </div>
        );
      default: {
        const selected = row.family.toLowerCase() === value.toLowerCase();
        return (
          <div
            key={`font-${index}-${row.family}`}
            id={optionId(index)}
            role="option"
            aria-selected={selected}
            className={`font-picker-option${index === activeIndex ? " active" : ""}${selected ? " selected" : ""}`}
            style={style}
            onMouseMove={() => index !== activeIndex && setActiveKey(rowKey(row))}
            onClick={() => choose(row)}
          >
            <span className="font-picker-name" style={{ fontFamily: fontFamilyStyle(row.family) }}>
              {row.family}
            </span>
            {selected && <i className="fa fa-check" aria-hidden="true" />}
          </div>
        );
      }
    }
  };

  const popup =
    open && placement
      ? createPortal(
          <div
            ref={popupRef}
            className="font-picker-popup"
            style={{ left: placement.left, width: placement.width, top: placement.top, bottom: placement.bottom }}
          >
            <input
              ref={inputRef}
              type="search"
              className="font-picker-search"
              value={query}
              placeholder={t("FontSearch")}
              aria-label={t("FontSearch")}
              role="combobox"
              aria-expanded="true"
              aria-controls={`${id}-list`}
              aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="done"
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={onSearchKeyDown}
            />
            <div
              ref={listRef}
              id={`${id}-list`}
              className="font-picker-list"
              role="listbox"
              style={{ height: Math.min(listHeight, Math.max(ROW_HEIGHT, rows.length * ROW_HEIGHT)) }}
              onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            >
              <div className="font-picker-rows" style={{ height: rows.length * ROW_HEIGHT }}>
                {rows.slice(firstRow, lastRow).map((row, offset) => renderRow(row, firstRow + offset))}
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`form-control form-control-sm font-picker-button ${className ?? ""}`}
        style={{ fontFamily: fontFamilyStyle(value) }}
        aria-label={t("Font")}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={value}
        onClick={() => (open ? close(false) : openList())}
        onKeyDown={onButtonKeyDown}
      >
        <span className="font-picker-name">{value}</span>
        <i className="fa fa-caret-down" aria-hidden="true" />
      </button>
      {popup}
    </>
  );
};
