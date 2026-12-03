/**
 * Optional hyphenation pattern modules. The app ships only these references:
 * the patterns themselves are downloaded on the user's request from the
 * hyph-utf8 project (https://github.com/hyphenation/tex-hyphen), pinned to one
 * commit and checked against the SHA-256 of every file. Each file keeps its
 * authors' own licence, listed here for the user to see before downloading.
 */

/** hyph-utf8 commit the files and hashes below belong to. */
export const HYPHENATION_PATTERNS_COMMIT = "5684c0f51c0b81133db2efbe60a408b4155a3ff5";
const BASE_URL = `https://raw.githubusercontent.com/hyphenation/tex-hyphen/${HYPHENATION_PATTERNS_COMMIT}/hyph-utf8/tex/generic/hyph-utf8/patterns`;
export const HYPHENATION_PATTERNS_HOME = "https://github.com/hyphenation/tex-hyphen";

export interface HyphenationModuleFile {
  readonly name: string;
  readonly kind: "patterns" | "exceptions";
  readonly sha256: string;
  readonly size: number;
}

export interface HyphenationModule {
  readonly id: string;
  /** The song language (`common/song-language.ts`) the module hyphenates. */
  readonly language: string;
  /** Spelling variant shown next to the language name, if the language has more. */
  readonly variant?: string;
  readonly copyright: string;
  /** Licence as the pattern file states it; "" when the file states none. */
  readonly licence: string;
  readonly files: readonly HyphenationModuleFile[];
}

const file = (name: string, sha256: string, size: number): HyphenationModuleFile => ({
  name,
  kind: name.endsWith(".hyp.txt") ? "exceptions" : "patterns",
  sha256,
  size,
});

