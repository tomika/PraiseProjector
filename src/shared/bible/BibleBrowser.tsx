import React, { useDeferredValue, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  clickVerse,
  formatBibleReference,
  inVerseRange,
  parseBibleReference,
  searchBible,
  searchMatches,
  type BibleBook,
  type BibleInfo,
  type BiblePassage,
  type BibleText,
  type PassageOptions,
  type VerseRange,
} from "../../../common/bible";
import { isNewTestamentBook } from "../../../common/bible-books";
import { HostFailed } from "../message/HostFailed";
import { useLocalization } from "../../localization/LocalizationContext";
import { useTooltips, type TooltipKey } from "../../localization/tooltipTexts";
import type { BibleSearchResult, BibleSource } from "../../services/bible/bibleSource";
import "../message/MessageEditor.css";

/** Bibles of one place; more groups are named in the list. */
export interface BibleGroup {
  /** Distinguishes the same translation in two groups; "" for the only one. */
  key: string;
  label?: string;
  source: BibleSource;
}

export interface ChosenPassage {
  group: string;
  bible: BibleText;
  passage: BiblePassage;
  options: PassageOptions;
  reference: string;
}

interface BibleBrowserProps {
  groups: readonly BibleGroup[];
  /** Where this device remembers the place and the options (localStorage). */
  memoryKey: string;
  autoFocus: boolean;
  /** The selected passage; null when there is none. */
  onChoose: (chosen: ChosenPassage | null) => void;
  /** Enter in the search field, with a passage selected. */
  onConfirm: () => void;
  /** Stands under the options of the selected passage. */
  actions?: React.ReactNode;
  /** What is done with the passage by one button: it stands beside the options, also before a passage is selected. */
  confirm?: React.ReactNode;
  /** Stands over the row of `confirm`. */
  notice?: React.ReactNode;
  /** Adding and removing Bibles, where that is possible. */
  manage?: (bibles: readonly BibleInfo[], onAdded: (id: string) => void) => React.ReactNode;
  /** What stands there without a Bible, when they cannot be managed here. */
  empty?: React.ReactNode;
}

type View = "books" | "chapters" | "verses" | "results" | "manage";

interface PanelMemory extends PassageOptions {
  bible: string;
  book: number;
  chapter: number;
}

const DEFAULTS: PanelMemory = { bible: "", book: 0, chapter: 0, verseNumbers: true, verseLines: false };

function readMemory(memoryKey: string): PanelMemory {
  try {
    const stored = JSON.parse(localStorage.getItem(memoryKey) ?? "{}") as Record<string, unknown> | null;
    const entries = Object.entries(DEFAULTS).map(([key, value]) => [key, typeof stored?.[key] === typeof value ? stored![key] : value]);
    return Object.fromEntries(entries) as PanelMemory;
  } catch {
    return DEFAULTS;
  }
}

const Highlighted: React.FC<{ text: string; query: string }> = ({ text, query }) => {
  const parts: React.ReactNode[] = [];
  let end = 0;
  for (const [from, to] of searchMatches(text, query)) {
    parts.push(text.slice(end, from), <mark key={from}>{text.slice(from, to)}</mark>);
    end = to;
  }
  return (
    <>
      {parts}
      {text.slice(end)}
    </>
  );
};

const NOTHING_FOUND: BibleSearchResult = { hits: [], total: 0 };
/** A host is asked only when the typing has paused. */
const REMOTE_SEARCH_DELAY_MS = 300;

/** The Bibles of the groups; null while none of them is known. */
function useBibles(groups: readonly BibleGroup[]) {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const stops = groups.map(({ source }) => source.subscribe(refresh));
    // A list that arrived between the first drawing and the subscription
    refresh();
    return () => stops.forEach((stop) => stop());
  }, [groups]);
  const lists = groups.map((group) => {
    const infos = group.source.list();
    return { group, infos, entries: (infos ?? []).map((info) => ({ group, info, value: group.key ? `${group.key}:${info.id}` : info.id })) };
  });
  return { lists, entries: lists.flatMap(({ entries }) => entries), pending: lists.some(({ infos }) => !infos) };
}

