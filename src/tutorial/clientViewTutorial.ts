import { sessionsTutorial } from "./sessionsTutorial";
import type { TutorialDefinition, TutorialStep } from "./tutorialTypes";
import {
  closeClientTutorialPopovers,
  closeClientZoomPanel,
  ensureClientOptions,
  ensureClientListMode,
  isClientSplitLayout,
  openClientMoreMenu,
  openClientTutorialValuePicker,
  openClientMetaLayoutPanel,
  openClientZoomPanel,
  preparesClientZoomPanel,
  tutorialLabel as tl,
  tutorialStep as s,
  tutorialText as tx,
} from "./tutorialDefinitionHelpers";

// The split layout shows the options panel beside the song, so only the
// overlay layout has to close it for the song's steps.
const song = () => {
  if (!isClientSplitLayout()) ensureClientOptions(false);
};
const options = () => {
  ensureClientOptions(true);
  closeClientZoomPanel();
};
// The display options' preparation also runs before each of its details and
// the zoom button's own details. It leaves the zoom panel open for the steps
// that show the panel's controls, so the panel stays open while the tour walks
// through them instead of closing and reopening (or failing to reopen) at every step.
const displayOptions = (activeStep: TutorialStep) => {
  ensureClientOptions(true);
  if (!preparesClientZoomPanel(activeStep.prepare)) closeClientZoomPanel();
};
const databaseList = () => {
  options();
  return ensureClientListMode("database");
};
const playlistList = () => {
  options();
  return ensureClientListMode("playlist");
};
const playlistMoreMenu = () => {
  const cleanup = playlistList();
  openClientMoreMenu();
  return cleanup;
};
const leaderLists = () => {
  options();
  return ensureClientListMode("leaderlists");
};

