import React, { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  clickVerse,
  formatBibleReference,
  inVerseRange,
  parseBibleReference,
  passageMessage,
  searchBible,
  searchMatches,
  type BibleBook,
  type BibleText,
  type PassageOptions,
  type VerseRange,
} from "../../../../common/bible";
import { isNewTestamentBook } from "../../../../common/bible-books";
import type { MessageDocument } from "../../../../common/message-document";
import { useLocalization } from "../../../localization/LocalizationContext";
import { useTooltips, type TooltipKey } from "../../../localization/TooltipContext";
import { installedBibles, openBible, subscribeBibles } from "../../../services/bible/bibleStore";
import { BibleManager } from "./BibleManager";

interface BiblePanelProps {
  autoFocus: boolean;
  onInsert: (document: MessageDocument) => void;
  onReplace: (document: MessageDocument) => void;
  /** The selected passage, before it is put into the message. */
  onOffer: (offer: PassageOffer | null) => void;
}

export interface PassageOffer {
  reference: string;
  document: MessageDocument;
}

type View = "books" | "chapters" | "verses" | "results" | "manage";

interface PanelMemory extends PassageOptions {
  bible: string;
  book: number;
  chapter: number;
}

const MEMORY_KEY = "pp-bible-panel";
const DEFAULTS: PanelMemory = { bible: "", book: 0, chapter: 0, verseNumbers: true, verseLines: false };

function readMemory(): PanelMemory {
  try {
    const stored = JSON.parse(localStorage.getItem(MEMORY_KEY) ?? "{}") as Record<string, unknown> | null;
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

/** Finds a passage by reference, by words or by browsing, and turns it into a message. */
export const BiblePanel: React.FC<BiblePanelProps> = ({ autoFocus, onInsert, onReplace, onOffer }) => {
  const { t } = useLocalization();
  const { tt, tl } = useTooltips();
  const bibles = useSyncExternalStore(subscribeBibles, installedBibles);
  const [memory, setMemory] = useState(readMemory);
  const [bible, setBible] = useState<BibleText | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>(memory.book && memory.chapter ? "verses" : "books");
  const [query, setQuery] = useState("");
  const [ranges, setRanges] = useState<readonly VerseRange[]>([]);
  const searchInput = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const remember = (change: Partial<PanelMemory>) => {
    const next = { ...memory, ...change };
    setMemory(next);
    try {
      localStorage.setItem(MEMORY_KEY, JSON.stringify(next));
    } catch {
      // Only a convenience
    }
  };

  const wantedId = bibles?.find(({ id }) => id === memory.bible)?.id ?? bibles?.[0]?.id;
  useEffect(() => {
    if (!wantedId) return;
    let current = true;
    void openBible(wantedId)
      .catch((error) => {
        console.warn("Bible", "Could not be opened", error);
        return null;
      })
      .then((opened) => {
        if (!current) return;
        setBible(opened);
        setFailed(!opened);
      });
    return () => {
      current = false;
    };
    // `bibles` too: a text imported again under the same name is another one
  }, [wantedId, bibles]);

  const ready = !!bible && bible.id === wantedId;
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
  const offer = useMemo(
    () =>
      ready && bible && passage
        ? { reference: formatBibleReference(bible, passage), document: passageMessage(bible, passage, { verseNumbers, verseLines }) }
        : null,
    [ready, bible, passage, verseNumbers, verseLines]
  );
  useEffect(() => {
    onOffer(offer);
    return () => onOffer(null);
  }, [offer, onOffer]);

  const deferredQuery = useDeferredValue(query);
  const results = useMemo(
    () => (ready && shown === "results" ? searchBible(bible, deferredQuery) : { hits: [], total: 0 }),
    [ready, bible, shown, deferredQuery]
  );

  useLayoutEffect(() => {
    const list = scroller.current;
    if (!list) return;
    const target = shown === "verses" ? list.querySelector("[aria-pressed='true']") : null;
    if (target) target.scrollIntoView({ block: "center" });
    else list.scrollTop = 0;
    // Only when another list is shown, not at every click on a verse
  }, [shown, memory.book, memory.chapter, ready]);

  const search = (text: string) => {
    setQuery(text);
    if (!ready) return;
    const found = parseBibleReference(bible.books, text);
    if (found) {
      remember({ book: found.book, chapter: found.ranges[0]?.from.chapter ?? 0 });
      setRanges(found.ranges);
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
  const take = (deliver: (document: MessageDocument) => void) => {
    if (offer) deliver(offer.document);
  };

  if (!bibles) return <div className="message-side-empty" aria-busy="true" />;
  if (bibles.length === 0 || shown === "manage") {
    return (
      <>
        {bibles.length > 0 && (
          <nav className="bible-path">
            <button type="button" onClick={() => setView("books")}>
              <i className="fa fa-angle-left" /> {t("BibleBack")}
            </button>
          </nav>
        )}
        <BibleManager
          bibles={bibles}
          onAdded={(id) => {
            remember({ bible: id });
            setView("books");
          }}
        />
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
              take(onInsert);
            }}
          />
        </label>
        <div className="bible-translation">
          <select
            title={tt("bible_translation")}
            aria-label={tl("bible_translation")}
            value={wantedId}
            onChange={(event) => remember({ bible: event.target.value })}
          >
            {bibles.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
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
        {failed && <div className="bible-manager-error">{t("BibleErrorStorage")}</div>}
        {!ready && !failed && (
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
        {shown === "verses" && book && (
          <div className="bible-verses">
            {book.chapters[chapter - 1].map((text, index) => {
              const position = { chapter, verse: index + 1 };
              return (
                <button
                  key={index}
                  type="button"
                  aria-pressed={valid.some((range) => inVerseRange(range, position))}
                  onClick={(event) => setRanges(clickVerse(book, valid, position, event.ctrlKey || event.metaKey))}
                >
                  <sup>{index + 1}</sup> {text || <em>{t("BibleVerseMissing")}</em>}
                </button>
              );
            })}
          </div>
        )}
        {shown === "results" && ready && (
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
                  <Highlighted text={hit.text} query={deferredQuery} />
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
      {ready && passage && shown === "verses" && (
        <div className="bible-actions" data-tutorial-id="message-bible-actions">
          <div className="bible-actions-row">
            <b>{formatBibleReference(bible, passage)}</b>
            {option("verseNumbers", "bible_verse_numbers", <i className="fa fa-superscript" />)}
            {option("verseLines", "bible_verse_lines", <i className="fa fa-list-ol" />)}
          </div>
          <div className="bible-actions-row">
            <button type="button" className="message-button" title={tt("bible_insert")} onClick={() => take(onInsert)}>
              {t("BibleInsert")}
            </button>
            <button type="button" className="message-button message-button-primary" title={tt("bible_replace")} onClick={() => take(onReplace)}>
              {t("BibleReplace")}
            </button>
          </div>
        </div>
      )}
      {ready && !passage && shown === "verses" && <p className="bible-hint">{t("BibleSelectHint")}</p>}
    </div>
  );
};
