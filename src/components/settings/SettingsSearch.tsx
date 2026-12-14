import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { SONG_LANGUAGE_CODES, songLanguageName } from "../../../common/song-language";
import { simplifyString } from "../../../common/stringTools";
import { useLocalization, type Language } from "../../localization/LocalizationContext";
import { settingsSearchSynonyms } from "./settingsSearchSynonyms";

export interface SettingsSearchResult {
  tab?: string;
  category: string;
  label: string;
  value?: string;
  target: HTMLElement;
}

interface SettingsSearchProps {
  dialogRef: RefObject<HTMLDivElement | null>;
  activeTab: string;
  collapsed: boolean;
  onExpand: () => void;
  selected: SettingsSearchResult | null;
  onSelect: (result: SettingsSearchResult | null) => void;
}

const FIELD_SELECTOR = "input, select, textarea";
const BUTTON_SELECTOR = 'button, a.btn, [role="button"]';
const SEARCH_SELECTOR = `label, legend, h3, h4, h5, h6, [role="group"][aria-label], ${BUTTON_SELECTOR}, ${FIELD_SELECTOR}`;

function labelText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  return Array.from(node.childNodes, (child) =>
    child instanceof Element && child.matches(`${FIELD_SELECTOR}, ${BUTTON_SELECTOR}, svg, [hidden], [aria-hidden="true"]`) ? "" : labelText(child)
  ).join(" ");
}

function fieldValues(element: HTMLElement, language: Language): string[] {
  const field = element instanceof HTMLLabelElement ? element.control : element;
  if (!field || field.hasAttribute("data-settings-search-private")) return [];
  if (field instanceof HTMLSelectElement) {
    return Array.from(field.options, (option) => (option.closest("[hidden]") ? "" : option.label));
  }
  if (field instanceof HTMLTextAreaElement) return field.value.split(/\r?\n/);
  if (field instanceof HTMLInputElement && !field.matches('[type="password"], [type="hidden"], [type="checkbox"], [type="radio"], [type="file"]')) {
    return [field.getAttribute("aria-valuetext") ?? field.value];
  }
  const songLanguages = field.dataset.settingsSearchSongLanguages;
  return songLanguages ? [songLanguages, ...SONG_LANGUAGE_CODES.map((code) => songLanguageName(code, language))] : [];
}

function settingTarget(element: HTMLElement, pane: HTMLElement): HTMLElement {
  if (!(element instanceof HTMLLabelElement)) return element;
  const control = element.control;
  if (!control) return element.closest(".form-group") ?? element;
  if (element.contains(control)) return element;

  // Associate a separate label and input with their shared field row.
  for (let row = element.parentElement; row && row !== pane; row = row.parentElement) {
    if (row.contains(control)) return row.querySelectorAll("label").length === 1 ? row : control;
  }
  return pane.contains(control) ? control : element;
}

function isSearchable(element: HTMLElement, pane: HTMLElement): boolean {
  // Every settings pane is mounted. The pane itself can be inactive, but
  // hidden sections and separate dialogs inside it are outside the search.
  for (let current: HTMLElement | null = element; current && current !== pane; current = current.parentElement) {
    if (current.matches('[hidden], [aria-hidden="true"], [role="dialog"], .modal') || getComputedStyle(current).display === "none") return false;
  }
  return getComputedStyle(element).visibility === "visible";
}

function findSettings(dialog: HTMLElement | null, query: string, language: Language): SettingsSearchResult[] {
  const normalizedQuery = simplifyString(query);
  if (!normalizedQuery || !dialog) return [];
  const words = normalizedQuery.split(" ");
  const matches: { result: SettingsSearchResult; rank: number }[] = [];

  for (const pane of dialog.querySelectorAll<HTMLElement>("[data-settings-category]")) {
    const tab = pane.dataset.settingsTab;
    const category = pane.dataset.settingsCategory ?? "";
    const categoryText = simplifyString(category);
    for (const element of pane.querySelectorAll<HTMLElement>(SEARCH_SELECTOR)) {
      if (element.hasAttribute("data-settings-search-skip")) continue;
      const field = element.matches(FIELD_SELECTOR);
      if ((field || element.hasAttribute("data-settings-search-song-languages")) && (element as HTMLInputElement).labels?.length) continue;
      const text = field ? "" : labelText(element).trim();
      const accessibleName = element.getAttribute("aria-label");
      const name = element.matches(BUTTON_SELECTOR) ? text || accessibleName : accessibleName || text;
      const label = (name || element.title).replace(/\s+/g, " ").trim();
      const normalizedLabel = simplifyString(label);
      const context = `${categoryText} ${normalizedLabel}`;
      const matchRank = (text: string, baseRank: number) => {
        const searchText = `${context} ${text}`;
        if (!words.some((word) => text.includes(word)) || !words.every((word) => searchText.includes(word))) return Infinity;
        if (text === normalizedQuery) return baseRank;
        return baseRank + (text.startsWith(normalizedQuery) ? 1 : 2);
      };

      let value: string | undefined;
      let rank = matchRank(normalizedLabel, 0);
      if (rank === Infinity) {
        for (const option of fieldValues(element, language)) {
          const valueRank = matchRank(simplifyString(option), 3);
          if (valueRank >= rank) continue;
          rank = valueRank;
          value = option.trim();
        }
      }
      if (rank === Infinity) {
        const control = element instanceof HTMLLabelElement ? element.control : element;
        const id = element.dataset.settingsSearchId || control?.id;
        const synonyms = id ? settingsSearchSynonyms.get(id)?.[language] : undefined;
        for (const synonym of synonyms ?? []) rank = Math.min(rank, matchRank(simplifyString(synonym), 6));
      }
      if (rank === Infinity || !isSearchable(element, pane)) continue;

      const target = settingTarget(element, pane);
      matches.push({ result: { tab, category, label, value, target }, rank });
    }
  }

  return matches.sort((a, b) => a.rank - b.rank).map(({ result }) => result);
}

