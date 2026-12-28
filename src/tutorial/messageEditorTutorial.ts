import { showTutorialMessagePane } from "../components/preview/message/tutorialMessageEditor";
import { tutorialStep as s, tutorialText as tx } from "./tutorialDefinitionHelpers";
import type { TutorialStep } from "./tutorialTypes";

const id = (name: string) => `[data-tutorial-id='${name}']`;
const text = () => showTutorialMessagePane("text");
const bible = () => showTutorialMessagePane("bible");
const history = () => showTutorialMessagePane("history");

/** The controls of the message editor window, shown one after the other in the window itself. */
export const messageEditorSteps: readonly TutorialStep[] = [
  s(
    "message-window",
    [id("message-window-maximize"), ".message-editor-dialog .modal-header"],
    tx(
      "Az üzenetszerkesztő ablak",
      "Az Üzenet lap jobb felső sarkában három gomb nyitja meg ezt az ablakot: az {icon:fa fa-expand} a szöveggel, a {icon:fa fa-book} a Bibliával, a {icon:fa fa-history} a korábbi üzenetekkel. A fejlécénél fogva mozgathatod, a jobb alsó sarkánál átméretezheted, az {icon:fa fa-window-maximize} gombbal pedig az egész alkalmazásra nagyíthatod. Keskeny ablakban a szöveg, a Biblia és a korábbi üzenetek közül egyszerre csak egy látszik; a fenti fülekkel válthatsz köztük. Alacsony képernyőn, például fekvő telefonon, a fejléc elmarad.",
      "The message editor window",
      "Three buttons at the top right of the Message tab open this window: {icon:fa fa-expand} with the text, {icon:fa fa-book} with the Bible and {icon:fa fa-history} with the recent messages. Move it by its header, resize it at its lower right corner, or let {icon:fa fa-window-maximize} fill the whole app with it. A narrow window shows only one of the text, the Bible and the recent messages at a time; switch between them with the tabs at the top. On a low screen, such as a phone on its side, there is no header."
    ),
    {
      helpIcons: ["fa fa-expand", "fa fa-book", "fa fa-history", "fa fa-window-maximize", "fa fa-window-restore"],
      highlightTargets: [".message-editor-dialog .modal-header"],
      prepare: text,
    }
  ),
  s(
    "message-formatting",
    id("message-editor-toolbar"),
    tx(
      "A szöveg formázása",
      "Jelöld ki a szöveget, majd válassz félkövér, dőlt vagy aláhúzott stílust, felső indexet (például versszámokhoz), méretet vagy színt. A méret a vetítés betűméretéhez viszonyul. Az igazítás az egész bekezdésre érvényes; ha újra a bekapcsolt igazításra kattintasz, a bekezdés visszatér a vetítés igazításához.\n\nA {icon:fa fa-thumb-tack} gombbal az utolsó bekezdést minden rész alatt megismételheted, ha az üzenet több részben jelenik meg. A radír ({icon:fa fa-eraser}) a kijelölt rész formázását törli, kijelölés nélkül az egész üzenetét.",
      "Format the text",
      "Select some text, then choose bold, italic, underline, superscript (for verse numbers, for example), a size or a colour. The size is relative to the projection's font size. The alignment applies to the whole paragraph; click the active alignment again to return the paragraph to the projection's own.\n\nWith {icon:fa fa-thumb-tack} the last paragraph is repeated under every part when the message is shown in several parts. The eraser ({icon:fa fa-eraser}) clears the formatting of the selection, or of the whole message when nothing is selected."
    ),
    {
      helpIcons: [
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
        "fa fa-thumb-tack",
        "fa fa-eraser",
      ],
      prepare: text,
    }
  ),
  s(
    "message-background",
    id("message-picture"),
    tx(
      "Háttérkép az üzenethez",
      "Ezzel a gombbal választhatsz háttérképet az egész üzenethez. A kép rögtön látszik a szöveg mögött, és az üzenettel együtt a korábbiak közé is bekerül. Ha újra a kijelölt képre kattintasz, lekerül az üzenetről. A gomb kiemelve látszik, ha az üzenetnek van képe; amíg nincs szöveg, nem választható.\n\nVetítés közben a Kép lapon is adhatsz képet az üzenetnek, akár csak az éppen látható résznek, ha a Beállítások → Vetítés oldalon bekapcsolod a Háttérkép tárolása az üzenettel beállítást.",
      "A background picture for the message",
      "This button chooses a background picture for the whole message. It shows behind the text at once and is kept with the message among the recent ones. Click the selected picture again to take it away. The button is highlighted while the message has a picture, and cannot be used while there is no text.\n\nWhile a message is projected, you can also give it a picture on the Image tab, even for just the part on show, if you turn on Keep the background picture with the message in Settings → Projecting."
    ),
    { helpIcons: ["fa fa-image"], prepare: text }
  ),
  s(
    "message-bible-translations",
    [id("message-bible-manage"), id("message-bible-manager"), id("message-side")],
    tx(
      "Bibliafordítások",
      "Először adj hozzá legalább egy fordítást. A felkínált magyar és angol fordítások egy kattintással letölthetők, más szöveget MyBible vagy MySword modulból tölthetsz be. Később a {icon:fa fa-plus} gombbal adhatsz hozzá újat, vagy törölheted a meglévőt, a gomb melletti listában pedig válthatsz közöttük. A fordítások csak ezen az eszközön vannak meg.",
      "Bible translations",
      "Add at least one translation first. The Hungarian and English translations offered can be downloaded with one click, and other texts can be loaded from a MyBible or MySword module. Later the {icon:fa fa-plus} button adds or removes translations, and the list beside it switches between them. The translations are kept on this device only."
    ),
    { helpIcons: ["fa fa-plus", "fa fa-download", "fa fa-folder-open-o"], prepare: bible }
  ),
  s(
    "message-bible-passage",
    [id("message-bible-search"), id("message-side")],
    tx(
      "Igeszakasz keresése",
      "Írj be egy igehelyet (például Jn 3,16-18) vagy néhány szót a versből, vagy válaszd ki lent a könyvet és a fejezetet. Ezután kattints a szakasz első és utolsó versére; Ctrl+kattintással egyes verseket adhatsz hozzá vagy vehetsz ki.",
      "Find a passage",
      "Type a reference (such as John 3:16-18) or a few words of the verse, or choose the book and the chapter below. Then click the first and the last verse of the passage; Ctrl+click adds or removes single verses."
    ),
    { helpIcons: ["fa fa-search", "fa fa-chevron-left", "fa fa-chevron-right"], prepare: bible }
  ),
  s(
    "message-bible-insert",
    [id("message-bible-actions"), id("message-side")],
    tx(
      "Igeszakasz az üzenetbe",
      "A kijelölt versek alatt döntheted el, hogy látszódjanak-e a versszámok ({icon:fa fa-superscript}), és új sorba kerüljön-e minden vers ({icon:fa fa-list-ol}). A szakaszt beszúrhatod a szövegbe a kurzorhoz, vagy lecserélheted vele az egész üzenetet. Ha a szöveghez még nem nyúltál, be sem kell illesztened: az OK és a Vetítés a kijelölt szakaszt használja.\n\nA {icon:fa fa-folder-o} gombbal a szakaszt egyenesen egy kategóriába teheted, a legutóbb választottba. Másik vagy új kategóriát a gomb végén lévő {icon:fa fa-caret-down} listából választhatsz.",
      "Put the passage into the message",
      "Below the selected verses, choose whether verse numbers are shown ({icon:fa fa-superscript}) and whether each verse starts a new line ({icon:fa fa-list-ol}). Insert the passage into the text at the cursor, or replace the whole message with it. If you have not touched the text yet, you need not insert it at all: OK and Project use the selected passage.\n\nThe {icon:fa fa-folder-o} button puts the passage straight into a category, the one chosen last. Choose another or a new category from the {icon:fa fa-caret-down} list at the end of the button."
    ),
    { helpIcons: ["fa fa-superscript", "fa fa-list-ol", "fa fa-folder-o", "fa fa-caret-down"], prepare: bible }
  ),
  s(
    "message-bible-reference",
    [id("message-reference-select"), ".message-editor-footer"],
    tx(
      "Az igehely",
      "Bibliaszöveg alatt az igehely is megjelenik. Ha van igeszakasz az üzenetben, itt, az ablak alján választhatod ki, hogy az egész szakaszé ({icon:fa fa-bookmark}), csak az éppen látható verseké ({icon:fa fa-bookmark-o}), vagy egyik se látszódjon. Ha egy fordítás licence előírja a forrás feltüntetését, az igehely nem kapcsolható ki.\n\nHa átírod a beillesztett szöveget, az igehely is jelzi: például „Jn 3,16 alapján”. Egész versek törlésekor a megmaradt verseket jelöli.",
      "The reference",
      "A Bible text carries its reference below it. When the message holds a passage, choose here at the bottom of the window whether it names the whole passage ({icon:fa fa-bookmark}), only the verses on show ({icon:fa fa-bookmark-o}), or is hidden. It cannot be turned off for a translation whose licence asks for naming the source.\n\nIf you reword the inserted text, the reference says so, for example “based on John 3:16”. When you delete whole verses, it names the ones left."
    ),
    {
      helpIcons: ["fa fa-bookmark", "fa fa-bookmark-o"],
      prepare: text,
    }
  ),
  s(
    "message-recent",
    id("message-side"),
    tx(
      "Korábbi üzenetek",
      "Itt találod a korábban használt üzeneteidet. Kattints egyre, ha újra használni vagy átírni szeretnéd. A csillaggal ({icon:fa fa-star}) megjelöltek mindig a lista elején maradnak, a többiből alapból a legutóbbi 30 őrződik meg; ezt a Beállítások → Vetítés oldalon, a Korábbi üzenetek száma csúszkával állíthatod. Ha egy üzenet csak szóközökben, írásjelekben, ékezetekben vagy kis- és nagybetűkben tér el egy korábbitól, annak a helyére kerül. Az × gomb törli a bejegyzést.\n\nA {icon:fa fa-image} gombbal háttérképet adhatsz egy korábbi üzenetnek, vagy eltávolíthatod róla. A gomb szürke, amíg az üzenetnek nincs képe, és {icon:fa fa-exclamation-triangle} látszik a helyén, ha a kép nincs meg ezen a gépen.",
      "Recent messages",
      "The messages you have used before are listed here. Click one to use or change it again. Those marked with the star ({icon:fa fa-star}) always stay at the top of the list; of the others the latest 30 are kept by default, which the Number of recent messages slider in Settings → Projecting changes. A message that differs from an earlier one only in spaces, punctuation, accents or letter case takes its place. The × button removes an entry.\n\nThe {icon:fa fa-image} button gives an earlier message a background picture or takes it away. It is grey while the message has no picture, and {icon:fa fa-exclamation-triangle} takes its place when the picture is not on this device."
    ),
    { helpIcons: ["fa fa-history", "fa fa-star", "fa fa-star-o", "fa fa-times", "fa fa-image", "fa fa-exclamation-triangle"], prepare: history }
  ),
  s(
    "message-categories",
    [id("message-category"), id("message-side")],
    tx(
      "Kategóriák",
      "Az üzeneteket kategóriákba gyűjtheted, például egy prédikációhoz. Új kategóriát a {icon:fa fa-plus} gombbal hozhatsz létre, a mellette lévő listában válthatsz a korábbi üzenetek és a kategóriák között, a {icon:fa fa-pencil} gombbal pedig átnevezheted vagy törölheted a kiválasztottat.\n\nEgy korábbi üzenetet a {icon:fa fa-folder-o} gombbal tehetsz kategóriába; {icon:fa fa-folder} jelzi, ha már van ilyen. A kategória alján az éppen szerkesztett üzenetet is hozzáadhatod. A sorrendet a {icon:fa fa-bars} húzásával vagy az Alt+↑ és Alt+↓ billentyűkkel állíthatod.\n\nA kategóriában az üzenet másolata van, ezért a korábbiak törlése nem érinti. Ha innen nyitsz meg egy üzenetet és átírod, az ablak alján eldöntheted, hogy a kategóriában is módosuljon-e. Másik gépre a {icon:fa fa-exchange} Átvitel gombbal viheted át.",
      "Categories",
      "Messages can be collected into categories, for a sermon for example. The {icon:fa fa-plus} button creates a category, the list beside it switches between the recent messages and the categories, and {icon:fa fa-pencil} renames or deletes the selected one.\n\nPut a recent message into a category with {icon:fa fa-folder-o}; {icon:fa fa-folder} shows that it is in one already. The message being edited can be added at the bottom of the category. Set the order by dragging {icon:fa fa-bars}, or with Alt+↑ and Alt+↓.\n\nA category holds a copy of the message, so deleting it from the recent ones does not change it. If you open a message from here and rewrite it, you can choose at the bottom of the window whether it changes in the category too. Take categories to another device with the {icon:fa fa-exchange} Transfer button."
    ),
    {
      helpIcons: ["fa fa-plus", "fa fa-pencil", "fa fa-folder-o", "fa fa-folder", "fa fa-bars", "fa fa-exchange"],
      prepare: history,
    }
  ),
  s(
    "message-division-choice",
    id("message-division"),
    tx(
      "Hosszú üzenet felosztása",
      "Itt választhatod ki, hogyan jelenjen meg egy hosszú üzenet: {icon:fa fa-file-text-o} egyben, szükség szerint kisebb betűvel (csak akkor oszlik részekre, ha már olvashatatlanul apró lenne); {icon:fa fa-clone} automatikusan részekre osztva, a beállított betűmérettel; vagy {icon:fa fa-list-ol} versenként. Ha több része lesz, a gombok mellett látod, hány. Vetítés közben a szakaszlista fölött is átválthatsz.",
      "Divide a long message",
      "Choose here how a long message is shown: {icon:fa fa-file-text-o} whole, with a smaller font if necessary (divided only when it would become too small to read); {icon:fa fa-clone} divided automatically at the font size set; or {icon:fa fa-list-ol} verse by verse. If it will have several parts, their number stands beside the buttons. You can also switch above the section list while the message is projected."
    ),
    { helpIcons: ["fa fa-file-text-o", "fa fa-clone", "fa fa-list-ol"], prepare: text }
  ),
  s(
    "message-save",
    id("message-project"),
    tx(
      "Mentés és vetítés",
      "A vetített üzenet csak akkor változik meg, ha mentesz. Az OK elmenti és bezárja az ablakot. A {icon:fa fa-play} Vetítés mentés után azonnal meg is jeleníti az üzenetet, és ha kell, feloldja a kimerevítést és bekapcsolja a szöveget. A Mégse mentés nélkül zárja be az ablakot; ha már változtattál, előbb rákérdez.",
      "Save and project",
      "The projected message changes only when you save. OK saves it and closes the window. {icon:fa fa-play} Project saves the message and shows it at once, ending a freeze and turning the text on if necessary. Cancel closes the window without saving; if you have made changes, it asks first."
    ),
    { helpIcons: ["fa fa-play"], highlightTargets: [".message-editor-footer > .message-button:not(.message-history-transfer)"], prepare: text }
  ),
];