export const clientViewTutorial: TutorialDefinition = {
  view: "client",
  version: 23,
  cleanup: closeClientTutorialPopovers,
  steps: [
    s(
      "getting-started",
      null,
      tx(
        "Dalok a saját képernyődön",
        "A kliensnézet az előadás közben használható egyszerűbb nézet. Telefonon, táblagépen és számítógépen is megnyithatod. A dalkönyvtárban megkereshetsz egy dalt, a műsortárban pedig az adott alkalomra sorba rendezett dalokat találod. Játszhatsz a saját listádból, vagy csatlakozhatsz egy közös vetítéshez. Követő módban a dal akkor vált a képernyődön, amikor a vetítést irányító személy másik dalt választ.",
        "Reading songs on your own screen",
        "Client view is a simpler screen for use during a performance. Open it on a phone, tablet or computer. Look up a song in the song library or open the playlist to see the songs in order for this occasion. You can play from your own list or join a shared projection, called a session. In follower mode, your screen changes songs when the person controlling the projection chooses another song."
      )
    ),
    s(
      "song-view",
      ["#swipe-handler", "#editor"],
      tx(
        "Az aktuális dal",
        "Itt olvashatod az éppen megnyitott dalt. Ha tartozik hozzá akkord, kotta vagy előadási instrukció, azokat is megjelenítheted. Az instrukció megadhatja például, hogy melyik versszak után térjetek vissza a refrénre.",
        "The current song",
        "Read the open song here. If it includes chords, notation or performance instructions, you can show those too. An instruction might tell you to return to the chorus after a particular verse."
      ),
      {
        prepare: song,
        details: [
          s(
            "song-content",
            "#editor",
            tx(
              "Dal tartalma",
              "A dal képernyőjén beállíthatod a hangnemet, a gitár húrszorítójának (capo) helyét, az akkordok jelölését, a színeket és a betűméretet. Ha közös vetítést követsz, a vetítést irányító személy választja ki a dalt.",
              "Song content",
              "Adjust the key, the position of the guitar’s string clamp (capo), the chord notation, colors and text size. When you follow a shared projection, the person running it chooses the song."
            )
          ),
          s(
            "song-score-playback",
            "#editor",
            tx(
              "Kotta és lejátszás",
              "Kattints vagy koppints duplán a kottában egy hangra. A program attól a hangtól játssza le a kottát. Ha a címre koppintasz duplán, az elejétől hallod. Újabb dupla koppintással leállíthatod. A Nagyítás panelen a kotta helyett a benne lévő dalszöveget és akkordokat is megjelenítheted. Az eredeti kotta megmarad.",
              "Notation and playback",
              "Double-click or double-tap a note to hear the score from that note, or the score’s title to start at the beginning. Repeat to stop. Use the Zoom panel to read the lyrics and chords from the notation instead. The original score stays in the song."
            )
          ),
          s(
            "song-paging",
            "#swipe-handler",
            tx(
              "Lapozás",
              "A dalon húzd oldalra az ujjad a lapozáshoz. A vezérlősáv két nyilával is az előző vagy a következő dalra léphetsz.",
              "Paging",
              "Swipe across the song to turn the page. The two arrows on the toolbar also take you to the previous or next song."
            ),
            { helpIcons: ["images/left.svg", "images/right.svg"] }
          ),
          s(
            "song-chord-transitions",
            "#swipe-handler",
            tx(
              "Átvezető akkordmenetek",
              "Ha két dal között szeretnétek néhány akkorddal átvezetni a zenét, a program akkordmenetet ajánlhat hozzá. A Beállítások Kliensnézet lapjának alján kapcsolhatod be az ajánlást, és itt adhatod meg, hány javaslatot kérsz. Az ajánlatokhoz az akkordok megjelenítését is kapcsold be.\n\nAlapból akkor kapsz javaslatot, ha mindkét dalnál ugyanott van a gitáron a capo. Választhatod az előző vagy a következő dal capoállását, illetve a capo nélküli játékot is. Az ajánlások fölötti első gombon az áthúzott C a capo nélküli játékot, a C→ az előző, a →C a következő dal capoállását jelöli. Azonos állásnál C látszik. A gomb csak az értelmezhető lehetőségeket kínálja fel. Ha egyik dalhoz sincs capo, a gomb eltűnik. A ▶ gombbal mindig abban a hangnemben hallod az átvezetést, amelyben előadjátok.\n\nFent látod a két hangnemet. A csillag azt jelzi, hogy a program az akkordokból következtetett a hangnemre. A gitár gombbal a popos, a hárfával a klasszikus zárlatra épülő javaslatokat választhatod ki. Legalább az egyik stílus bekapcsolva marad. Ha az egyiket kikapcsolod, a másikból láthatsz több ajánlatot. A hangjegyek száma a javaslatokat a saját stílusukon belül rangsorolja. A legjobbnak ítélt átvezetés öt hangjegyet kap.\n\nMutass egy akkordra az egérrel a gitár- vagy zongorafogás megtekintéséhez. Ha nincs ábra beállítva, az akkord hangjait látod. Koppintással külön is megnyithatod az ábrát. Ott a fogás ábrájára koppintva meg is hallgathatod az akkordot. Az ajánlások a beállított idő elteltével eltűnnek, de ha megérinted az ablakot, nyitva marad. Az ×, az Esc vagy a lapozógomb bezárja. Az ablak mellé is koppinthatsz.\n\nAz × melletti gombbal kis gombbá kicsinyítheted az ablakot. A kis gomb a dal jobb alsó sarkában jelenik meg, és egymás alatt mutatja a két hangnemet. A köztük lévő kis háromszög az átvezetés irányát jelzi. Közben lapozhatsz és görgethetsz, a visszaszámlálás pedig a kis gomb keretén folytatódik. Koppints rá, ha újra meg szeretnéd nyitni az ajánlásokat. Ekkor nyitva maradnak, amíg be nem zárod őket. Amíg nem nyitod meg újra, a következő ajánlások is kicsinyítve jelennek meg. Ezt a Beállítások Kliensnézet lapján is beállíthatod. Ott azt is megadhatod, mennyire látszódjon át a dal a kis gombon.\n\nHa a saját műsortáradban közvetlenül a következő dalra lépsz, a ♪⌒♪ jellel az átvezetést bármelyik dal instrukcióihoz elmentheted. A program az akkordokat a dalban megadott hangnemben tárolja. Mentéskor csak a dal saját capoállását veszi figyelembe. Előadáskor a mentett akkordok a dal többi akkordjával együtt igazodnak a választott hangnemhez, capóhoz és jelöléshez, és az akkordábrák között is megtalálod őket. Ha később ugyanerre a dalpárra lépsz kikapcsolt instrukciókkal, az ajánlóban a mentett átvezetés jelenik meg egyedül.",
              "Chord transitions",
              "When you move from one song to the next, the app can suggest a few chords to play between them. Turn on recommendations at the bottom of Client view settings and choose how many to see. Chords must be visible for the suggestions to appear.\n\nBy default, you see suggestions when the songs share a capo position. You can also use the previous song’s capo, the next song’s capo or no capo. The first button above the suggestions shows a crossed-out C for no capo, C→ for the previous song or →C for the next one. A plain C means the positions match. The button skips positions that do not apply and disappears when neither song uses a capo. Press ▶ to hear the progression at the pitch the audience will hear.\n\nThe heading shows the two keys. An asterisk means the app estimated a key from the song’s chords. Use the guitar button for Pop suggestions or the harp for Cadential suggestions, which use classical chord resolutions. At least one style stays on. Turning one off makes room for more suggestions from the other. The note symbols rank suggestions within each style. The highest-ranked suggestion in each style gets five notes.\n\nHover over a chord to see its guitar or piano diagram, or the notes if diagrams are off. Tap a chord to open a read-only diagram. Tap the fingering diagram there to hear the chord. The suggestions close after the time set in Settings. Touch inside the window to keep it open. Close it with ×, Esc, the paging button or a tap outside.\n\nThe button next to × shrinks the window to a small button in the song’s bottom-right corner. It shows the two keys one above the other, with a small triangle between them pointing the way of the transition. You can keep paging and scrolling while the countdown continues around its border. Tap it to open the suggestions again. They then stay open until you close them. Until you reopen them, later suggestions also appear as the small button. You can also set this in Client view settings, along with how much of the song shows through the small button.\n\nWhen you go directly to the next song in your own view, use ♪⌒♪ to save a transition to either song’s instructions. It is saved in the song’s written key, with only the capo specified in the song itself. During a performance, its chords follow the same key changes, capo and notation as the rest of the song and appear in the chord diagrams. If you play this pair again with instructions hidden, the saved transition is the only suggestion."
            ),
            {
              helpIcons: [
                { label: "C̶" },
                { label: "C→" },
                { label: "→C" },
                { label: "C" },
                "images/transition-electric-guitar.svg",
                "images/transition-harp.svg",
                { label: "♪" },
                { label: "*" },
                "images/guitarchord.svg",
                "images/pianochord.svg",
                "images/nochordbox.svg",
                { label: "▶" },
                "images/save.svg",
                { label: "♪⌒♪" },
                { label: "Esc" },
                "images/transition-minimize.svg",
                { label: "G▾A" },
              ],
            }
          ),
          s(
            "song-two-finger",
            "#swipe-handler",
            tx(
              "Kétujjas koppintás és tartás",
              "Koppints egyszerre két ujjal a dalra. Minden koppintás a következő nagyítási módra vált. A sorrend kikapcsolt nagyítás, Teljes oldal, Szélesség, majd Kézi. A választott mód néhány másodpercig látható a képernyő alján. Ha rákoppintasz vagy rákattintasz, megnyílik a nagyítási panel. Ha a két ujjadat mozdulatlanul a dalon tartod, a panel a mód váltása nélkül nyílik meg.",
              "Two-finger tap and hold",
              "Tap with two fingers without moving. Modes cycle Off → Fit page → Fit width → Manual, and the new mode shows at the bottom of the screen for a few seconds. Tap or click it to open the zoom panel. Hold two fingers still on the song to open the panel without changing the mode."
            ),
            { helpIcons: ["images/zoom.svg", "images/fitpage.svg", "images/scrollpage.svg", { label: "M" }] }
          ),
          s(
            "song-zoom-modes",
            "#swipe-handler",
            tx(
              "Nagyítási módok",
              "A Teljes oldal a teljes dalt a rendelkezésre álló területre illeszti. A Szélesség a szélességet tölti ki, és hosszabb dalnál függőlegesen görgethető marad. A Kézi megadott betűméretet használ. Bekapcsolt instrukcióknál a Szélesség és a Kézi mód alapból minden ismétlődő szakaszt teljes egészében mutat; a Teljes oldal csak az első sorát, kivéve ha a teljes kifejtés ugyanakkora betűmérettel is kifér. Ha a beállításokban külön megjelenítési készlet tartozik minden nagyítási módhoz, a Teljes oldal és a Szélesség módban ezt a nagyítási panelen átállíthatod. A sortörés módját a nagyítási panelen választhatod; rövid dalnál az illesztés nagyobb betűméretet is választhat. Kétujjas koppintás vagy Ctrl+Shift+görgő váltja a módot.",
              "Zoom modes",
              "Fit page fits the entire song into the available area. Fit width fills the width and keeps longer songs vertically scrollable. Manual uses an explicit font size. With instructions on, Fit width and Manual show every repeated section in full by default; Fit page shows only its first line, unless the full expansion also fits at the same font size. With a separate view set for each zoom mode, you can change this for Fit page and Fit width in the zoom panel. Line wrapping is chosen in the zoom panel; fitting may choose a larger font for short songs. A two-finger tap or Ctrl+Shift+wheel cycles modes."
            ),
            { helpIcons: ["images/fitpage.svg", "images/scrollpage.svg", { label: "M" }, "images/wrap.svg", "images/wand.svg"] }
          ),
          s(
            "song-pinch",
            "#swipe-handler",
            tx(
              "Csippentéses nagyítás",
              "Kétujjas összecsippentéssel csökkenthető, széthúzással növelhető a betűméret; egérrel Ctrl+görgő használható. Bekapcsolt nagyításnál az automatikus illesztésből a képernyőn látható méretről Kézi módra vált, majd onnan méretez. Kikapcsolt nagyításnál nem állít betűméretet.",
              "Pinch zoom",
              "Pinch to reduce or spread to increase font size, or use Ctrl+mouse wheel. While zoom is on, an automatic fit switches to Manual at the current on-screen size, then adjusts from there. With zoom off, these gestures do not change the font size."
            )
          ),
          s(
            "song-navigation",
            ".cv-navigation-mode",
            tx(
              "Milyen sorrendben jönnek a dalok?",
              "Az ikon jelzi, melyik listában lapozol. Ez lehet a teljes daladatbázis, a keresés találatai, az aktuális műsortár vagy egy dicsőítésvezető mentett műsortára. Ha irányíthatod a vetítést, és az aktuális műsortárban van legalább egy dal, az ikonra koppintva ismét annak sorrendjében lapozhatsz.",
              "Which song comes next?",
              "The icon shows which order you’re following. It may be the whole song library, your search results, the current playlist or a worship leader’s saved playlist. If you can control the projection and the current playlist contains a song, tap the icon to return to that playlist’s order."
            ),
            {
              helpIcons: ["images/database.svg", "images/playlist.svg", "images/magnifier.svg", "images/calendar.svg"],
              unavailable: tl(
                "Az ikon rejtve van például akkor, amikor más vetítését követed: ilyenkor a dalt a vetítés irányítója választja.",
                "The icon is hidden, for example, while you follow another projection: then the person running it chooses the song."
              ),
            }
          ),
          s(
            "song-add",
            [".cv-navigation-add-current", ".cv-navigation-mode", "#editor"],
            tx(
              "Dal hozzáadása",
              "Ha a dalkönyvtárban vagy a keresési találatok között megnyitott dal még hiányzik a műsortárból, itt hozzáadhatod. Ezután a műsortár sorrendjében lapozhatsz.",
              "Add song",
              "If a database or search result is not yet in the playlist, add it and switch to playlist navigation here."
            ),
            { helpIcons: [{ label: "▶" }] }
          ),
          s(
            "song-highlight",
            "#editor",
            tx(
              "Kiemelés",
              "Ha te vezérled a kiemelést, megjelölhetsz egy részletet a dalszövegben. A kiemelés a saját képernyődön és azokon a csatlakozott készülékeken is látszik, amelyeken ezt engedélyezték.",
              "Highlight",
              "If you control highlighting, you can mark a passage in the lyrics. The highlight appears on your screen and on following devices where highlighting is enabled."
            ),
            { helpIcons: ["images/hand.svg"] }
          ),
        ],
      }
    ),
    s(
      "toolbar",
      "#mainToolbar",
      tx(
        "Fő vezérlősáv",
        "Ezeket a gombokat előadás közben is eléred. A nyilakkal például dalt válthatsz. Álló képernyőn felül, fekvő képernyőn oldalt is megjelenhet a gombsor.",
        "Main toolbar",
        "The toolbar collects quick performance controls. Depending on orientation it can appear at the top or along the side."
      ),
      {
        prepare: song,
        details: [
          s(
            "toolbar-previous",
            ["#btnPrev", "#mainToolbar"],
            tx(
              "Előző dal",
              "Az előző dalt nyitja meg abban a listában, amelyben éppen lapozol. Közös vetítés követésekor ezt a gombot csak akkor láthatod, ha te is válthatsz dalt.",
              "Previous song",
              "Move to the previous song in the current navigation order. It may be hidden while a remote leader controls the display."
            ),
            { helpIcons: ["images/left.svg"] }
          ),
          s(
            "toolbar-next",
            ["#btnNext", "#mainToolbar"],
            tx(
              "Következő dal",
              "A következő dalt nyitja meg abban a listában, amelyben éppen lapozol. Közös vetítés követésekor ezt a gombot csak akkor láthatod, ha te is válthatsz dalt.",
              "Next song",
              "Move to the next song in the current navigation order. It may be hidden while a remote leader controls the display."
            ),
            { helpIcons: ["images/right.svg"] }
          ),
          s(
            "toolbar-home",
            "#btnHome",
            tx(
              "Visszatérés a saját felületre",
              "A házikóval kiléphetsz abból a vetítésből, amelyhez csatlakoztál, és visszatérhetsz a saját képernyődre. Ha szerkeszteni szeretnél, a More menüben válaszd a Switch UI gombot a teljes nézet megnyitásához, ha elérhető.",
              "Return to your own app",
              "Use Home to leave the projection you joined and return to your own screen. To edit songs, open More and choose Switch UI to open full view when it is available."
            ),
            {
              helpIcons: ["images/home.svg"],
              unavailable: tl(
                "A házikó csak akkor jelenik meg, ha egy vetítéshez csatlakozva vagy megosztott linkről nyitottad meg ezt a nézetet, és van hova visszatérned.",
                "Home appears only when you opened this view by joining a projection or from a shared link and there is somewhere to return to."
              ),
            }
          ),
          s(
            "toolbar-instructions",
            ["#btnInstructions", "#mainToolbar"],
            tx(
              "Instrukciók",
              "Koppintással háromféle megjelenítés között válthatsz. Kikapcsolt állapotban a megjegyzések rejtve maradnak. A borostyánszínű jelzésnél a dalba írt megjegyzéseket látod, például a megismételt refrén első sorát. A kék jelzésnél az adott előadáshoz megadott instrukciókat látod. A gyorsbillentyű vagy a külső vezérlő gombja az instrukciókat kapcsolja be és ki.",
              "Instructions",
              "Tap or click briefly to step through: off, without comments → the song's comments as the editor shows them (amber glow; a comment naming a section shows that section's first line) → instructions (blue glow) → off. Hotkeys and hardware buttons switch instructions on and off."
            ),
            { helpIcons: ["images/wand.svg"] }
          ),
          s(
            "toolbar-instruction-editor",
            ["#btnInstructions", "#mainToolbar"],
            tx(
              "Instrukciószerkesztő",
              "Vezérlési jogosultság esetén a hosszú nyomás vagy jobb kattintás nyitja meg az instrukciószerkesztőt. Az Előnézet szélén lévő sávon húzással színezhetsz sorokat. A sáv alapból nem látszik; a teljes nézet Beállítások → Általános lapján a bal vagy a jobb oldalra teheted. Az új tartomány a hozzáérő tartományoktól eltérő színt kap. A két kis körrel a határokat állíthatod; ha két tartomány összeér, a köreik kicsit beljebb húzódnak. A nagyobb kör koppintásra a palettát nyitja meg, húzva pedig az egész tartományt viszi, a hossza nem változik. Ha a körök összeérnének, egy lekerekített téglalap jelenik meg. Vidd fölé az egeret, vagy koppints rá és engedd fel az ujjad. A három külön fogantyú a jelző mellett nyílik ki. A középső bogyó fölött ecset, a szélsők fölött kéz, az üres sávon pluszjel a kurzor. A meglévő tartomány bogyói között normál nyíl, húzás közben függőleges kétirányú nyíl látszik. Húzás közben a szöveg színe is követi a tartományt. A sor végi szivárványos körrel egyedi színt választhatsz, az elején a × törli a tartományt. A vetített dal mentett instrukciója a közös kijelzőre is átkerül. A dal és az instrukciók színeit a More menü szivárványos kapcsolójával kapcsolhatod be; teljes nézet nélkül ez az első gombsor végén áll. Az instrukciók színei a teljes és az első soros instrukciós megjelenítésben látszanak.",
              "Instructions editor",
              "With control permission, hold or right-click this button to open the instructions editor. Drag along the rail at the edge of Preview to colour lyrics. The rail is hidden by default; the full view's Settings → General page can show it on the left or right. A new range uses a different colour from the ranges it touches. Move the two small circles to resize a range; where two ranges touch, their circles move slightly inward. Tap the larger circle to open the palette, or drag it to move the whole range without changing its length. If the circles would touch, a rounded rectangle appears. Hover over it or tap and release it to show the three separate handles beside it. The pointer shows a brush over the middle dot, a hand over the end handles, and a plus sign on the empty rail. It shows a regular arrow between the dots of an existing range and a vertical double-headed arrow while dragging. While you drag, the text colours follow. Pick a custom colour with the rainbow circle at the end, or use × at the start to remove the range. Saved instructions for the projected song also update the shared display. Enable song and instruction colours with the rainbow switch in the More menu; without full view it sits at the end of the first button row. Instruction colours show when instructions are displayed in full or by first lines."
            ),
            {
              helpIcons: [
                "images/wand.svg",
                "images/reset.svg",
                "images/revert.svg",
                "images/ok.svg",
                { label: "▰" },
                { label: "•●•" },
                { label: "+" },
                "fa fa-paint-brush",
                { label: "☝" },
                { label: "↕" },
                { label: "×" },
                "images/colour-custom.svg",
              ],
            }
          ),
          s(
            "toolbar-capo",
            ["#capo", "#mainToolbar"],
            tx(
              "Capo",
              "Rövid koppintás vagy kattintás kapcsolja be és ki a capót. Hosszú nyomással, jobb kattintással, a külön lenyíló vezérlővel vagy – forgótárcsánál – vízszintes elhúzással közvetlen capoérték választható.",
              "Capo",
              "Tap or click briefly to toggle capo. Hold, right-click, use the separate dropdown control or, with the wheel picker, just drag horizontally to choose a capo value directly."
            ),
            { helpIcons: ["images/capo.svg"] }
          ),
          s(
            "toolbar-transpose",
            ["#transpose", "#mainToolbar"],
            tx(
              "Transzponálás",
              "Koppintás, kattintás vagy – forgótárcsánál – vízszintes elhúzás nyitja az értékválasztót, ahol félhangonként állítható a megnyitott dal hangneme. A vetített dal vezérlésekor a módosítás a közös kijelzőre is átkerül. Egy másik, adatbázisból vagy mentett listából helyben megnyitott dal transzponálása helyi marad.",
              "Transpose",
              "Tap, click or, with the wheel picker, drag horizontally to open the picker and transpose the viewed song by semitones. While controlling the projected song, changes also reach the shared display. Transposing a different song opened locally from the database or a saved list stays local."
            ),
            { helpIcons: ["images/transpose.svg"] }
          ),
          s(
            "toolbar-picker",
            "#transpose, #capo",
            tx(
              "Értékválasztó",
              "Az értékek húzással, a látható lehetőségekkel vagy billentyűzettel léptethetők; a transzponálás és a capo vezérlőjéről indított húzás közvetlenül is megnyitja a választót. Az Enter billentyű vagy egy konkrét értékre való kattintás az új értéket érvényesíti, az Esc vagy az értékválasztó mellé kattintás az eredeti értéket állítja vissza.\n\nHa a forgótárcsa helyett hagyományos legördülő listát szeretnél, a teljes nézet Beállítások → Kliensnézet lapján válaszd a Legördülő lista lehetőséget. A lista minden értéket megmutat a vezérlő alatt; koppints a kívántra. Ilyenkor a vezérlőről indított húzás nem nyitja meg a választót, és ugyanez a választó jelenik meg a műsortár soraiban is.",
              "Value picker",
              "Drag, use the visible choices or use the keyboard to step through values; dragging from the transpose or capo control also opens the picker directly. Pressing Enter or clicking a specific value applies that new value; pressing Escape or clicking outside the value picker closes it and restores the original value.\n\nIf you prefer a plain drop-down list to the wheel, choose Drop-down list under Settings → Client view in the full view. The list shows every value below the control; tap the one you want. Dragging from the control then does not open the picker, and the playlist rows use the same picker."
            ),
            {
              helpIcons: ["images/transpose.svg", "images/capo.svg"],
              prepare: openClientTutorialValuePicker,
              highlightTargets: ["#transpose", "#capo", "[data-tutorial-id='cv-value-picker']"],
            }
          ),
          s(
            "toolbar-highlight",
            ["#btnUnhighlight", "#mainToolbar"],
            tx(
              "Kiemelés törlése",
              "A gomb csak akkor látható, amikor az aktív kiemelés a jelenlegi jogosultsággal törölhető.",
              "Clear highlight",
              "This control appears only when the active highlight can be cleared with your current permission."
            ),
            { helpIcons: ["images/off.svg"] }
          ),
          s(
            "toolbar-fullscreen",
            ["#fsdiv", "#mainToolbar"],
            tx(
              "Teljes képernyő",
              "Váltás teljes képernyős és ablakos megjelenítés között. Ha androidos eszközöd kameraszigete zavar, a teljes nézetben a Beállítások → Általános lapon kapcsold be a Kamerasziget kikerülése beállítást.",
              "Full screen",
              "Switch between full-screen and windowed display. If the camera cutout of your Android device is in the way, turn on Keep clear of the camera cutout in full view under Settings → General."
            ),
            { helpIcons: ["images/fullscreen.svg", "images/restore.svg"] }
          ),
          s(
            "toolbar-refresh",
            "#mainToolbar",
            tx(
              "Frissítés",
              "Húzd lefelé a gombsort, majd engedd el. Ezzel újratöltöd a kliensnézetet és az itt megjelenő adatokat.",
              "Pull to refresh",
              "Pull the toolbar down and release it to reload client view and refresh its data."
            )
          ),
          s(
            "toolbar-network",
            ["#netstatus", "#mainToolbar"],
            tx(
              "Kapcsolat a közös vetítéssel",
              "Az ikonon láthatod, hogy a készülék éppen csatlakozik, már követi a vetítést, vagy te is irányíthatod. Ha megszakad a kapcsolat, itt próbálhatsz újra csatlakozni.",
              "Connection to the shared projection",
              "Check this icon to see whether you are connecting, following a projection or allowed to control it. If the connection fails, use it to try again."
            ),
            { helpIcons: ["images/startup.svg", "images/online.svg", "images/online-leader.svg", "images/offline.svg", "images/nearby.svg"] }
          ),
          s(
            "toolbar-input",
            "#mainToolbar",
            tx(
              "Billentyűzet és MIDI",
              "A lapozást és más műveleteket a billentyűzethez vagy egy erre alkalmas hangszer, illetve pedál gombjaihoz is hozzárendelheted. Az ilyen eszközök a gombnyomást MIDI-jelként küldik a programnak. A teljes nézet Beállítások → Hardveres vezérlés lapján válaszd ki, melyik nézethez szeretnél kiosztást készíteni. Készíts másolatot a gyári kiosztásról, és abban add meg a gombokat. Fekvő képernyőn a Home megjeleníti a kijelölt dalt, és a beállítások nyitva maradnak mellette. Ha azt szeretnéd, hogy ilyenkor is bezáródjanak, a Kliensnézet lapon kapcsold ki az „Az opciópanel maradjon nyitva fekvő elrendezésben” beállítást.",
              "Keyboard and MIDI",
              "Use a keyboard or a compatible instrument or pedal to turn pages and perform other actions. The music device sends its button presses as MIDI messages. Under Settings → Hardware control in full view, choose the view you want to configure. Make a copy of the default controls and assign your buttons there. In landscape, Home displays the selected song and keeps the options panel open. Turn off Keep options panel open in landscape under Client view settings to have the panel close as it does in portrait."
            )
          ),
        ],
      }
    ),
    s(
      "options",
      "[data-tutorial-id='client-options-grip']",
      tx(
        "Beállítások és listák",
        "A megjelenítési beállításokat, a keresőt és – megfelelő jogosultsággal – a műsortárat az eszköztáron, az Opciók ikonnal jelölt fogantyúval húzhatod le, mint egy rolót. Egy kis húzásra csak a megjelenítési beállítások két gombsora nyílik le. Egy koppintás álló nézetben szintén csak a gombsort nyitja le, fekvő nézetben a teljes panelt; ezt a teljes nézet Beállítások → Kliensnézet lapján módosíthatod: a koppintás mindig csak a gombsort vagy mindig a teljes panelt is kinyithatja. A fogantyú ekkor egyenesen lefelé, a gombsor alá kerül, és három vonal látszik rajta. Az alján lévő fogantyút tovább húzva vagy rákoppintva a teljes panel lenyílik a képernyő aljáig. A fogantyú ilyenkor átfordul a panel aljára, és egyetlen vonal látszik rajta. A roló visszahúzásához told felfelé a fogantyút, vagy koppints rá. Az Android-alkalmazásban a teljesen lenyitott panel alsó fogantyúját a vonalnál fogd meg, a rendszer gesztussávja fölött. Széles képernyőn a fogantyú a jobb oldali eszköztár tetején van, a teljes panel pedig a dal mellett, a jobb oldalon áll; lehúzva a fogantyú ennek a panelnek a közepére kerül. Amint annyira lehúztad, hogy elengedve a teljes panel nyílna ki, a nézet átvált erre az elrendezésre: a dal a bal oldalra, az eszköztár fölé kerül, a panel pedig a jobb oldalon áll. Ha e pont fölé tolod vissza, a nézet visszavált. A fogantyú elég magas ahhoz, hogy a képernyő széle alatt fogd meg, így nem indítod el a telefon saját lehúzó mozdulatát. A teljes nézet Beállítások → Kliensnézet lapján beállíthatod, hogy a lehúzott gombsor eltakarja-e a dal tetejét, vagy a dal alatta kezdődjön: vagy változatlanul lejjebb csúszik, és az alja kicsúszik a képből, ami azonnali, vagy újratördelve igazodik a kisebb területhez. Ugyanitt megadhatod, mennyire legyen áttetsző a gombsor és a panel többi részének háttere, és mennyire látsszon a lehúzott panel fogantyúja nyugalmi helyzetben, illetve egér alatt és húzás közben. Felhúzott rolónál a fogantyú mindig teljesen fedett. Ha a fekvő nézet álló elrendezésbe vált, a dal melletti panel alapértelmezetten bezárul, hogy a dal kitöltse a képernyőt. Ezt is ott kapcsolhatod ki.",
        "Options and lists",
        "Pull down the display settings, search and, with sufficient permission, the playlist like a blind by the grip on the toolbar marked with the Options icon. A short pull brings down only the two button rows of the display settings. A tap does the same in portrait, and opens the whole panel in landscape; under Settings → Client view in full view you can change that so a tap always opens only the button rows or always the whole panel. The grip then moves straight down below them and shows three lines. Pull the grip at their bottom further or tap it to open the whole panel down to the bottom of the screen. The grip then flips onto the panel's bottom edge and shows a single line. Push the grip up or tap it to roll the blind back. In the Android app, grab the fully open panel at the line on its grip, above the system gesture area. On a wide screen the grip sits at the top of the toolbar on the right, and the whole panel stands beside the song on the right; pulled down, the grip moves to the middle of that panel. Once you have pulled far enough that releasing would open the whole panel, the view switches to that layout: the song moves to the left with the toolbar above it, and the panel stands on the right. Push it back above that point and the view switches back. The grip is tall enough to take hold of below the screen edge without starting the phone's own pull-down gesture. Under Settings → Client view in full view you can choose whether the pulled-down button rows cover the top of the song or the song starts below them: either sliding down as it is, its bottom leaving the screen, which is instant, or laid out again to fit the smaller area. You can also set how see-through the background of the button rows and of the rest of the panel is, and how visible the grip of the pulled-down panel is while idle and under the mouse or while dragged. With the blind rolled up the grip is always solid. When the landscape view turns to portrait, the panel beside the song closes by default so the song fills the screen. You can turn that off there too."
      ),
      {
        // The grip's face in each stage: rolled up, button rows, whole panel.
        helpIcons: ["images/options.svg", { label: "☰" }, { label: "━" }],
        prepare: song,
      }
    ),
    s(
      "search",
      "#filterRow",
      tx(
        "Keresés és listaváltás",
        "Itt választhatod ki, mely dalok között keresel. Megnyithatod a dalkönyvtárat, az éppen használt műsortárat vagy egy dicsőítésvezető mentett műsortárait.",
        "Search and list mode",
        "Choose where to look for a song. Search the song library, your current playlist or a worship leader’s saved playlists."
      ),
      {
        prepare: options,
        details: [
          s(
            "search-language-filter",
            "#filterRow",
            tx(
              "Keresés és dalnyelv",
              "Ha nem találod a dalt, amit keresel, nézd meg a teljes nézetben a Beállítások → Keresés oldalon, milyen nyelvű dalokat engedélyeztél. A keresőmező kiürítése ezt a beállítást megtartja. Közös vetítés követésekor azok között a dalok között kereshetsz, amelyeket a vetítést megosztó személy elérhetővé tett.",
              "Search and song language",
              "If a song is missing, check the song languages selected in Settings → Searching in full view. Clearing the search box keeps that setting. When following a projection, you can search the songs made available by the person sharing it."
            )
          ),
          s(
            "search-mode",
            "#listModeToggle",
            tx(
              "Váltás a listák között",
              "Ha szerkesztheted az aktuális műsortárat, ezzel a gombbal válthatsz a dalkönyvtár, a műsortár és a dicsőítésvezetők mentett műsortárai között. Az ikon mutatja, melyikben vagy.",
              "Switch lists",
              "If you can edit the working playlist, the button cycles through the song database, the current playlist and leader lists. The icon shows the current mode."
            ),
            { helpIcons: ["images/database.svg", "images/playlist.svg", "images/calendar.svg"] }
          ),
          s(
            "search-filter",
            "#options[data-list-mode='database'] #filter",
            tx(
              "Kereső és szűrő",
              "Írd be a keresett szót. A dalkönyvtárban az összes elérhető dal között kereshetsz, a műsortárban először csak az abban szereplő dalok között. Az Esc billentyűvel vagy a törlés gombbal kiürítheted a mezőt.",
              "Search and filter",
              "In database mode it searches songs; in playlist mode it first filters locally. Escape or Clear empties the field."
            ),
            { helpIcons: ["images/cancel.svg"], prepare: databaseList }
          ),
          s(
            "search-database",
            "#options[data-list-mode='playlist'] #playlist-search",
            tx(
              "Adatbázis-keresés",
              "Műsortári szűrés közben ugyanarra a kifejezésre a teljes daladatbázisban is lehet keresni.",
              "Database search",
              "While filtering the playlist, search the complete song database for the same phrase."
            ),
            { helpIcons: ["images/magnifier.svg"], prepare: playlistList }
          ),
          s(
            "search-leaders",
            "#options[data-list-mode='leaderlists'] .cv-leaderlists-controls",
            tx(
              "A dicsőítésvezetők műsortárai",
              "Válassz dicsőítésvezetőt, majd dátumot vagy egy névvel elmentett személyes listát. A Search lists mezővel a vezető összes műsortárában kereshetsz dalcímre. A találat mellett látod, melyik műsortárban szerepel a dal. Koppints a találatra a műsortár kiválasztásához. A := gomb megerősítés után a teljes kiválasztott műsortárra cseréli az aktuálisat. A mentett példány megmarad.\n\nA saját vezetőid után a My group alatt a csoportod és az alcsoportjai vezetőit találod. Rendszergazdaként az általad kezelt csoportok vezetőit is látod. Az ő listáikat megnyithatod olvasásra. A Public alatt más vezetők nyilvános műsortárai szerepelnek. Zárt csoportban ezeket is csak a tagok láthatják. A fa gombbal csoportonként rendezheted a névsort. A program megjegyzi ezt a beállítást. A lenyíló listában a nyilakkal nyithatod és csukhatod össze a csoportokat. A keresőbe vezető- vagy csoportnevet írhatsz. A találatok ágai keresés közben automatikusan megnyílnak.\n\nA dátumok és személyes listák lenyíló listájában az adott sor megosztás ikonjával kérhetsz hivatkozást ahhoz a műsortárhoz. Saját, nem nyilvános műsortár megosztásakor a program megerősítést kér a nyilvánossá tételhez. Ha a műsortárban olyan dalváltozat van, amelyet nem mindenki láthat, a program ezt is jelzi, és megnevezi a dalokat. A nem nyilvános listát csak azok látják, akiknél a vezető a My group alatt szerepel, vagy akik hozzáférést kaptak a vezetőhöz. Saját műsortárad sorában a földgömbbel állíthatod a láthatóságot, a kukával törölheted a listát, a ceruzával pedig átnevezheted a személyes listát. Ha egy vezető listáit csak olvashatod, ezek a gombok nem jelennek meg. A személyes listák (🔒) nem tehetők nyilvánossá és nem oszthatók meg, másoknak a My group alatt sem látszanak, ezért mellettük nincs földgömb, a megosztás gomb pedig nem használható.\n\nNyilvános műsortárat hivatkozással is megnyithatsz. Ha a saját műsortárad üres és nem követsz vetítést, a megosztott dalok rögtön az aktuális műsortáradba kerülnek. Egyébként itt nézheted át őket.",
              "Leader lists",
              "Choose a worship leader, then a playlist saved for a date or a personal list saved by name. To find a song across that leader’s playlists, type its title in Search lists. Each result names the playlist it came from. Tap a result to select that playlist. The := button asks for confirmation before replacing your current playlist with the entire selected list. The saved copy stays as it was.\n\nYour own leaders come first. My group includes leaders in your group and its subgroups, or the groups you manage as an administrator. You can read all their playlists. Under Public you can see other leaders’ public playlists. If a leader belongs to a private group, only its members can see those lists. Use the tree button to arrange leaders by group. My group shows this breakdown when its leaders belong to more than one group. The app remembers your choice. Use the arrows in the dropdown to expand and collapse groups. Search by leader or group name to open the matching branches automatically.\n\nUse the share icon beside a date or personal list in the dropdown to get the link for that playlist. Sharing your own playlist that is not public asks you to make it public first. If it has a song version that not everyone may see, the app tells you and names those songs. A list that is not public is visible only to people who see the leader under My group, or who were given access to the leader. In a row for your own list, use the globe to change visibility, the trash icon to delete the list or the pencil to rename a personal list. If you can only read a leader’s lists, these buttons do not appear. Personal lists (🔒) cannot be made public or shared, and other people do not see them under My group, so they have no globe and their share button is disabled.\n\nYou can also open a public playlist from its link. If your current playlist is empty and you are not following a session, the shared songs become your current playlist and their original leader and list stay selected here. Otherwise, you can browse them here."
            ),
            {
              helpIcons: [
                "images/group-tree.svg",
                { label: "▸" },
                { label: "▾" },
                "images/share.svg",
                "images/public-list.svg",
                "images/trashcan.svg",
                { label: "✎" },
                { label: "🔒" },
                { label: ":=" },
              ],
              prepare: leaderLists,
            }
          ),
        ],
      }
    ),
    s(
      "song-list",
      "#options[data-list-mode='database'] #list",
      tx(
        "Dallista",
        "Koppints egy dalra a megnyitásához. Ha szerkesztheted a műsortárat, a + gombbal felveheted a dalt, a ▶ gombbal pedig rögtön a műsortár részeként jelenítheted meg.",
        "Song list",
        "Tap a song to open it. If you can edit the playlist, use + to add the song or ▶ to show it immediately as part of the playlist."
      ),
      {
        prepare: databaseList,
        details: [
          s(
            "list-row",
            "#options[data-list-mode='database'] #list",
            tx(
              "Találati sor",
              "A kiválasztott dal megjelenik, és a lapozás a találati sorrendben folytatódik. A kijelölt sor kiemelve marad.",
              "Result row",
              "The selected song is displayed and paging continues in result order. The selected row remains highlighted."
            )
          ),
          s(
            "list-add",
            ["#options[data-list-mode='database'] .cv-add-btn", "#options[data-list-mode='database'] #list"],
            tx(
              "Hozzáadás",
              "A plusz hozzáadja a dalt a műsortárhoz; a pipa jelzi, hogy már szerepel benne, és ugyanazzal a vezérlővel eltávolítható.",
              "Add",
              "Plus adds the song to the playlist; a check marks existing entries and the same control removes it."
            ),
            { helpIcons: [{ label: "+" }, { label: "✓" }] }
          ),
          s(
            "list-play",
            ["#options[data-list-mode='database'] #list .cv-play-btn", "#options[data-list-mode='database'] #list"],
            tx(
              "Dal azonnali megjelenítése",
              "A dal melletti ▶ gomb megjeleníti a dalt, és ha még hiányzik, hozzáadja az aktuális műsortárhoz. Innen a műsortár sorrendjében lapozhatsz tovább. Ha meg szeretnéd hallgatni a kottát, magára a kottára kattints vagy koppints duplán.",
              "Show song now",
              "The ▶ button beside a song adds it to the current playlist if needed, displays it and switches paging to playlist order. Double-click or double-tap the displayed notation to start its MIDI playback."
            ),
            { helpIcons: [{ label: "▶" }] }
          ),
          s(
            "list-found",
            ["#options[data-list-mode='database'] .cv-found-marker", "#options[data-list-mode='database'] #list"],
            tx(
              "Találat helye",
              "A jelölő mutatja, hogy a keresett rész címben, dalszövegben, fejlécben vagy más mezőben található.",
              "Match location",
              "The marker shows whether the match came from title, lyrics, header or another field."
            ),
            {
              helpIcons: [
                "images/found_title.svg",
                "images/found_lyrics.svg",
                "images/found_meta.svg",
                "images/found_head.svg",
                "images/found_title_words.svg",
                "images/found_lyrics_words.svg",
                "images/found_meta_words.svg",
                "images/found_head_words.svg",
              ],
            }
          ),
          s(
            "list-size",
            "#options[data-list-mode='database'] #list",
            tx(
              "Lista nagyítása",
              "A lista sormérete külön állítható Ctrl+egérgörgő használatával vagy csippentéssel, és a választás ezen az eszközön megmarad.",
              "List size",
              "List row size can be adjusted separately by CTRL+mouse wheel or pinch zoom, and the setting persists on this device."
            )
          ),
        ],
      }
    ),
    s(
      "playlist",
      "#options[data-list-mode='playlist'] #list",
      tx(
        "Aktuális műsortár",
        "Az előadás dalai itt választhatók ki és rendezhetők; dalonként külön transzponálás vagy capo is beállítható.",
        "Current playlist",
        "Select and arrange performance songs here, with per-song transpose and capo settings."
      ),
      {
        prepare: playlistList,
        details: [
          s(
            "playlist-open",
            "#options[data-list-mode='playlist'] #list",
            tx(
              "Dal megnyitása",
              "A műsortári sor megjeleníti a dalt, és a további lapozás a műsortár sorrendjét követi.",
              "Open song",
              "A playlist row displays the song and subsequent paging follows playlist order."
            )
          ),
          s(
            "playlist-reorder",
            "#options[data-list-mode='playlist'] #list",
            tx(
              "Átrendezés",
              "A dalokat húzással rendezheted át az aktuális műsortárban, ha szerkesztheted. Ha más vetítését követed, vagy egy mentett műsortárat böngészel, a sorrendet csak megnézheted.",
              "Reorder",
              "Drag songs to change their order in a playlist you can edit. While following a projection or browsing a saved playlist, you can view the order."
            )
          ),
          s(
            "playlist-transpose",
            "#options[data-list-mode='playlist'] #list",
            tx(
              "Transzponálás és capo",
              "A sor saját vezérlői csak ezt a műsortételt módosítják, az adatbázis dalát nem.",
              "Transpose and capo",
              "Row controls affect only this playlist entry, not the database song."
            ),
            { helpIcons: ["images/transpose.svg", "images/capo.svg"] }
          ),
          s(
            "playlist-remove",
            "#options[data-list-mode='playlist'] #list",
            tx(
              "Eltávolítás",
              "Húzd a sort az eltávolításra kijelölt helyre. Ezzel a dalt kiveszed az aktuális műsortárból. A dalkönyvtárban továbbra is megtalálod.",
              "Remove",
              "Drag the row to the removal target to remove it only from the current working list; the database song remains."
            ),
            { helpIcons: ["images/trashcan.svg"] }
          ),
          s(
            "playlist-song-version",
            [
              "[data-tutorial-id='cv-playlist-revision-mark']",
              "[data-tutorial-id='cv-playlist-list-version-toggle']",
              "#options[data-list-mode='playlist'] #list",
            ],
            tx(
              "A dal másik változata",
              "Ha egy cím mellett jel áll, a dal szövege eltér attól a változattól, amellyel a műsortárba került: azóta frissült, vagy te a dal egy másik változatát látod. A kis- és nagybetűk meg az írásjelek eltérése nem számít, az akkordoké igen. A jel azt mutatja, milyen változattal készült a lista: {icon:images/song-other-version.svg} egy közzétett vagy a saját változatoddal, {icon:images/song-private-version.svg} a vezető saját, közzé nem tett változatával (ezt csak a vezető profiljának olvasói és a fölötte álló csoportok adminjai nézhetik meg), {icon:images/song-hidden-version.svg} egy olyan saját változatával, amelyet te nem nézhetsz meg (a jelenlegit látod, nincs vele teendőd), {icon:images/song-unavailable-version.svg} egy nem elérhető változattal (törölték, egy másik ág privát csoportjáé, vagy még nincs meg ezen az eszközön). A {icon:images/song-version-warn.svg} jelvény azt jelzi, hogy a tétel instrukciói közül néhány nem talál szakaszt abban a változatban, amelyet látsz; a jel súgója felsorolja ezeket. A jelet az aktuális, a követett és a vezetők mentett műsortáraiban is látod. A {icon:images/song-hidden-version.svg} és {icon:images/song-unavailable-version.svg} jelekkel nincs teendőd: csak akkor jelennek meg, ha a teljes nézet Beállítások → Műsortár oldalán bekapcsolod őket. Összehasonlítani és a jelenlegi változatot elfogadni a teljes nézetben tudod.\n\nHa a dal listabeli változata megvan, a jel gomb: koppints rá, és a dalnak azt a változatát látod és vetíted, amellyel a listába került; a jel ilyenkor zöld keretet kap ({icon:images/song-other-version-shown.svg} {icon:images/song-private-version-shown.svg}), újabb koppintásra visszatérsz a jelenlegi változathoz. Egy dalt, amelynek más változatát nem látod, a sor magától a lista változatával mutat. A változatokat az eszköz a vezetők listáinak megnyitásakor tölti le. A beágyazott nézetben a választás a teljes nézet műsortárával közös. Ha vezetőként irányítasz egy helyi hálózati vetítést, a vetítő eszköz műsortárában is választhatsz: a változatokat tőle kapod, és ő a választott változatot vetíti. Vezetői jog nélkül a követett műsortárban a vetítő eszköz dönt.",
              "Another version of the song",
              "A mark beside a title means the song’s text differs from the version it was added to the playlist with: it has changed since, or you see another version of the song. Differences in letter case and punctuation do not count, those of the chords do. The mark shows what the list was made with: {icon:images/song-other-version.svg} a published version or your own one, {icon:images/song-private-version.svg} the leader’s own unpublished version (only the readers of the leader’s profile and the admins of the groups above can see it), {icon:images/song-hidden-version.svg} such a version of the leader that you may not see (you see the current one, there is nothing to do), {icon:images/song-unavailable-version.svg} a version that is not available (deleted, of another branch’s private group, or not on this device yet). The {icon:images/song-version-warn.svg} badge means some of the entry’s instructions name no section of the version you see; the mark’s tooltip lists them. The mark appears in the current playlist, in a followed one and in leaders’ saved playlists. There is nothing to do with the {icon:images/song-hidden-version.svg} and {icon:images/song-unavailable-version.svg} marks: they show only when you turn them on in the full view’s Settings → Playlist. Compare the versions and accept the current one in full view.\n\nWhen this device has the song’s version in the list, the mark is a button: tap it to see and project the version of the song it was added to the list with; the mark gets a green frame ({icon:images/song-other-version-shown.svg} {icon:images/song-private-version-shown.svg}), and another tap returns to the current version. A song whose other version you cannot see shows the list’s version by itself. The versions are downloaded when leaders’ lists are opened. In the embedded view the choice is shared with the full view’s playlist. When you lead a projection on the local network, you can choose in the projecting device’s playlist too: you get the versions from it, and it projects the one you chose. Without leader rights the projecting device decides in a followed playlist."
            ),
            {
              helpIcons: [
                "images/song-other-version.svg",
                "images/song-private-version.svg",
                "images/song-hidden-version.svg",
                "images/song-unavailable-version.svg",
                "images/song-version-warn.svg",
                "images/song-other-version-shown.svg",
                "images/song-private-version-shown.svg",
              ],
            }
          ),
          s(
            "playlist-size",
            "#options[data-list-mode='playlist'] #list",
            tx(
              "Lista sormérete",
              "A műsortár sorainak mérete csippentéssel vagy Ctrl+görgő használatával állítható és ezen az eszközön megmarad.",
              "Playlist row size",
              "Playlist row size can be adjusted by pinching or Ctrl+mouse wheel combination and persists on this device."
            )
          ),
        ],
      }
    ),
    s(
      "display-options",
      ".cv-options-bar",
      tx(
        "Megjelenítési beállítások",
        "Az akkordok, kiemelés, nagyítás és téma ezen az eszközön használt megjelenését szabályozzák.",
        "Display options",
        "Control how chords, highlights, zoom and theme appear on this device."
      ),
      {
        prepare: displayOptions,
        details: [
          s(
            "display-chord-box",
            "[data-tutorial-id='client-chord-box']",
            tx(
              "Akkordmegjelenítés",
              "Sorba írt akkordok, gitár- vagy zongorafogások, illetve akkordok nélküli nézet választható; a közvetlen választómenü ugyanezeket az opciókat mutatja.",
              "Chord display",
              "Choose inline chords, guitar or piano diagrams, or a lyrics-only view; the direct picker offers the same options."
            ),
            { helpIcons: ["images/am.svg", "images/guitarchord.svg", "images/pianochord.svg", "images/nochordbox.svg"] }
          ),
          s(
            "display-minor",
            "[data-tutorial-id='client-chord-mode']",
            tx(
              "Akkordjelölés",
              "Az „Am”, „am” és „a” jelölés hangneveket használ. A „VI” az aktuális hangnem skálájához, a „♭VI” az azonos alaphangú dúr skálához viszonyít. A-mollban például a C akkord így III, illetve ♭III. A kották akkordjelei is így jelennek meg, a kotta saját hangneméhez viszonyítva. Római jelölésnél a hangnem görgetéskor is látható egy kis körben a bal felső sarokban. A csillag becsült hangnemet jelöl.",
              "Chord notation",
              "Am, am and a use note names. VI uses the scale of the current key, and ♭VI uses the major scale on the same tonic. For example, a C chord in A minor appears as III or ♭III, respectively. Chord symbols in scores use the same notation, relative to the score's own key. In either Roman mode, the key stays visible in a small circle in the top left while scrolling. An asterisk marks an estimated key."
            ),
            { helpIcons: [{ label: "Am" }, { label: "am" }, { label: "a" }, { label: "VI" }, { label: "♭VI" }, { label: "VI*" }, { label: "♭VI*" }] }
          ),
          s(
            "display-repeat-chords",
            "[data-tutorial-id='client-section-chord-repeat']",
            tx(
              "Ismételt szakaszakkordok",
              "Ha például a második versszak akkordjai megegyeznek az első versszakéival, ezzel a beállítással elrejtheted az ismétlődő akkordokat.",
              "Repeated section chords",
              "Hide repeated chords when the progression matches the previous section of the same type, for example when verse two uses the same chords as verse one."
            ),
            { helpIcons: [{ label: "V1 Am / V2 A̶m̶" }] }
          ),
          s(
            "display-subscript",
            "[data-tutorial-id='client-subscript']",
            tx(
              "Alsó index",
              "Az akkordmódosítókat kisebb, indexelt formában jeleníti meg.",
              "Subscript modifiers",
              "Show chord modifiers in a smaller indexed style."
            ),
            { helpIcons: [{ label: "Aᵐ⁷" }] }
          ),
          s(
            "display-auto-tone",
            "[data-tutorial-id='client-auto-tone']",
            tx(
              "Automatikus hangnem",
              "Az Ab kapcsoló az akkordok hangneveit a hangnemhez igazítja, például ugyanazt a hangot G♯ vagy A♭ néven írja ki. Ha a dal hangneme nincs megadva, a megjelenítéshez a program az akkordmenetből következtethet rá. Más hangmagasság választásához használd a Transzponálás vezérlőt.",
              "Automatic key",
              "The Ab switch spells chord notes for the key, for example G♯ or A♭ for the same pitch. If the song has no declared key, the app can infer one for display from the chord progression. Use Transpose to change pitch."
            ),
            { helpIcons: [{ label: "Ab" }] }
          ),
          s(
            "display-highlight",
            ["[data-tutorial-id='client-highlight']", ".cv-options-bar"],
            tx(
              "Kiemelés",
              "Rövid kattintás vagy koppintás kapcsolja a kiemelést. Hosszú nyomás vagy jobb kattintás nyitja az átlátszóság beállítását. A kéz ikon a kiemelés vezérlését jelzi; a lehetőségek a közös vetítés jogosultságaitól függnek.",
              "Highlight",
              "A short click or tap toggles highlighting. Hold or right-click to open its opacity setting. A hand icon indicates highlight control; available actions depend on session permissions."
            ),
            { helpIcons: ["images/lamp.svg", "images/hand.svg"] }
          ),
          s(
            "display-b-flat",
            "[data-tutorial-id='client-b-flat']",
            tx(
              "Hangnévrendszer",
              "Az akkordok megjelenítését az angolszász ABCDEFG és a magyar/német AHCDEFG hangnévrendszer között váltja.",
              "Note-name system",
              "Switch chord display between the English ABCDEFG and Hungarian/German AHCDEFG note-name systems."
            ),
            { helpIcons: [{ label: "Bb" }] }
          ),
          s(
            "display-simplified",
            "[data-tutorial-id='client-simplified']",
            tx(
              "Akkordegyszerűsítés",
              "Elrejti a bonyolult akkordmódosítók egy részét az áttekinthetőbb megjelenéshez.",
              "Chord simplification",
              "Hide some complex chord modifiers for a clearer display."
            ),
            { helpIcons: [{ label: "Aᵐ⁷̶♯̶⁵̶" }] }
          ),
          s(
            "display-zoom",
            "[data-tutorial-id='client-zoom']",
            tx(
              "Nagyítás",
              "Rövid kattintás vagy koppintás be- vagy kikapcsolja a nagyítást. Hosszú nyomás vagy jobb kattintás nyitja meg a nagyítási panelt, ahol a nagyított és a nagyítás nélküli nézetet is beállíthatod. Zárt opciópanelnél a nagyítási panel a dal tetején nyílik meg. A háttere áttetsző, így a dal nagy része látszik mögötte. Bárhol megfogva máshová húzhatod. A megnyitáshoz tartsd mozdulatlanul két ujjadat a dalon, vagy koppints a nagyítási mód feliratára, amikor megjelenik. Billentyűhöz vagy MIDI-gombhoz is hozzárendelheted a teljes nézet Beállítások → Hardveres vezérlés lapján, a Nagyítási beállítások panel paranccsal. Ez alapból nincs hozzárendelve.",
              "Zoom",
              "A short click or tap toggles zoom. Hold or right-click to open the zoom panel, where you can set up both the zoomed view and the view without zoom. With the options panel closed, the zoom panel opens at the top of the song. Its background is translucent, so most of the song stays visible behind it. Drag it by any part to move it. To open it, hold two fingers still on the song, or tap the zoom mode label when it appears. You can also assign it to a key or MIDI button under Settings → Hardware control in full view, with the Zoom settings panel command. It has no default assignment."
            ),
            {
              helpIcons: ["images/zoom.svg"],
              details: [
                s(
                  "display-zoom-panel",
                  [".cv-zoom-panel", "[data-tutorial-id='client-zoom']", ".cv-options-bar"],
                  tx(
                    "Nagyítási panel",
                    "Felül a nagyítás három módja látható: Teljes oldal, Szélesség és Kézi méret. Bármelyiket választod, a nagyítás bekapcsol abban a módban. Kikapcsolt nagyításnál a legutóbb használt mód halványan kiemelve marad. Kézi méretnél a panelen csúszka jelenik meg a betűmérethez. A változást rögtön látod a saját képernyődön.",
                    "Zoom panel",
                    "The top row holds the three zoom modes: Fit page, Fit width and Manual size. Picking one turns zoom on in that mode. While zoom is off, the last used mode stays dimly highlighted. With Manual size, a font-size slider appears in the panel. Changes apply immediately on this device."
                  ),
                  { helpIcons: ["images/fitpage.svg", "images/scrollpage.svg", { label: "M" }], prepare: openClientZoomPanel }
                ),
                s(
                  "display-zoom-tabs",
                  "[data-tutorial-id='client-zoom-tabs']",
                  tx(
                    "Zoom ki és Zoom be",
                    "A két fül két külön beállításkészletet tartalmaz: az egyik a nagyítás nélküli, a másik a nagyított nézetre vonatkozik. A panel mindig az aktuális állapot fülén nyílik meg, és a fülek váltása a nagyítást is ki- vagy bekapcsolja, így mindig azt állítod, amit látsz. A Zoom be fül az utoljára használt nagyítási módot kapcsolja vissza.\n\nA teljes nézet Beállítások → Kliensnézet lapján két kapcsolóval tovább bonthatod a készleteket: a nagyítás minden módja (oldalhoz igazítás, szélességhez igazítás, kézi betűméret) saját készletet kaphat, és az álló és a fekvő képernyő is külön készletet kaphat, így legfeljebb nyolc készlet lehet. Egy harmadik kapcsolóval a kézi betűméret is külön állítható álló és fekvő képernyőre. A készülék elforgatásakor a másik készlet lép életbe; a képernyő-billentyűzet megjelenése nem számít elforgatásnak. Ilyenkor a fülek alatt egy sor mutatja, melyik készletet állítod. Egy még nem módosított készlet az addig érvényeset mutatja.",
                    "Zoom off and Zoom on",
                    "The two tabs hold two separate sets of settings: one for the view without zoom and one for the zoomed view. The panel opens on the tab of the current state, and switching tabs also turns zoom off or on, so you always adjust what you see. The Zoom on tab restores the last used zoom mode.\n\nOn the Settings → Client view page of the full view, two switches split the sets further: each zoom mode (fit page, fit width, manual font size) can get its own set, and so can portrait and landscape screens, up to eight sets. A third switch keeps the manual font size separately for portrait and landscape too. Rotating the device switches to the other set; the on-screen keyboard appearing does not count as rotating. A line under the tabs then names the set you are adjusting. A set you have not changed yet shows the one in effect so far."
                  ),
                  { helpIcons: ["images/zoom-out.svg", "images/zoom-in.svg"], prepare: openClientZoomPanel }
                ),
                s(
                  "display-visible",
                  "[data-tutorial-id='client-zoom-visible']",
                  tx(
                    "Cím és adatok",
                    "A Cím gomb a dal címét jeleníti meg vagy rejti el. A Hangnem, ütem, tempó, capo gomb a dal hangnemét, ütemét, tempóját és capóját egy blokkban, egymás mellett mutatja a cím alatti adatok jobb felső sarkában; kikapcsolva ezek nem látszanak. Az Egyéb meta gomb a dalhoz tartozó többi adatot, például a szerzőt jeleníti meg vagy rejti el. Bekapcsolt állapotában a gomb jobb alsó sarkában lévő kis fogaskerék kinyitja az adatok elrendezésének beállításait; kinyitva a fogaskerék vízszintes vonallá fordul, erre koppintva a beállítások újra összecsukódnak. Az Egyéb meta kikapcsolása a beállításokat is összecsukja. A bekapcsolt gombot kék keret és kitöltés jelzi.",
                    "Title and details",
                    "The Title button shows or hides the song title. The Key, time, tempo, capo button shows the song's key, time signature, tempo and capo side by side in one block, in the top right corner of the details under the title; when it is off, they are not shown. Other meta shows or hides the song's other details, such as its author. While it is on, the small gear in its bottom right corner unfolds the details layout options; once they are open, the gear turns into a horizontal line, which folds them away again. Turning Other meta off folds them too. A blue frame and fill mark a button that is on."
                  ),
                  {
                    helpIcons: [{ label: "T" }, "images/meta-music.svg", "images/meta-info.svg", "images/meta-layout-toggle.svg", { label: "—" }],
                    prepare: openClientZoomPanel,
                  }
                ),
                s(
                  "display-meta-layout",
                  "[data-tutorial-id='client-zoom-meta-layout']",
                  tx(
                    "Adatok elrendezése",
                    "Itt választhatod ki, hogyan kerüljenek a cím alá a dal adatai; ezt a részt az Egyéb meta gomb sarkában lévő fogaskerék nyitja ki és csukja össze. Egymás alatt: minden adat külön sorban. Két oldal: két egyforma hosszú oszlop, egy balra és egy jobbra igazítva; a leírók (alcím, szerzők, copyright) inkább balra, a játékhoz szükségesek (hangnem, tempó, capo) inkább jobbra kerülnek. Táblázat: annyi oszlopban, amennyi kifér, hogy a legkevesebb sort foglalják. Folyó sor: egymás után, ponttal elválasztva, és ha a sor betelt, a következőben folytatódnak. Sorkizárt: mint a folyó sor, de minden sor a teljes szélességre széthúzva. Egysoros: mindig csak egy sort foglal; ami nem fér ki, az kimarad, előbb a kevésbé fontos adatok (copyright, album, év), utoljára a szerzők. Egy sorba mindig csak annyi adat kerül, amennyi kifér, így nem futnak egymásra; a hangnem-blokk mindig a jobb felső sarokban van. A Hangnem a cím mellett kapcsolóval a blokk a cím sorába kerül, ha ott elfér. Az Értékek címke nélkül kapcsoló a „Zeneszerző:” és hasonló címkéket elhagyja, így több adat fér egy sorba; a copyright elé ilyenkor © kerül.",
                    "Details layout",
                    "Choose how the song's details are arranged under the title; the gear in the corner of the Other meta button unfolds and folds this part. One per row: each detail on its own row. Two sides: two columns of equal length, one aligned left and one right; the descriptions (subtitle, authors, copyright) go to the left where they can, what you need to play it (key, tempo, capo) to the right. Table: in as many columns as fit, taking the fewest rows. Flowing: one after the other, separated by dots, continuing on the next row when a row is full. Justified: like flowing, with every row spread over the full width. Single row: always takes just one row; what does not fit is left out, the less important details (copyright, album, year) first and the authors last. A row only takes as many details as fit, so they never run into each other; the key block always stays in the top right corner. Key beside the title moves the block into the title's row when it fits there. Values without labels drops labels such as “Composer:”, so more details fit on a row; a copyright then gets a ©."
                  ),
                  {
                    helpIcons: [
                      "images/meta-layout-stacked.svg",
                      "images/meta-layout-sides.svg",
                      "images/meta-layout-grid.svg",
                      "images/meta-layout-flow.svg",
                      "images/meta-layout-justify.svg",
                      "images/meta-layout-single.svg",
                      "images/meta-beside-title.svg",
                      "images/meta-no-labels.svg",
                      "images/meta-layout-toggle.svg",
                    ],
                    prepare: openClientMetaLayoutPanel,
                  }
                ),
                s(
                  "display-wrap",
                  "[data-tutorial-id='client-zoom-wrap']",
                  tx(
                    "Sortörés",
                    "Nincs törés: a dal sorai változatlanok maradnak. Hosszú sorok törése: Teljes oldal és Szélesség módban csak akkor tördel, ha így nagyobb betűméret fér ki; a rövid dal a magasságot is kitöltheti, a hosszabb tördelés nélkül marad, Szélesség módban görgethetően. A Kézi méret a választott betűmérettel a képernyő szélességére tördel. Nagyítás nélkül a dal a teljes oldalhoz igazodik, ezért ott a Teljes oldal szerint tördel. Szakasz összevonása: a szakaszokon belül összevonja a sorokat, és a szöveget a képernyő szélességéhez igazodva újratördeli; ha lehet, továbbra is az eredeti sorvégeknél tör. Az akkordos, üres és megjegyzéssorok, valamint a kották változatlanok maradnak, kiemelésnél és koppintásnál pedig egy összevont bekezdés egy egységként viselkedik. Az ismétlést jelző, „...”-ra végződő sor sosem törik: ha nem fér ki, szóhatáron rövidül.",
                    "Line wrapping",
                    "No wrapping: the song's lines stay as they are. Wrap long lines: Fit page and Fit width wrap only where that allows a larger font: a short song can also fill the height, while a longer one stays unwrapped and, in Fit width, scrollable. Manual size wraps to the screen width at the selected font size. Without zoom the song fits the page, so it wraps as in Fit page. Join sections: joins the song's lines within each section and re-wraps the text to the screen width, still breaking at the original line ends where it can. Chord-only, empty and comment lines and scores stay as they are, and a joined paragraph acts as one unit when it is highlighted or tapped. A row ending in “...” that marks a repeat never wraps: if it does not fit, it is shortened at a word."
                  ),
                  { helpIcons: ["images/wrap-none.svg", "images/wrap.svg", "images/wrap-reflow.svg"], prepare: openClientZoomPanel }
                ),
                s(
                  "display-section-labels",
                  "[data-tutorial-id='client-zoom-sections']",
                  tx(
                    "Szakaszcímkék",
                    "Választhatsz a teljes szakaszcímke, a rövidítés és a címke nélküli megjelenítés közül. A Címke a szakaszok felett kapcsolóval a címkék a dalszöveg melletti oszlop helyett a szakasz első sora fölé kerülnek, így a dalszöveg a teljes szélességet kitölti. Ilyenkor a címke lekerekített háttéren jelenik meg; ennek kinézetét és a címke előtti és utáni térközt a teljes nézet Beállítások → Stílusok lapján, a Szakaszcímke háttere és térköze részben szabhatod testre. Ez a megjelenítést módosítja ezen az eszközön, a dalban tárolt szakaszneveket nem.",
                    "Section labels",
                    "Choose between full section labels, abbreviations and no labels. The Label above sections switch moves the labels from the column next to the lyrics to above each section's first line, so the lyrics fill the full width. There each label sits on a rounded background, which you can customize, together with the space before and after the label, in full view under Settings → Styles, Section label background and spacing. This changes this device's display without editing the song's stored section names."
                  ),
                  { helpIcons: [{ label: "Verse" }, { label: "V" }, { label: "—" }, "images/section-inline.svg"], prepare: openClientZoomPanel }
                ),
                s(
                  "display-columns",
                  "[data-tutorial-id='client-zoom-columns']",
                  tx(
                    "Oszlopok",
                    "A csúszkával megadhatod, legfeljebb hány egymás melletti oszlopba kerülhet egy hosszú dal; az 1 kikapcsolja az oszlopokat. Ezen belül az oszlopok számát a program választja ki: azt, amelyikkel a dal a legnagyobb betűvel fér ki, így egy rövid dal egy oszlopban marad. Az Oszlopok legfeljebb feliratra koppintva az Oszlopok száma állás jön: ilyenkor a dal mindig pontosan annyi oszlopba kerül, amennyit a csúszka mutat, akkor is, ha így kisebb a betű. Újabb koppintással visszaáll a választás a programra. Alapesetben az oszlopok csak szakaszhatáron törnek. A Törés szakaszon belül is kapcsolóval egy szakasz is folytatódhat a következő oszlopban, de csak akkor, ha így az oszlopok érezhetően kiegyensúlyozottabbak. Oszlopok csak akkor lehetnek, ha a dal a teljes oldalhoz igazodik: nagyítás nélkül vagy Teljes oldal módban. A kottát tartalmazó dal egy oszlopban marad.",
                    "Columns",
                    "Use the slider to set the most columns side by side that a long song may spread over; 1 turns columns off. Within that, the app picks the number of columns: whichever shows the song with the largest font, so a short song stays in one column. Tap the Columns at most caption to switch to Number of columns: the song then always takes exactly as many columns as the slider shows, even where that means a smaller font. Tap it again to let the app pick. By default the columns break only between sections. The Break inside sections too switch lets a section continue in the next column, but only when that balances the columns noticeably better. Columns are used only when the song fits the page: without zoom or in Fit page mode. A song that shows a score stays in one column."
                  ),
                  {
                    helpIcons: [{ label: "1–4" }, { label: "⇄" }, "images/column-break-line.svg"],
                    prepare: openClientZoomPanel,
                    unavailable: tl(
                      "Az oszlopok beállítása rejtve van, ha a Zoom be fülön a Szélesség vagy a Kézi mód van kiválasztva. Nagyítás nélkül vagy Teljes oldal módban újra megjelenik.",
                      "The column settings are hidden while Fit width or Manual is selected on the Zoom on tab. They return without zoom or in Fit page mode."
                    ),
                  }
                ),
                s(
                  "display-repeat-first-line",
                  "[data-tutorial-id='client-zoom-repeat-first-line']",
                  tx(
                    "Ismétlésnél csak az első sor",
                    "Bekapcsolt instrukcióknál ez a kapcsoló dönti el, hogy egy megismételt szakasz teljes egészében látszik-e, vagy csak az első sora, „...” végződéssel. Teljes oldal módban bekapcsolva az ismétlés csak akkor rövidül az első sorára, ha a teljes kifejtés nem fér ki ugyanakkora betűmérettel; kikapcsolva mindig teljesen látszik, akkor is, ha így kisebb a betű. Szélesség módban bekapcsolva az ismétlés mindig az első sorára rövidül. Alapból Teljes oldal módban be, Szélesség módban ki van kapcsolva. Az instrukciók színei az első sorra rövidített ismétlésen is látszanak; ha egy ismétlés más színű, mint az előző, teljesen látszik.",
                    "Repeats by their first line",
                    "With instructions on, this switch decides whether a repeated section shows in full or only by its first line, ending in “...”. In Fit page mode, while it is on, a repeat is shortened to its first line only when the full expansion does not fit at the same font size; while it is off, repeats always show in full, even where that means a smaller font. In Fit width mode, while it is on, a repeat is always shortened to its first line. By default it is on in Fit page and off in Fit width. Instruction colours show on a shortened repeat too; a repeat with other colours than the previous one shows in full."
                  ),
                  {
                    helpIcons: ["images/repeat-first-line.svg"],
                    prepare: openClientZoomPanel,
                    unavailable: tl(
                      "Ez a kapcsoló csak akkor látszik, ha a Beállítások → Kliens nézet lapon be van kapcsolva a Külön megjelenítési készlet minden nagyítási módhoz, és a Zoom be fülön a Teljes oldal vagy a Szélesség mód van kiválasztva.",
                      "This switch shows only while Separate view set for each zoom mode is on under Settings → Client view and Fit page or Fit width is selected on the Zoom on tab."
                    ),
                  }
                ),
                s(
                  "display-score-mode",
                  "[data-tutorial-id='client-zoom-abc']",
                  tx(
                    "Kotta vagy dalszöveg és akkordok",
                    "A Kotta helyett szöveg és akkordok kapcsoló a teljes kotta helyett az abból előállított dalszöveget és akkordokat mutatja. Szöveg nélküli kottából akkordrács készülhet; nem átalakítható kottánál megmarad a kottanézet. Az eredeti dal változatlan marad.",
                    "Notation or lyrics and chords",
                    "The Lyrics and chords instead of notation switch shows the lyrics and chords derived from a score instead of the full notation. Instrumental notation may become a chord grid; unsupported scores retain notation. The original song is unchanged."
                  ),
                  { helpIcons: [{ label: "♪ᶜ" }], prepare: openClientZoomPanel }
                ),
              ],
            }
          ),
          s(
            "display-theme",
            "[data-tutorial-id='client-theme']",
            tx("Téma", "A megjelenés automatikus, világos vagy sötét módra állítható.", "Theme", "Cycle among automatic, light and dark appearance."),
            { helpIcons: ["images/autolight.svg", "images/day.svg", "images/night.svg"] }
          ),
          s(
            "display-leader",
            ["[data-tutorial-id='client-leader-mode']", ".cv-options-bar"],
            tx(
              "Vezető mód",
              "Ha közös vetítéshez csatlakoztál, követő módban a vetítést irányító személy választja ki a dalt. Ha a készülékeden elérhető a vezető mód, és kaptál rá engedélyt, bekapcsolhatod. Ekkor a saját készülékedről is változtathatsz a közös vetítésen.",
              "Leader mode",
              "In follower mode, the person running the shared projection chooses the song. If leader mode is available and you have permission to use it, turn it on to control the shared projection from this device."
            ),
            { helpIcons: ["images/leader.svg"] }
          ),
          s(
            "display-close",
            ["[data-tutorial-id='client-options-full-view']", "[data-tutorial-id='client-options-song-colours']"],
            tx(
              "Teljes nézet vagy színek",
              "Az első gombsor végén a teljes nézetre váltó gomb áll. Ahol a teljes nézet nem érhető el, ott a dal és az instrukciók színeit kapcsoló szivárványos gomb: bekapcsolva színes, kikapcsolva szürke. Az itt álló gomb a More menüből kimarad. A panelt a fogantyúja felfelé tolásával vagy egy koppintással zárhatod be.",
              "Full view or colours",
              "The end of the first button row holds the switch to full view. Where full view is not available, it holds the rainbow switch for the song's and the instructions' colours: in colour while on, grey while off. The button shown here leaves the More menu. Close the panel by pushing its grip up or tapping it."
            ),
            { helpIcons: ["images/full-ui.svg", "images/colour-custom.svg"] }
          ),
        ],
      }
    ),
    s(
      "more",
      "[data-tutorial-id='client-more-button']",
      tx(
        "További műveletek",
        "A More menüben találod a további műveleteket. Innen nyithatod meg például a profilokat és – ha nem az első gombsor végén áll – a névjegyet (About). Attól függően, hogyan használod a programot, itt ürítheted ki vagy mentheted el az aktuális műsortárat, csatlakozhatsz más vetítéséhez, válthatsz teljes nézetre (ha nem az első gombsor végén áll) vagy léphetsz ki.",
        "More actions",
        "Open More for additional actions, including Profiles and, unless it ends the first button row, About. Depending on how you opened the app, you can also clear or save the current playlist, join a projection, switch to full view (unless that ends the first button row) or exit."
      ),
      {
        helpIcons: ["images/menu.svg"],
        prepare: options,
        details: [
          s(
            "more-attention-colors",
            "[data-tutorial-id='client-more-button']",
            tx(
              "Mit jeleznek a színes pontok?",
              "A beállítások gombján vagy a roló fogantyúján, a More menü és a nézetváltó gombján színes pont jelenhet meg, de csak ha mögötte van teendőd: a More gombon például csak akkor, ha a menü egyik eleme is jelzi. A zöld feltöltésre, a kék letöltésre, a türkiz mindkettőre váró változtatást jelez. A narancssárga azt jelenti, hogy nincs kapcsolat. A piros pontnál például egy dalt kell ellenőrizned, frissítés érhető el, vagy újra be kell jelentkezned. A dalokat a teljes nézetben szinkronizálhatod.",
              "What the colored dots mean",
              "Look for a dot on the settings button or the blind's grip, the More button and the view-switch button; it appears only when there is something to do behind it, on More for instance only when one of the menu's items carries it too. Green means changes are waiting to upload, blue means changes are waiting to download, and turquoise means both. Orange means the app is offline. Red may mean a song needs review, an update is available or you need to sign in again. Open full view to sync your songs."
            ),
            { helpIcons: ["images/menu.svg"] }
          ),
          s(
            "more-menu",
            ".cv-more-menu",
            tx(
              "A More menü",
              "Nyisd meg a menüt az elérhető műveletekhez. A gombok attól függnek, hogy a saját műsortáraddal dolgozol, vagy más vetítését követed. A Lista törlése és a Lista mentése alapértelmezés szerint akkor jelenhet meg, amikor a szerkeszthető műsortár látható. A teljes nézet Beállítások → Műsortár lapján kapcsold be a Listaműveletek mindig látszódjanak a More menüben lehetőséget, ha a műsortár elrejtésekor is szeretnéd látni az elérhető listaműveleteket. Amíg más vetítését csak nézed, a listaműveletek nem jelennek meg.",
              "More menu",
              "Open the menu to see the actions you can take on this device. The choices depend on whether you’re using your own playlist or following a projection. By default, Clear list and Save list can appear while the editable playlist is visible. To see the available playlist actions when it is hidden too, turn on Always show playlist actions in More under Settings → Playlist in full view. While you only watch another projection, the playlist actions do not appear."
            ),
            { helpIcons: ["images/menu.svg"], prepare: openClientMoreMenu }
          ),
          s(
            "more-clear",
            "[data-tutorial-id='client-more-clear-list']",
            tx(
              "Műsortár kiürítése",
              "A Lista törlése gomb megkérdezi, hogy kiveszed-e az összes dalt az aktuális műsortárból. A korábban elmentett műsortárat ezután is betöltheted.",
              "Clear the playlist",
              "After confirmation, remove entries from the working list without changing its saved source."
            ),
            {
              helpIcons: ["images/clear.svg"],
              prepare: playlistMoreMenu,
              unavailable: tl(
                "Ha egy másik eszköz vetítését követed a helyi hálózaton, a műsortárat csak bekapcsolt vezető módban ürítheted ki, ha erre engedélyt kaptál.",
                "When you follow another device's projection on the local network, you can clear the playlist only with leader mode on, if you were given permission."
              ),
            }
          ),
          s(
            "more-save",
            "[data-tutorial-id='client-more-save']",
            tx(
              "Műsortár mentése",
              "A Lista mentése gombbal az aktuális műsortárat a dicsőítésvezető egy napjára vagy névvel egy személyes listájába mentheted. Beágyazott kliens nézetben a teljes nézetben kiválasztott vezetőhöz kerül, a felhőben a bejelentkezett fiókod vezetőjéhez. A naptárban kiemelt napokon és a meglévő nevek alatt már van mentett lista: ezek felülírása előtt a program rákérdez. Ha nyilvános listát írsz felül, és olyan dalváltozat van benne, amelyet nem mindenki láthat, a program előbb megnevezi ezeket a dalokat. Ha a műsortár néhány dala azóta megváltozott, hogy a lista készült, megjelenik A dalok jelenlegi változatával mentem kapcsoló. Új helyre mentve alapból be van kapcsolva, az eredeti helyre mentve ki. Amelyik dal utasításai a jelenlegi változatból hiányzó szakaszt neveznek meg, az a régi változatával marad. A személyes listák (🔒) nem oszthatók meg és nem tehetők nyilvánossá.",
              "Save the playlist",
              "Use Save list to store the current playlist for one of the worship leader's days, or by name as a personal list. When the client view is embedded, it goes to the leader selected in full view; in the cloud app, to your account's leader. Highlighted days and the names already listed have a saved list, and the app asks before replacing one. When you save over a public list with a song version that not everyone may see, the app names those songs first. If some songs have changed since the playlist was made, the Save with the songs' current versions switch appears. It is on by default when you save to a new place, and off when you save back to the original one. A song whose instructions name a section missing from the current version keeps its old one. Personal lists (🔒) cannot be shared or made public."
            ),
            {
              helpIcons: ["images/save.svg", { label: "🔒" }],
              prepare: playlistMoreMenu,
              unavailable: tl(
                "A mentéshez a teljes nézetben ki kell választanod egy dicsőítésvezetőt, a felhőben pedig be kell jelentkezned. Ha a kliens nézetet egy másik eszköz szolgálja ki, vagy egy vetítés linkjéről nyitottad meg, nem menthetsz.",
                "To save, select a worship leader in full view, or sign in when using the cloud app. A client view served by another device, or opened from a projection's link, cannot save."
              ),
            }
          ),
          s(
            "more-message",
            "[data-tutorial-id='client-more-message']",
            tx(
              "Üzenet és igeszakasz vetítése",
              "Az Üzenet vetítése gombbal a dal helyett igeszakaszt, korábbi üzenetet vagy saját szöveget vetíthetsz, ugyanúgy, mintha a vetítő gépen indítanád.\n\nA {icon:fa fa-book} Biblia lapon keress igehelyre vagy szavakra, vagy lépj a könyvtől a fejezeten át a versekig. A {icon:fa fa-history} Korábbiak lapon a már vetített üzenetek közül választhatsz, vagy egy teljes nézetben összeállított kategóriából a megadott sorrendben: ha onnan vetítesz, az ablak legközelebb a következő üzenetet jelöli ki. A {icon:fa fa-pencil} Szöveg lapra pedig magad írhatsz. Végül nyomd meg a Vetítés gombot.\n\nHa egy másik gép vetítését vezeted, az alkalmazás ennek az eszköznek és a gépnek a bibliafordításait és üzeneteit is felkínálja, külön csoportban. Böngészőben csak a gépen lévők érhetők el.\n\nAmíg üzenet látszik, a dal helyén annak a szövege áll, a kivetített rész kiemelve; koppints egy másik részre, ha azt szeretnéd kivetíteni. Az előző és a következő gomb is a részek között lép. A fenti sávon a {icon:fa fa-sliders} a tördelést és az igehely módját mutatja, a {icon:fa fa-music} a dalt hozza vissza erre a képernyőre, miközben az üzenet kint marad, a {icon:fa fa-times} pedig a vetítést is visszaállítja a dalra. Aki csak követi a vetítést, a kivetített részt látja, és ő is átválthat a dalra.",
              "Project a message or Bible passage",
              "Use Project a message to show a Bible passage, an earlier message or a text of your own instead of the song, just as if you had started it on the projecting computer.\n\nOn the {icon:fa fa-book} Bible page, search for a reference or words, or go from the book through the chapter to the verses. The {icon:fa fa-history} Recent page lists the messages projected before, and the categories put together in full view in their set order: after projecting from one, the window selects its next message when you open it again. You can write your own on the {icon:fa fa-pencil} Text page. Then press Project.\n\nWhen you lead another computer's projection, the app offers the Bible translations and messages of this device and of that computer, in separate groups. In a browser, only those on the computer are available.\n\nWhile a message is shown, its text stands in the place of the song with the projected part highlighted; tap another part to project that one. The previous and next buttons step between the parts too. In the bar above, {icon:fa fa-sliders} shows the division and the reference mode, {icon:fa fa-music} brings the song back to this screen while the message stays projected, and {icon:fa fa-times} returns the projection to the song. Those who only follow see the part on show, and can switch to the song too."
            ),
            {
              helpIcons: [
                "images/message.svg",
                "fa fa-book",
                "fa fa-history",
                "fa fa-pencil",
                "fa fa-chevron-left",
                "fa fa-chevron-right",
                "fa fa-sliders",
                "fa fa-music",
                "fa fa-times",
              ],
              prepare: openClientMoreMenu,
              unavailable: tl(
                "Ha egy másik gép vetítését követed, üzenetet csak bekapcsolt vezető módban vetíthetsz, ha erre engedélyt kaptál. A gépen is olyan programváltozat kell, amely ezt már tudja.",
                "When you follow another computer's projection, you can project a message only with leader mode on, if you were given permission. That computer also needs an app version that supports this."
              ),
            }
          ),
          s(
            "more-sessions",
            "[data-tutorial-id='client-more-sessions']",
            tx(
              "Közös vetítés és kapcsolat",
              "A Továbbiak menü Közös vetítés gombjával nyithatod meg a közös vetítés ablakát. Itt megoszthatod a vetítésedet, vagy csatlakozhatsz más vetítéséhez. A gombsoron láthatod, hogy sikerült-e a csatlakozás.",
              "Sessions and connection",
              "Choose Sessions in the More menu to open the window for sharing your projection or joining one from another device. A session is such a shared projection. The main toolbar network indicator shows the current connection state."
            ),
            {
              helpIcons: ["images/wifi.svg"],
              prepare: openClientMoreMenu,
              unavailable: tl(
                "A Közös vetítés gomb nem látszik, ha ez a nézet egy adott vetítéshez nyílt meg, például annak QR-kódjáról vagy linkjéről.",
                "Sessions is hidden when this view was opened for one particular projection, for example from its QR code or link."
              ),
            }
          ),
          s(
            "more-profiles",
            "[data-tutorial-id='client-more-profiles']",
            tx(
              "Profilok",
              "Ha többen használjátok felváltva ezt az eszközt, mindenki saját profilt kaphat. A profil a felület nyelvét és azt őrzi, amit a kliensnézetben magad állítasz: a témát, a dalnézet zoom- és megjelenítési beállításait, a vezető mód és a kiemelés kapcsolóját, a dallista betűméretét és az akkordváltás-ablakot. A többi beállítás alapból az eszközé, minden profilban közös; a teljes nézet Beállítások → Profilok lapján bármelyiket (például a billentyű- és MIDI-kiosztást vagy a kivetítés megjelenését) profilhoz köthetsz. Ha be vagy jelentkezve, az új profil a fiókodba kerül: felhő ikon jelzi, az adatbázis szinkronizálásával a többi eszközödre is eljut, ahol mindig a később módosított változat érvényes, és csak addig látszik, amíg a fiókod be van jelentkezve. Egy profilra kattintva rögtön átváltasz rá; ha még egyszer rákattintasz (vagy eleve duplán kattintasz), az ablak bezárul. Ha egy másik eszközön törlöd a fiókból, és itt éppen ez az aktív profil, itt saját profilként megmarad, áthúzott felhő ikonnal. Új profilt a + gombbal a jelenlegi beállítások másolatából vagy az alapértelmezettekből indíthatsz. A ceruzával átnevezheted vagy átszínezheted, és bejelentkezve a „Tárolás a fiókban” jelölővel egy eszközprofilt a fiókba tehetsz, vagy egy fiókprofilt visszatehetsz az eszközre; a × gombbal törölheted. Ha már több profil van, a gombon az aktív profil színes kezdőbetűje látszik. A teljes nézet Beállítások ablakának Profilok lapján minden profil minden beállítását kezelheted, és ott exportálhatod, importálhatod is őket. Ha a kliensnézet a teljes alkalmazáson belül fut, az ablak tetején lévő fogaskerék erre a lapra visz.",
              "Profiles",
              "If several people take turns on this device, each of them can have a profile. A profile keeps the interface language and what you set in the client view itself: the theme, the song view's zoom and display options, the leader mode and highlight switches, the song list's font size and the chord transition popup. Every other setting belongs to the device by default and is shared by every profile; in full view, Settings → Profiles can move any of them (the keyboard and MIDI bindings or the projection look, for example) into the profiles. While you are signed in, a new profile goes into your account: a cloud icon marks it, database synchronization takes it to your other devices, where the later change always wins, and it is listed only while your account is signed in. Clicking a profile switches to it at once; click it again (or double-click it) to close the window. If it is deleted from the account on another device while it is the active profile here, it stays here as your own profile with a crossed cloud icon. Use + to start a new profile from a copy of the current settings or from the defaults. Use the pencil to rename or recolor a profile; while signed in, its Store in the account box moves a device profile into your account or an account profile back to the device. Use × to delete a profile. Once there are several profiles, the button shows the active profile's colored initial. In full view, Settings → Profiles manages every setting of every profile and exports and imports them. When the client view runs inside the full app, the gear at the top of the window opens that page."
            ),
            {
              helpIcons: [
                "images/user.svg",
                { label: "+" },
                { label: "✎" },
                { label: "×" },
                "images/profile-account.svg",
                "images/profile-account-off.svg",
                "images/gear.svg",
              ],
              prepare: openClientMoreMenu,
            }
          ),
          s(
            "more-profiles-host",
            "[data-tutorial-id='client-more-profiles']",
            tx(
              "A követett gép profiljai",
              "Ha olyan gép vetítését követed, amely profilokat oszt meg, azok a profilok a sajátjaid mellett jelennek meg, egy kis monitor ikonnal. Amikor elkezded a követést, a Profilok ablak magától megnyílik, hogy kiválaszd, kinek a beállításaival dolgozol. Az aktív profil leválás után is látszik. A Vendégprofilok mutatása a gazda követése nélkül is kapcsolóval a többi elmentett vendégprofil is megjeleníthető. A Helyi vendégprofilok törlése gombbal az inaktív, leválasztott másolatokat és az itteni módosításaikat törölheted. Újracsatlakozáskor a gazda akkor megosztott profiljai újra megjelennek. A módosíthatóan megosztott profil változásai visszajutnak a géphez, ha a gép erre engedélyt adott. A csak olvasható profilt is átállíthatod, de a változás csak ezen az eszközön marad: a profil mellett pont jelzi, a ↺ gomb pedig visszaállítja a gép szerinti változatot. Ha a gép ugyanazt a beállítást később módosítja, az ő értéke érvényes. Ha a gép már nem osztja meg az éppen használt profilt, az saját másolatként itt marad, áthúzott monitor ikonnal. Az ablak alján, a + mellett lévő környilas monitor gombbal a szinkronizálás ki- és bekapcsolható (kikapcsolva áthúzott). Ha a szinkronizálás be van kapcsolva, és a gép engedélyezi, közvetlenül a gépen is létrehozhatsz és törölhetsz profilokat.",
              "The followed computer's profiles",
              "If you follow a computer that shares profiles, those profiles appear next to your own with a small monitor icon. When you start following, the Profiles window opens by itself so you can choose whose settings to use. The active profile stays visible after disconnecting. Use Show guest profiles even when their host is disconnected to see the other saved guest profiles. Delete local guest profiles clears inactive copies from disconnected hosts and their local changes. When you reconnect, the profiles the host shares at that time appear again. Changes to a profile shared as editable go back to the computer if it allows that. You can change a read-only profile too, but the change stays on this device: a dot marks the profile, and the ↺ button brings back the computer's version. If the computer later changes the same setting, its value applies. If the computer stops sharing the profile in use, it stays here as your own copy with a crossed monitor icon. The monitor with turning arrows beside + at the bottom of the window turns synchronization off and on (crossed while off). With synchronization on and the required permission, you can create and delete profiles directly on that computer."
            ),
            {
              helpIcons: ["images/user.svg", "fa fa-desktop", { label: "☑" }, { label: "●" }, { label: "↺" }, "images/profile-sync.svg"],
              prepare: openClientMoreMenu,
            }
          ),
          s(
            "more-song-colours",
            ["[data-tutorial-id='client-more-song-colours']", "[data-tutorial-id='client-options-song-colours']"],
            tx(
              "A dal és az instrukciók színei",
              "A szivárványos kapcsoló a dalban és az instrukciókban megadott szövegszíneket kapcsolja be vagy ki: bekapcsolva színes, kikapcsolva szürke. Ha a menüben koppintasz rá, a menü nyitva marad; ahol nincs teljes nézet, az első gombsor végén áll. Az instrukciók színei a teljes és az első soros instrukciós megjelenítésben látszanak; egy ismétlés csak akkor rövidül az első sorára, ha ugyanolyan színű, mint az előző, így egyik szín sem vész el. A színeket a háttérhez igazítva, jól olvashatóan mutatja; hogy mennyire legyenek kontrasztosak, azt a teljes nézet Beállítások → Vetítés → Szövegszínek kontrasztja csúszkája szabja meg.",
              "Song and instruction colours",
              "The rainbow switch turns the text colours set in the song and its instructions on or off: in colour while on, grey while off. Tapping it in the menu leaves the menu open; where full view is not available, it sits at the end of the first button row. Instruction colours show when the instructions show repeats in full or by their first line; a repeat is shortened to its first line only when it has the same colours as the previous one, so no colour is lost. The colours are adjusted to the background so they stay readable; how strong their contrast is comes from the full view's Settings → Projecting → Contrast of text colours slider."
            ),
            { helpIcons: ["images/colour-custom.svg"], prepare: openClientMoreMenu }
          ),
          s(
            "more-switch",
            "[data-tutorial-id='client-more-home']",
            tx(
              "Vissza a teljes nézetre",
              "Nyisd meg a kliensnézet More menüjét, majd válaszd a Switch UI lehetőséget, ha elérhető. Ha a kliensnézet a teljes alkalmazáson belül fut, a teljes nézet átveszi a kiválasztott dalt. A beépített bemutató Visszatérés a teljes nézetre gombja ott folytatja a bemutatót.",
              "Back to full view",
              "Open More in client view and choose Switch UI, where available. When the client view is open inside the full app, the full view takes over the selected song. In the built-in tutorial, Return to full view continues the tour there."
            ),
            {
              helpIcons: ["images/full-ui.svg"],
              prepare: openClientMoreMenu,
              unavailable: tl(
                "A Switch UI gomb csak ott jelenik meg, ahol ezen az eszközön elérhető a teljes nézet. Egy másik eszköz vetítését követő nézetből nem érhető el.",
                "Switch UI appears only where full view is available on this device. It is not offered in a view that follows another device's projection."
              ),
              actions: [{ id: "switch-full", label: tl("Visszatérés a teljes nézetre", "Return to full view"), command: "switch-full" }],
            }
          ),
          s(
            "more-about",
            ["[data-tutorial-id='client-more-about']", ".cv-more-menu"],
            tx(
              "Névjegy",
              "Az alkalmazás verzióját, licenceit és eszközinformációit mutatja. A bemutató innen bármikor újraindítható.",
              "About",
              "Shows app version, licenses and device information. You can restart this tutorial here at any time."
            ),
            { helpIcons: ["images/about.svg"], prepare: openClientMoreMenu }
          ),
          s(
            "more-exit",
            "[data-tutorial-id='client-more-exit']",
            tx(
              "Kilépés",
              "A telepített alkalmazást az Exit gombbal zárhatod be, ha a gomb megjelenik.",
              "Exit",
              "In the installed app, choose Exit to close it when the button is available."
            ),
            {
              helpIcons: ["images/power.svg"],
              prepare: openClientMoreMenu,
              unavailable: tl(
                "Az Exit gomb csak a telepített alkalmazásban jelenik meg, böngészőben nem.",
                "Exit appears only in the installed app, not in a browser."
              ),
            }
          ),
        ],
      }
    ),
    sessionsTutorial("[data-tutorial-id='client-more-sessions']", "images/wifi.svg", () => {
      options();
      openClientMoreMenu();
      return closeClientTutorialPopovers;
    }),
  ],
};
