import { unzipSync } from "fflate";
import { BIBLE_BOOKS, bibleBookNames } from "../../../common/bible-books";
import type { BibleBook, BibleText } from "../../../common/bible";
import { isSqliteFile, SqliteReader, type SqliteRow } from "./sqliteReader";

/** Reads a Bible module of MyBible (.SQLite3) or MySword (.bbl.mybible), also zipped or gathered in a zip. */

export type BibleModuleProblem = "unknown-format" | "no-bible" | "too-large" | "damaged";

export class BibleModuleError extends Error {
  constructor(readonly problem: BibleModuleProblem) {
    super(problem);
  }
}

/** A study Bible with many notes stays far below this. */
const MAX_DATABASE_BYTES = 300 * 1024 * 1024;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
const isTrue = (value: unknown): boolean => value === 1 || /^(1|true|yes)$/i.test(text(value));

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function plainText(marked: string): string {
  return marked
    .replace(/<[^<>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) => {
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : name[0] === "#" ? Number(name.slice(1)) : NaN;
      if (code > 0 && code <= 0x10ffff) return String.fromCodePoint(code);
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/[\s\u00a0]+/g, " ")
    .replace(/ (?=[,.;:!?])/g, "")
    .trim();
}

const MAX_RIGHTS_LENGTH = 5000;

/** The module's description of itself as plain lines. */
function rightsText(marked: string): string {
  return marked
    .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, "")
    .split(/<br\s*\/?>|<\/?(?:p|div|li|h\d)\b[^<>]*>|\n/i)
    .map(plainText)
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_RIGHTS_LENGTH);
}

/** Verse text without Strong's numbers, morphology, footnotes, notes and embedded headings. */
export function cleanMyBibleVerse(marked: string): string {
  return plainText(marked.replace(/<(S|m|f|n|h)>[\s\S]*?<\/\1>/g, "").replace(/<(?:br|pb|t)\s*\/?>/gi, " "));
}

/** The same for the markup MySword shares with theWord: `<RF>note<Rf>`, `<TS>heading<Ts>`, `<WG123>`. */
export function cleanMySwordVerse(marked: string): string {
  return plainText(
    marked
      .replace(/<RF[^<>]*>[\s\S]*?<Rf>/g, "")
      .replace(/<TS\d*>[\s\S]*?<Ts\d*>/g, "")
      .replace(/<(?:CM|CL|CI|PI\d*|PF\d*|br)\s*\/?>/gi, " ")
  );
}

