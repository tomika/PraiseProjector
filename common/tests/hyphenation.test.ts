import assert from "node:assert/strict";
import test from "node:test";
import { hungarianRuleBreaks } from "../hyphenation/hungarian";
import { liangBreaks, parseLiangPatterns } from "../hyphenation/liang";
import { HYPHENATION_MODULES, hyphenationModuleFileUrl } from "../hyphenation/modules";
import { setHyphenationLoader, setHyphenationPatterns, syllableBreaks, hyphenationRevision, type SyllableBreak } from "../hyphenation/syllables";

/** "min-den", "asz-szony": the word with its breaks, inserted letters included. */
function show(word: string, breaks: readonly SyllableBreak[] | null) {
  if (!breaks) return null;
  let out = "";
  let last = 0;
  for (const entry of breaks) {
    out += `${word.slice(last, entry.offset)}${entry.insert ?? ""}-`;
    last = entry.offset;
  }
  return out + word.slice(last);
}
const rules = (word: string) => show(word, hungarianRuleBreaks(word));

test("Hungarian rules: one consonant starts the next syllable, of more only the last one", () => {
  assert.equal(rules("minden"), "min-den");
  assert.equal(rules("Áldott"), "Ál-dott");
  assert.equal(rules("dicsőség"), "di-cső-ség");
  assert.equal(rules("Krisztus"), "Krisz-tus");
  assert.equal(rules("templom"), "temp-lom");
  assert.equal(rules("hallelujah"), "hal-le-lu-jah");
  assert.equal(rules("bennünket"), "ben-nün-ket");
});

test("Hungarian rules: single-letter syllables and neighbouring vowels", () => {
  assert.equal(rules("Ámen"), "Á-men");
  assert.equal(rules("Uram"), "U-ram");
  assert.equal(rules("örökkévaló"), "ö-rök-ké-va-ló");
  assert.equal(rules("fiú"), "fi-ú");
});

test("Hungarian rules: digraphs stay whole, long digraphs split with the letter doubled", () => {
  assert.equal(rules("ország"), "or-szág");
  assert.equal(rules("egyszer"), "egy-szer");
  assert.equal(rules("dzsungel"), "dzsun-gel");
  assert.equal(rules("asszony"), "asz-szony");
  assert.equal(rules("hosszan"), "hosz-szan");
  assert.equal(rules("könnyű"), "köny-nyű");
  assert.equal(rules("vissza"), "visz-sza");
  assert.equal(rules("mennyei"), "meny-nye-i");
  // The doubled letter keeps the case of the word.
  assert.equal(rules("ASSZONY"), "ASZ-SZONY");
});

test("Hungarian rules: verbal prefixes and frequent compounds end their own syllable", () => {
  assert.equal(rules("megáld"), "meg-áld");
  assert.equal(rules("elindul"), "el-in-dul");
  assert.equal(rules("felemel"), "fel-e-mel");
  assert.equal(rules("átölel"), "át-ö-lel");
  assert.equal(rules("meggyógyít"), "meg-gyó-gyít");
  assert.equal(rules("mennyország"), "menny-or-szág");
  assert.equal(rules("szentírás"), "szent-í-rás");
  // Words that only look prefixed.
  assert.equal(rules("megint"), "me-gint");
  assert.equal(rules("eleven"), "e-le-ven");
  assert.equal(rules("felel"), "fe-lel");
  assert.equal(rules("község"), "köz-ség");
  assert.equal(rules("feledd"), "fe-ledd");
  assert.equal(rules("feledni"), "fe-led-ni");
  assert.equal(rules("felebarát"), "fe-le-ba-rát");
  assert.equal(rules("feleség"), "fe-le-ség");
  assert.equal(rules("eleme"), "e-le-me");
  // ...while the real prefixed verbs keep their prefix.
  assert.equal(rules("elemel"), "el-e-mel");
  assert.equal(rules("elemészt"), "el-e-mészt");
});

// A few hand-made patterns in hyph-utf8 notation, enough for the words below.
// "1za" alone would break before z; the larger even value of "a2z1i" forbids it.
const englishLike = parseLiangPatterns("a1m 1za a2z1i", "as-so-ciate");

test("Liang patterns: odd values break, exceptions win, the word end keeps two letters", () => {
  assert.deepEqual(liangBreaks(englishLike, "amazing"), [1, 4]);
  assert.deepEqual(liangBreaks(englishLike, "associate"), [2, 4]);
  // An odd value one letter before the end is ignored (right minimum 2).
  assert.deepEqual(liangBreaks(parseLiangPatterns("1b"), "ab"), []);
  assert.deepEqual(liangBreaks(parseLiangPatterns("1b"), "abab"), [1]);
});

test("a language without a syllabifier keeps the caller's fallback", () => {
  assert.equal(syllableBreaks("xx", "amazing"), null);
  assert.equal(syllableBreaks(undefined, "minden"), null);
});

test("a pattern module moves a Hungarian break within its cluster, the rules stand elsewhere", () => {
  try {
    // "egyetért" = egy + ért: the patterns know the compound, the rules do not.
    setHyphenationPatterns("hu", parseLiangPatterns("t1é"));
    assert.equal(show("egyetért", syllableBreaks("hu", "egyetért")), "e-gyet-ért");
    // Silent patterns: single letters and long digraphs follow the rules.
    assert.equal(show("asszony", syllableBreaks("hu", "asszony")), "asz-szony");
    assert.equal(show("Ámen", syllableBreaks("hu", "Ámen")), "Á-men");
  } finally {
    setHyphenationPatterns("hu", null);
  }
  assert.equal(show("egyetért", syllableBreaks("hu", "egyetért")), "e-gye-tért");
});

test("another language uses its installed module, and installing one invalidates the layout", () => {
  const before = hyphenationRevision();
  setHyphenationPatterns("en", englishLike);
  try {
    assert.ok(hyphenationRevision() > before);
    assert.equal(show("amazing", syllableBreaks("en", "amazing")), "a-maz-ing");
  } finally {
    setHyphenationPatterns("en", null);
  }
  assert.equal(syllableBreaks("en", "amazing"), null);
});

test("the loader is asked once per language until its module changes", () => {
  const asked: string[] = [];
  setHyphenationLoader((language) => asked.push(language));
  try {
    syllableBreaks("de", "Gnade");
    syllableBreaks("de", "Herrlichkeit");
    assert.deepEqual(asked, ["de"]);
    setHyphenationPatterns("de", null);
    syllableBreaks("de", "Gnade");
    assert.deepEqual(asked, ["de", "de"]);
  } finally {
    setHyphenationLoader(null);
  }
});

test("every module file is pinned: a hash, a size and a commit URL", () => {
  const ids = new Set<string>();
  for (const module of HYPHENATION_MODULES) {
    assert.ok(!ids.has(module.id), `duplicate ${module.id}`);
    ids.add(module.id);
    assert.ok(
      module.files.some((file) => file.kind === "patterns"),
      `${module.id} has no patterns`
    );
    for (const file of module.files) {
      assert.match(file.sha256, /^[0-9a-f]{64}$/);
      assert.ok(file.size > 0);
      assert.match(hyphenationModuleFileUrl(file.name), /^https:\/\/raw\.githubusercontent\.com\/hyphenation\/tex-hyphen\/[0-9a-f]{40}\//);
    }
  }
});
