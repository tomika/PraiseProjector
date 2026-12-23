import enStrings from "../localization/strings.en.json";
import huStrings from "../localization/strings.hu.json";
import { IconType } from "../services/IconService";
import { sessionsTutorial } from "./sessionsTutorial";
import type { TutorialDefinition } from "./tutorialTypes";
import {
  activateEditorTab,
  activateFullPanel,
  activatePreviewTab,
  clickVisible,
  closeFullTutorialPopovers,
  tutorialLabel as tl,
  tutorialStep as s,
  tutorialText as tx,
} from "./tutorialDefinitionHelpers";

const side = () => {
  closeFullTutorialPopovers();
  activateFullPanel("side");
};
const editor = () => {
  closeFullTutorialPopovers();
  activateFullPanel("editor");
  activateEditorTab(0);
};
const preview = () => {
  closeFullTutorialPopovers();
  activateFullPanel("preview");
};

export const fullViewTutorial: TutorialDefinition = {
  view: "full",
  version: 5,
  cleanup: closeFullTutorialPopovers,
  steps: [
    s(
      "getting-started",
      null,
      tx(
        "A daltól a vetítésig",
        "A teljes nézetben állítod össze, mi hangzik el egy alkalmon. A dalkönyvtárból kiválasztod a dalokat, a műsortárban pedig sorba rendezed őket. Vetítéskor kiválaszthatod például az első versszakot, majd a refrént. A közönség a kiválasztott részt látja. A zenészek közben a saját telefonjukon vagy táblagépükön is olvashatják a dalt, akár akkordokkal együtt. Erre szolgál a kliensnézet, amelyet az eszköztáron Mobil nézet néven találsz.",
        "From song library to projection",
        "Use full view to prepare a set. Choose songs from the song library and put them in order in the playlist. During the performance, select a verse or chorus to show the audience. Meanwhile, musicians can read the song with chords on their own phones or tablets. The screen they use is called client view. The toolbar calls it mobile view."
      ),
      {
        details: [
          s(
            "playlist-basics",
            null,
            tx(
              "Egy dal a műsortárban",
              "A műsortárban minden sor egy műsortétel. Ha ugyanazt a dalt az alkalom elején és végén is eléneklitek, kétszer is felveheted, akár más címmel vagy hangnemben. Az aktuális műsortár az a lista, amellyel éppen dolgozol. Ha betöltesz egy mentett műsortárat, másolatot kapsz. A mentett lista akkor változik meg, amikor visszamented a módosításaidat.",
              "A song in a playlist",
              "A playlist entry is one appearance of a song in the set. You can add the same song twice, even with a different title or key each time. The current playlist is the one you are working on. Opening a saved playlist gives you a working copy. Save it back to update the saved list."
            )
          ),
          s(
            "section-basics",
            null,
            tx(
              "Szakaszok és instrukciók",
              "A program szakaszokra osztja a dalt. Egy versszak vagy refrén például egy szakasz. A vetítési előnézetben ellenőrizheted, hogyan látja majd a közönség. Az instrukció az előadáshoz írt útmutatás. Ha például az utolsó versszak után kétszer éneklitek a refrént, ezt az instrukcióban adhatod meg.",
              "Sections and instructions",
              "A section is a part of a song, such as a verse or chorus. The projection preview shows how it will look to the audience. Performance instructions describe how you want to play this song. For example, use them to repeat the chorus twice after the last verse."
            )
          ),
          s(
            "leader-basics",
            null,
            tx(
              "Daladatbázis és dicsőítésvezetői profil",
              "A program a daladatbázisban tárolja a dalokat. Ezeket a dalkönyvtárban böngészheted. Ha bejelentkezel a fiókodba, az eszközödön mentett változtatásokat feltöltheted, az időközben máshol mentett változtatásokat pedig letöltheted. Ezt nevezzük szinkronizálásnak. Egy dicsőítésvezetői profilban azt tarthatod számon, hogy az adott vezető mely dalokat kedveli, milyen hangnemben énekli őket, és melyeket válogatta össze vasárnapra.",
              "Accounts and worship leader profiles",
              "The song database is the collection of songs stored on your device. Browse it in the song library. Signing in to your account lets you exchange changes between your device and the copy stored online. This is called synchronization. A worship leader profile keeps one leader’s choices together, such as their preferred songs, the keys they sing in and the playlist they have prepared for Sunday."
            )
          ),
          s(
            "session-basics",
            null,
            tx(
              "Közös vetítés több eszközön",
              "Ha megosztod a vetítést, mások a saját eszközükkel csatlakozhatnak hozzá. Ezt nevezzük közös vetítésnek. Követő módban a készüléked azt a dalt mutatja, amelyre a vetítést irányító személy lép. Ha engedélyt kapsz rá, vezető módban te is válthatsz dalt a többieknek.",
              "Sharing a projection",
              "When you share a projection, other people can join it on their own devices. The app calls this a session. In follower mode, your screen follows the song chosen by the person controlling the projection. With their permission, you can use leader mode to change songs for everyone."
            )
          ),
          s(
            "song-basics",
            null,
            tx(
              "Mit látnak a zenészek?",
              "Ha túl magas a dal, lejjebb viheted a hangnemét. Ezt hívjuk transzponálásnak. A gitáros azt is megadhatja, hová csípteti a húrszorítót (a capót), hogy a program a megfelelő akkordfogásokat mutassa. A dal hangnemét, címét, szerzőjét és más adatait a Metaadatok lapon találod.",
              "What musicians see",
              "If a song is too high to sing, you can lower its key. Changing key this way is called transposing. Guitarists can also specify where they clamp a capo across the strings so they see the right chord shapes. The Metadata tab holds the song’s key, title, author and other details."
            )
          ),
        ],
      }
    ),
    s(
      "profile-database",
      "[data-tutorial-id='full-profile-database']",
      tx(
        "Fiók, dalok és dicsőítésvezető",
        "Itt jelentkezhetsz be a fiókodba, a felhasználó gombbal pedig beállításprofilt választhatsz. A szinkronizálás gombbal egyeztetheted az eszközödön tárolt dalokat az interneten tárolt példányukkal. Ha dicsőítésvezetőt választasz, az ő dalaihoz mentett beállításokat és műsortárakat használhatod.",
        "Your account, songs and worship leader",
        "Sign in here to sync the songs on your device with the copy stored online. The user button picks your settings profile. Choose a worship leader to use that person’s song settings and saved playlists."
      ),
      {
        helpIcons: [IconType.USER, IconType.SYNC, IconType.LEADER, IconType.SESSIONS],
        prepare: side,
        actions: [{ id: "sync-now", label: tl("Szinkronizálás most", "Synchronize now"), command: "sync-now" }],
        details: [
          s(
            "sync-settings-profiles",
            "[data-tutorial-id='full-settings-profiles']",
            tx(
              "Beállításprofil választása",
              "Ha többen használjátok felváltva az eszközt, a felhasználó gombbal válthatsz a beállításprofilok között. Ha több profil van, a gomb sarkában az aktív profil színes betűjele látszik. Az ablakban profilt választhatsz, újat hozhatsz létre, átnevezheted, átszínezheted vagy törölheted. Bejelentkezve a ceruzával megnyíló szerkesztőben a „Tárolás a fiókban” jelölővel egy eszközprofilt a fiókodba tehetsz (felhő ikon, a többi eszközödre is eljut), vagy egy fiókprofilt visszatehetsz az eszközre. Egy profilra kattintva rögtön átváltasz rá; ha még egyszer rákattintasz (vagy eleve duplán kattintasz), az ablak bezárul. Az ablak szövegében a Beállítások → Profilok hivatkozás megnyitja azt a lapot, ahol minden profil minden beállítását karbantarthatod.",
              "Choose a settings profile",
              "If several people take turns on this device, the user button switches between settings profiles. With more than one profile, its corner shows the active profile's colored initial. In the window you can pick a profile, create one, rename, recolor or delete it. While signed in, the Store in the account box of the pencil editor moves a device profile into your account (cloud icon, it reaches your other devices) or an account profile back to the device. Clicking a profile switches to it at once; click it again (or double-click it) to close the window. The Settings → Profiles link in the window's text opens the page where every setting of every profile can be maintained."
            ),
            { helpIcons: [IconType.USER, { label: "✎" }, "images/profile-account.svg"] }
          ),
          s(
            "sync-account",
            ".user-login-input-wrapper",
            tx(
              "Felhasználói fiók",
              "Kattints a felhasználónévre: itt jelentkezhetsz be, válthatsz másik fiókra, vagy jelentkezhetsz ki. A kiválasztott fiók határozza meg, melyik daladatbázissal dolgozol ezen az eszközön, és melyik online példánnyal egyeztet a program.",
              "User account",
              "Click the user name to sign in, switch accounts or sign out. Your choice determines which song database you use on this device and which online copy it syncs with."
            )
          ),
          s(
            "sync-main",
            ".user-sync-group .user-sync-main-btn",
            tx(
              "Szinkronizálás indítása",
              "Kattints a szinkronizálás gombjára. Ha még szerkesztesz egy dalt, és szeretnéd megtartani a változtatásaidat, zárd be a kérdést, mentsd el a dalt, majd indítsd újra a szinkronizálást. Az „Elvetés és szinkronizálás” választásakor a mentetlen módosításaid elvesznek. Bejelentkezés nélkül a „Publikus dalok letöltése” gombbal tölthetsz le dalokat. Feltöltés előtt egy ablak felsorolja a helyben módosított elemeket, köztük a fiókod beállításprofiljait is: mindegyiknél eldöntheted, hogy feltöltöd, visszaállítod a legutóbb szinkronizált változatra, vagy most kihagyod. Az Összehasonlítás gomb egymás mellett mutatja a profil két változatának eltérő beállításait. A szinkronizálás végén a lista a feltöltött és a letöltött profilokat is mutatja; egy letöltött profilt az előző változatával is összevethetsz. Az eszközprofilok nem szinkronizálódnak: ha vannak ilyenek, az ablak alján egy sor felsorolja őket.",
              "Start synchronization",
              "The main Sync button starts synchronization. If you have unsaved song edits, Discard & Sync drops those edits. To keep them, dismiss the prompt, save the song, and start Sync again. In guest mode, Download Public Songs starts the download. Before uploading, a window lists the locally changed items, including your account's settings profiles: for each one, choose to upload it, restore the last synchronized version, or skip it for now. Compare shows the settings that differ between the two versions of a profile side by side. When the sync finishes, the list also shows the uploaded and downloaded profiles; a downloaded profile can be compared with its previous version. Device profiles are not synchronized: a line at the bottom of the window lists them, if there are any."
            ),
            { helpIcons: [IconType.SYNC], actions: [{ id: "sync-now", label: tl("Szinkronizálás most", "Synchronize now"), command: "sync-now" }] }
          ),
          s(
            "sync-badges",
            ".user-sync-group",
            tx(
              "Mit jelentenek a nyilak?",
              "A ↑ azt mutatja, hogy az eszközödön vannak feltöltésre váró változtatások (dalok, vezetői adatok vagy a fiókod beállításprofiljai). A ↓ az innen még hiányzó, letölthető változtatásokat jelzi. A piros szám az ellenőrzésre váró dalok száma. Ha a felhő ikon hibát jelez, ellenőrizd az internetkapcsolatot. Lehet, hogy újra be kell jelentkezned.",
              "What the arrows mean",
              "↑ marks local changes waiting to upload (songs, leader data or your account's settings profiles) and ↓ marks downloads. A red count means songs need review. A cloud error can indicate either a lost connection or a session that needs a new sign-in."
            ),
            { helpIcons: [{ label: "↑" }, { label: "↓" }, IconType.CLOUD_ACCESS_FAILED] }
          ),
          s(
            "sync-attention-colors",
            "[data-tutorial-id='full-profile-database']",
            tx(
              "Színes teendőjelzések",
              "A nézetváltó és a kliensnézet színes pontjai a teendő típusát jelzik: zöld a feltöltés, kék a letöltés, türkiz mindkettő, narancs az offline állapot. A piros további teendőt jelez, például dalellenőrzést, frissítést vagy újrabejelentkezést.",
              "Attention badge colors",
              "Dots on the view switcher and in client view identify the task: green for upload, blue for download, turquoise for both, and orange for offline. Red indicates another task, such as song review, an app update or signing in again."
            ),
            { helpIcons: [IconType.VIEWER, "images/menu.svg"] }
          ),
          s(
            "sync-menu",
            [".sync-dropdown-menu", ".sync-menu-toggle"],
            tx(
              "Szinkronizálási menü",
              "A szinkronizálás gomb melletti nyíllal a teljes adatbázist fájlba mentheted (exportálás), fájlból betöltheted (importálás), vagy lecserélheted az online példányra. Bejelentkezés után itt találod az Ellenőrizendő dalok menüpontot is. Egyetlen dal vagy kotta beolvasásához a dalkezelő eszköztár importálás gombját használd.",
              "Synchronization menu",
              "Open the arrow beside Sync to save the whole database to a file (export), load it from a file (import) or replace it with the online copy. Once signed in, you can also open Songs to Review here. To bring in just one song or score, use Import on the song toolbar."
            ),
            { helpIcons: [{ label: "▾" }], prepare: () => clickVisible(".sync-menu-toggle") }
          ),
          s(
            "profiles-leader-settings",
            "[data-tutorial-id='full-leader-settings']",
            tx(
              "Vezető kiválasztása vagy a vetítés irányítása",
              "Saját vetítésnél a gomb a Beállítások között a dicsőítésvezetők lapját nyitja meg. Ha Közeli módban követsz egy vetítést, ugyanezzel a gombbal átveheted az irányítást, amennyiben a vetítést megosztó személy ezt engedélyezte. A kék szín jelzi, hogy vezető módban vagy. Újbóli kattintással visszatérsz a követéshez.",
              "Worship leaders and projection control",
              "In your own session, this button opens the Leaders page in Settings. If you joined through Nearby mode and the person sharing the projection permits it, use the button to switch to leader mode. Blue means you can control the projection. Press it again to return to following."
            ),
            { helpIcons: [IconType.LEADER] }
          ),
          s(
            "profiles-leader",
            ".user-leader-select-wrapper",
            tx(
              "Dicsőítésvezetői profil",
              "A kiválasztott vezetőhöz külön elmentheted a kedvelt dalait, a számára megfelelő hangnemet, a gitárra csíptetett húrszorító (capo) helyét, az előadásra vonatkozó instrukciókat és az egyes alkalmak műsortárát.",
              "Worship leader profile",
              "A worship leader profile keeps a leader’s preferred songs, key changes, capo positions, performance instructions and playlists for particular dates. A capo is the clamp a guitarist places across the strings."
            )
          ),
          s(
            "profiles-session",
            ".user-session-btn",
            tx(
              "Közös vetítés",
              "Ezzel a gombbal nyithatod meg a közös vetítés ablakát, ahol saját vetítést oszthatsz meg, vagy más eszköz vetítéséhez csatlakozhatsz.",
              "Sessions",
              "This button opens the Sessions window, where you can share your projection or join one from another device."
            ),
            { helpIcons: [IconType.SESSIONS] }
          ),
          s(
            "profiles-settings",
            "[data-tutorial-id='full-user-settings']",
            tx(
              "Profil- és alkalmazásbeállítások",
              "A felület, vetítés, adatkezelés, stílusok és kapcsolatok részletes beállításai itt érhetők el.",
              "Profile and application settings",
              "Detailed interface, projection, data, style and connection settings are available here."
            ),
            { helpIcons: [IconType.SETTINGS] }
          ),
        ],
      }
    ),
    sessionsTutorial(".user-session-btn", IconType.SESSIONS, side),
    s(
      "song-tree",
      ".song-list-panel",
      tx(
        "Dalkönyvtár",
        "Itt kereshetsz a dalok között. Kattints egy dalra, hogy megnyisd a szerkesztőben. Ha az előadáshoz is fel szeretnéd venni, húzd át a műsortárba.",
        "Song library",
        "Browse and search your songs here. Click a song to open it in the editor. Drag it into the playlist to include it in the performance."
      ),
      {
        prepare: side,
        details: [
          s(
            "song-preference",
            ".preferred-filter-btn",
            tx(
              "Kedveltségi szűrő",
              "Ha kiválasztasz egy dicsőítésvezetőt, a kereső melletti szív gomb három nézet között vált. Az alapnézet a kedvelt és a semleges dalokat mutatja. A második nézetben csak a kedvelt dalok jelennek meg. A harmadik a figyelmen kívül hagyott dalokat is megjeleníti. A többi aktív szűrő mindhárom nézetben érvényben marad.",
              "Preference filter",
              "With a worship leader selected, the heart button next to Search cycles through three views. The default view shows preferred and neutral songs. The second shows preferred songs only. The third also includes ignored songs. Other active filters apply in all three views."
            ),
            {
              helpIcons: [IconType.BIG_HEART_EMPTY, IconType.BIG_HEART_FILLED, IconType.EYE],
              unavailable: tl(
                "A szív gomb csak akkor jelenik meg, ha kiválasztottál egy dicsőítésvezetőt.",
                "The heart button appears only when a worship leader is selected."
              ),
            }
          ),
          s(
            "song-preference-status",
            [".song-heart", ".song-list-panel"],
            tx(
              "Kedvelt dal megjelölése",
              "Válassz dicsőítésvezetőt, majd kattints a dal melletti szívre. A telt szív jelzi, hogy a dal az ő kedvelt dalai közé tartozik. Újabb kattintással visszaállíthatod semlegesre. Ha mellőzni szeretnéd a dalt, kattints rá a jobb egérgombbal, és a Preferencia sorban válaszd a „Figyelmen kívül hagyott” lehetőséget. A kereső melletti szívvel azt választod ki, mely dalok látszanak. Az üres szív a kedvelt és a semleges dalokat mutatja, a telt szív csak a kedvelteket, a szem pedig a figyelmen kívül hagyottakat is.",
              "Mark a song as preferred",
              "Select a leader profile. Click the heart next to a song to mark it Preferred, or click a filled heart to make the song Neutral. The song's context menu has a Preference row with Neutral, Preferred and Ignored. The filter beside the search box hides ignored songs with the empty heart, shows only preferred songs with the filled heart, and includes ignored songs with the eye icon."
            ),
            { helpIcons: [IconType.HEART_EMPTY, IconType.HEART_FILLED, IconType.HEART_IGNORED] }
          ),
          s(
            "song-search",
            ".song-filter-input",
            tx(
              "Keresés",
              "Írd be a cím vagy a dalszöveg egy részét. A keresési beállításoktól függően a program a dal egyéb adataiban is kereshet.",
              "Search",
              "Type part of the title or lyrics. Depending on your settings, the app may also search other song details."
            ),
            { helpIcons: [IconType.CLEAR] }
          ),
          s(
            "song-search-options",
            ".song-search-toggle-btn",
            tx(
              "Keresés finomítása",
              "A hagyományos keresésnél megadhatod, hogy hasonló szöveget is keressen-e a program, számítson-e a kis- és nagybetűk közti különbség, vagy csak egész szavakat fogadjon el.",
              "Search options",
              "Traditional search can match similar text, respect letter case and require complete words."
            ),
            {
              helpIcons: [IconType.SEARCH_FUZZY, IconType.SEARCH_CASE, IconType.SEARCH_WHOLE_WORD],
              unavailable: tl(
                "Ezek a gombok csak hagyományos keresésnél látszanak, és csak ha a dallista elég széles.",
                "These buttons appear only with traditional search, and only when the song list is wide enough."
              ),
            }
          ),
          s(
            "song-content-filters",
            ".song-list-panel",
            tx(
              "Tartalmi és nyelvi szűrők",
              "Alapértelmezésben minden daltípus engedélyezett. A helyi menü Szűrő almenüjében külön kapcsolhatók az akkordos, csak szöveges, csak kottás és megjelölt elemek. Az Általános beállítások dalnyelvi szűrője is szűkít; hiányzó dalnál ezeket és a kedveltségi szűrőt is ellenőrizd.",
              "Content and language filters",
              "All song types are enabled by default. The context menu's Filter submenu separately includes songs with chords, text-only, score-only and marked entries. General settings also has a song-language filter; if a song is missing, check these and the preference filter."
            ),
            { helpIcons: ["fa fa-filter", IconType.CHECKBOX_CHECKED, IconType.CHECKBOX_EMPTY] }
          ),
          s(
            "song-active-filter",
            [".song-tree-filter-watermark", ".song-list-panel"],
            tx(
              "Aktív szűrés jelzése",
              "A tölcsér akkor jelenik meg, ha ki van kapcsolva valamelyik tartalmi szűrőbeállítás, aktív a dalnyelvi szűrő, vagy a kedveltségi nézet csak a kedvelt dalokat mutatja. Ha egy figyelmen kívül hagyott dalt keresel, a szív gombbal válts arra a nézetre, amely ezeket a dalokat is megjeleníti. A keresőmező törlése egyik szűrőbeállítást sem módosítja.",
              "Active filter indicator",
              "The funnel appears when a content category is turned off, the song-language filter is set, or the preference view shows only preferred songs. To find an ignored song, use the heart button to switch to the view that includes ignored songs. Clearing the search field leaves these filter settings in place."
            ),
            { helpIcons: ["fa fa-filter"] }
          ),
          s(
            "song-items",
            [".song-list-panel .song-item", ".song-list-panel"],
            tx(
              "Dalok és csoportok",
              "A mappák összetartozó változatokat jelölnek; a dalok csoportosítására és műsortárhoz adására is lehetőséget adnak.",
              "Songs and groups",
              "Folders represent related versions. Songs can be grouped with another song or added to the playlist."
            ),
            { helpIcons: [IconType.FOLDER, IconType.MUSIC, IconType.TEXT_ONLY, IconType.SCORE] }
          ),
          s(
            "song-drag-and-drop",
            ".song-list-panel",
            tx(
              "Áthúzás és fájlimportálás",
              "Húzd a dalt a Műsortár kívánt helyére. Dalokat úgy csoportosíthatsz, hogy egy dalt egy másik dalra vagy egy csoportmappára húzol. A Dalkönyvtárba húzott külső fájl megnyitja az importálót. Támogatott kiterjesztések a .chp, .abc, .musicxml, .xml, .mxl, .txt, .pdf, .docx, .htm és .html.",
              "Drag and drop",
              "Drag a song to the desired position in the playlist. To group songs, drop a song onto another song or a group folder. Dropping an external file into the song library opens the importer. It supports .chp, .abc, .musicxml, .xml, .mxl, .txt, .pdf, .docx, .htm and .html."
            )
          ),
          s(
            "song-context",
            ".song-list-panel",
            tx(
              "Helyi menü",
              "Kattints a dalra a jobb egérgombbal, vagy érintőképernyőn tartsd rajta az ujjad. A megnyíló helyi menüből megoszthatod a dalt. Vendégként itt törölheted, bejelentkezve pedig a korábbi változatait nézheted meg. A csoportba tartozó dalt itt veheted ki a csoportjából. Ha másoltál valamit, amit a program dalként be tud olvasni, a vágólapról is beillesztheted.",
              "Context menu",
              "Right-click or press and hold a song to open its context menu. Use it to share the selected song. In guest mode you can delete the song here. With an account you can open its version history. Ungroup appears for songs in a group. Import from clipboard is available when the app can read importable clipboard content."
            ),
            { helpIcons: ["fa fa-filter", "fa fa-sort", "fa fa-history", "fa fa-clipboard", "fa fa-share-alt"] }
          ),
          s(
            "song-keyboard",
            ".song-list-panel",
            tx(
              "Billentyűzet",
              "Kattints a dalkönyvtár listájába. A Fel és Le nyíllal egy dalt léphetsz, a Page Up és Page Down billentyűkkel egy oldalt. A Szóköz egy oldallal előre, a Shift+Szóköz egy oldallal vissza visz. A Home az első, az End az utolsó dalra ugrik. Az Enter, akárcsak a dupla kattintás, hozzáadja a kijelölt dalt a műsortárhoz. A Delete kiveszi a dalt a csoportjából. A Ctrl+V vagy a Shift+Insert a vágólapról olvas be dalt.",
              "Keyboard",
              "With the song library list focused, Up and Down move by one song. Page Up, Page Down and Space move by a page. Shift+Space moves back a page. Home and End go to the first and last songs. Enter adds the selected song to the playlist, just like double-clicking. Delete removes the selected song from its group. Ctrl+V or Shift+Insert imports from the clipboard."
            )
          ),
        ],
      }
    ),
    s(
      "playlist",
      ".playlist-panel-container",
      tx(
        "Műsortár",
        "Itt rakhatod sorba az előadás dalait. Egy dalhoz megadhatsz másik címet, hangnemet, capoállást vagy előadási instrukciót. Ezek a beállítások az adott műsortételhez tartoznak, így a dalkönyvtárban megmarad az eredeti változat.",
        "Playlist",
        "Put the songs in performance order here. Each entry can have its own title, key change, capo position and performance instructions. The original song stays in the library."
      ),
      {
        prepare: side,
        details: [
          s(
            "playlist-items",
            ".playlist-items-container",
            tx(
              "Dalok a műsortárban",
              "Kattints egy sorra a dal megjelenítéséhez. Több sort együtt is kijelölhetsz és áthelyezhetsz. Minden sorhoz külön címet, hangnemet, capoállást és instrukciót adhatsz.",
              "Songs in the playlist",
              "The selected song is displayed; multiple rows can be selected together and reordered. An individual title, key, capo setting and instructions can be defined separately for each song."
            )
          ),
          s(
            "playlist-load-save",
            ["[data-tutorial-id='full-playlist-load'], [data-tutorial-id='full-playlist-save']", ".playlist-items-container"],
            tx(
              "Műsortár betöltése és mentése",
              "Ha kiválasztottál egy dicsőítésvezetőt, a Betöltés gombbal a naptárából vagy a személyes listái közül választhatsz. A Mentés gombbal ugyanide menthetsz. Vezető nélkül fájlból tölthetsz be és fájlba menthetsz. Ha a gombsor rejtve van, a Betöltés és a Mentés a műsortár helyi menüjében érhető el.\n\nBetöltéskor először a saját vezetőidet látod. A Csoportom alatt a csoportod és az alcsoportjai vezetőinek összes műsortárát megnyithatod olvasásra. Rendszergazdaként ez az általad kezelt csoportokra vonatkozik. Más vezetőktől a nyilvános műsortárakat látod. A fa gombbal a vezetők neveit csoportonként rendezheted. A Csoportom neve alatt akkor látszik ez a bontás, ha a vezetők több csoporthoz tartoznak. A program megjegyzi az elrendezést. A lenyíló listában a nyilakkal nyithatod és csukhatod össze a csoportokat. A keresőbe vezető- vagy csoportnevet írhatsz. A találatok ágai keresés közben automatikusan megnyílnak. A választáshoz a vezető nevére kattints.\n\nBetöltés után a műsortár másolatával dolgozol. Ha változtattál rajta, szinkronizáláskor vagy kilépéskor a program felajánlja, hogy frissíti a mentett példányt. Ha ezt elutasítod, az aktuális műsortár önálló marad, és a program többé nem kérdez rá erre a mentésre.\n\nHa a betöltött műsortár néhány dala azóta megváltozott, a mentés ablakában megjelenik A dalok jelenlegi változatával mentem kapcsoló. Más napra, más vezetőhöz vagy új néven mentve alapból be van kapcsolva, így az új lista a most látott változatokra hivatkozik. Az eredeti helyére mentve alapból ki van kapcsolva. Az a dal, amelynek az utasításai a jelenlegi változatból hiányzó szakaszt neveznek meg, a régi változatával marad: az ablak felsorolja ezeket. Az a dal is, amelynél a lista változatát választottad.\n\nA saját mentett műsortárad mellett a halvány földgömb azt jelzi, hogy a lista nem nyilvános: csak azok látják, akiknél a vezető a Csoportom alatt szerepel, vagy akik hozzáférést kaptak a vezetőhöz. Kattints rá, hogy nyilvános legyen. Ekkor a földgömb élénk színű. A megosztás gomb is nyilvánossá teszi a listát, és hivatkozást ad hozzá. Zárt csoport vezetőjének nyilvános listáját csak a tagok nyithatják meg. Ha a lista valamelyik dalt olyan változattal tartalmazza, amelyet nem mindenki láthat (például a saját piszkozatoddal vagy egy elutasított javaslattal), a program ezt a nyilvánossá tétel, a megosztás és egy nyilvános lista felülírása előtt jelzi, és felsorolja a dalokat. A lista így is megosztható. A kuka a mentett műsortárat törli. Ha egy vezető listáit csak olvashatod, a földgömb és a kuka nem jelenik meg.\n\nA névvel mentett személyes listák (🔒) a vezető saját listái: nem tehetők nyilvánossá és nem oszthatók meg, a Csoportom alatt sem látszanak másoknak. Ezért mellettük nincs földgömb és megosztás gomb. Ha egy ilyen listát mégis megosztanál, mentsd el egy dátumra, és azt oszd meg.",
              "Load and save playlists",
              "When you have selected a worship leader, use Load and Save to open a playlist from that leader’s calendar or personal lists, or save one there. Without a leader, these actions open and save files. If the toolbar is hidden, choose Load or Save from the playlist’s context menu.\n\nThe list of leaders starts with your own. My group includes leaders in your group and its subgroups, or the groups you manage as an administrator. You can read all their playlists. For other leaders, you can open public playlists. Use the tree button to arrange leaders by group. My group shows this breakdown when its leaders belong to more than one group. The app remembers the layout. Use the arrows in the dropdown to expand and collapse groups. Search by leader or group name to open the matching branches automatically. Select a leader by name.\n\nLoading a playlist gives you a copy to work on. If you have changed it, the app offers to update the saved list before syncing or closing. If you decline, the current playlist becomes independent and the app stops asking about that save.\n\nIf some songs of the loaded playlist have changed since, the save window shows the Save with the songs' current versions switch. It is on by default when you save to another day, another leader or under a new name, so the new list refers to the versions you see now. It is off by default when you save back to the original place. A song keeps its old version when its instructions name a section missing from the current one, and the window lists these. So does a song where you chose the list's version.\n\nA dim globe beside one of your saved playlists means it is not public: only people who see the leader under My group, or who were given access to the leader, can see it. Click the globe to make it public. A bright globe means it is already public. The share button also makes the playlist public and gives you a link to send. For a leader in a private group, only group members can open the list. If the list has a song in a version that not everyone may see, such as your own draft or a rejected proposal, the app tells you and names the songs before you make the list public, share it or save over a public one. You can still go ahead. The trash button deletes the saved playlist. If you can only read a leader's lists, the globe and the trash button do not appear.\n\nPersonal lists (🔒), saved by name, belong to the leader alone: they cannot be made public or shared, and other people do not see them under My group. That is why they have no globe or share button. To share one anyway, save it to a date and share that list."
            ),
            {
              helpIcons: [
                IconType.LOAD,
                IconType.SAVE,
                "images/group-tree.svg",
                { label: "▸" },
                { label: "▾" },
                "images/public-list.svg",
                "images/share.svg",
                "images/trashcan.svg",
                { label: "🔒" },
              ],
              highlightTargets: ["[data-tutorial-id='full-playlist-load']", "[data-tutorial-id='full-playlist-save']"],
            }
          ),
          s(
            "playlist-move",
            ["[data-tutorial-id='full-playlist-move-up'], [data-tutorial-id='full-playlist-move-down']", ".playlist-items-container"],
            tx(
              "Műsortételek mozgatása",
              "A kijelölt műsortételek a fel és le nyilakkal egy pozícióval előrébb vagy hátrébb helyezhetők. Ha a gombsor rejtve van, a sorokat húzással vagy a helyi menü Mozgatás fel és Mozgatás le parancsával mozgathatod.",
              "Move playlist entries",
              "Use the up and down arrows to move the selected playlist entries one position earlier or later. If the toolbar is hidden, drag the entries or choose Move up or Move down from the context menu."
            ),
            {
              helpIcons: [IconType.MOVE_UP, IconType.MOVE_DOWN],
              highlightTargets: ["[data-tutorial-id='full-playlist-move-up']", "[data-tutorial-id='full-playlist-move-down']"],
            }
          ),
          s(
            "playlist-transpose",
            ["[data-tutorial-id='full-playlist-transpose-up'], [data-tutorial-id='full-playlist-transpose-down']", ".playlist-items-container"],
            tx(
              "Transzponálás",
              "A nyilakkal félhangonként feljebb vagy lejjebb viheted a kijelölt dalok hangnemét. Ezt hívjuk transzponálásnak. Így például a saját hangodhoz igazíthatod a dalt. Ha a gombsor rejtve van, a transzponálást a helyi menüben állíthatod be.",
              "Transpose",
              "Use the arrows to raise or lower the key of the selected songs one semitone at a time. This is called transposing. For example, use it to put a song in a comfortable singing range. If the toolbar is hidden, set the transposition in the context menu."
            ),
            {
              helpIcons: [IconType.TRANSPOSE_UP, IconType.TRANSPOSE_DOWN],
              highlightTargets: ["[data-tutorial-id='full-playlist-transpose-up']", "[data-tutorial-id='full-playlist-transpose-down']"],
            }
          ),
          s(
            "playlist-capo",
            ["[data-tutorial-id='full-playlist-capo-up'], [data-tutorial-id='full-playlist-capo-down']", ".playlist-items-container"],
            tx(
              "Capo",
              "A nyilakkal megadhatod, hányadik bundra kerül a gitár húrszorítója (a capo). A program ehhez igazítja az adott műsortételben látható akkordokat. Ha a gombsor rejtve van, a capót a helyi menüben választhatod ki.",
              "Capo",
              "Use the arrows to set the fret where the guitarist places the capo. The displayed chords for this entry adjust to that position. If the toolbar is hidden, choose the capo in the context menu."
            ),
            {
              helpIcons: [IconType.CAPO_UP, IconType.CAPO_DOWN],
              highlightTargets: ["[data-tutorial-id='full-playlist-capo-up']", "[data-tutorial-id='full-playlist-capo-down']"],
            }
          ),
          s(
            "playlist-remove",
            ["[data-tutorial-id='full-playlist-remove']", ".playlist-items-container"],
            tx(
              "Eltávolítás",
              "A kijelölt tételeket az aktuális műsortárból távolítja el; az adatbázis dalait nem törli. Ha a gombsor rejtve van, használd a helyi menü Törlés parancsát vagy a Delete billentyűt.",
              "Remove",
              "Remove selected entries from the current playlist without deleting database songs. If the toolbar is hidden, choose Delete from the context menu or press the Delete key."
            ),
            { helpIcons: [IconType.REMOVE] }
          ),
          s(
            "playlist-edit",
            ["[data-tutorial-id='full-playlist-edit']", ".playlist-items-container"],
            tx(
              "Műsortétel szerkesztése",
              "Jelölj ki egy sort, majd ezzel a gombbal adj neki saját címet. Ha a gombsor rejtve van, kattints duplán a címre, vagy válaszd a helyi menü Cím szerkesztése parancsát.",
              "Edit playlist entry",
              "Select an entry and use this button to give it a title for this performance. If the toolbar is hidden, double-click the title or choose Edit title from the context menu."
            ),
            { helpIcons: [IconType.EDIT] }
          ),
          s(
            "playlist-add",
            ["[data-tutorial-id='full-playlist-add']", ".playlist-items-container"],
            tx(
              "Dal hozzáadása",
              "A dalkönyvtárban kijelölt dalt hozzáadja az aktuális műsortárhoz. Rejtett gombsornál kattints duplán a dalra a dalkönyvtárban, vagy húzd a műsortárba.",
              "Add song",
              "Add the selected library song to the current playlist. If the toolbar is hidden, double-click the song in the library or drag it into the playlist."
            ),
            { helpIcons: [IconType.ADD] }
          ),
          s(
            "playlist-instructions",
            ".playlist-items-container",
            tx(
              "Cím és instrukciók",
              "Ha más címet szeretnél használni erre az alkalomra, kattints duplán a címre. Az előadási instrukciókat a sor jobb szélén szerkesztheted. Kattints oda duplán, érintőképernyőn pedig koppints egyszer. Az itt megadott cím és instrukció ehhez a műsortételhez tartozik. A pipa jelzi, hogy van mentett instrukció, a többszínű pipa pedig azt, hogy az instrukció színezést is tartalmaz.",
              "Title and instructions",
              "Each playlist entry can have its own title and performance instructions. Double-click the title to edit it. Open the instructions editor in the rightmost cell with a double-click, or with one tap on a touchscreen. These settings belong to the playlist entry. A check mark indicates saved instructions. A multicoloured check mark indicates that the instructions include colouring."
            ),
            { helpIcons: [IconType.CHECKBOX_EMPTY, IconType.CHECKBOX_CHECKED, IconType.CHECKBOX_CHECKED_COLOURED] }
          ),
          s(
            "playlist-song-version",
            ["[data-tutorial-id='playlist-revision-mark']", ".playlist-items-container"],
            tx(
              "A dal másik változata",
              "Ha egy cím mellett jel áll, a dal szövege eltér attól a változattól, amellyel a műsortárba került: azóta frissült, vagy te a dal egy másik változatát látod. A kis- és nagybetűk meg az írásjelek eltérése nem számít, az akkordoké igen. A jel azt mutatja, milyen változattal készült a lista:\n{icon:images/song-other-version.svg} a dal egy közzétett vagy a saját változatoddal, amelyet te is megnézhetsz;\n{icon:images/song-private-version.svg} a vezető saját, közzé nem tett változatával: piszkozattal, elbírálásra váró, elutasított vagy visszatartott változattal, vagy egy olyan csoportéval, amelyet nem látsz. Ezt csak a vezető profiljának olvasója és szerkesztője, meg a vezető csoportjának vagy egy fölötte lévő csoportnak az adminja nézheti meg, és egy másik ág privát csoportjának tartalmát ők sem;\n{icon:images/song-hidden-version.svg} a vezető saját, közzé nem tett változatával, amelyet te nem nézhetsz meg: a jelenlegi változatot látod, nincs vele teendőd;\n{icon:images/song-unavailable-version.svg} egy nem elérhető változattal: törölték, a beküldője eldobta, egy másik ág privát csoportjáé, vagy az eszköz még nem töltötte le.\nA {icon:images/song-version-warn.svg} jelvény azt jelzi, hogy a tétel instrukciói közül néhány nem talál szakaszt abban a változatban, amelyet látsz; a jel súgója felsorolja ezeket.\n\nA helyi menü {icon:fa fa-columns} Összehasonlítás a lista változatával parancsa egymás mellé teszi a lista változatát és a jelenlegit, ha a lista változata megvan az eszközön. Itt fogadhatod el a jelenlegi változatot is: a jel eltűnik, a műsortár ettől kezdve ehhez a változathoz méri a dalt, és a változást a következő mentéssel tárolod. Ha az instrukciók nem találnak szakaszt, az ablak felsorolja őket, és elfogadás után rögtön szerkesztheted is az instrukciókat. Ha a lista változata nincs meg ({icon:images/song-hidden-version.svg} {icon:images/song-unavailable-version.svg}), nincs mivel összehasonlítani, és a jellel nincs teendőd: ezek a jelek csak akkor jelennek meg, ha a Beállítások → Műsortár oldalon bekapcsolod őket.\n\nHa a dal listabeli változata megvan az eszközön, A lista változatát vetítsd kapcsolóval azt láthatod, vetítheted és vezérelheted a szerkesztőből is; ilyenkor a jel zöld keretet kap ({icon:images/song-other-version-shown.svg} {icon:images/song-private-version-shown.svg}), a szerkesztés és a mentés pedig nem érhető el. Az eszköz szinkronizáláskor a mai és a későbbi listák, valamint a személyes listák dalváltozatait tölti le, így ezek internet nélkül is megvannak; egy régebbi listáét a betöltésekor. Ha vezetőként irányítasz egy helyi hálózati vetítést, a vetítő eszköz megadja a műsortára változatait, és a választott változatot vetíti.",
              "Another version of the song",
              "A mark beside a title means the song’s text differs from the version it was added to the playlist with: it has changed since, or you see another version of the song. Differences in letter case and punctuation do not count, those of the chords do. The mark shows what the list was made with:\n{icon:images/song-other-version.svg} a published version of the song or your own one, which you can see too;\n{icon:images/song-private-version.svg} the leader’s own unpublished version: a draft, a proposal waiting for review, a rejected or held back version, or one of a group you do not see. Only a reader or editor of the leader’s profile and an admin of the leader’s group or of a group above it can see it, and even they not the content of another branch’s private group;\n{icon:images/song-hidden-version.svg} the leader’s own unpublished version, which you may not see: you see the current version, there is nothing to do;\n{icon:images/song-unavailable-version.svg} a version that is not available: deleted, discarded by its uploader, of another branch’s private group, or not downloaded to this device yet.\nThe {icon:images/song-version-warn.svg} badge means some of the entry’s instructions name no section of the version you see; the mark’s tooltip lists them.\n\nThe context menu’s {icon:fa fa-columns} Compare with the list’s version puts the list’s version beside the current one, when this device has the list’s version. This is also where you accept the current version: the mark goes, the playlist compares the song with this version from then on, and the next save keeps the change. When instructions name no section, the window lists them, and after accepting you can edit the instructions right away. Without the list’s version ({icon:images/song-hidden-version.svg} {icon:images/song-unavailable-version.svg}) there is nothing to compare, and nothing to do with the mark: these marks show only when you turn them on in Settings → Playlist.\n\nWhen this device has the song’s version in the list, Project the list’s version lets you see, project and control it from the editor too; the mark gets a green frame ({icon:images/song-other-version-shown.svg} {icon:images/song-private-version-shown.svg}), and editing and saving are not available meanwhile. Synchronizing downloads the song versions of today’s and later lists and of the personal lists, so they are there without internet too; an older list’s come when it is loaded. When you lead a projection on the local network, the projecting device gives you the versions of its playlist and projects the one you chose."
            ),
            {
              helpIcons: [
                "images/song-other-version.svg",
                "images/song-private-version.svg",
                "images/song-hidden-version.svg",
                "images/song-unavailable-version.svg",
                "images/song-version-warn.svg",
                "fa fa-columns",
                "images/song-other-version-shown.svg",
                "images/song-private-version-shown.svg",
              ],
            }
          ),
          s(
            "playlist-context",
            ".playlist-items-container",
            tx(
              "Helyi menü és megjelenítés",
              "A jobb gombos menüben transzponálhatsz, capoállást választhatsz, kijelölhetsz, visszavonhatsz és megismételhetsz műveleteket. Mentett listánál a Megosztás nyilvánossá teszi a saját vezető listáját.\n\nA Gombsor megjelenítése kapcsolóval elrejtheted vagy visszahozhatod a gombsort. Ha elrejted, a Betöltés és a Mentés a helyi menübe kerül. A Hangnem oszlop megjelenítése kapcsoló az első, Hn. fejlécű oszlopban mutatja a dalok hangnemét a műsortétel transzponálásával együtt. Ha a dal metaadataiban nincs hangnem, a program az akkordokból próbálja felismerni. A becsült hangnem halványabban látszik. A program mindkét kapcsoló állását megjegyzi.",
              "Context menu and display",
              "Use the context menu to transpose, set the capo, select entries, undo or redo edits. For saved lists, Share makes your own leader’s playlist public.\n\nUse Show playlist toolbar to hide or restore the toolbar. When you hide it, Load and Save move to the context menu. Show key column displays each song’s key in the first column, labelled Key, with the entry’s transposition applied. If the song metadata has no key, the app tries to detect it from the chords. Estimated keys appear dimmed. The app remembers both choices."
            ),
            {
              helpIcons: [
                "fa fa-undo",
                "fa fa-repeat",
                "fa fa-share-alt",
                IconType.CHECKBOX_CHECKED,
                IconType.CHECKBOX_EMPTY,
                "fa fa-folder-open",
                "fa fa-save",
              ],
            }
          ),
          s(
            "playlist-instruction-editor",
            ".playlist-items-container",
            tx(
              "Instrukciószerkesztő",
              "A Forrás, Szerkesztő és Előnézet panelek összecsukhatók. A középső panel + gombjával megjegyzést szúrhatsz be. Az Előnézet szélén lévő sávon húzással jelölj ki színezendő sorokat. A sáv alapból nem látszik; a Beállítások → Általános lapon a bal vagy a jobb oldalra teheted. Az új tartomány a hozzáérő tartományoktól eltérő színt kap. A két kis körrel állíthatod a határokat; ha két tartomány összeér, a köreik kicsit beljebb húzódnak, így külön is megfoghatók. A nagyobb kör koppintásra a palettát nyitja meg; ha megfogod és húzod, az egész tartományt viszed vele, a hossza nem változik. Ha a körök összeérnének, egy lekerekített téglalap jelenik meg. Vidd fölé az egeret, vagy koppints rá és engedd fel az ujjad. A három külön fogantyú a jelző mellett nyílik ki. A középső bogyó fölött ecset, a szélsők fölött kéz, az üres sávon pluszjel a kurzor. A meglévő tartomány bogyói között normál nyíl, húzás közben függőleges kétirányú nyíl látszik. Húzás közben a szöveg színe is folyamatosan követi a tartományt. A sor végi szivárványos körrel egyedi színt választhatsz, a sor eleji × pedig törli a tartományt. A változat a vezető profiljában is tárolható. Az ablak alján a Törlés a dal saját sorrendjéből indít újra, a Visszaállítás a megnyitáskori instrukciókat hozza vissza. Keskeny képernyőn a gombok csak az ikonjukat mutatják.",
              "Instructions editor",
              "Source, Editor and Preview panes can be collapsed. Use + in the centre pane to insert a comment. Drag along the rail at the edge of Preview to colour lyrics. The rail is hidden by default; Settings → General can show it on the left or right. A new range uses a different colour from the ranges it touches. Move the two small circles to resize the range; where two ranges touch, their circles move slightly inward so each can be grabbed on its own. Tap the larger circle to open the palette, or drag it to move the whole range without changing its length. If the circles would touch, a rounded rectangle appears. Hover over it or tap and release it to show the three separate handles beside it. The pointer shows a brush over the middle dot, a hand over the end handles, and a plus sign on the empty rail. It shows a regular arrow between the dots of an existing range and a vertical double-headed arrow while dragging. While you drag, the text colours follow the range. Pick a custom colour with the rainbow circle at the end of the row, or use × at the start to remove the range. The instructions can also be stored in the leader profile. At the bottom, Clear starts again from the song's own order and Reset brings back the instructions you opened with. On a narrow screen the buttons show only their icons."
            ),
            {
              helpIcons: [
                IconType.ADD,
                { label: "▰" },
                { label: "•●•" },
                "fa fa-paint-brush",
                { label: "☝" },
                { label: "↕" },
                { label: "×" },
                "images/colour-custom.svg",
                IconType.CHECKBOX_EMPTY,
                IconType.CHECKBOX_CHECKED,
                "fa fa-eraser",
                "fa fa-undo",
                "fa fa-check",
              ],
            }
          ),
          s(
            "playlist-instruction-pictures",
            ".playlist-items-container",
            tx(
              "Képek a szakaszokhoz",
              "Ezt a funkciót a Beállítások → Általános oldalon, a Háttérképek választása az instrukciószerkesztőben kapcsolóval teheted elérhetővé. Az instrukciószerkesztő Előnézet paneljén előre kijelölheted, melyik kép legyen a vetítés háttere. A cím előtti {icon:fa fa-image} gomb az egész dal képét adja meg, a szakasz neve alatti, rövid szakasznál a név előtti gomb pedig az adott szakaszét. A szakasz képe minden elhangzásakor megjelenik; ha a szakasz többször szerepel, az ablakban külön képet is adhatsz például csak a harmadik alkalomnak. A halványan látszó kép a teljes dalé. Ha egy képpel ellátott szakasz kikerül a sorrendből, a képe az előnézet alján marad, ott a {icon:fa fa-trash} gombbal törölheted.\n\nVetítéskor a program magától váltja a képeket, ha a háttérkép be van kapcsolva. A szakaszlistán a sor hátterében halvány {icon:fa fa-image} jelzi a saját képpel rendelkező szakaszokat; bekapcsolt Valós dia előnézetnél maga a kép látszik ott. Ha közben kézzel választasz hátteret a Kép lapon, az marad érvényben a dal végéig, vagy amíg a Vissza a tervhez gombra nem kattintasz.\n\nA képek nem kerülnek fel a felhőbe: az instrukció csak azt tárolja, miről ismerhető fel a kép. A program a másik gépen megkeresi a saját képtárában, akkor is, ha ott más méretben vagy tömörítéssel van meg. Ha nem találja, {icon:fa fa-exclamation-triangle} jelenik meg a műsortárban, a szakaszlistán és a szerkesztőben, és a szokásos háttér látszik. Kattints a szerkesztőben a jelre, és válaszd ki a megfelelő képet; a választás alapból csak azon a gépen érvényes.",
              "Pictures for the sections",
              "Turn this feature on in Settings → General with Choose background pictures in the instructions editor. In the Preview pane of the instructions editor you can plan which picture is the background of the projection. The {icon:fa fa-image} button before the title gives the picture of the whole song, the button under a section's name (before the name of a short section) that of the section. A section's picture shows every time the section comes; when it comes more than once, the window lets you give another picture to, for example, only the third time. A faint picture is that of the whole song. When a section with a picture is taken out of the order, its picture stays at the bottom of the preview, where the {icon:fa fa-trash} button removes it.\n\nThe projection changes the pictures by itself while the background image is turned on. In the section list a faint {icon:fa fa-image} behind the row marks the sections with a picture of their own; with the real slide preview turned on, the picture itself is shown there. If you choose a background by hand on the Image tab meanwhile, it stays until the end of the song, or until you click Back to the plan.\n\nThe pictures are not uploaded to the cloud: the instructions only keep what a picture is recognized by. On another computer the app looks for it in that computer's own image library, even if it is stored there in another size or compression. When it is not found, {icon:fa fa-exclamation-triangle} appears in the playlist, in the section list and in the editor, and the usual background is shown. Click the mark in the editor and choose the right picture; by default your choice counts on that computer only."
            ),
            {
              helpIcons: ["fa fa-image", "fa fa-exclamation-triangle", "fa fa-trash"],
            }
          ),
          s(
            "playlist-score-instructions",
            ".playlist-items-container",
            tx(
              "Instrukciók kottás dalokhoz",
              "A feldolgozható, dalszöveget tartalmazó ABC-kotta részei és versszakai is használhatók az előadási sorrendben. Az instrukciószerkesztőben az egész kottablokk mellett annak kibontott részei is megjelenhetnek. Ez az előadási nézetet alakítja, az eredeti kottát nem írja át.",
              "Instructions for songs with notation",
              "Parts and verses from supported ABC scores with lyrics can be used in the performance order. The instructions editor may show expanded parts as well as the whole score block. This changes the performance view without rewriting the original notation."
            )
          ),
          s(
            "playlist-keyboard",
            ".playlist-items-container",
            tx(
              "Billentyűzet",
              "A Shift bővíti a kijelölést, a Ctrl/Cmd+A mindent kijelöl. A Delete töröl, a Ctrl+Fel/Le átrendez, az Alt+Fel/Le transzponál; a műveletek visszavonhatók.",
              "Keyboard",
              "Extend selection with Shift or select all with Ctrl/Cmd+A. Delete removes, Ctrl+Up/Down reorders and Alt+Up/Down transposes; edits can be undone."
            )
          ),
        ],
      }
    ),
    s(
      "song-toolbar",
      ".btn-toolbar",
      tx(
        "Dalkezelő eszköztár",
        "Itt hozhatsz létre, menthetsz, újratölthetsz vagy nyomtathatsz dalt. Ha már van egy dalod fájlban, az importálás gombbal olvashatod be. Ugyanezen a gombsoron nyithatod meg a kliensnézetet és a beállításokat is.",
        "Song toolbar",
        "Use this toolbar to create, save, reload or print a song. To bring in a song you already have in a file, choose Import. The same toolbar opens client view and Settings."
      ),
      {
        prepare: editor,
        details: [
          s(
            "toolbar-load",
            "[data-tutorial-id='full-toolbar-load-song']",
            tx(
              "Dal újratöltése",
              "Visszaállítja az adatbázisban mentett változatot; nem mentett módosításnál előbb megerősítést kérhet.",
              "Reload song",
              "Restore the database version; the app may ask before discarding unsaved changes."
            ),
            { helpIcons: [IconType.LOAD] }
          ),
          s(
            "toolbar-save",
            "[data-tutorial-id='full-toolbar-save-song']",
            tx("Dal mentése", "Rögzíti az aktuális szerkesztést a daladatbázisban.", "Save song", "Store the current edit in the song database."),
            { helpIcons: [IconType.SAVE] }
          ),
          s(
            "toolbar-new",
            "[data-tutorial-id='full-toolbar-new-song']",
            tx(
              "Új dal",
              "Kattints ide, ha üres dallal szeretnél kezdeni. A címét, a szövegét és az akkordjait a szerkesztőben adhatod meg.",
              "New song",
              "Create an empty song and start working directly in the editor."
            ),
            { helpIcons: [IconType.NEW] }
          ),
          s(
            "toolbar-import",
            "[data-tutorial-id='full-toolbar-import']",
            tx(
              "Importálás",
              "Egy fájlban kapott dalt az importálás gombbal vehetsz fel a dalkönyvtárba. A ChordPro-fájl dalszöveget és akkordokat tartalmaz. Az ABC szöveges kottaírás. Ezek a fájlok rögtön szerkeszthetők. A MusicXML-fájl is kottát tartalmaz, ezt a program előbb ABC-kottává alakítja. Ha ABC-kottát illesztesz be, a program rákérdez, hogy kottaként olvassa-e be.\n\nFotót, beszkennelt lapot vagy képernyőképet akkor választhatsz, ha beállítottad a képfelismerést. Hangfájlhoz vagy hangsávos videóhoz ugyanez a pp-conv szolgáltatás szükséges. Ha hiányzik a beállítás, az importálóból megnyithatod a Beállítások → Adatbázis → Új dalok és importálás lapot. A képet a dallistára is húzhatod, vagy beillesztheted a dallista menüjéből. Az Importálás módja mezőben kérhetsz automatikus felismerést, választhatsz kottát vagy egy, illetve több dalt tartalmazó szöveglapot. PDF-ből a szöveget is kiolvashatod. Az automatikus felismerés az első oldalak alapján dönt, a dalszöveget pedig oldalanként olvassa be. Felvételhez válassz vagy húzz a dallistára például MP3-, WAV-, FLAC-, M4A-, MP4- vagy WebM-fájlt. A pp-conv a hangból akkordos ChordPro-vázlatot készít.\n\nNyomd meg a Következő gombot a feldolgozáshoz. Az ablakban követheted, hol tart. A Mégse gombbal megszakíthatod. Ha a számítógépre telepített felismerő indítást, frissítést vagy további letöltést igényel, az asztali alkalmazás felajánlja a megfelelő műveletet. Téves felismerésnél az Előző gombbal visszatérhetsz a fájlhoz és másik módot választhatsz.\n\nAz Akkordok normalizálása lépésben a program a forrás akkordjelölését a saját jelölésére írja át. A bővített akkordokat is felismeri, például a Hm7(5#,9#) akkordot. Amit nem ismer fel, azt változatlanul hagyja, és a továbblépés előtt figyelmeztet rá. Ha kiüríted egy akkord mezőjét, az akkord kimarad a dalból.\n\nAz Eredeti gombbal megnyithatod a forrást a szerkesztő mellett. A lapot kinagyíthatod, a felvételt lejátszhatod, a választóvonal húzásával pedig több helyet adhatsz neki. Ellenőrizd a szöveget, az akkordokat és a kottát. Ha egy lapon több dal van, sorban átnézheted őket. Mentéskor a program megkeresi a hasonló dalokat a dalkönyvtárban. Ha talál egyezést, külön dalként mentheted az újat, a meglévő dallal csoportosíthatod, vagy kihagyhatod. Az összehasonlító ablak bezárása megszakítja a mentést.",
              "Import",
              "Choose Import to add a song from a file. ChordPro files contain lyrics and chords. ABC files use letters and symbols to write music. Both open directly for editing. MusicXML also stores scores and is converted to ABC first. If you paste ABC notation, the app asks whether to import it as a score.\n\nTo use a photo, scan or screenshot, set up picture recognition under Settings → Database → New songs and importing. Use the same pp-conv service for audio files and videos with sound. The importer links to this page if setup is missing. Choose a picture, drag it onto the song list or paste it from the list’s menu. Under Import method, let the app recognize the page or choose sheet music, a single song sheet or a sheet with several songs. For a PDF, you can also extract text. Automatic recognition checks the first pages to decide which method to use and reads lyrics page by page. Choose a recording or drag it onto the song list. Formats include MP3, WAV, FLAC, M4A, MP4 and WebM. pp-conv uses the audio to draft a ChordPro song with lyrics and chords.\n\nChoose Next to start, including after dropping or pasting a file. Follow progress in the window or choose Cancel to stop. If the locally installed recognition service needs to start, update or download a recognition model, the desktop app offers the next action. Use Previous to try another method if the result is wrong.\n\nIn the Chord Normalization step, the app rewrites the source's chord notation in its own notation, extended chords such as Hm7(5#,9#) included. Chords it does not recognize stay as written, and the app warns you about them before you continue. Empty a chord's field to leave that chord out of the song.\n\nChoose Original to open the source beside your edit. Zoom in on a page or play a recording. Drag the divider to give the source more room. Check lyrics, chords and notes. If a sheet contains several songs, review them in turn. On saving, the app looks for similar songs in the library. You can save the new song separately, group it with a match or skip it. Closing the comparison window cancels the save."
            ),
            { helpIcons: [IconType.IMPORT, "fa fa-clipboard", "fa fa-columns", "fa fa-search-minus", "fa fa-search-plus"] }
          ),
          s(
            "toolbar-print",
            "[data-tutorial-id='full-toolbar-print']",
            tx(
              "Nyomtatás",
              "Ezzel a gombbal nyithatod meg a megnyitott dal nyomtatási ablakát. Amíg nyitva van, az ablak követi a teljes nézetben kiválasztott dalt, a transzponálással, a capóval és az instrukciókkal együtt. Középen az előnézetben pontosan azt a lapot látod, ami a papírra kerül, oldalanként egy-egy fehér lapon; a bal oldali panelen, amelyet a Beállítások gombbal lehet elrejteni, mindent beállíthatsz, amit a kliensnézetben is: az akkordok jelölését és a fogásábrákat, a cím és a metaadatok megjelenítését és elrendezését, a szakaszcímkéket, a sortörést, a kottát, a megjegyzéseket és utasításokat. Álló telefonon az ablak az előnézettel nyílik meg, a panel pedig a Beállítások gombra az előnézet alatt jelenik meg, így a változások közben is látszanak. Az előnézet méretét a fejlécben a százalékra kattintva választhatod: Szélességhez, Egész oldal vagy egy rögzített százalék; a Ctrl billentyűt nyomva tartva görgővel, érintőképernyőn két ujjal csippentve is nagyíthatsz és kicsinyíthetsz. Ha a fejlécben nincs elég hely, a gombok csak az ikonjukat mutatják. A beállítások csoportjait a címükre kattintva összecsukhatod és újra kibonthatod, és az ablak legközelebb is így nyílik meg.\n\nA Papír részben választhatsz papírméretet (A4, A5, Letter, Legal), álló vagy fekvő tájolást és margókat. A beállítások külön csoportokban vannak (Papír, Méret, Oszlopok, Cím és metaadatok, Szakaszcímkék, Sortörés és kotta, Instrukciók és megjegyzések, Akkordok, Beállítások mentése). A Méret részben az Egy oldalra illesztés a betűméretet automatikusan úgy választja meg, hogy a dal egy lapra férjen. A Rögzített betűméret a megadott pontméretet használja, és ha a dal nem fér el, több oldalra folytatja: az oszlopok oldalról oldalra töltődnek, a cím csak az első oldalon áll. Az oszlopok számát megadhatod úgy is, hogy a program legfeljebb ennyit használjon, és úgy is, hogy pontosan ennyi legyen. Az Instrukciók és megjegyzések csoportban A dal és az instrukciók színeinek használata jelölővel a dal szövegszínei is a lapra kerülnek, és ha a dal utasításait nyomtatod, az instrukciókban beállított színek is.\n\nAz ablak legközelebb a mentett beállításokkal nyílik meg. A Mentés most gombbal azonnal mentheted őket; ha nincs mentetlen változás, a gomb Mentve feliratot mutat. A Mentés nyomtatáskor jelölővel a nyomtatás (az asztali alkalmazásban a PDF-be mentés is) automatikusan menti a beállításokat. A Nyomtatás gomb a rendszer nyomtatási ablakát nyitja meg, a Mentés PDF-be gombbal pedig fájlba mentheted a lapokat (az asztali alkalmazásban).",
              "Print",
              "Use this button to open the print window for the current song. While it is open, the window follows the song you select in full view, with its transposition, capo and instructions. The preview in the middle shows exactly what goes on paper, one white sheet per page. The panel on the left, which the Settings button hides, sets everything the client view can set: the chord notation and chord diagrams, the title and metadata and their layout, section labels, line wrapping, scores, comments and instructions. On a phone held upright the window opens on the preview, and Settings opens the panel below it, so you see each change as you make it. To set the preview size, click the percentage in the toolbar and choose Fit width, Whole page or a fixed percentage. You can also hold Ctrl and turn the mouse wheel, or pinch with two fingers on a touch screen, to zoom in or out. When the toolbar is short of room, its buttons show only their icons. Click the heading of a settings group to fold or unfold it; the window remembers which groups you folded.\n\nUnder Paper, choose the paper size (A4, A5, Letter, Legal), portrait or landscape, and the margins. The settings come in separate groups (Paper, Size, Columns, Title and metadata, Section labels, Line wrapping and scores, Instructions and comments, Chords, Saving the settings). Under Size, Fit on one page picks the font size automatically so the song fits one sheet. Fixed font size uses the point size you give and continues on more pages when the song does not fit: the columns fill page after page and the title stands on the first page only. You can ask for at most a number of columns or exactly that many. Under Instructions and comments, tick Use song and instruction colours to print the song's text colours and, when you print the song's instructions, the colours set in the instructions too.\n\nThe window opens with the saved settings next time. Save now saves them at once; when nothing is unsaved, the button shows Saved. With Save when printing ticked, printing (and, in the desktop app, saving as PDF) saves the settings too. Print opens the system print dialog, and Save as PDF writes the sheets to a file (in the desktop app)."
            ),
            {
              helpIcons: [IconType.PRINT, "fa fa-file-pdf-o", "fa fa-columns", "fa fa-caret-down", "fa fa-chevron-down", "fa fa-save", "fa fa-check"],
            }
          ),
          s(
            "toolbar-client",
            "[data-tutorial-id='full-toolbar-mobile-view']",
            tx(
              "Váltás kliensnézetre",
              "A „Mobil nézetre váltás” gombbal nyithatod meg az előadáshoz készült kliensnézetet. Ha a bemutatót is ott szeretnéd folytatni, válaszd a bemutató „Váltás kliensnézetre” gombját.",
              "Client view",
              "In the full-view toolbar, Switch to mobile view opens the streamlined client view for performances. In the built-in tutorial, use Switch to client view to continue the tour there."
            ),
            {
              helpIcons: [IconType.VIEWER],
              actions: [{ id: "switch-client", label: tl("Váltás kliensnézetre", "Switch to client view"), command: "switch-client" }],
            }
          ),
          s(
            "toolbar-settings",
            "[data-tutorial-id='full-toolbar-settings']",
            tx(
              "Beállítások",
              "A Beállítások ablakban kereshetsz is. Írd be például, hogy „sötét mód”, majd válassz találatot. A program megnyitja a Téma beállítást és kiemeli. A keresés a feliratokra, értékekre és választható lehetőségekre is kiterjed. Ékezet nélkül is kereshetsz, a találatok között a nyilakkal is lépkedhetsz.\n\nNagy képernyőn a lapokat a bal oldalon találod négy csoportban. Az alsó nyíl összecsukja a sávot, a fejléc gombja kinagyítja az ablakot. Az ablakot húzással mozgathatod és méretezheted. Kis képernyőn nagyítva nyílik meg, telefonon kitölti a képernyőt. Keskeny ablakban fent, oldalra görgetve válthatsz lapot.\n\nAz Új dalok és importálás lapon állíthatod be az új dalok nyelvét és a képfelismerést. A Keresés lapon szűrhetsz a megjelenített dalok nyelvére. Az Általános lapon választhatsz akkordjelölést, megadhatod, hogy az instrukciószerkesztő színezősávja az Előnézet bal vagy jobb oldalán álljon, vagy ne is látszódjon, és itt találod a Bemutató indítása gombot. Ugyanitt adhatod meg, hogyan kerüljenek a cím alá a dal adatai az olvasási nézetben és nyomtatáskor: egymás alatt, két oldalra, táblázatba, folyó sorba vagy sorkizártan, a hangnem a cím mellé, illetve címkék nélkül. A Szakaszok lapon állíthatod a vetíthetőség ellenőrzését és az automatikus betűméret-csökkentést. A lejátszási lista ellenőrzésének sebessége a Teljesítmény és animációk lapon jelenik meg, ha a lista kivetíthetőségi ellenőrzését Be állásba teszed. A háttérkép illesztését a Vetítés lapon, a Hálózati kijelző lapot pedig a Hálózat és megosztás csoportban találod. A Közös vetítés és hozzáférés lapon a közös vetítések keresését, a felhős vetítést és a kliensjogosultságokat szabályozhatod. A felhő ellenőrzését a Felhő és szinkron lapon állíthatod be, az alkalmazásfrissítéseket pedig a támogatott eszközökön a Névjegy lapon találod.\n\nA Stílusok lapon a betűcsaládot ugyanabból a kereshető betűtípuslistából választhatod, mint a vetítés Formátum fülén; a félkövért és a dőltet a lista melletti két gombbal kapcsolod. Ha az akkordok túl közel kerülnek egymáshoz, nyisd meg a Stílusok lap Térköz és margók részét. Itt látod az előnézeten, hogyan igazodik az akkord a szótaghoz. Megadhatod, átnyúlhat-e a szomszéd szóra, vagy inkább a betűk között legyen több hely. Szótaghatáron a program kötőjelet tesz a résbe, ha az elfér. A magyar elválasztás beépített. Az Elválasztási modulok sorban más nyelvekhez is letölthetsz szabályokat, magyarhoz pedig pontosíthatod az összetett szavak elválasztását. A szakaszcímke és a dalszöveg közti távolságot mindkét módban, a dalszöveg- és az akkordsor magasságát haladó módban állíthatod. A Szakaszcímke háttere és térköze részben a címkék hátterét és keretét szabhatod testre: színt, keretvastagságot, sarokkerekítést és átlátszatlanságot. Ezt külön állíthatod a sorok fölött megjelenő címkékhez (a kliensnézet egyik nagyítási opciója) és az oszlopban lévőkhöz. Alapból csak a sorok fölötti címkék kapnak keret nélküli, lekerekített hátteret. A sorok fölötti címkéknél azt is megadhatod, mekkora hely legyen a címke előtt és után. Ha a szakasz első sorában nincs akkord, a program a címke alá magától is hagy egy kis helyet, hogy az ékezetek ne érjenek bele.",
              "Settings",
              "Search Settings by entering a term such as “dark mode”. Choose a result to open the corresponding page and highlight the Theme setting. Search includes labels, values, options and common synonyms. Use the arrow keys to browse results.\n\nOn larger screens, the pages appear in four groups on the left. The arrow at the bottom collapses the sidebar. Drag the window to move or resize it, or use the button in its heading to maximize and restore it. The window opens maximized on smaller screens and fills the screen on phones. In a narrow window, scroll the tabs across the top.\n\nUse New songs and importing for the default song language and the pp-conv service. Use Searching to filter songs by language. Under General, choose chord notation, show the instructions editor's colour rail on the left or right of Preview (hidden by default), or start the tutorial. There you can also set how the song details are arranged under the title in the reading view and in print: one per row, on two sides, in a table, flowing or justified, with the key beside the title or without labels. Set projection checks and automatic font reduction under Sections. Under Performance and animations, set Playlist projection checks to On to choose the update speed. Use Projecting for background image fitting and find Net display under Network and sharing. Sessions and access groups session discovery, cloud projection and client permissions. Use Cloud and sync to set how often the app checks the cloud, and About to manage application updates on supported devices.\n\nUnder Styles, choose the font family from the same searchable font list as on the projection's Format tab; the two buttons beside it turn bold and italic on or off. If chords crowd each other, open Spacing and margins under Styles. Watch the preview as you align a chord with its syllable, let it extend over a neighboring word or spread the letters to give it room. At a syllable break, the app adds a hyphen if it fits. Hungarian syllable breaks are built in. Under Hyphenation modules you can download rules for other languages and improve breaks in Hungarian compound words. In either mode you can adjust the space between section labels and lyrics. Advanced mode also lets you set the heights of chord and lyric lines. Under Section label background and spacing you can give section labels a background and border, with their colors, border width, corner rounding and opacity. Set these separately for labels above their lines (a client view zoom option) and for labels in the column; by default, only labels above their lines get a rounded background without a frame. For labels above their lines you can also set the space before and after the label. When a section's first line has no chords, the app adds a little space below the label so that accents stay clear of it."
            ),
            {
              helpIcons: [
                IconType.SETTINGS,
                "fa fa-window-maximize",
                "fa fa-window-restore",
                "fa fa-angle-double-left",
                "fa fa-angle-double-right",
                "fa fa-search",
                "fa fa-bold",
                "fa fa-italic",
              ],
            }
          ),
        ],
        branches: [
          {
            id: "application-settings",
            label: tl(
              "Profilok, nyelv, hardver, kotta, importálás és MI-asszisztens",
              "Profiles, language, hardware, scores, importing and AI assistant"
            ),
            steps: [
              s(
                "settings-song-language",
                "[data-tutorial-id='full-toolbar-settings']",
                tx(
                  "Dalnyelv és nyelvi szűrés",
                  "Az Új dalok és importálás lapon állíthatod be az új és importált dalok alapértelmezett nyelvét. A Keresés lapon a dalnyelvi szűrő a könyvtárat és a kapcsolódó kereséseket szűkíti. Ez a felület nyelvétől külön beállítás; a dal saját nyelve a Metaadatok lapon módosítható.",
                  "Song language and filtering",
                  "Set the default language for new and imported songs under New songs and importing. The song-language filter under Searching restricts the library and related searches. This is separate from the interface language; edit an individual song's language on its Metadata tab."
                ),
                { helpIcons: [IconType.SETTINGS] }
              ),
              s(
                "settings-user-profiles",
                "[data-tutorial-id='full-toolbar-settings']",
                tx(
                  "Profilok: több felhasználó egy eszközön",
                  "Ha többen használjátok felváltva az eszközt, a Profilok lapon mindenki saját beállításprofilt kaphat. A profil alapból a felület nyelvét és azt őrzi, amit a kliensnézetben is állíthatsz: a témát és a kliensnézet beállításait, megjelenítését. Minden más alapból az eszközé, minden profilban közös, de a táblázatban soronként profilhoz kötheted, például a szerkesztő, a keresés és a nyomtatás beállításait, a billentyű- és MIDI-kiosztást vagy a kivetítés megjelenését. A kivetítő, a hálózat és a szolgáltatások mindig az eszközéi maradnak.\n\nA lapon új profilt hozhatsz létre, átnevezheted, átszínezheted, másolhatod és törölheted a profilokat. Egy profilt vagy az összeset fájlba exportálhatod, és máshol importálhatod. A pipa gombbal jelölöd ki, melyik profil legyen aktív az OK után. Az ablak fejlécében választhatod ki, melyik profil beállításait mutassák és módosítsák a többi lapok. A táblázatban egy sor egy beállítás, egy oszlop egy profil. Itt értékeket módosíthatsz, alapértelmezettre állíthatsz vissza, egy értéket minden látható profilba átmásolhatsz, és soronként eldöntheted, hogy a beállítás profilonként külön vagy közösen működjön. Így a kivetítés megjelenését is profilhoz kötheted.\n\nEgy profil automatikusan bekapcsolhat, amikor egy adott felhasználó bejelentkezik, vagy kiválasztják a hozzá rendelt vezetőt. Az alkalmazás újraindítva a bezáráskor aktív profillal folytatja, akkor is, ha éppen nincs hálózat. Kérheted azt is, hogy az alkalmazás induláskor megkérdezze, ki használja az eszközt. A Hardveres vezérlés lapon a Beállításprofil paranccsal billentyűhöz vagy pedálhoz rendelheted a következő vagy előző profilra váltást. A teljes nézetben a fiók melletti felhasználó gombbal, a kliensnézetben a More menü Profilok gombjával váltasz.\n\nEgy profil lehet eszközprofil vagy fiókprofil. Az eszközprofil ezen az eszközön marad. A fiókprofilt a bejelentkezett fiókod tárolja, ezt felhő ikon jelzi: az adatbázis szinkronizálásával a fiók többi eszközére is eljut, és mindig a később módosított változat érvényes. A fiókprofilok csak addig látszanak, amíg a fiók be van jelentkezve; kijelentkezéskor az eszköz visszavált egy eszközprofilra, és a következő bejelentkezéskor újra a korábbi fiókprofil lesz aktív. Bejelentkezve az új profil alapból a fiókba kerül; a ceruzával megnyíló ablakban a Tárolás a fiókban jelölővel teheted át egy profilt az eszközről a fiókba vagy vissza. Ha egy profilt a fiókból törölsz, a következő szinkronizáláskor a fiók minden eszközéről eltűnik; ahol éppen használják, ott eszközprofilként megmarad, áthúzott felhő ikonnal.",
                  "Profiles: several people on one device",
                  "If several people take turns on this device, each of them can have a settings profile under Profiles. By default a profile keeps the interface language and what the client view can set too: the theme and the client view's settings and display options. Everything else belongs to the device and is shared by every profile, but in the table you can move a setting into the profiles row by row, such as the editor, search and printing settings, the keyboard and MIDI bindings or the projection look. The projector, the network and the services always stay with the device.\n\nOn this page you can create, rename, recolor, duplicate and delete profiles. Export one profile or all of them to a file and import them elsewhere. Use the check button to choose which profile becomes active after OK. In the window's heading, choose whose settings the other pages show and change. In the table each row is a setting and each column a profile. Change values there, reset them to the default, copy a value to every visible profile, and decide per row whether the setting is kept per profile or shared. This way the projection look can belong to a profile too.\n\nA profile can switch on automatically when a given user signs in or when its leader is selected. A restarted app continues with the profile that was active when it was closed, also without a network connection. You can also have the app ask who is using the device when it starts. Under Hardware control, the Settings profile command assigns switching to the next or previous profile to a key or pedal. Switch with the user button next to the account in full view, and with Profiles in the More menu in client view.\n\nA profile is a device profile or an account profile. A device profile stays on this device. An account profile is kept by your signed-in account and marked with a cloud icon: database synchronization takes it to the account's other devices, and the later change always wins. Account profiles are listed only while the account is signed in; signing out switches the device back to a device profile, and the next sign-in makes the earlier account profile active again. While you are signed in, a new profile goes into the account by default; in the window opened with the pencil, Store in the account moves a profile from the device into the account or back. Deleting a profile from the account removes it from every device of the account at their next synchronization; where it is in use, it stays as a device profile with a crossed cloud icon."
                ),
                {
                  helpIcons: [
                    IconType.SETTINGS,
                    "fa fa-user-circle",
                    "fa fa-check",
                    "fa fa-sliders",
                    "fa fa-pencil",
                    "fa fa-clone",
                    "fa fa-download",
                    "fa fa-upload",
                    "fa fa-undo",
                    "images/profile-account.svg",
                    "images/profile-account-off.svg",
                  ],
                }
              ),
              s(
                "settings-profiles-sharing",
                "[data-tutorial-id='full-toolbar-settings']",
                tx(
                  "Profilok megosztása a tabletekkel",
                  "Ha a tableteket felváltva más-más ember kapja meg, a profilokat ezen a gépen tarthatod, és a követő eszközök innen kapják meg őket. A Profilok lapon minden profil sorában választhatsz: nincs megosztva, megosztva csak olvashatóan, vagy megosztva módosíthatóan. A megosztott profil megjelenik minden olyan eszközön, amely ennek a gépnek a vetítését követi, és a változásai maguktól eljutnak hozzájuk. A követő eszközön a profil mellett kis monitor ikon jelzi, hogy ez a gép tárolja. A Vendégprofilok mutatása a gazda követése nélkül is kapcsolóval kérheted a korábban látott profilokat akkor is, ha a gazdát már nem követed. Az aktív profil mindig látszik. A Helyi vendégprofilok törlése gombbal helyet szabadíthatsz fel az inaktív, leválasztott másolatok és a helyi módosításaik törlésével. A törlés az OK gombbal lép életbe. Újracsatlakozáskor a gazda akkor megosztott profiljai újra megjelennek. A lap A követő eszközöknek felkínált profilok választójával döntöd el, hogy a megosztottak közül csak az eszközprofilok, csak a bejelentkezett fiók profiljai vagy mindkettő jusson el a követő eszközökhöz.\n\nA Közös vetítés és hozzáférés lap Kliensjogosultságok részén döntöd el, hogy a követő eszközök mit tehetnek a módosíthatóan megosztott profilokkal: az Értékek joggal a beállításaikat módosíthatják, az Átnevezés joggal a nevüket és a színüket, a Létrehozás joggal új megosztott profilt hozhatnak létre itt, a Törlés joggal törölhetik őket. A Minden kliens keretben a vezetői módot és a profiljogokat mindenkinek egyszerre adhatod meg; a lenti táblázatban kliensenként adhatsz ennél többet: a profiljogokat a Profilok oszlop négy kis gombjával, a vezetői módot a Vezetői mód oszlop Vezető/Vendég jelvényével. Amit minden kliens megkapott, az a táblázatban bekapcsolva, halványan látszik, és kliensenként nem vonható vissza; ha a Minden kliens lehet vezető jelölőt kikapcsolod, csak a Vezetőnek jelölt kliensek vezethetnek. A Profilok oszlopban az eszköz aktív profiljának színes betűjele is látszik.",
                  "Sharing profiles with tablets",
                  "If the tablets go to different people each time, keep the profiles on this computer and let the following devices get them from here. On the Profiles page every profile's row offers: not shared, shared read only, or shared editable. A shared profile appears on every device that follows this computer's projection, and its changes reach them by themselves. On the following device a small monitor icon next to the profile shows that this computer keeps it. Turn on Show guest profiles even when their host is disconnected to list saved guest profiles between connections. The active profile is always visible. Use Delete local guest profiles to clear inactive copies from disconnected hosts and their local changes. Click OK to apply the deletion. When you reconnect, the profiles the host shares at that time appear again. With Profiles offered to the following devices on the same page, decide whether only the device profiles, only the signed-in account's profiles or both of them reach the following devices among the shared ones.\n\nUnder Client permissions on the Sessions and access page decide what the following devices may do with the profiles shared as editable: Values lets them change the settings, Rename their name and color, Create lets them create new shared profiles here, Delete lets them delete them. In the Every client box grant leader mode and profile rights to everybody at once; in the table below give single clients more: profile rights with the four small buttons in the Profiles column, leader mode with the Leader/Guest badge in the Leader mode column. What every client has got shows in the table as switched on and dimmed, and cannot be taken away from a single client; with Every client can be leader switched off, only the clients marked as Leader may lead. The Profiles column also shows the colored initial of the device's active profile."
                ),
                {
                  helpIcons: [
                    IconType.SETTINGS,
                    "fa fa-user-circle",
                    "fa fa-handshake-o",
                    "fa fa-desktop",
                    { label: "☑" },
                    "fa fa-sliders",
                    "fa fa-pencil",
                    "fa fa-plus",
                    "fa fa-trash",
                  ],
                }
              ),
              s(
                "settings-hardware-profiles",
                "[data-tutorial-id='full-toolbar-settings']",
                tx(
                  "Billentyűk és pedálok beállítása",
                  "A Hardveres vezérlés lapon beállíthatod például, hogy melyik billentyű vagy pedál lapozzon a következő dalra. Először válaszd ki, hogy a teljes nézetet vagy a kliensnézetet szeretnéd beállítani. Mindkettőhöz külön elmentheted a gombok kiosztását. Egy ilyen mentett kiosztást hív itt a program profilnak. Ha a gyári kiosztásból indulsz ki, készíts róla másolatot, és azt szerkeszd.",
                  "Assign keys and pedals",
                  "Use Hardware control to choose, for example, which key or pedal turns the page. Select full view or client view first. Each view keeps its own set of button assignments, called a control profile. To customize the default profile, make a copy and edit that copy."
                ),
                { helpIcons: [IconType.SETTINGS] }
              ),
              s(
                "settings-hardware-learning",
                "[data-tutorial-id='full-toolbar-settings']",
                tx(
                  "Billentyű és MIDI betanítása",
                  "Egy műveletet billentyűvel, illetve erre alkalmas hangszer vagy pedál gombjával is elindíthatsz. A zenei eszköz a gombnyomást MIDI-jelként küldi a programnak. Válaszd ki a műveletet a Hardveres vezérlés lapon, majd add meg kézzel a billentyűt vagy jelet, vagy használd a betanítást. A program jelzi, ha ugyanaz a gomb már másra szolgál. A lap mutatja azt is, hogy elérhető-e a MIDI. Előfordulhat, hogy engedélyezned kell a hozzáférést.",
                  "Learn keyboard and MIDI inputs",
                  "Assign a key or a button on a compatible instrument or pedal to an action. Music devices send these button presses as MIDI messages. Select the action under Hardware control, then enter the key or message or use the learn function. The app flags buttons that are already assigned. The page also shows whether MIDI is available. You may need to grant access."
                ),
                { helpIcons: [IconType.SETTINGS] }
              ),
              s(
                "settings-hardware-scope",
                "[data-tutorial-id='full-toolbar-settings']",
                tx(
                  "Hol működik a billentyű?",
                  "A teljes nézetben megadhatod, hogy egy billentyű mindenhol működjön-e, vagy csak akkor, amikor a szakaszlistában dolgozol. A bemutató a gyári kiosztást használja. Ha saját kiosztást készítettél, ugyanaz a billentyű más műveletet is indíthat. Amíg egy párbeszédablak nyitva van, a billentyűk elsősorban abban működnek.",
                  "Where keyboard shortcuts work",
                  "In full view a key can apply only while the section list has focus, or across all full-view panels. The tutorial's keyboard descriptions refer to factory mappings; a custom profile can assign different actions. An open dialog takes priority over hardware commands."
                ),
                { helpIcons: [IconType.SETTINGS] }
              ),
              s(
                "settings-score-defaults",
                "[data-tutorial-id='full-toolbar-settings']",
                tx(
                  "Kotta-alapbeállítások",
                  "A Beállítások Kotta lapján a lejátszás hangszerei, kísérete és a kotta megjelenésének alapértékei állíthatók. A kotta saját beállításai elsőbbséget élveznek az alapértékekkel szemben. A változások a Beállítások mentése után érvényesek.",
                  "Score defaults",
                  "Settings → Score sets default playback instruments, accompaniment and notation appearance. A score's own options take priority over these defaults. Changes take effect after saving Settings."
                ),
                { helpIcons: [IconType.SETTINGS] }
              ),
              s(
                "settings-import",
                "[data-tutorial-id='full-toolbar-settings']",
                tx(
                  huStrings.SettingsPicturePdfImport,
                  "A pp-conv képről és PDF-ből akkordos dalszöveget vagy kottát, hang- és videófelvételből dalszöveget és akkordokat készít. Ha valaki már beállította nektek, írd be a tőle kapott címet az Új dalok és importálás lapon. Ha hozzáférési kulcsot is kaptál, add meg azt is. Mentsd a beállításokat. Üres címnél a pp-conv importálás kikapcsolva marad.\n\nSaját számítógépen az asztali alkalmazásban válaszd a Telepítés ezen a számítógépen lehetőséget. A program megkeresi a futtatáshoz szükséges segédprogramokat, és jelzi, hogy használhatja-e a videókártyát. A Telepítés letölti és elindítja a felismerőt, majd kitölti a címet. A letöltés több gigabájt lehet. A Mégse gombbal megszakíthatod. Ha a futtatáshoz használt wslc segédprogram elakad, az újraindítása az abban futó többi programot is leállítja. Az alkalmazás ehhez megerősítést kér.\n\nA dalszövegképekhez látásmodell, az ének átírásához Whisper-modell kellhet. Az ének nyelvét a szolgáltatás oldalán állíthatod be. Ezt később A szolgáltatás oldalának megnyitása gombbal is eléred. A Frissítés megőrzi a letöltött modelleket. Egy leállított felismerőt A szolgáltatás indítása gombbal indíthatsz újra. Választhatod az automatikus indítást és leállítást is. Böngészőben vagy Androidon a felismerőnek engedélyeznie kell a kapcsolatot. Ha ez hiányzik, a lap kiírja a szükséges beállítást.",
                  enStrings.SettingsPicturePdfImport,
                  "pp-conv turns images and PDFs into editable lyrics, chords and scores. It also drafts lyrics and chords from audio and video recordings. If someone has set it up for you, enter the address they gave you on the New songs and importing page. Enter an access key if they supplied one. Save Settings. Leaving the address blank disables import with pp-conv.\n\nTo run the reader on your own computer, open Install on this computer in the desktop app. The app looks for the software needed to run it and checks whether it can use your graphics card. Install downloads and starts the reader and fills in its address. The download can be several gigabytes. Choose Cancel to stop. If the helper called wslc stops responding, restarting it also stops other programs running inside it. The app asks before doing this.\n\nChord sheets may need a vision model, and vocals need a Whisper model. Set the singing language on the service page. You can return there with Open service page. Update keeps the models you have already downloaded. Use Start service if the reader has stopped, or enable automatic startup and shutdown. On Android or in a browser the reader must allow the app to connect. The settings page shows what to change if that permission is missing."
                ),
                { helpIcons: [IconType.SETTINGS] }
              ),
              s(
                "settings-import-info",
                "[data-tutorial-id='full-toolbar-settings']",
                tx(
                  huStrings.PpConvInfoTitle,
                  `A Beállítások → Adatbázis → Új dalok és importálás lapon a ${huStrings.PpConvInfoButton} gomb nyitja meg ezt a leírást. ${huStrings.PpConvInfo}`,
                  enStrings.PpConvInfoTitle,
                  `The ${enStrings.PpConvInfoButton} button under Settings → Database → New songs and importing opens this explanation. ${enStrings.PpConvInfo}`
                ),
                { helpIcons: [IconType.SETTINGS, "fa fa-info-circle"] }
              ),
              s(
                "settings-mcp",
                "[data-tutorial-id='full-toolbar-settings']",
                tx(
                  "MI-asszisztens (MCP)",
                  "Az asztali alkalmazás MI-asszisztens (MCP) lapján összekapcsolhatod a programot az általad használt mesterségesintelligencia-asszisztenssel. Így kérdezhetsz tőle a súgóról, és kérheted, hogy keressen dalokat. Válassz csatlakozási módot, majd a Másolás gombbal vidd át a megadott beállításokat az asszisztensbe. A kapcsolat ezen a gépen működik. Az azonosításhoz a lapon látható kulcs kell. Ha új kulcsot kérsz, a régivel beállított asszisztenseket újra be kell állítanod. Alapból az asszisztens csak olvashat. Ha például műsortárat szeretnél készíttetni vele, engedélyezd a módosításokat. A vetítés élő vezérléséhez külön engedélyt adhatsz. Azt is kérheted, hogy a program minden módosítás előtt kérdezzen rá. Végül mentsd a beállításokat.",
                  "AI assistant (MCP)",
                  "Open AI assistant (MCP) in the desktop app to connect the AI assistant you use. You can then ask it about the guide or have it look up songs. Choose a connection method and copy the settings into your assistant. The connection works on this computer and uses the access key shown here. If you generate a new key, set up your assistants again. Initially they can only read. Allow changes to let an assistant prepare a playlist, and enable live control separately if it should control the projection. You can ask the app to confirm each change. Save Settings to apply your choices."
                ),
                { helpIcons: [IconType.SETTINGS] }
              ),
            ],
          },
        ],
      }
    ),
    s(
      "editor",
      ".editor-panel-wrapper",
      tx(
        "Szerkesztő",
        "A dalszerkesztőben átírhatod a szöveget és az akkordokat. A Metaadatok lapon a dalhoz tartozó adatokat, például a szerzőt és a hangnemet találod. A ChordPro lapon a dalt szövegként, a hozzá tartozó jelölésekkel együtt szerkesztheted. Ha végeztél, mentsd el a dalt.",
        "Editor",
        "Edit lyrics and chords in the song editor. Metadata holds song details such as the author and key. The ChordPro tab lets you edit the song as text, including its markings. Save the song when you finish."
      ),
      {
        prepare: editor,
        details: [
          s(
            "editor-mode",
            ".edit-toggle-button",
            tx(
              "Szerkesztési mód",
              "A ceruza vált az olvasási és szerkesztési mód között. Módosítás után kilépéskor választható a Mentés, a Kilépés mentés nélkül vagy a Szerkesztés folytatása. Mentés nélkül a módosítás a szerkesztőben marad, később is elmentheted. Ha másik dalt választasz, egy módosítatlan dal helyére olvasási módban nyílik meg az új; módosítás után a vetítés azonnal vált, a szerkesztő pedig megkérdezi, hogy mentse, elvesse vagy megtartsa a módosított dalt.",
              "Edit mode",
              "The pencil switches between reading and editing. After changes, choose Save, Leave without saving or Continue editing when leaving. Without saving, the changes stay in the editor for you to save later. When you select another song, an unchanged song gives way to the new one in reading mode; after changes the projection switches at once and the editor asks whether to save, discard or keep the changed song."
            ),
            { helpIcons: [IconType.EDIT] }
          ),
          s(
            "editor-notation",
            "[data-tutorial-id='full-editor-notation']",
            tx(
              "Akkordjelölés",
              "A ceruza sarkában álló betű mutatja, milyen jelöléssel írod az akkordokat: H a német (C D E F G A H), B a szabványos (C D E F G A B) jelölés. A jelölést a Beállítások Általános lapján választhatod ki, a betűre kattintva ez a beállítás nyílik meg. Sárga betű jelzi, ha a dalt nem lehetett a választott jelölésre átalakítani, és a szerkesztő a dal saját jelölésével dolgozik.",
              "Chord notation",
              "The letter on the pencil's corner shows the notation you write chords in: H is German (C D E F G A H), B is standard (C D E F G A B). Choose the notation on the General page of Settings; clicking the letter opens that setting. A yellow letter means the song could not be converted to the chosen notation, so the editor uses the song's own notation."
            ),
            { helpIcons: [{ label: "H" }, { label: "B" }] }
          ),
          s(
            "editor-wysiwyg",
            "[data-tutorial-id='full-editor-tab-wysiwyg']",
            tx(
              "Dalszöveg és akkordok",
              "A vizuális nézetben a dalszöveg és az akkordok a kész megjelenéshez hasonló formában szerkeszthetők. Akkord húzásakor a jelölő mutatja a beszúrás helyét, a dalszöveg pedig elengedésig a helyén marad. Megjegyzés beszúrásához húzz egy szakaszcímkét az első szakasz elé, két szakasz közé vagy az utolsó szakasz mögé. A beillesztés helyét vonal jelzi a címkék oszlopában is. A sor elején a Backspace az előző sorral, a sor végén a Delete a következő sorral fűzi össze a dalszöveget, szakaszhatáron is. Az egyesített sor az első sor szakaszába kerül. Ha a második szakasznak van további sora, a szakasz a következő sorával kezdődik. Ha a két sor között üres sor van, először az törlődik. Húzás közben az akkord képe mutatja, mi történik elengedéskor. Ahová nem kerülhet, ott a kép halvány, és az akkord a helyén marad. A dal bal oldalán lévő akkordsáv húzás közben szaggatott piros keretet kap. Ha fölé viszed az akkordot, a sáv pirosra színeződik, az akkord áthúzva, kuka ikonnal látszik, és elengedve törlődik.\n\nA beillesztés megtartja a másolt rész szerkezetét: a teljesen kijelölt szakasz, megjegyzés, akkordrácssor és kotta külön sorba kerül, a szövegrészlet pedig a kurzornál folytatódik, és a környező szakasz része lesz. A sortörésével együtt másolt teljes sor dalszöveg marad, és két szakasz határán megtartja a saját szakaszát. Ha egy kottánál gépelsz, beillesztesz vagy Entert nyomsz, a kotta elé új sor kerül, és ott folytathatod. Két kotta közötti üres sorban a Backspace vagy a Delete csak az üres sort törli. Ha csak egy nem törölhető sortörést jelölsz ki, a Ctrl+X érintetlenül hagyja a vágólapot. A rácsból másolt sorok a rács mellé illesztve annak részei lesznek, a dalszöveg közé illesztve külön rácsot alkotnak. A forrásban lévő # megjegyzések a sorukkal együtt mozognak. A Ctrl+A után a Delete a metaadatok kivételével mindent töröl. A Ctrl+Shift+V csak a szöveget illeszti be, akkordok nélkül. A Ctrl+Z egy lépésben egy begépelt szót vagy egy törléssorozatot von vissza. Az Alt+Fel és az Alt+Le (vagy a Shift a numerikus billentyűzet + és − gombjával) félhanggal transzponálja a dalt; ez is visszavonható.\n\nHa duplán kattintasz egy akkordra, megnyílik az Akkordszerkesztő ablak. A ▶ gombokkal meghallgathatod a zongora- vagy a gitárfogást. Ha a fogás ábráját oldalra húzod, másik fogást kapsz. A változtatást az OK gomb menti, a fejlécben lévő × vagy az Esc billentyű elveti. Az ablak mellé kattintva nem záródik be. A fejlécénél fogva a szerkesztőn belül máshová húzhatod, és a dal görgetésekor a helyén marad. Olvasáskor egy kattintás az akkordra csak megmutatja az akkordot az Akkord ablakban. Ha a Beállításokban a szerkesztőbeli szakaszkijelölés dupla kattintásra történik, az ablak fél másodperc múlva nyílik meg, mert a dupla kattintás a szakaszt jelöli ki. Szimpla kattintásos szakaszkijelölésnél az akkordra kattintva is a szakasz kijelölése történik. Ekkor a fogás ábrájára kattintva szólal meg az akkord.",
              "Song editor",
              "Edit lyrics and chords in a visual layout that resembles the finished song. While you drag a chord, the marker shows where it will go and the lyrics stay in place until you release it. To insert a comment, drag a section label before the first section, between two sections or after the last section. The insertion line is visible in the label column too. Backspace at the start of a line joins it to the previous line, and Delete at the end joins it to the next line, including across section boundaries. The joined line belongs to the first line's section. If the second section has more lines, it starts at its next line. If there is a blank line between the two lines, the first press removes it. While you drag a chord, its image shows what releasing it will do. Where it cannot go, the image is faded and the chord stays in its place. The chord strip on the left of the song gets a dashed red outline during the drag. Over it, the strip turns red and the chord appears struck through with a trash icon; releasing it there deletes the chord.\n\nPasting keeps the structure of what you copied: a fully selected section, comment, grid row or score gets lines of its own, while a text fragment continues at the cursor and joins the surrounding section. A whole line copied with its line break stays lyrics and keeps its own section at a section boundary. Typing, pasting or pressing Enter at a score opens a new line before the score, and the caret goes there. On a blank line between two scores, Backspace or Delete removes just the blank line. If you select only a line break that cannot be removed, Ctrl+X leaves the clipboard unchanged. Rows copied from a grid join a grid they are pasted next to, and form a grid of their own among lyrics. Source comments (# lines) move with their line. Delete after Ctrl+A clears everything except the metadata. Ctrl+Shift+V pastes only the text, without chords. Ctrl+Z undoes a typed word or a run of deletions in one step. Alt+Up and Alt+Down (or Shift with the numeric keypad's + and −) transpose the song by a semitone; this can be undone too.\n\nDouble-click a chord to open the Chord editor. The ▶ buttons play the piano or guitar fingering. Drag a fingering diagram sideways to see another fingering. OK saves the change, and the × in the title bar or the Esc key discards it. Clicking beside the window does not close it. Drag it by its title bar to move it within the editor. It stays in place while the song scrolls. While reading, one click on a chord only shows it in the Chord window. If Settings select sections in the editor by double-click, the window opens after half a second, because a double-click selects the section. If sections are selected by a single click, clicking a chord selects its section too. Click a fingering diagram there to hear the chord."
            ),
            { helpIcons: ["fa fa-music", "fa fa-trash", { label: "▶" }, { label: "×" }] }
          ),
          s(
            "editor-title",
            "[data-tutorial-id='full-editor-title']",
            tx("Cím", "A kijelölt szöveget a dal címévé alakítja.", "Title", "Turn the selected text into the song title."),
            { helpIcons: [IconType.TITLE] }
          ),
          s(
            "editor-verse",
            "[data-tutorial-id='full-editor-verse']",
            tx("Versszak", "A kijelölt sorokat számozott versszakként jelöli.", "Verse", "Mark the selected lines as a numbered verse."),
            { helpIcons: [IconType.VERSE] }
          ),
          s(
            "editor-chorus",
            "[data-tutorial-id='full-editor-chorus']",
            tx("Refrén", "A kijelölt sorokat refrénként jelöli.", "Chorus", "Mark the selected lines as a chorus."),
            { helpIcons: [IconType.CHORUS] }
          ),
          s(
            "editor-bridge",
            "[data-tutorial-id='full-editor-bridge']",
            tx("Híd", "A kijelölt sorokat hídként jelöli.", "Bridge", "Mark the selected lines as a bridge."),
            { helpIcons: [IconType.BRIDGE] }
          ),
          s(
            "editor-grid",
            "[data-tutorial-id='full-editor-grid']",
            tx(
              "Akkordrács",
              "A kijelölt sorokat csak hangszeres akkordmenetként jelöli. Ha Backspace-szel vagy Delete-tel egy akkordrácssort dalszövegsorhoz fűzöl, a rácssor akkordjai az egyesített sorban szerkeszthető akkordokká alakulnak. A többi rácssor megmarad a rácsban.",
              "Chord grid",
              "Mark the selected lines as an instrumental chord grid. If you join a grid row to a lyric line with Backspace or Delete, the grid chords become editable chords in the joined line. The other grid rows stay in the grid."
            ),
            { helpIcons: [IconType.GRID] }
          ),
          s(
            "editor-comment",
            "[data-tutorial-id='full-editor-comment']",
            tx(
              "Megjegyzés",
              "A kijelölt, akkordot nem tartalmazó sorokat megjegyzéssé alakítja, illetve visszaalakítja normál dalszöveggé. Ha a kijelölésben akkord, kotta vagy akkordrácssor van, a gomb le van tiltva. Üres megjegyzéssort a Backspace vagy a Delete töröl. Ha a két billentyű valamelyikével törlöd a megjegyzés és egy dalszövegsor közti sortörést, a megjegyzés szövege az egyesített dalszövegsor része lesz. A szakaszok közé írt, szakaszt megnevező megjegyzés (például „Refrén 2x”) annak ismétlését jelzi: olvasási módban a szakasz első sora jelenik meg „...” végződéssel, szürke címkével. Egy másik szakaszon belül ez nem számít instrukciónak, ezért piros hullámvonal jelöli.",
              "Comment",
              "Toggle selected chord-free lines between comments and normal lyrics. The button is disabled when the selection contains chords, a score or a grid row. Backspace or Delete removes an empty comment line. Deleting the line break between a comment and a lyric line makes the comment text part of the joined lyric line. A comment naming a section between sections (for example “Chorus 2x”) repeats it: read mode shows that section's first line ending in “...” under a grey label. Inside another section it is not an instruction, so a red wavy line marks it."
            ),
            { helpIcons: [IconType.COMMENT] }
          ),
          s(
            "editor-abc",
            "[data-tutorial-id='full-editor-abc']",
            tx(
              "ABC-kotta",
              "Az ABC a kottaleírás egyik módja. Szerkesztéskor ezzel a gombbal oda szúrhatsz be kottát, ahol a szövegben állsz. A már meglévő kottát dupla kattintással szerkesztheted. Olvasáskor kattints vagy koppints duplán egy hangra, hogy onnan hallgasd meg a kottát. A címre duplán koppintva az elejétől szól. Újabb dupla koppintással leállíthatod.",
              "ABC notation",
              "ABC is a way of writing notation as text. Use this button while editing to insert a score at the cursor. Double-click an existing score to edit it. While reading, double-click or double-tap a note to hear the score from that point, or its title to start at the beginning. Repeat to stop."
            ),
            { helpIcons: [IconType.NOTATION] }
          ),
          s(
            "editor-abc-saving",
            "[data-tutorial-id='full-editor-abc']",
            tx(
              "A kottaszerkesztő használata",
              "A ▶ gombbal meghallgathatod a kottát. Lejátszáskor a program kiemeli az éppen megszólaló hangokat. A ■ gombbal állíthatod le. A 🎹 gomb (Alt+B) virtuális zongorát nyit. Kattints egy billentyűjére, vagy nyomd le a rajta jelzett gombot, és a hang a kijelölés mögé kerül. Az oktávot és a hanghosszt az ablakban állíthatod be. Itt bekapcsolhatod a MIDI-bemenetet is, és csatlakoztatott MIDI-billentyűzetről játszhatod be a hangokat. Ha átírod a kotta ABC-szövegét, a színes keret jelzi, hogy az átírás még nincs a kottán. A zöld ✓ átvezeti, a piros ✕ elveti ezeket a változtatásokat. A felső Alkalmaz gomb az éppen beírt ABC-szöveget is átveszi a dalba. A felső Mégse a kottaszerkesztő összes változtatását elveti. Alkalmazás után mentsd el magát a dalt is. A kottaszerkesztő Súgó gombjánál külön bemutatót találsz.",
              "Using the score editor",
              "The score editor's Help button opens its own detailed tutorial. Press ▶ to start MIDI playback and see the current notes highlighted in the score. Press ■ to stop playback. 🎹 (Alt+B) opens a virtual piano: click a key or press the shortcut shown on it to insert that note after the selection, and set the octave and note length in its window. There you can also enable MIDI input to play notes in from a connected MIDI keyboard. A colored border marks pending changes in the raw ABC pane. The green ✓ updates the score and the red ✕ discards the draft. The Apply button at the top transfers the score and any pending raw draft into the song's editing state. Cancel at the top discards all changes in the score editor. After applying, also save the song to the song database."
            ),
            { helpIcons: [IconType.NOTATION, { label: "▶" }, { label: "■" }, { label: "🎹" }, { label: "✓" }, { label: "✕" }] }
          ),
          s(
            "editor-context-menu",
            ".editor-iframe-container",
            tx(
              "A vizuális szerkesztő helyi menüje",
              "A helyi menüben visszavonás és ismétlés, vágólapműveletek, kijelölés, akkordbeszúrás, cím- és szakaszjelölések, megjegyzés, jelölés törlése, valamint a teljes dal félhangos transzponálása érhető el. A pillanatnyilag nem alkalmazható műveletek inaktívak.",
              "Visual editor context menu",
              "The context menu provides undo and redo, clipboard actions, selection, chord insertion, title and section tags, comments, tag clearing, and whole-song semitone transpose. Actions that do not apply to the current selection are disabled."
            )
          ),
          s(
            "editor-meta",
            "[data-tutorial-id='full-editor-tab-meta']",
            tx(
              "Metaadatok",
              "Itt kezelhető többek között a dal nyelve, címe, előadója, szerzője, hangneme, tempója, üteme és capója. Mentéshez a cím kitöltése szükséges.",
              "Metadata",
              "Edit song language, title, artist, author, key, tempo, time signature, capo and other metadata here. A title is required before saving."
            ),
            { helpIcons: ["fa fa-info-circle"] }
          ),
          s(
            "editor-song-language",
            "[data-tutorial-id='full-editor-song-language']",
            tx(
              "A dal nyelve",
              "Szerkesztési módban itt módosítható a dal saját nyelve. A módosítást a dallal együtt kell menteni. Ha az új nyelvet a könyvtár nyelvi szűrője kizárná, az alkalmazás felajánlja a szűrő bővítését.",
              "Song language",
              "Change this song's language here in edit mode, then save it with the song. If the library's language filter would exclude the new language, the app offers to add it to the filter."
            ),
            { prepare: () => activateEditorTab(1) }
          ),
          s(
            "editor-chordpro",
            "[data-tutorial-id='full-editor-tab-chordpro']",
            tx(
              "A dal ChordPro-szövege",
              "A ChordPro a dalszöveget és az akkordokat egy szövegben tárolja. Írd például a [G] jelölést közvetlenül ahhoz a szótaghoz, ahol a G akkord következik. A Beállítások → Általános → Akkordjelölés a szerkesztőben mező választja ki, hogy a nyers és vizuális szerkesztőben, illetve az ABC akkordmezőiben milyen jelöléssel dolgozol. Ha egy jelölés bizonytalan, az alkalmazás megmutatja a javítandó sort.",
              "The song’s ChordPro text",
              "ChordPro stores lyrics and chords together as text. Enter [G], for example, immediately before the syllable where the G chord begins. Use Settings → General → Chord notation in the editor to choose how you enter chords in the raw and visual editors and in ABC chord fields. If a chord is ambiguous, the editor shows the line to fix."
            ),
            { helpIcons: ["fa fa-code"] }
          ),
        ],
        branches: [
          {
            id: "editing-principles",
            label: tl("Online szerkesztés szabályai", "Online editing rules"),
            steps: [
              s(
                "principles-online",
                ".editor-panel-wrapper",
                tx(
                  "Online szerkesztés",
                  "A bejelentkezés szinkronizálást, valamint új dalok és javítások beküldését teszi lehetővé. A helyi felhasználói adatbázisban a változás azonnal megjelenik, a publikus adatbázisban viszont csak üzemeltetői jóváhagyás után. Ha egy tétel az ellenőrzés közben változik, az alkalmazás frissíti a listát. Döntés előtt nézd át az aktuális változatot.",
                  "Online editing",
                  "After signing in you can synchronize and submit new songs or corrections. Changes apply to your own database immediately and reach the public database only after operator approval. If an entry changes during review, the app refreshes the list. Review the current version before deciding."
                )
              ),
              s(
                "principle-key",
                ".editor-panel-wrapper",
                tx(
                  "1. Eredeti hangnem",
                  "Más szerző dalát az eredeti hangnemben rögzítsd. Ha más hangnemben éneklitek, az előadáshoz transzponáld a dalt. Ezt a választást a dicsőítésvezető profiljába is elmentheted.",
                  "1. Original key",
                  "Store songs you did not write in their original key. Use transpose and leader profiles for your performance key."
                )
              ),
              s(
                "principle-chords",
                ".editor-panel-wrapper",
                tx(
                  "2. Akkordmenet",
                  "Ha ismered az akkordokat, írd be őket a dal minden részéhez. Így a közös dalkönyvtárból mások is el tudják játszani a dalt.",
                  "2. Chord progression",
                  "Whenever possible, enter the complete chord progression as well as the lyrics so the shared database remains useful."
                )
              ),
              s(
                "principle-existing",
                ".editor-panel-wrapper",
                tx(
                  "3. Meglévő dal",
                  "A közös dalkönyvtárban a szerző szerinti címet és hangnemet használd. Ha az eredeti adatok hibásak, javítsd őket. Az egy előadásra szánt cím- és hangnemváltoztatást a műsortételnél add meg.",
                  "3. Existing songs",
                  "Do not transpose or rename a database song for personal use. Such a correction is appropriate only when restoring the author's original data."
                )
              ),
              s(
                "principle-duplicate",
                ".editor-panel-wrapper",
                tx(
                  "4. Ismétlődő dalrészek nélkül",
                  "Minden dalrészt elég egyszer beírnod. Azt, hogy mikor ismétlitek meg például a refrént, az instrukciókban add meg.",
                  "4. Do not duplicate sections",
                  "Describe repeats and performance order with instructions instead of copying song sections."
                )
              ),
              s(
                "principle-lyrics",
                ".editor-panel-wrapper",
                tx(
                  "5. Csak dalszöveg",
                  "A dalszövegmező csak dalszöveget tartalmazzon. Az előadási utasítások és megjegyzések az instrukciókban szerepeljenek.",
                  "5. Lyrics only",
                  "Keep only lyrics in lyric fields. Put performance directions and notes in instructions."
                )
              ),
              s(
                "principle-ellipsis",
                ".editor-panel-wrapper",
                tx(
                  "6. Ismétlődő sorvégek teljes kiírása",
                  "Akkor is írd ki a sor végét, ha ugyanazt éneklitek, mint az előző sorban. Így a közönség a vetítésen végig el tudja olvasni a szöveget.",
                  "6. Avoid ellipses",
                  "Do not replace repeated line endings with ‘…’; write the complete line or section even when it matches the previous one."
                )
              ),
              s(
                "principle-repeat-chords",
                ".editor-panel-wrapper",
                tx(
                  "7. Ismétlődő akkordok",
                  "Az ismétlődő versszakokban is írd be az akkordokat ahhoz a szótaghoz, ahol megszólalnak. Az előadó később elrejtheti az ismétlődő akkordokat. Ehhez a programnak tudnia kell, hol a helyük.",
                  "7. Repeated chords",
                  "Enter repeated chord progressions at their correct positions. The app can hide them, but cannot infer missing positions."
                )
              ),
              s(
                "principle-format",
                ".editor-panel-wrapper",
                tx(
                  "8. Ismert akkordformátum",
                  "Csak felismert akkordjelölés használható, különben a transzponálás és a capo kezelése hibás lesz. Hiányzó, szabályos akkordtípust a fejlesztőnek kell jelezni.",
                  "8. Recognized chord syntax",
                  "Use recognized chord notation so transpose and capo work correctly. Report a valid but unsupported chord type to the operator."
                )
              ),
            ],
          },
        ],
      }
    ),
    s(
      "sections",
      ".preview-sections-container",
      tx(
        "Szakaszlista",
        "A listában a dal vetíthető részeit látod, például a versszakokat és a refrént. Kattints arra a szakaszra, amelyet ki szeretnél vetíteni. Ha egy részt ezen az alkalmon kihagytok, vedd ki mellőle a pipát.",
        "Section list",
        "The list shows the parts of the song you can project, such as verses and choruses. Click a section to project it. Clear its checkbox to skip it for this performance."
      ),
      {
        prepare: preview,
        details: [
          s(
            "projection-settings",
            "[data-tutorial-id='full-preview-settings']",
            tx(
              "Vetítési beállítások",
              "A vetítési kimenet részletes beállításait nyitja meg, amikor ez a gomb az aktuális elrendezésben látható.",
              "Projection settings",
              "Open detailed projection output settings when this button is present in the current layout."
            ),
            { helpIcons: [IconType.SETTINGS] }
          ),
          s(
            "sections-items",
            ".preview-sections-list",
            tx(
              "Szakaszok",
              "A színek a szakasz típusát és vetítési módját jelzik; az ismétlésjelző az aktuális kör helyét mutatja.",
              "Sections",
              "Colors indicate section type and projection mode; the repeat indicator shows the current pass."
            )
          ),
          s(
            "sections-checkbox",
            ".section-checkbox",
            tx(
              "Kihagyás",
              "A jelölőnégyzettel egy szakasz az adatbázis módosítása nélkül kihagyható a vetítésből.",
              "Omit",
              "Uncheck a section to omit it from projection without modifying the database song."
            ),
            { helpIcons: [{ label: "☑" }, { label: "☐" }] }
          ),
          s(
            "sections-keys",
            ".preview-sections-list",
            tx(
              "Billentyűzet",
              "Ha a szakaszlistában dolgozol, a gyári beállításokkal a nyilakkal, a Page Up, Page Down, Szóköz, Home és End billentyűkkel lépkedhetsz. Számgombbal közvetlenül választhatsz szakaszt, az Esc törli a kijelölést. A Hardveres vezérlés lapon átállíthatod a billentyűket és azt is, hogy hol működjenek.",
              "Keyboard",
              "With the factory mapping and section-list focus, arrows, Page Up/Down, Space, Home and End navigate; number keys select directly and Escape clears selection. Hardware control settings allow custom profiles and keyboard scope."
            )
          ),
        ],
      }
    ),
    s(
      "projection",
      ".preview-button-column",
      tx(
        "Vetítési kapcsolók",
        "Itt kapcsolhatod be a vetítést, és itt választhatod ki, mit lásson a közönség. Megjelenítheted a dalszöveget, egy képet vagy egy rövid üzenetet. Ha a következő részt már előkészítenéd, a Fagyasztás gombbal a vetítőn tarthatod az éppen látható képet.",
        "Projection switches",
        "Turn on projection here and choose what the audience sees, such as lyrics, a background image or a short message. Use Freeze to keep the current image on screen while you prepare what comes next."
      ),
      {
        prepare: preview,
        details: [
          s(
            "projection-display",
            "[data-tutorial-id='full-preview-display-enabled']",
            tx(
              "Kijelző engedélyezése",
              "Be- vagy kikapcsolja a külső vetítési kimenetet. Egyetlen monitor esetén korlátozott lehet.",
              "Enable display",
              "Turn the external projection output on or off. It may be limited on a single-monitor system."
            ),
            { helpIcons: [IconType.DISPLAY] }
          ),
          s(
            "projection-text",
            "[data-tutorial-id='full-preview-display-text']",
            tx("Dalszöveg", "A dalszöveg kivetítését kapcsolja be vagy ki.", "Lyrics", "Toggle lyrics on the projection output."),
            { helpIcons: [IconType.TEXT] }
          ),
          s(
            "projection-image",
            "[data-tutorial-id='full-preview-display-image']",
            tx(
              "Háttérkép",
              "A kiválasztott háttérkép megjelenítését kapcsolja be vagy ki.",
              "Background image",
              "Toggle the selected background image on the output."
            ),
            { helpIcons: [IconType.IMAGE] }
          ),
          s(
            "projection-background",
            "[data-tutorial-id='full-preview-background-color']",
            tx("Háttérszín", "A kép nélküli háttér színét választja ki.", "Background color", "Choose the background color used without an image."),
            { helpIcons: [IconType.BG_COLOR] }
          ),
          s(
            "projection-content-format",
            "[data-tutorial-id='full-preview-content-format']",
            tx(
              "Tartalomalapú formázás",
              "A vetítés szakasztördelését automatikusan, a dal tartalma alapján végzi.",
              "Content-based formatting",
              "Apply automatic section breaks according to the song's content."
            ),
            { helpIcons: [IconType.CONTENT_FORMAT] }
          ),
          s(
            "projection-instructions",
            "[data-tutorial-id='full-preview-instructions']",
            tx(
              "Instrukciók szerinti lista",
              "Az előadási instrukciókból felépített sorrendet kapcsolja a szakaszlistára. A vetítés beállításaiban külön kapcsolhatod be a dal és az instrukciók színeit. A vetített színes szöveg a háttérhez igazodik: árnyalata megmarad, csak világosabb vagy sötétebb lesz. Hogy mennyire legyen kontrasztos, azt a Beállítások → Vetítés → Szövegszínek kontrasztja csúszkával állíthatod.",
              "Instruction-based list",
              "Use performance instructions to build the order shown in the section list. Projection settings have a separate switch for song and instruction colours. Projected coloured text adapts to the background: it keeps its hue and only becomes lighter or darker. Settings → Projecting → Contrast of text colours sets how strong the contrast is."
            ),
            { helpIcons: [IconType.INSTRUCTIONS] }
          ),
          s(
            "projection-remote-control",
            "[data-tutorial-id='full-preview-remote-control']",
            tx(
              "Távoli irányítás",
              "Ezzel engedélyezheted, hogy valaki a saját készülékéről váltson a vetített szakaszok között, ha erre jogosultságot kapott. A táblagép ikon akkor is jelezheti a másik készülék aktivitását, ha a távoli irányítást kikapcsoltad. A Vetítés beállításainak végén megadhatod, meddig várjon a program a közvetlen kérésre.",
              "Remote control",
              "Enable this to let someone with permission change the projected section from their own device. The tablet icon can still show activity when remote control is off. At the end of Projection settings you can adjust the wait time for a direct request."
            ),
            { helpIcons: [IconType.REMOTE_CONTROL] }
          ),
          s(
            "projection-freeze",
            "[data-tutorial-id='full-preview-freeze']",
            tx(
              "Fagyasztás",
              "A vetítőn megtartja a jelenlegi képet, miközben az alkalmazásban előkészíthető a következő tartalom.",
              "Freeze",
              "Keep the current output visible while preparing the next content in the app."
            ),
            { helpIcons: [IconType.FREEZE] }
          ),
          s(
            "projection-message",
            "[data-tutorial-id='full-preview-message']",
            tx(
              "Üzenet",
              "A Formátum terület Üzenet lapján megadott, akár formázott szöveget kapcsolja a kimenetre.",
              "Message",
              "Toggle the text entered on the Message tab, with its formatting, onto the output."
            ),
            { helpIcons: [IconType.MESSAGE] }
          ),
        ],
      }
    ),
    s(
      "format",
      ".projecting-formats-container",
      tx(
        "Formátum és tartalom",
        "A Formátum, Kép, Üzenet és Vezérlők lapok a kivetített tartalom megjelenésének és kiegészítő elemeinek beállítására szolgálnak.",
        "Format and content",
        "Use the Format, Image, Message and Controls tabs to configure projected appearance and additional content."
      ),
      {
        prepare: preview,
        details: [
          s(
            "format-text",
            [".format-columns", ".preview-tab-content"],
            tx(
              "Szövegformátum",
              "Betűtípus, méret, stílus, szín és igazítás állítható. Ezek a megjelenést változtatják, nem a dal szövegét. A betűtípus mezőre kattintva kereshető lista nyílik a beépített betűtípusokkal (az Arial, a Times New Roman és a Courier New minden eszközön ugyanúgy jelenik meg) és az éppen használttal. A lista utolsó sora, „Az összes betűtípus megjelenítése” betölti a gépre telepített többit is; sok betűtípusnál ez eltarthat egy ideig, ezalatt forgó jel látszik. Böngészőben ekkor a böngésző engedélyt kérhet a telepített betűtípusok olvasására. Ha a név egy részét begépeled, a lista a gépre telepített összes betűtípust is betölti, és azokban keres; ha a lista nem ismeri a keresett betűtípust, a beírt névvel is használhatod. A kiválasztott betűtípus akkor is a listában marad, ha ezen a gépen nincs telepítve, ilyenkor a rendszer helyettesíti. A betűméretet a mezőre vitt egérgörgővel is állíthatod. A színkorongra kattintva a szöveg színét választhatod ki. Hosszú nyomással vagy jobb kattintással azt kapcsolod be vagy ki, hogy a kivetítés a dalban és az instrukciókban megadott színeket is használja; bekapcsolva, ami az alapállapot, a korong széle szivárványszínű.",
              "Text format",
              "Set font, size, style, color and alignment. These affect presentation, not the song text. Click the font box to open a searchable list with the built-in fonts (Arial, Times New Roman and Courier New look the same on every device) and the one in use. Its last row, Show all fonts, loads all the others installed on this computer as well; with many fonts this can take a while, and a spinner shows meanwhile. In a browser, the browser may then ask for permission to read the installed fonts. Typing part of a name also loads all the installed fonts and searches them; if the list does not know the font you want, you can use the name as typed. The chosen font stays in the list even when this computer lacks it, and the system then substitutes another. Turn the mouse wheel over the font size box to change the size. Click the colour disc to choose the text colour. A long press or right click turns on or off whether the projection also uses the colours set in the song and its instructions; while it does, which is the default, the disc has a rainbow rim."
            ),
            {
              helpIcons: [
                "fa fa-paint-brush",
                "fa fa-ellipsis-h",
                "fa fa-spinner",
                "fa fa-pencil",
                "images/colour-custom.svg",
                IconType.BOLD,
                IconType.ITALIC,
                IconType.UNDERLINE,
                IconType.ALIGN_LEFT,
                IconType.ALIGN_CENTER,
                IconType.ALIGN_RIGHT,
              ],
              prepare: () => activatePreviewTab(0),
            }
          ),
          s(
            "format-image",
            ".preview-tab-content",
            tx(
              "Kép",
              "Válassz hátteret a vetítéshez. A {icon:fa fa-gear} gomb a Képtárat nyitja meg, ahol képeket importálhatsz. Jelölj ki ott egy vagy több képet, és saját illesztést adhatsz nekik; a többi kép a Vetítés oldalon beállított illesztést követi. A tárolt képet az illesztés nem vágja le és nem torzítja.\n\nHa olyan képet törölsz ({icon:fa fa-trash}), amelyet egy dalhoz vagy üzenethez előre beterveztél, a program törlés előtt felsorolja, honnan fog hiányozni; külön sorban azokat a dalokat, amelyeknél már csak régebbi listában szerepel.",
              "Image",
              "Choose a background for the projection. The {icon:fa fa-gear} button opens the Image library, where you can import images. Select one or more images there to give them a fit of their own; the others follow the fit set on the Projecting page. The fit never crops or distorts the stored image.\n\nWhen you delete ({icon:fa fa-trash}) an image planned for a song or a message, the app first lists where it will be missing, with the songs that use it only in older playlists on a line of their own."
            ),
            { helpIcons: ["fa fa-picture-o", "fa fa-gear", "fa fa-trash"], prepare: () => activatePreviewTab(1) }
          ),
          s(
            "format-message",
            [".message-textarea", ".preview-tab-content"],
            tx(
              "Üzenet",
              "Ide írhatod a dal helyett megjelenő üzenetet, amelyet a külön Üzenet kapcsolóval jeleníthetsz meg. Formázott szöveget is beilleszthetsz, például szövegszerkesztőből vagy weboldalról: a félkövér, dőlt és aláhúzott részek, a felső index, a színek, a méretarányok és az igazítás megmaradnak. A betűtípust, az alapméretet és az alapszínt továbbra is a Formátum lap adja.",
              "Message",
              "Write the message shown instead of the song here, and show it with the separate Message toggle. You can also paste formatted text, for example from a word processor or a web page: bold, italic and underlined parts, superscripts, colours, relative sizes and alignment are kept. The font, base size and base colour still come from the Format tab."
            ),
            { helpIcons: ["fa fa-comment-o"], prepare: () => activatePreviewTab(2) }
          ),
          s(
            "format-message-editor",
            ["[data-tutorial-id='message-expand']", ".preview-tab-content"],
            tx(
              "Üzenet formázása",
              "Az Üzenet lap jobb felső sarkában lévő {icon:fa fa-expand} gomb nagyobb ablakot nyit, ahol az üzenetet formázhatod is. Az ablakot a fejlécénél mozgathatod, a jobb alsó sarkánál átméretezheted, a {icon:fa fa-window-maximize} gombbal pedig a teljes alkalmazásra nagyíthatod. Jelöld ki a szöveget, majd válassz félkövér, dőlt vagy aláhúzott stílust, felső indexet (például versszámokhoz), méretet, színt vagy igazítást. A méret a vetítés betűméretéhez viszonyul. Ha újra a bekapcsolt igazításra kattintasz, a bekezdés visszatér a vetítés igazításához. A radír a kijelölt rész formázását törli, kijelölés nélkül az egész üzenetét. A vetített üzenet csak az OK gombra változik meg; a {icon:fa fa-play} Vetítés gomb a mentés után azonnal meg is jeleníti, és ha kell, feloldja a kimerevítést és bekapcsolja a szöveget.",
              "Format the message",
              "The {icon:fa fa-expand} button at the top right of the Message tab opens a larger window where you can also format the message. Move the window by its header, resize it at its lower right corner, or use {icon:fa fa-window-maximize} to fill the whole app. Select some text, then choose bold, italic, underline, superscript (for verse numbers, for example), a size, a colour or an alignment. The size is relative to the projection's font size. Click the active alignment again to return the paragraph to the projection's own alignment. The eraser clears the formatting of the selection, or of the whole message when nothing is selected. The projected message changes only when you click OK; the {icon:fa fa-play} Project button saves it and shows it at once, ending a freeze and turning the text on if necessary."
            ),
            {
              helpIcons: [
                "fa fa-expand",
                "fa fa-window-maximize",
                "fa fa-window-restore",
                "fa fa-undo",
                "fa fa-repeat",
                "fa fa-bold",
                "fa fa-italic",
                "fa fa-underline",
                "fa fa-superscript",
                "fa fa-font",
                "fa fa-times",
                "fa fa-align-left",
                "fa fa-align-center",
                "fa fa-align-right",
                "fa fa-eraser",
                "fa fa-play",
              ],
              prepare: () => activatePreviewTab(2),
            }
          ),
          s(
            "format-message-picture",
            ".preview-tab-content",
            tx(
              "Kép az üzenethez",
              "Az üzenetek saját háttérképet is kaphatnak. A nagyobb szerkesztőablak eszköztárán, a szövegszín mellett lévő {icon:fa fa-image} gombbal választhatsz képet az egész üzenethez, vagy eltávolíthatod róla. Vetítés közben a Kép lapon is megteheted, ha a Beállítások → Vetítés oldalon bekapcsolod a Háttérkép tárolása az üzenettel beállítást. A kép az üzenettel együtt a korábbi üzenetek közé is bekerül, a dalok háttere pedig nem változik. Ha újra a kijelölt képre kattintasz, az üzenet elveszíti a képét.\n\nHa az üzenet több részben jelenik meg, a képek fölött választhatod ki, hogy a kép az egész üzenethez vagy csak az éppen látható részhez tartozzon. Az Egyben beállításnál csak az első kép látszik. A szakaszlistán a sorok hátterében halvány {icon:fa fa-image} jelzi a saját képet, {icon:fa fa-exclamation-triangle} pedig azt, ha a kép nincs meg ezen a gépen. Ha a Valós dia előnézet be van kapcsolva a Beállítások → Szakaszok oldalon, a sorok hátterében maga a kép látszik.",
              "A picture for the message",
              "Messages can have a background picture of their own. With the {icon:fa fa-image} button next to the text colour in the toolbar of the larger editor window you can choose a picture for the whole message or remove it. You can also do this on the Image tab while the message is projected, if you turn on Keep the background picture with the message in Settings → Projecting. The picture is also kept with the message among the recent ones, and the background of the songs does not change. Click the selected picture again to take it away from the message.\n\nWhen the message is shown in several parts, you can choose above the pictures whether the picture is for the whole message or only for the part on show. With the Whole setting only the first picture is shown. In the section list a faint {icon:fa fa-image} behind a row marks a picture of its own, and {icon:fa fa-exclamation-triangle} a picture that is not on this device. With the real slide preview turned on in Settings → Sections, the picture itself is shown behind the rows."
            ),
            { helpIcons: ["fa fa-image", "fa fa-exclamation-triangle"], prepare: () => activatePreviewTab(1) }
          ),
          s(
            "format-message-bible",
            ["[data-tutorial-id='message-bible']", ".preview-tab-content"],
            tx(
              "Igeszakasz vetítése",
              "A {icon:fa fa-book} gombbal igeszakaszt tehetsz az üzenetbe. Először adj hozzá egy fordítást: a felkínált magyar és angol fordítások letölthetők, más szöveget MyBible vagy MySword modulból tölthetsz be. Ezután írj be egy igehelyet (például Jn 3,16-18) vagy néhány szót, vagy válaszd ki a könyvet és a fejezetet, majd kattints az első és az utolsó versre. Ctrl+kattintással egyes verseket adhatsz hozzá vagy vehetsz ki. Beállíthatod, hogy látszódjanak-e a versszámok ({icon:fa fa-superscript}), új sorba kerüljenek-e a versek ({icon:fa fa-list-ol}). Az ablak alján azt is kiválaszthatod, hogy a vetített szöveg alatt az egész szakasz igehelye ({icon:fa fa-bookmark}), csak az éppen látható verseké ({icon:fa fa-bookmark-o}), vagy egyik se látszódjon. Ha egy fordítás licence előírja a forrás feltüntetését, az igehely nem kapcsolható ki. Ha átírod a beillesztett igeszakaszt, az igehely is jelzi: például „Jn 3,16 alapján”. Egész versek törlésekor a megmaradt verseket jelöli. Fordítást a {icon:fa fa-plus} gombbal adhatsz hozzá vagy törölhetsz. A fordítások csak ezen az eszközön vannak meg.",
              "Project a Bible passage",
              "The {icon:fa fa-book} button puts a Bible passage into the message. Add a translation first: the Hungarian and English translations offered can be downloaded, and other texts can be loaded from a MyBible or MySword module. Then type a reference (such as John 3:16-18) or a few words, or choose the book and chapter, and click the first and the last verse. Ctrl+click adds or removes single verses. You can choose whether verse numbers are shown ({icon:fa fa-superscript}), each verse starts a new line ({icon:fa fa-list-ol}). At the bottom of the window, also choose whether the projected text carries the reference of the whole passage ({icon:fa fa-bookmark}), only of the verses on show ({icon:fa fa-bookmark-o}), or none. It cannot be turned off for a translation whose licence asks for naming the source. If you reword the inserted passage, the reference says so, for example “based on John 3:16”. When you delete whole verses, it names the ones left. Use the {icon:fa fa-plus} button to add or remove translations. The translations are kept on this device only."
            ),
            {
              helpIcons: ["fa fa-book", "fa fa-superscript", "fa fa-list-ol", "fa fa-bookmark", "fa fa-bookmark-o", "fa fa-plus"],
              prepare: () => activatePreviewTab(2),
            }
          ),
          s(
            "picture-transfer",
            ".preview-tab-content",
            tx(
              "Háttérképek átvitele másik gépre",
              "A dalok és az üzenetek csak hivatkoznak a háttérképekre, maguk a képek nem kerülnek fel a szerverre. Az {icon:fa fa-exchange} Átvitel ablakban fájlba mentheted őket, a másik gépen pedig ugyanitt nyithatod meg a fájlt. Az ablakot a Képtárból ({icon:fa fa-gear}), az üzenetszerkesztő alsó gombsorából (a korábbi üzenetek mellett), vagy a lejátszási lista helyi menüjéből nyithatod meg, ha a listában van tervezett háttérkép.\n\nBárhonnan nyitod, ugyanazt kínálja: az aktuális lista háttérképeit, a korábbi üzeneteket a képeikkel együtt, és a Képtár összes vagy kiválasztott képét. Csak az tér el, hogy mi van előre bejelölve. Betöltéskor kimarad, ami már megvan a gépen, a dalok és az üzenetek pedig maguktól megtalálják a képeiket. A fájl egy zip, más programmal is megnyitható.",
              "Taking background pictures to another device",
              "Songs and messages only refer to the background pictures; the pictures themselves are not uploaded to the server. The {icon:fa fa-exchange} Transfer window saves them to a file, which you can open in the same window on the other device. You can open it from the Image library ({icon:fa fa-gear}), from the bottom row of the message editor (beside the recent messages), or from the context menu of the playlist when the list has planned pictures.\n\nIt offers the same from everywhere: the background pictures of the current playlist, the recent messages with their pictures, and all or some images of the library. Only what is ticked at first differs. Loading leaves out what the device already has, and the songs and messages find their pictures by themselves. The file is a zip that other programs can open too."
            ),
            { helpIcons: ["fa fa-exchange", "fa fa-gear"], prepare: () => activatePreviewTab(1) }
          ),
          s(
            "format-message-history",
            ["[data-tutorial-id='message-history']", ".preview-tab-content"],
            tx(
              "Korábbi üzenetek",
              "A {icon:fa fa-history} gomb a korábban használt üzeneteidet mutatja. Kattints egyre, ha újra használni vagy átírni szeretnéd. A csillaggal ({icon:fa fa-star}) megjelöltek mindig a lista elején maradnak, a többiből alapból a legutóbbi 30 őrződik meg (átállítható: Beállítások → Vetítés, „Korábbi üzenetek száma”), az × gomb törli a bejegyzést. A {icon:fa fa-image} gombbal háttérképet adhatsz egy korábbi üzenetnek, vagy eltávolíthatod róla; a gomb szürke, amíg az üzenetnek nincs képe, és {icon:fa fa-exclamation-triangle} látszik a helyén, ha a kép nincs meg ezen a gépen.",
              "Recent messages",
              "The {icon:fa fa-history} button lists the messages you have used before. Click one to use or change it again. Those marked with the star ({icon:fa fa-star}) always stay at the top of the list, of the others the latest 30 are kept by default (to change it: Settings → Projecting, “Number of recent messages”), and the × button removes an entry. The {icon:fa fa-image} button gives an earlier message a background picture or takes it away; the button is grey while the message has no picture, and {icon:fa fa-exclamation-triangle} takes its place when the picture is not on this device."
            ),
            {
              helpIcons: ["fa fa-history", "fa fa-star", "fa fa-times", "fa fa-image", "fa fa-exclamation-triangle"],
              prepare: () => activatePreviewTab(2),
            }
          ),
          s(
            "format-message-parts",
            [".preview-sections-list"],
            tx(
              "Hosszú üzenet több részben",
              "Ha az üzenet a beállított betűmérettel nem fér ki egyszerre, a program részekre osztja, ahogyan a dalszövegeket is. Amíg az üzenet látszik, a szakaszlista ezeket a részeket mutatja: kattintással, a billentyűkkel vagy a Vezérlők lappal ugyanúgy lépkedhetsz közöttük, mint egy dal szakaszai között. A lista fölötti sorban választhatsz: {icon:fa fa-file-text-o} az egész szöveg egyben, szükség szerint kisebb betűvel, {icon:fa fa-clone} automatikus tördelés a beállított betűmérettel, vagy {icon:fa fa-list-ol} minden vers külön. Bibliaszövegnél a {icon:fa fa-bookmark} gomb az igehelyet váltja: egész szakasz, látható versek, vagy nem látszik. A {icon:fa fa-times} gombbal visszatérhetsz a dal vetítéséhez. A szerkesztőben a {icon:fa fa-thumb-tack} jellel ellátott utolsó bekezdés, például az igehely, minden rész alatt megjelenik.",
              "A long message in parts",
              "When a message does not fit at once with the font size set, it is divided into parts, just like song lyrics. While the message is shown, the section list holds these parts: step through them by clicking, with the keys or on the Controls tab, just like the sections of a song. In the row above the list, choose {icon:fa fa-file-text-o} the whole text at once, with a smaller font if necessary, {icon:fa fa-clone} an automatic division at the font size set, or {icon:fa fa-list-ol} every verse on its own. For a Bible passage, the {icon:fa fa-bookmark} button switches the reference: whole passage, verses on show, or hidden. The {icon:fa fa-times} button returns to projecting the song. In the editor, a last paragraph marked with {icon:fa fa-thumb-tack}, such as the reference, appears under every part."
            ),
            {
              helpIcons: [
                "fa fa-thumb-tack",
                "fa fa-comment-o",
                "fa fa-file-text-o",
                "fa fa-clone",
                "fa fa-list-ol",
                "fa fa-bookmark",
                "fa fa-bookmark-o",
                "fa fa-times",
              ],
              prepare: () => activatePreviewTab(2),
            }
          ),
          s(
            "format-controls",
            [".preview-controls-grid", ".preview-tab-content"],
            tx(
              "Vezérlők",
              "Ezekkel a gombokkal ugyanúgy választhatod ki és vetítheted ki a következő részt, mint a szakaszlista billentyűivel.",
              "Controls",
              "Use these buttons to select and project the next section, just as you would with the section list’s keyboard shortcuts."
            ),
            {
              helpIcons: [
                "fa fa-arrows",
                "fa fa-step-backward",
                "fa fa-angle-double-up",
                "fa fa-arrow-up",
                "fa fa-undo",
                "fa fa-step-forward",
                "fa fa-angle-double-down",
                "fa fa-arrow-down",
                "fa fa-sign-in",
              ],
              prepare: () => activatePreviewTab(3),
            }
          ),
          s(
            "format-collapse",
            ".preview-layout-cycle-btn",
            tx(
              "Panel elrendezése",
              "Ezzel több lépésben összecsukhatók a beállítások vagy az előnézet, hogy több hely maradjon a fontos területnek.",
              "Panel layout",
              "Cycle through collapsed layouts to give more room to either settings or the preview."
            ),
            { helpIcons: ["fa fa-columns fa-rotate-90", "fa fa-window-maximize", "fa fa-window-minimize"] }
          ),
        ],
      }
    ),
    s(
      "preview",
      ".preview-display-container",
      tx(
        "Vetítési előnézet",
        "Az előnézetben ellenőrizheted, mi kerül a közönség elé. Ha a vetítéshez hivatkozással is lehet csatlakozni, megjelenítheted a hozzá tartozó QR-kódot. A nézők a telefonjuk kamerájával beolvashatják a kódot, és a saját képernyőjükön követhetik a dalt.",
        "Projection preview",
        "Use the preview to check what the audience will see. If the projection has a link people can join, you can show its QR code. Audience members can scan the code with their phone camera to follow the song on their own screen."
      ),
      {
        prepare: preview,
        details: [
          s(
            "preview-content",
            ".preview-display-container",
            tx(
              "A közönség képernyője",
              "Itt egyben látod a kiválasztott szakaszt a beállított betűkkel, háttérrel, kiemeléssel és üzenettel.",
              "The audience screen",
              "The preview combines the current section, formatting, background, highlight and message."
            )
          ),
          s(
            "preview-qr",
            [".qr-code-overlay", ".preview-display-container"],
            tx(
              "QR-kód",
              "A QR-kód helyzete és mérete az előnézeten állítható; a részletes méretvezérlő külön is megnyitható.",
              "QR code",
              "The QR code's position and size can be adjusted on the preview; a detailed size control is also available."
            )
          ),
          s(
            "preview-resize",
            ".preview-display-container",
            tx(
              "Terület méretezése",
              "A vízszintes elválasztóval a szakaszlista és az előnézet területaránya állítható.",
              "Resize area",
              "Use the horizontal divider to change the space allocated to the section list and preview."
            )
          ),
        ],
      }
    ),
  ],
};