function booksFrom(
  rows: readonly SqliteRow[],
  columns: { book: string; chapter: string; verse: string; text: string },
  clean: (marked: string) => string,
  describe: (number: number) => { number: number; short: string; long: string; order: number } | undefined
): BibleBook[] {
  const books = new Map<number, string[][]>();
  for (const row of rows) {
    const [book, chapter, verse] = [columns.book, columns.chapter, columns.verse].map((column) => Number(row[column]));
    // Verse 0 (a superscription in some modules) has no place in a reference
    if (!(book > 0 && chapter >= 1 && chapter <= 200 && verse >= 1 && verse <= 300)) continue;
    if (!books.has(book)) books.set(book, []);
    const chapters = books.get(book)!;
    while (chapters.length < chapter) chapters.push([]);
    const verses = chapters[chapter - 1];
    while (verses.length < verse) verses.push("");
    verses[verse - 1] = clean(text(row[columns.text]));
  }
  return [...books]
    .flatMap(([number, chapters]) => {
      const names = describe(number);
      return names && chapters.some((verses) => verses.some(Boolean)) ? [{ names, chapters }] : [];
    })
    .sort((a, b) => a.names.order - b.names.order)
    .map(({ names, chapters }) => ({ number: names.number, short: names.short, long: names.long, chapters }));
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? "";

/** What is left of the file name without the extensions of modules and archives. */
function abbreviationOf(...names: string[]): string {
  for (const name of names) {
    const short = baseName(name)
      .replace(/\.zip$/i, "")
      .replace(/(\.bbl)?\.mybible$/i, "")
      .replace(/\.sqlite3?$|\.db$/i, "")
      .trim();
    if (short) return short.slice(0, 40);
  }
  return "?";
}

function readDatabase(bytes: Uint8Array, ...names: string[]): BibleText | null {
  const database = new SqliteReader(bytes);
  if (database.hasTable("verses")) {
    const info = new Map(database.readTable("info").map((row) => [text(row.name).toLowerCase(), text(row.value)]));
    const described = new Map<number, SqliteRow>();
    for (const table of ["books_all", "books"]) for (const row of database.readTable(table)) described.set(Number(row.book_number), row);
    const abbreviation = abbreviationOf(...names);
    const books = booksFrom(
      database.readTable("verses"),
      { book: "book_number", chapter: "chapter", verse: "verse", text: "text" },
      cleanMyBibleVerse,
      (number) => {
        const row = described.get(number);
        const known = bibleBookNames(number);
        const short = text(row?.short_name) || known?.en[0] || String(number);
        const long = text(row?.long_name) || text(row?.title) || known?.en[1] || short;
        return { number, short, long, order: Number(row?.sorting_order) || number };
      }
    );
    if (books.length === 0) return null;
    const rights = rightsText(info.get("detailed_info") ?? "");
    return {
      id: abbreviation.toLowerCase(),
      abbreviation,
      title: info.get("description") || abbreviation,
      language: (info.get("language") ?? "").toLowerCase(),
      rightToLeft: isTrue(info.get("right_to_left")),
      ...(rights && { rights }),
      // Not of MyBible: our own modules say so (scripts/bibles)
      ...(isTrue(info.get("reference_required")) && { referenceRequired: true }),
      books,
    };
  }
  if (database.hasTable("bible")) {
    const details = database.readTable("details")[0] ?? {};
    const abbreviation = (text(details.abbreviation) || abbreviationOf(...names)).slice(0, 40);
    const language = { hun: "hu", eng: "en", ger: "de", deu: "de", ron: "ro", rum: "ro", slk: "sk", slo: "sk" }[text(details.language).toLowerCase()];
    const books = booksFrom(
      database.readTable("bible"),
      { book: "book", chapter: "chapter", verse: "verse", text: "scripture" },
      cleanMySwordVerse,
      (number) => {
        const known = BIBLE_BOOKS[number - 1];
        if (!known) return undefined;
        const [short, long] = language === "hu" ? known.hu : known.en;
        return { number: known.number, short, long, order: number };
      }
    );
    if (books.length === 0) return null;
    return {
      id: abbreviation.toLowerCase(),
      abbreviation,
      title: text(details.title) || text(details.description) || abbreviation,
      language: language ?? text(details.language).toLowerCase(),
      rightToLeft: isTrue(details.righttoleft),
      books,
    };
  }
  return null;
}

/** The Bibles of a file: one of a module, or all of them in a zip. */
export function readBibleModules(bytes: Uint8Array, fileName: string): BibleText[] {
  if (bytes.length > MAX_DATABASE_BYTES) throw new BibleModuleError("too-large");
  let files: [name: string, bytes: Uint8Array][];
  if (isSqliteFile(bytes)) files = [[fileName, bytes]];
  else if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let total = 0;
    let tooLarge = false;
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(bytes, {
        // Commentaries, dictionaries and the like of a bundle are left alone
        filter: ({ name, originalSize }) => {
          if (!/(^|[\\/])[^\\/]*\.(sqlite3?|mybible|db)$/i.test(name)) return false;
          if (/\.(commentaries|dictionary|subheadings|crossreferences|cross-references|plan|devotions|words|cmt|dct|bok|jor)\.\w+$/i.test(name))
            return false;
          total += originalSize;
          tooLarge ||= total > MAX_DATABASE_BYTES;
          return !tooLarge;
        },
      });
    } catch {
      throw new BibleModuleError("damaged");
    }
    if (tooLarge) throw new BibleModuleError("too-large");
    files = Object.entries(entries).filter(([, content]) => isSqliteFile(content));
    if (files.length === 0) throw new BibleModuleError("no-bible");
  } else throw new BibleModuleError("unknown-format");

  try {
    const bibles = files.flatMap(([name, content]) => readDatabase(content, name, files.length === 1 ? fileName : "") ?? []);
    if (bibles.length === 0) throw new BibleModuleError("no-bible");
    return bibles;
  } catch (error) {
    if (error instanceof BibleModuleError) throw error;
    console.error("Bible", "Module could not be read", error);
    throw new BibleModuleError("damaged");
  }
}