export const HYPHENATION_MODULES: readonly HyphenationModule[] = [
  {
    id: "hu",
    language: "hu",
    copyright: "© 2003 Bence Nagy",
    licence: "MPL 1.1 / GPL 2 / LGPL 2.1",
    files: [file("hyph-hu.pat.txt", "7e0f87d5409c19a1aa772caa51bdfbdb8d1ac8850289783a53aae10ff31dbab1", 528090)],
  },
  {
    id: "en-us",
    language: "en",
    variant: "US",
    copyright: "© 1990, 2004, 2005 Gerard D.C. Kuiken",
    licence: "Permissive (notice preserved)",
    files: [
      file("hyph-en-us.pat.txt", "0f57318b878b132547ae92db39a6e1d1cf2a05d9008874955d6ecb910007a463", 31489),
      file("hyph-en-us.hyp.txt", "5e785c27e151f878c312991d937b5582615b77737ab30bac413d5967d6aa21da", 169),
    ],
  },
  {
    id: "en-gb",
    language: "en",
    variant: "GB",
    copyright: "© 1992, 1996, 2005, 2016 Dominik Wujastyk, Graham Toal",
    licence: "MIT",
    files: [
      file("hyph-en-gb.pat.txt", "651b89b4a0d4051995db8586e81ab109a4c7395d7706c06483893ebab5af013b", 54769),
      file("hyph-en-gb.hyp.txt", "947b7b8e76f6a0d8ebe296178ff92ad624e4912ffbaaf59b26f81a395124e366", 103),
    ],
  },
  {
    id: "de-1996",
    language: "de",
    copyright: "© 2013-2024 Deutschsprachige Trennmustermannschaft",
    licence: "MIT",
    files: [file("hyph-de-1996.pat.txt", "0570839683e4843a6210b188e2a586fe06f2b6b73952ec8106a634209d735adb", 271680)],
  },
  {
    id: "ro",
    language: "ro",
    copyright: "© 1995-1996 Adrian Rezus",
    licence: "",
    files: [file("hyph-ro.pat.txt", "888e44981860ccb9d980fe5d8077053efa8801aeb42cfdc493705217d5b41caf", 3440)],
  },
  {
    id: "sk",
    language: "sk",
    copyright: "© 1992 Jana Chlebíková",
    licence: "MIT",
    files: [
      file("hyph-sk.pat.txt", "6d98c4164657cbf2da4dfb7e34cc919a6304aa4416e7bd03807e4f321dfc7102", 19365),
      file("hyph-sk.hyp.txt", "f5c5f2728787dc00a4a1600437f6dc39d1eaa2b0f33d857f6759a1001befe1cb", 55),
    ],
  },
  {
    id: "hr",
    language: "hr",
    copyright: "© 1994, 1996, 2011, 2015 Igor Marinović",
    licence: "LPPL",
    files: [file("hyph-hr.pat.txt", "4a2ad51bd5a2dba979d99b02bd0abad25c7ae15d9f1eb9c4b1b6cc2ac7bcf3d2", 7617)],
  },
  {
    id: "sr",
    language: "sr",
    copyright: "© 1990-2008 Dejan Muhamedagić, Aleksandar Jelenak",
    licence: "LPPL (Latin), GPL (Cyrillic)",
    files: [
      file("hyph-sh-latn.pat.txt", "600d327c7326cafb6854063083e2d7d9bec8da99214be05745ec3274ce6aae25", 20607),
      file("hyph-sh-latn.hyp.txt", "276ea2a0b5e4d056b2e0ca5fb6211fc8a60975012caab790577136ebb06d5e6b", 899),
      file("hyph-sr-cyrl.pat.txt", "ec8a3415d75a7a5899aada1379cf980373832a2bbe5814fcc339e242845322e0", 28149),
      file("hyph-sr-cyrl.hyp.txt", "4f1775d7a860079b48c1135a1b952a45461fb940accda7370dd100bead9a9362", 1801),
    ],
  },
  {
    id: "pl",
    language: "pl",
    copyright: "© 1987-1995 Hanna Kołodziejska, Bogusław Jackowski, Marek Ryćko",
    licence: "MIT",
    files: [
      file("hyph-pl.pat.txt", "4b9c3583f176efb76dccee7e630ac7516567abd96dcbc3ebaa2388e795774b48", 30339),
      file("hyph-pl.hyp.txt", "0e3fd28ea45ec144f5f1438a7bbfb5b55c14dd0cccfefe4ddfbe95fee14d82cf", 202),
    ],
  },
  {
    id: "cs",
    language: "cs",
    copyright: "© 1995 Pavel Ševeček",
    licence: "GPL",
    files: [
      file("hyph-cs.pat.txt", "6d868b0196c049cb834640902068857617e6697748b039941feee4402a3508ac", 21737),
      file("hyph-cs.hyp.txt", "a31b19189676f5d31d1fa75042a43a16eacfa80bc42a9d02c2bda9d37c91e2b7", 78),
    ],
  },
  {
    id: "es",
    language: "es",
    copyright: "© 1993-2019 Javier Bezos, CervanTeX",
    licence: "MIT",
    files: [file("hyph-es.pat.txt", "7ae8fa8d6a61ea4111c4a0412d019b62e7c07a62673121d0b711c5bc08d8e00c", 39989)],
  },
  {
    id: "it",
    language: "it",
    copyright: "© 2008-2011 Claudio Beccari",
    licence: "LPPL / MIT",
    files: [file("hyph-it.pat.txt", "ce650cffad4e81ecaf04591f3274a8ed909e82c587698c55e33b00e2aa7746de", 1840)],
  },
  {
    id: "fr",
    language: "fr",
    copyright: "© 1994-2002 Daniel Flipo, Bernard Gaulle, 2016 Arthur Reutenauer",
    licence: "MIT",
    files: [file("hyph-fr.pat.txt", "fd40a89e9e8eb0784a0919e50378814843e44afa41c5beaf0a85f6562820f6c2", 9674)],
  },
  {
    id: "nl",
    language: "nl",
    copyright: "© 1996 Piet Tutelaers",
    licence: "MIT",
    files: [
      file("hyph-nl.pat.txt", "ac5795c1d6cd7027e6ec3a9e58e173789f999669e40ffd81755a4db7d3214165", 83149),
      file("hyph-nl.hyp.txt", "5902ba4d760815a51a972b6d05f514dde1842c16fa2859b907e2d299edbb3299", 676),
    ],
  },
];

export function hyphenationModuleById(id: string): HyphenationModule | undefined {
  return HYPHENATION_MODULES.find((module) => module.id === id);
}

export function hyphenationModuleFileUrl(name: string): string {
  return `${BASE_URL}/txt/${name}`;
}

/** Licence and author header of the pattern file, for the user to read. */
export function hyphenationModuleSourceUrl(name: string): string {
  return `${BASE_URL}/tex/${name.replace(/\.(pat|hyp)\.txt$/, ".tex")}`;
}

export function hyphenationModuleSize(module: HyphenationModule): number {
  return module.files.reduce((total, entry) => total + entry.size, 0);
}