export default function SettingsSearch({ dialogRef, activeTab, collapsed, onExpand, selected, onSelect }: SettingsSearchProps) {
  const { language, t } = useLocalization();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SettingsSearchResult[]>([]);
  const [showResults, setShowResults] = useState(false);
  const expanded = !collapsed && showResults && !!query.trim();
  const selectedIndex = selected
    ? results.findIndex((result) => result.tab === selected.tab && result.target === selected.target && result.label === selected.label)
    : -1;

  useLayoutEffect(() => {
    if (!selected || (selected.tab && selected.tab !== activeTab) || !selected.target.isConnected) return;
    const target = selected.target;
    target.classList.add("settings-search-highlight");
    target.scrollIntoView({ block: "center", inline: "nearest" });
    return () => target.classList.remove("settings-search-highlight");
  }, [selected, activeTab, expanded]);

  useLayoutEffect(() => {
    if (expanded) listRef.current?.children[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [expanded, selectedIndex]);

  const updateQuery = (value: string) => {
    const matches = findSettings(dialogRef.current, value, language);
    setQuery(value);
    setResults(matches);
    setShowResults(true);
    onSelect(matches[0] ?? null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;

    if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      updateQuery("");
    } else if (event.key === "Enter" && expanded && results.length) {
      event.preventDefault();
      event.stopPropagation();
      onSelect(results[Math.max(0, selectedIndex)]);
      setShowResults(false);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && results.length) {
      event.preventDefault();
      event.stopPropagation();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const index = selectedIndex < 0 && direction < 0 ? results.length - 1 : (selectedIndex + direction + results.length) % results.length;
      onSelect(results[index]);
      setShowResults(true);
    }
  };

  const searchLabel = t("SettingsSearch");
  if (collapsed) {
    return (
      <button
        type="button"
        className="settings-nav-toggle"
        aria-label={searchLabel}
        title={searchLabel}
        onClick={() => {
          onExpand();
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
      >
        <i className="fa fa-search fa-fw" aria-hidden="true" />
      </button>
    );
  }

  return (
    <div className="settings-search">
      <div className="settings-search-field">
        <i className="fa fa-search" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          className="form-control form-control-sm"
          placeholder={searchLabel}
          aria-label={searchLabel}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded && results.length > 0}
          aria-controls={expanded && results.length > 0 ? listId : undefined}
          aria-activedescendant={expanded && selectedIndex >= 0 ? `${listId}-${selectedIndex}` : undefined}
          autoComplete="off"
          onFocus={() => setResults(findSettings(dialogRef.current, query, language))}
          onClick={() => setShowResults(true)}
          onChange={(event) => updateQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          value={query}
        />
      </div>
      {expanded &&
        (results.length ? (
          <div className="settings-search-results" id={listId} ref={listRef} role="listbox" aria-label={searchLabel}>
            {results.map((result, index) => (
              <button
                type="button"
                key={index}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={selectedIndex === index}
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onSelect(result);
                  setShowResults(false);
                }}
              >
                <span>{result.label || result.value}</span>
                {result.label && result.value && <small className="settings-search-result-value">{result.value}</small>}
                <small>{result.category}</small>
              </button>
            ))}
          </div>
        ) : (
          <div className="settings-search-empty" role="status">
            {t("SettingsSearchNoResults")}
          </div>
        ))}
    </div>
  );
}