/** Finds a passage by reference, by words or by browsing. */
export const BibleBrowser: React.FC<BibleBrowserProps> = ({
  groups,
  memoryKey,
  autoFocus,
  onChoose,
  onConfirm,
  actions,
  confirm,
  notice,
  manage,
  empty,
}) => {
  const { t } = useLocalization();
  const { tt, tl } = useTooltips();
  const { lists, entries, pending } = useBibles(groups);
  const [memory, setMemory] = useState(() => readMemory(memoryKey));
  /** The Bible in use although another one is remembered, whose group is not listed (yet). */
  const [held, setHeld] = useState<string | null>(null);
  const [opened, setOpened] = useState<{ value: string; bible: BibleText } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View>(memory.book && memory.chapter ? "verses" : "books");
  const [query, setQuery] = useState("");
  const [ranges, setRanges] = useState<readonly VerseRange[]>([]);
  /** The passage typed in last, to be brought into view. */
  const [typed, setTyped] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const remember = (change: Partial<PanelMemory>) => {
    if (change.bible !== undefined) setHeld(null);
    else hold();
    const next = { ...memory, ...change };
    setMemory(next);
    try {
      localStorage.setItem(memoryKey, JSON.stringify(next));
    } catch {
      // Only a convenience
    }
  };

  const wanted = entries.find(({ value }) => value === held) ?? entries.find(({ value }) => value === memory.bible) ?? entries.at(0);
  const wantedValue = wanted?.value;
  /** A host's list that arrives late must not change the text while a passage is being chosen. */
  const hold = () => {
    if (wantedValue !== undefined && wantedValue !== memory.bible) setHeld(wantedValue);
  };
  const wantedInfo = wanted?.info;
  const source = wanted?.group.source;
  useEffect(() => {
    if (!source || !wantedValue || !wantedInfo) return;
    let current = true;
    void source
      .open(wantedInfo.id)
      .catch((error) => {
        console.warn("Bible", "Could not be opened", error);
        return null;
      })
      .then((bible) => {
        if (!current) return;
        setOpened(bible && { value: wantedValue, bible });
        setFailed(!bible);
      });
    return () => {
      current = false;
    };
    // `wantedInfo` too: a text imported again under the same name is another one
  }, [source, wantedValue, wantedInfo, attempt]);

  const bible = opened?.bible ?? null;
  const ready = !!bible && opened?.value === wantedValue;
  useEffect(() => {
    if (autoFocus && ready) searchInput.current?.focus();
  }, [autoFocus, ready]);

  const book = ready ? bible.books.find(({ number }) => number === memory.book) : undefined;
  const chapter = book?.chapters[memory.chapter - 1] ? memory.chapter : 0;
  const shown: View = view === "chapters" || view === "verses" ? (!book ? "books" : view === "verses" && !chapter ? "chapters" : view) : view;
  // Another translation may number its verses differently
  const valid = useMemo(
    () =>
      book
        ? ranges.filter(({ from, to }) => [from, to].every(({ chapter: c, verse }) => !!book.chapters[c - 1] && verse <= book.chapters[c - 1].length))
        : [],
    [book, ranges]
  );
  const passage = useMemo(() => (book && valid.length > 0 ? { book: book.number, ranges: valid } : null), [book, valid]);
  const { verseNumbers, verseLines } = memory;
  const group = wanted?.group.key ?? "";
  // Only what can be seen is chosen: not a passage left behind by a search
  const inView = shown === "verses";
  const chosen = useMemo(
    () =>
      ready && bible && passage && inView
        ? { group, bible, passage, options: { verseNumbers, verseLines }, reference: formatBibleReference(bible, passage) }
        : null,
    [ready, bible, passage, inView, group, verseNumbers, verseLines]
  );
  useEffect(() => {
    onChoose(chosen);
    return () => onChoose(null);
  }, [chosen, onChoose]);

  // The text of a host's Bible comes with the chapter that is opened
  const remote = source?.remote;
  const chapterKey = ready && book && chapter ? `${wantedValue} ${book.number}:${chapter}` : "";
  const [arrived, setArrived] = useState<{ key: string; verses: readonly string[] | null } | null>(null);
  const wantsChapter = !!remote && shown === "verses" && arrived?.key !== chapterKey;
  const bookNumber = book?.number;
  useEffect(() => {
    if (!wantsChapter || !remote || !bible || bookNumber === undefined || !chapterKey) return;
    let current = true;
    remote.chapter(bible, bookNumber, chapter).then(
      (verses) => current && setArrived({ key: chapterKey, verses }),
      (error) => {
        console.warn("Bible", "The chapter could not be read from the host", error);
        if (current) setArrived({ key: chapterKey, verses: null });
      }
    );
    return () => {
      current = false;
    };
  }, [wantsChapter, remote, bible, bookNumber, chapter, chapterKey]);
  const verses = !remote ? book?.chapters[chapter - 1] : arrived?.key === chapterKey ? arrived.verses : undefined;

  const deferredQuery = useDeferredValue(query);
  const localResults = useMemo(
    () => (ready && !remote && shown === "results" ? searchBible(bible, deferredQuery) : NOTHING_FOUND),
    [ready, remote, bible, shown, deferredQuery]
  );
  const [remoteResults, setRemoteResults] = useState<{ key: string; found: BibleSearchResult | null } | null>(null);
  const searchKey = remote && ready && shown === "results" ? `${wantedValue} ${query.trim()}` : "";
  useEffect(() => {
    if (!searchKey || !remote || !bible) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      remote.search(bible, query.trim(), abort.signal).then(
        (found) => !abort.signal.aborted && setRemoteResults({ key: searchKey, found }),
        (error) => {
          console.warn("Bible", "The host could not search", error);
          if (!abort.signal.aborted) setRemoteResults({ key: searchKey, found: null });
        }
      );
    }, REMOTE_SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
    // `searchKey` holds the query
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchKey, remote, bible, attempt]);
  /** undefined = still asked for, null = the host did not answer. */
  const results = !remote ? localResults : remoteResults?.key === searchKey ? remoteResults.found : undefined;
  const waiting = shown === "verses" ? verses === undefined : shown === "results" && results === undefined;
  const unanswered = shown === "verses" ? verses === null : shown === "results" && results === null;

  const retry = () => {
    setFailed(false);
    setArrived(null);
    setRemoteResults(null);
    setAttempt((count) => count + 1);
  };
  const unlisted = groups.filter((item) => item.source.failed());
  const retryLists = () => unlisted.forEach((item) => item.source.retry());

  useLayoutEffect(() => {
    const list = scroller.current;
    if (!list) return;
    const target = shown === "verses" ? list.querySelector("[aria-pressed='true']") : null;
    if (target) target.scrollIntoView({ block: "center" });
    else list.scrollTop = 0;
    // When another list is shown or a passage was typed in, not at every click on a verse
  }, [shown, memory.book, memory.chapter, ready, waiting, typed]);

  // A turned screen breaks the lines elsewhere: the chosen verses are brought back
  useEffect(() => {
    const list = scroller.current;
    if (!list) return;
    let width = list.clientWidth;
    const observer = new ResizeObserver(() => {
      if (list.clientWidth === width) return;
      width = list.clientWidth;
      list.querySelector(".bible-verses [aria-pressed='true']")?.scrollIntoView({ block: "center" });
    });
    observer.observe(list);
    return () => observer.disconnect();
    // The list is there once the Bibles are known
  }, [shown, ready]);

  const search = (text: string) => {
    setQuery(text);
    if (!ready) return;
    const found = parseBibleReference(bible.books, text);
    if (found) {
      remember({ book: found.book, chapter: found.ranges[0]?.from.chapter ?? 0 });
      setRanges(found.ranges);
      setTyped(JSON.stringify(found.ranges));
      setView(found.ranges.length > 0 ? "verses" : "chapters");
    } else setView(text.trim() ? "results" : "books");
  };
  const openChapter = (target: BibleBook, number: number) => {
    remember({ book: target.number, chapter: number });
    if (target.number !== memory.book) setRanges([]);
    setView("verses");
  };
  const openBook = (target: BibleBook) => {
    if (target.chapters.length === 1) return openChapter(target, 1);
    remember({ book: target.number, chapter: 0 });
    setRanges([]);
    setView("chapters");
  };

  if (entries.length === 0 && pending) return <div className="message-side-empty" aria-busy="true" />;
  if (entries.length === 0 && !manage) {
    return <div className="message-side-empty">{unlisted.length > 0 ? <HostFailed onRetry={retryLists} /> : empty}</div>;
  }
  if (manage && (entries.length === 0 || shown === "manage")) {
    return (
      <>
        {entries.length > 0 && (
          <nav className="bible-path">
            <button type="button" onClick={() => setView("books")}>
              <i className="fa fa-angle-left" /> {t("BibleBack")}
            </button>
          </nav>
        )}
        {manage(
          entries.map(({ info }) => info),
          (id) => {
            remember({ bible: id });
            setView("books");
          }
        )}
      </>
    );
  }

  const searching = !!query.trim() && !parseBibleReference(bible?.books ?? [], query);
  const option = (key: keyof PassageOptions, tooltip: TooltipKey, content: React.ReactNode) => (
    <button
      type="button"
      className="message-tool"
      title={tt(tooltip)}
      aria-label={tl(tooltip)}
      aria-pressed={memory[key]}
      onClick={() => remember({ [key]: !memory[key] })}
    >
      {content}
    </button>
  );
  const books = (newTestament: boolean) => {
    const group = ready ? bible.books.filter(({ number }) => isNewTestamentBook(number) === newTestament) : [];
    if (group.length === 0) return null;
    return (
      <section>
        <h6>{t(newTestament ? "BibleNewTestament" : "BibleOldTestament")}</h6>
        <div className="bible-grid bible-books">
          {group.map((entry) => (
            <button
              key={entry.number}
              type="button"
              title={entry.long}
              aria-current={entry.number === memory.book || undefined}
              onClick={() => openBook(entry)}
            >
              {entry.short}
            </button>
          ))}
        </div>
      </section>
    );
  };

  return (
    <div className="bible-panel" dir={bible?.rightToLeft ? "rtl" : undefined}>
      <div className="message-side-head">
        <label className="message-search">
          <i className="fa fa-search" />
          <input
            ref={searchInput}
            type="search"
            value={query}
            data-tutorial-id="message-bible-search"
            placeholder={t("BibleSearchPlaceholder")}
            aria-label={t("BibleSearchPlaceholder")}
            onChange={(event) => search(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing || !passage || shown !== "verses") return;
              event.preventDefault();
              onConfirm();
            }}
          />
        </label>
        <div className="bible-translation">
          <select
            title={tt("bible_translation")}
            aria-label={tl("bible_translation")}
            value={wantedValue}
            onChange={(event) => remember({ bible: event.target.value })}
          >
            {lists.map(({ group: { key, label }, entries: options }) => {
              const list = options.map(({ value, info }) => (
                <option key={value} value={value}>
                  {info.title}
                </option>
              ));
              return label && list.length > 0 ? (
                <optgroup key={key} label={label}>
                  {list}
                </optgroup>
              ) : (
                list
              );
            })}
          </select>
          {manage && (
            <button
              type="button"
              className="message-tool"
              title={tt("bible_manage")}
              aria-label={tl("bible_manage")}
              data-tutorial-id="message-bible-manage"
              onClick={() => setView("manage")}
            >
              <i className="fa fa-plus" />
            </button>
          )}
        </div>
      </div>
      {(shown === "chapters" || shown === "verses") && book && (
        <nav className="bible-path">
          <button type="button" onClick={() => setView(searching ? "results" : "books")}>
            {searching ? (
              <>
                <i className="fa fa-angle-left" /> {t("BibleResults")}
              </>
            ) : (
              t("BibleBooks")
            )}
          </button>
          <i className="fa fa-angle-right" />
          <button type="button" aria-current={shown === "chapters" || undefined} onClick={() => setView("chapters")}>
            {book.long}
          </button>
          {shown === "verses" && (
            <span className="bible-chapter-steps">
              <button
                type="button"
                className="message-tool"
                title={tt("bible_previous_chapter")}
                aria-label={tl("bible_previous_chapter")}
                disabled={chapter <= 1}
                onClick={() => openChapter(book, chapter - 1)}
              >
                <i className="fa fa-chevron-left" />
              </button>
              <b>{chapter}</b>
              <button
                type="button"
                className="message-tool"
                title={tt("bible_next_chapter")}
                aria-label={tl("bible_next_chapter")}
                disabled={chapter >= book.chapters.length}
                onClick={() => openChapter(book, chapter + 1)}
              >
                <i className="fa fa-chevron-right" />
              </button>
            </span>
          )}
        </nav>
      )}
      <div className="message-side-scroll" ref={scroller} data-tutorial-id="message-bible-text">
        {(failed || unanswered) &&
          (source?.remote ? <HostFailed onRetry={retry} /> : <div className="bible-manager-error">{t("BibleErrorStorage")}</div>)}
        {shown === "books" && !failed && unlisted.length > 0 && <HostFailed onRetry={retryLists} />}
        {((!ready && !failed) || waiting) && (
          <div className="message-side-empty" aria-busy="true">
            <i className="fa fa-spinner fa-spin" />
          </div>
        )}
        {shown === "books" && (
          <>
            {books(false)}
            {books(true)}
          </>
        )}
        {shown === "chapters" && book && (
          <div className="bible-grid">
            {book.chapters.map((_, index) => (
              <button key={index} type="button" onClick={() => openChapter(book, index + 1)}>
                {index + 1}
              </button>
            ))}
          </div>
        )}
        {shown === "verses" && book && verses && (
          <div className="bible-verses">
            {verses.map((text, index) => {
              const position = { chapter, verse: index + 1 };
              return (
                <button
                  key={index}
                  type="button"
                  aria-pressed={valid.some((range) => inVerseRange(range, position))}
                  onClick={(event) => {
                    hold();
                    setRanges(clickVerse(book, valid, position, event.ctrlKey || event.metaKey));
                  }}
                >
                  <sup>{index + 1}</sup> {text || <em>{t("BibleVerseMissing")}</em>}
                </button>
              );
            })}
          </div>
        )}
        {shown === "results" && ready && results && (
          <div className="bible-verses">
            {results.hits.map((hit) => {
              const position = { chapter: hit.chapter, verse: hit.verse };
              const range = { from: position, to: position };
              return (
                <button
                  key={`${hit.book.number}:${hit.chapter}:${hit.verse}`}
                  type="button"
                  onClick={() => {
                    openChapter(hit.book, hit.chapter);
                    setRanges([range]);
                  }}
                >
                  <b>{formatBibleReference(bible, { book: hit.book.number, ranges: [range] })}</b>
                  <Highlighted text={hit.text} query={remote ? query : deferredQuery} />
                </button>
              );
            })}
            <p className="bible-manager-note">
              {results.total === 0
                ? t("BibleNothingFound")
                : results.total > results.hits.length
                  ? t("BibleMoreResults").replace("{shown}", String(results.hits.length)).replace("{total}", String(results.total))
                  : ""}
            </p>
          </div>
        )}
      </div>
      {ready && shown === "verses" && (passage || confirm) && (
        <div className="bible-actions" data-tutorial-id="message-bible-actions">
          {notice}
          <div className="bible-actions-row">
            {passage ? <b>{formatBibleReference(bible, passage)}</b> : <span className="bible-actions-hint">{t("BibleSelectHint")}</span>}
            {passage && option("verseNumbers", "bible_verse_numbers", <i className="fa fa-superscript" />)}
            {passage && option("verseLines", "bible_verse_lines", <i className="fa fa-list-ol" />)}
            {confirm}
          </div>
          {actions}
        </div>
      )}
      {ready && !passage && !confirm && shown === "verses" && <p className="bible-hint">{t("BibleSelectHint")}</p>}
    </div>
  );
};
