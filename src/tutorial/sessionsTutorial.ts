import { tutorialStep as s, tutorialText as tx } from "./tutorialDefinitionHelpers";
import type { HelpIcon, TutorialStep } from "./tutorialTypes";

const cloud = "[data-tutorial-id='cloud-session']";
const lan = "[data-tutorial-id='iweb-session']";
const nearby = "[data-tutorial-id='ppd-session']";
const qrIcons = [`${cloud} .session-toggle-image-wrap`, `${lan} .session-toggle-image-wrap`];

export function sessionsTutorial(target: string, entryIcon: HelpIcon, prepare: TutorialStep["prepare"]): TutorialStep {
  return s(
    "sessions",
    target,
    tx(
      "Közös vetítés indítása és követése",
      "Az ablak két részből áll. Fent, a Kapcsolódás mások vetítéséhez alatt válaszd ki a vetítést, amelyet követni szeretnél. Ha te irányítod a vetítést, lent, a Saját vetítésem megosztása alatti kapcsolókkal adhatod meg, hogyan csatlakozzanak hozzád a többiek. Az elsővel az interneten, a másodikkal a helyi hálózaton, a harmadikkal a közeli eszközökkel oszthatod meg a vetítést.",
      "Join or share a projection",
      "A session is a shared projection that others can follow. The window has two parts. Under Join someone's session at the top, choose the session you want to follow. If you are running the projection, use the switches under Share my session to let others join. The first shares over the internet, the second on the local network and the third with nearby devices."
    ),
    {
      helpIcons: [entryIcon, "images/cloud-session.svg", "images/iweb-session.svg", "images/ppd-session.svg"],
      prepare,
      detailSurface: "sessions",
      details: [
        s(
          "sessions-follow",
          "[data-tutorial-id='sessions-results']",
          tx(
            "Csatlakozás és visszatérés",
            "Amikor megnyitod az ablakot, a program megkeresi az elérhető vetítéseket. Ha ugyanaz a vetítés többféleképpen is elérhető, többször szerepelhet a listában. A csatlakozáshoz válaszd ki a sort vagy a dugó ikont. Ha már követsz egy vetítést, az ablak újbóli megnyitásával kilépsz belőle, és visszakapod a saját műsortáradat. A megosztott kliensnézetből a házikó gombbal is visszatérhetsz, ha látható.",
            "Join a session and return",
            "Opening this window searches for projections. The same projection may appear more than once if there are several ways to join it. Select a row or its plug icon to connect. Opening Sessions again while following ends the connection and brings back your own playlist. In a shared client view, you can also return using the Home button when it is visible."
          ),
          { helpIcons: ["images/radar.svg", { label: "🔌" }, "images/home.svg"] }
        ),
        s(
          "sessions-broadcast-address",
          "[data-tutorial-id='sessions-broadcast-address']",
          tx(
            "Hol keressen a program?",
            "Ha a gép egyszerre több hálózathoz csatlakozik, előfordulhat, hogy a program máshol keresi a vetítést. A Helyi keresés címe mezőben lévő nyíllal válaszd ki azt a hálózatot, amelyhez a vetítést megosztó eszköz csatlakozik. Ha kaptál hozzá címet, kézzel is beírhatod. Az Alapértelmezett gombbal visszaállhatsz az automatikus választásra.",
            "Where to search",
            "If your computer is connected to several networks, it may be looking for the projection on the wrong one. Use the arrow in the Local search address field to choose the network used by the device sharing the projection. You can also enter an address if you were given one. Choose Default to let the app select it again."
          ),
          { helpIcons: [{ label: "⮟" }] }
        ),
        s(
          "sessions-cloud",
          cloud,
          tx(
            "Megosztás az interneten",
            "Ha külön helyszínen vagytok, kapcsold be a Felhő kapcsolót azon az eszközön, amelyikről vetítesz. Minden résztvevőnek internetkapcsolatra van szüksége. A többiek a WWW ikonnal jelölt sorból vagy az általad elküldött hivatkozással csatlakozhatnak.",
            "Share over the internet",
            "When people are in different locations, turn on Cloud on the device running the projection. Everyone needs internet access. Others can join by selecting the WWW row or by opening the link you send them."
          ),
          { helpIcons: ["images/cloud-session.svg", "images/www.svg"] }
        ),
        s(
          "sessions-lan",
          lan,
          tx(
            "Megosztás helyi hálózaton",
            "Ha például mindannyian ugyanahhoz a Wi-Fi-hez csatlakoztok, kapcsold be a Helyi hálózat kapcsolót. A többiek a Wi-Fi jellel megjelölt sort választva vagy a tőled kapott hivatkozást a böngészőben megnyitva követhetik a vetítést. Ez internet nélkül is működik, ha a hálózat engedi, hogy az eszközök elérjék egymást. Egyes vendéghálózatokon ez le van tiltva.",
            "Share on the local network",
            "Turn on Local network when everyone is connected to the same network, for example the same Wi-Fi. Others can select the Wi-Fi row or open the link you give them in a browser. This works without internet access as long as the network lets devices reach each other. Some guest networks block this."
          ),
          { helpIcons: ["images/iweb-session.svg", "images/wifi.svg"] }
        ),
        s(
          "sessions-nearby",
          nearby,
          tx(
            "Megosztás közeli eszközökkel",
            "Ha két androidos készülék egymás közelében van, közös Wi-Fi és internet nélkül is követhetitek a vetítést. Mindkét készüléken kapcsold be a Bluetooth-t, és add meg az alkalmazásnak a kért engedélyeket. A vetítést megosztó eszközön kapcsold be a Közeli módot. A másikon válaszd ki a táblagép ikonnal jelölt sort. Ezzel a kapcsolóval az azonos hálózathoz csatlakozó PraiseProjector-alkalmazásokkal is megoszthatod a vetítést.",
            "Share with nearby devices",
            "Two Android devices within Bluetooth range can share a projection without Wi-Fi or internet access. Turn on Bluetooth on both devices and grant the permissions the app requests. Turn on Nearby mode on the device sharing the projection. On the other device, select the row with the tablet icon. This switch also shares with other PraiseProjector apps on the same local network."
          ),
          { helpIcons: ["images/ppd-session.svg", "images/tablet.svg"] }
        ),
        s(
          "sessions-qr",
          qrIcons,
          tx(
            "Csatlakozás QR-kóddal vagy linkkel",
            "Ha a Felhő vagy a Helyi hálózat kapcsoló be van kapcsolva, vidd az egeret a kapcsoló ikonjára, vagy koppints rá. Megjelenik egy QR-kód, amelyet a többiek a telefonjuk kamerájával beolvashatnak a csatlakozáshoz. Kattintással vagy újabb koppintással kinagyíthatod a kódot. A megnyíló ablakban kimásolhatod a hivatkozást.",
            "Join with a QR code or link",
            "With Cloud or Local network turned on, hover over the switch icon or tap it once. Others can scan the QR code with their phone camera to join. Click the icon or tap it again to enlarge the code. You can copy the link from the window that opens."
          ),
          { helpIcons: ["images/cloud-session.svg", "images/iweb-session.svg", { label: "📋" }, { label: "✓" }], highlightTargets: qrIcons }
        ),
      ],
    }
  );
}
