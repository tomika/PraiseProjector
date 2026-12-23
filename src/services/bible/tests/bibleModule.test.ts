import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { zipSync } from "fflate";
import { sha256Hex } from "../../../../common/sha256";
import { BibleModuleError, cleanMyBibleVerse, cleanMySwordVerse, readBibleModules } from "../bibleModule";
import { parseBibleCatalog } from "../bibleCatalog";
import { SqliteReader } from "../sqliteReader";

// Writes the test databases; Node before 22.13 has it only behind a flag
interface Database {
  exec(sql: string): void;
  prepare(sql: string): { run(...values: (string | number | null | Uint8Array)[]): unknown };
  close(): void;
}
const sqlite = process.getBuiltinModule?.("node:sqlite") as { DatabaseSync: new (path: string) => Database } | undefined;
const withSqlite = { skip: sqlite ? false : "node:sqlite is not available" };

function databaseFile(fill: (database: Database) => void): Uint8Array {
  const folder = mkdtempSync(join(tmpdir(), "pp-bible-"));
  try {
    const path = join(folder, "test.db");
    const database = new sqlite!.DatabaseSync(path);
    fill(database);
    database.close();
    return new Uint8Array(readFileSync(path));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const problem = (expected: string) => (error: unknown) => error instanceof BibleModuleError && error.problem === expected;

test("a table is read whole: many pages, long values, every kind of number", withSqlite, () => {
  const long = "őű".repeat(30000);
  for (const pageSize of [512, 4096, 65536]) {
    const bytes = databaseFile((database) => {
      database.exec(`PRAGMA page_size = ${pageSize}`);
      database.exec(`CREATE TABLE "t" (id INTEGER PRIMARY KEY, [n] NUMERIC(10, 2), "a text" TEXT DEFAULT 'x,)y', b BLOB, UNIQUE (n))`);
      const insert = database.prepare("INSERT INTO t VALUES (?, ?, ?, ?)");
      database.exec("BEGIN");
      for (let i = 1; i <= 3000; i++) insert.run(i, i * 1000 - 5, `row ${i}`, null);
      insert.run(5000, -70000000000, long, new Uint8Array([1, 2, 3]));
      insert.run(5001, 0.5, "", null);
      insert.run(-1, null, null, null);
      database.exec("COMMIT");
      database.exec("ALTER TABLE t ADD COLUMN later TEXT");
    });
    const rows = new SqliteReader(bytes).readTable("T");
    assert.equal(rows.length, 3003);
    assert.deepEqual(rows[0], { id: -1, n: null, "a text": null, b: null, later: null });
    assert.deepEqual(rows[1], { id: 1, n: 995, "a text": "row 1", b: null, later: null });
    assert.equal(rows[3000].n, 2999995);
    assert.equal(rows[3001].n, -70000000000);
    assert.equal(rows[3001]["a text"], long);
    assert.deepEqual([...(rows[3001].b as Uint8Array)], [1, 2, 3]);
    assert.equal(rows[3002].n, 0.5);
  }
});

const myBible = (verses: [number, number, number, string][]) =>
  databaseFile((database) => {
    database.exec("CREATE TABLE info (name TEXT, value TEXT)");
    database.exec("INSERT INTO info VALUES ('description', 'Próba fordítás'), ('language', 'hu')");
    database.exec("CREATE TABLE books (book_color TEXT, book_number NUMERIC, short_name TEXT, long_name TEXT)");
    database.exec("INSERT INTO books VALUES ('#fff', 10, '1Móz', 'Mózes I. könyve'), ('#fff', 500, 'Ján', 'János evangéliuma')");
    database.exec("CREATE TABLE verses (book_number NUMERIC, chapter NUMERIC, verse NUMERIC, text TEXT, PRIMARY KEY (book_number, chapter, verse))");
    const insert = database.prepare("INSERT INTO verses VALUES (?, ?, ?, ?)");
    for (const verse of verses) insert.run(...verse);
  });

test("a MyBible module is read plain and zipped", withSqlite, () => {
  const bytes = myBible([
    [500, 3, 16, "Mert<S>1063</S> <J>úgy</J> szerette<f>[1]</f>  Isten"],
    [500, 3, 0, "Felirat"],
    [10, 1, 1, "Kezdetben"],
  ]);
  const zip = zipSync({ "PROBA.SQLite3": bytes, "PROBA.commentaries.SQLite3": new Uint8Array([1]), "readme.txt": new Uint8Array([2]) });
  for (const [content, name] of [
    [bytes, "PROBA.SQLite3"],
    [zip, "letoltes.zip"],
  ] as const) {
    const [bible, ...others] = readBibleModules(content, name);
    assert.equal(others.length, 0);
    assert.deepEqual([bible.id, bible.abbreviation, bible.title, bible.language], ["proba", "PROBA", "Próba fordítás", "hu"]);
    assert.deepEqual(
      bible.books.map(({ number, short }) => [number, short]),
      [
        [10, "1Móz"],
        [500, "Ján"],
      ]
    );
    assert.deepEqual(bible.books[1].chapters.slice(0, 2), [[], []]);
    assert.equal(bible.books[1].chapters[2].length, 16);
    assert.equal(bible.books[1].chapters[2][15], "Mert úgy szerette Isten");
  }
});

test("a MySword module gets its book names from the app", withSqlite, () => {
  const bytes = databaseFile((database) => {
    database.exec("CREATE TABLE Details (Title NVARCHAR(255), Abbreviation NVARCHAR(50), Language NVARCHAR(3))");
    database.exec("INSERT INTO Details VALUES ('Proba', 'PRB', 'hun')");
    database.exec("CREATE TABLE Bible (Book INT, Chapter INT, Verse INT, Scripture TEXT)");
    database.exec("INSERT INTO Bible VALUES (43, 1, 1, '<TS>Cim<Ts>Kezdetben<RF q=a>jegyzet<Rf> vala<CM>')");
  });
  const [bible] = readBibleModules(bytes, "prb.bbl.mybible");
  assert.deepEqual([bible.abbreviation, bible.language], ["PRB", "hu"]);
  assert.deepEqual(bible.books, [{ number: 500, short: "Jn", long: "János evangéliuma", chapters: [["Kezdetben vala"]] }]);
});

test("files that hold no Bible are refused with the reason", withSqlite, () => {
  const other = databaseFile((database) => database.exec("CREATE TABLE dictionary (topic TEXT)"));
  assert.throws(() => readBibleModules(new Uint8Array([1, 2, 3]), "a.txt"), problem("unknown-format"));
  assert.throws(() => readBibleModules(other, "a.sqlite3"), problem("no-bible"));
  assert.throws(() => readBibleModules(myBible([]), "a.sqlite3"), problem("no-bible"));
  assert.throws(() => readBibleModules(zipSync({ "a.txt": new Uint8Array(3) }), "a.zip"), problem("no-bible"));
  assert.throws(() => readBibleModules(new Uint8Array([0x50, 0x4b, 3, 4, 5]), "a.zip"), problem("damaged"));
  assert.throws(() => readBibleModules(myBible([[10, 1, 1, "x".repeat(50000)]]).slice(0, 9000), "a.sqlite3"), problem("damaged"));
});

test("markup is removed with the content that is no verse text", () => {
  assert.equal(cleanMyBibleVerse("<pb/>Egy<br/>kettő<t>három</t> <n>jegyzet</n>, &amp; <i>négy</i><m>V-1</m><h>Cím</h>"), "Egy kettő három, & négy");
  assert.equal(cleanMySwordVerse("Isten<WG2316> <FI>az<Fi> <FR>Úr<Fr><RF>x<Rf>.<CL>"), "Isten az Úr.");
});

test("a module's rights are plain lines, and it may require its reference", withSqlite, () => {
  const read = (info: Record<string, string>) => {
    const bytes = databaseFile((database) => {
      database.exec("CREATE TABLE info (name TEXT, value TEXT); CREATE TABLE verses (book_number, chapter, verse, text)");
      for (const [name, value] of Object.entries(info)) database.prepare("INSERT INTO info VALUES (?, ?)").run(name, value);
      database.prepare("INSERT INTO verses VALUES (?, ?, ?, ?)").run(500, 1, 1, "<h>Heading</h><pb/>In the beginning");
    });
    return readBibleModules(bytes, "T.SQLite3")[0];
  };
  const own = read({ detailed_info: "<style>b{}</style><b>Title</b><br/>© A &amp; B <p>CC</p>", reference_required: "true" });
  assert.equal(own.rights, "Title\n© A & B\nCC");
  assert.equal(own.referenceRequired, true);
  assert.equal(own.books[0].chapters[0][0], "In the beginning");
  const other = read({ description: "x" });
  assert.equal("rights" in other || "referenceRequired" in other, false);
});

/** The packages of the closed repository around this one. */
const PACKAGES = join(process.cwd(), "..", "www", "html", "bibles");

test("the packages on the site match their catalog and can be read", { skip: existsSync(PACKAGES) ? false : "not in this repository" }, () => {
  const catalog: unknown = JSON.parse(readFileSync(join(PACKAGES, "catalog.json"), "utf8"));
  const offered = parseBibleCatalog(catalog)!;
  assert.equal(offered.length, (catalog as { bibles: unknown[] }).bibles.length);
  const read = offered.map((download) => {
    const bytes = new Uint8Array(readFileSync(join(PACKAGES, download.file)));
    assert.equal(bytes.length, download.size, download.id);
    assert.equal(sha256Hex(bytes), download.sha256, download.id);
    const [bible, ...others] = readBibleModules(bytes, download.file);
    assert.equal(others.length, 0);
    assert.equal(bible.id, download.id);
    assert.ok(bible.rights, download.id);
    const verse = (book: number, chapter: number, at: number) => bible.books.find(({ number }) => number === book)?.chapters[chapter - 1][at - 1];
    return {
      id: bible.id,
      books: bible.books.length,
      required: !!bible.referenceRequired,
      john: verse(500, 3, 16)!.slice(0, 24),
      psalm: verse(230, 23, 1),
    };
  });
  assert.deepEqual(read, [
    { id: "karoli", books: 66, required: false, john: "Mert úgy szerette Isten ", psalm: read[0].psalm },
    { id: "neiv", books: 27, required: true, john: "Mert úgy szerette Isten ", psalm: undefined },
    { id: "kjv", books: 66, required: false, john: "For God so loved the wor", psalm: "The LORD is my shepherd; I shall not want." },
    { id: "web", books: 66, required: false, john: "For God so loved the wor", psalm: "The LORD is my shepherd; I shall lack nothing." },
  ]);
});
