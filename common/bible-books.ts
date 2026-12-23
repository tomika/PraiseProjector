/**
 * The books of the Bible by the fixed numbers MyBible modules use (Genesis 10 … Revelation 730),
 * with the names a reference may be typed with. A module's own names come first; these help where
 * it is in another language, or has none (MySword).
 */

export interface BibleBookNames {
  readonly number: number;
  readonly hu: readonly [short: string, long: string];
  readonly en: readonly [short: string, long: string];
  /** Further abbreviations (accents, blanks and dots do not count). */
  readonly aliases: readonly string[];
}

const book = (number: number, huShort: string, huLong: string, enShort: string, enLong: string, aliases = ""): BibleBookNames => ({
  number,
  hu: [huShort, huLong],
  en: [enShort, enLong],
  aliases: aliases ? aliases.split(" ") : [],
});

/** The 66 books in the usual Protestant order, as MySword numbers them 1–66. */
export const BIBLE_BOOKS: readonly BibleBookNames[] = [
  book(10, "1Móz", "Mózes első könyve", "Gen", "Genesis", "Ter Teremtés 1Mózes Gn"),
  book(20, "2Móz", "Mózes második könyve", "Exod", "Exodus", "Kiv Kivonulás 2Mózes Ex"),
  book(30, "3Móz", "Mózes harmadik könyve", "Lev", "Leviticus", "Leviták 3Mózes Lv"),
  book(40, "4Móz", "Mózes negyedik könyve", "Num", "Numbers", "Szám Számok 4Mózes Nm"),
  book(50, "5Móz", "Mózes ötödik könyve", "Deut", "Deuteronomy", "MTörv 5Mózes Dt"),
  book(60, "Józs", "Józsué könyve", "Josh", "Joshua", "Jos"),
  book(70, "Bír", "Bírák könyve", "Judg", "Judges", "Jdg"),
  book(80, "Ruth", "Ruth könyve", "Ruth", "Ruth", "Rut Rút Ru"),
  book(90, "1Sám", "Sámuel első könyve", "1Sam", "1 Samuel", "1Sámuel 1S"),
  book(100, "2Sám", "Sámuel második könyve", "2Sam", "2 Samuel", "2Sámuel 2S"),
  book(110, "1Kir", "Királyok első könyve", "1Kgs", "1 Kings", "1Királyok 1Ki"),
  book(120, "2Kir", "Királyok második könyve", "2Kgs", "2 Kings", "2Királyok 2Ki"),
  book(130, "1Krón", "Krónikák első könyve", "1Chr", "1 Chronicles", "1Krónika 1Krónikák 1Ch"),
  book(140, "2Krón", "Krónikák második könyve", "2Chr", "2 Chronicles", "2Krónika 2Krónikák 2Ch"),
  book(150, "Ezsd", "Ezsdrás könyve", "Ezra", "Ezra", "Ezd Ezdrás"),
  book(160, "Neh", "Nehémiás könyve", "Neh", "Nehemiah"),
  book(190, "Eszt", "Eszter könyve", "Esth", "Esther", "Est"),
  book(220, "Jób", "Jób könyve", "Job", "Job"),
  book(230, "Zsolt", "Zsoltárok könyve", "Ps", "Psalms", "Zsoltár Zs Psalm Psa"),
  book(240, "Péld", "Példabeszédek könyve", "Prov", "Proverbs", "Prv"),
  book(250, "Préd", "A prédikátor könyve", "Eccl", "Ecclesiastes", "Prédikátor Qoh Koh"),
  book(260, "Énekek", "Énekek éneke", "Song", "Song of Solomon", "Én ÉnÉn SoS Sg"),
  book(290, "Ézs", "Ézsaiás könyve", "Isa", "Isaiah", "Iz Izaiás Is"),
  book(300, "Jer", "Jeremiás könyve", "Jer", "Jeremiah"),
  book(310, "JSir", "Jeremiás siralmai", "Lam", "Lamentations", "Siralmak Siral"),
  book(330, "Ez", "Ezékiel könyve", "Ezek", "Ezekiel", "Ezék Eze"),
  book(340, "Dán", "Dániel könyve", "Dan", "Daniel", "Dn"),
  book(350, "Hós", "Hóseás könyve", "Hos", "Hosea", "Oz Ozeás"),
  book(360, "Jóel", "Jóel könyve", "Joel", "Joel"),
  book(370, "Ám", "Ámósz könyve", "Amos", "Amos", "Ámos"),
  book(380, "Abd", "Abdiás könyve", "Obad", "Obadiah"),
  book(390, "Jón", "Jónás könyve", "Jonah", "Jonah"),
  book(400, "Mik", "Mikeás könyve", "Mic", "Micah", "Mi"),
  book(410, "Náh", "Náhum könyve", "Nah", "Nahum"),
  book(420, "Hab", "Habakuk könyve", "Hab", "Habakkuk"),
  book(430, "Zof", "Zofóniás könyve", "Zeph", "Zephaniah", "Szof Szofoniás Sofóniás"),
  book(440, "Hag", "Haggeus könyve", "Hag", "Haggai", "Agg Aggeus"),
  book(450, "Zak", "Zakariás könyve", "Zech", "Zechariah"),
  book(460, "Mal", "Malakiás könyve", "Mal", "Malachi"),
  book(470, "Mt", "Máté evangéliuma", "Matt", "Matthew", "Mát"),
  book(480, "Mk", "Márk evangéliuma", "Mark", "Mark", "Mr"),
  book(490, "Lk", "Lukács evangéliuma", "Luke", "Luke", "Luk"),
  book(500, "Jn", "János evangéliuma", "John", "John", "Ján Joh"),
  book(510, "ApCsel", "Az apostolok cselekedetei", "Acts", "Acts", "Csel Apostolok ApostolokCselekedetei"),
  book(520, "Róm", "Pál levele a rómabeliekhez", "Rom", "Romans", "Rómaiakhoz Rómabeliekhez"),
  book(530, "1Kor", "Pál első levele a korintusbeliekhez", "1Cor", "1 Corinthians", "1Korintus 1Korinthus 1Korintusiakhoz"),
  book(540, "2Kor", "Pál második levele a korintusbeliekhez", "2Cor", "2 Corinthians", "2Korintus 2Korinthus 2Korintusiakhoz"),
  book(550, "Gal", "Pál levele a galatabeliekhez", "Gal", "Galatians", "Galata Galatákhoz"),
  book(560, "Ef", "Pál levele az efézusbeliekhez", "Eph", "Ephesians", "Efézus Efézusiakhoz"),
  book(570, "Fil", "Pál levele a filippibeliekhez", "Phil", "Philippians", "Filippi Filippiekhez Flp"),
  book(580, "Kol", "Pál levele a kolossébeliekhez", "Col", "Colossians", "Kolossé Kolosséiakhoz"),
  book(590, "1Thessz", "Pál első levele a thesszalonikabeliekhez", "1Thess", "1 Thessalonians", "1Tessz 1Th"),
  book(600, "2Thessz", "Pál második levele a thesszalonikabeliekhez", "2Thess", "2 Thessalonians", "2Tessz 2Th"),
  book(610, "1Tim", "Pál első levele Timóteushoz", "1Tim", "1 Timothy", "1Timóteus"),
  book(620, "2Tim", "Pál második levele Timóteushoz", "2Tim", "2 Timothy", "2Timóteus"),
  book(630, "Tit", "Pál levele Tituszhoz", "Titus", "Titus", "Titusz"),
  book(640, "Filem", "Pál levele Filemonhoz", "Phlm", "Philemon", "Filemon Flm"),
  book(650, "Zsid", "A zsidókhoz írt levél", "Heb", "Hebrews", "Zsidókhoz Zsidó"),
  book(660, "Jak", "Jakab levele", "Jas", "James", "Jam"),
  book(670, "1Pt", "Péter első levele", "1Pet", "1 Peter", "1Pét 1Péter"),
  book(680, "2Pt", "Péter második levele", "2Pet", "2 Peter", "2Pét 2Péter"),
  book(690, "1Jn", "János első levele", "1John", "1 John", "1Ján 1János 1Joh"),
  book(700, "2Jn", "János második levele", "2John", "2 John", "2Ján 2János 2Joh"),
  book(710, "3Jn", "János harmadik levele", "3John", "3 John", "3Ján 3János 3Joh"),
  book(720, "Júd", "Júdás levele", "Jude", "Jude", "Júdás"),
  book(730, "Jel", "A jelenések könyve", "Rev", "Revelation", "Jelenések"),
];

/** Deuterocanonical books, which some modules contain as well. */
export const DEUTEROCANONICAL_BOOKS: readonly BibleBookNames[] = [
  book(170, "Tób", "Tóbiás könyve", "Tob", "Tobit"),
  book(180, "Judit", "Judit könyve", "Jdt", "Judith", "Jud Jdt"),
  book(270, "Bölcs", "Bölcsesség könyve", "Wis", "Wisdom of Solomon"),
  book(280, "Sir", "Sirák fia könyve", "Sir", "Sirach", "Jézus Ecclesiasticus"),
  book(320, "Bár", "Báruk könyve", "Bar", "Baruch"),
  book(462, "1Makk", "Makkabeusok első könyve", "1Macc", "1 Maccabees", "1Mak"),
  book(464, "2Makk", "Makkabeusok második könyve", "2Macc", "2 Maccabees", "2Mak"),
];

const byNumber = new Map([...BIBLE_BOOKS, ...DEUTEROCANONICAL_BOOKS].map((entry) => [entry.number, entry]));

export function bibleBookNames(number: number): BibleBookNames | undefined {
  return byNumber.get(number);
}

/** The New Testament starts with Matthew; its books are numbered after every other one. */
export function isNewTestamentBook(number: number): boolean {
  return number >= 470 && number <= 730;
}
