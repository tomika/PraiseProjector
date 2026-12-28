/**
 * MoreMenu — the overflow menu (menu.svg) in the options-panel header, mirroring
 * the legacy index.html #btnMore dropdown (save / online / report /
 * power / about). Each item is gated off a capability so the same menu degrades
 * gracefully across the served, cloud and embedded contexts:
 *
 *   - Sync             → always (refresh backend-derived collections / follow)
 *   - Open full editor → capabilities.canOpenFullEditor (browser/desktop only)
 *   - Clear and Save list → working playlist visible or always shown in settings,
 *                           with the respective playlist capability
 *   - Project message  → capabilities.canProjectMessage (a message or Bible passage in place of the song)
 *   - Profiles         → always (settings profiles of the people sharing the device)
 *   - Song colours     → always (a switch: the song's and the instructions' colours;
 *                        not a song view option, so not in the zoom panel)
 *   - About            → always
 *
 * The options panel's first row ends with the switch to full view (or the song
 * colours switch without it); that item then leaves this menu.
 *   - Exit             → state.canExit (native host shells only)
 *
 * Behaviour-only items dispatch a controller action; nothing here touches the
 * backend directly.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAlwaysShowPlaylistActions, useClientSongColours, useClientViewState, useClientViewStore } from "../controller/ClientViewContext";
import { readPersistedSettings, writePersistedSettings } from "../../services/settingsStore";
import {
  canUseSessions,
  clientViewTodoBadge,
  isViewingRemoteDisplay,
  type ClientViewState,
  type ClientViewStore,
} from "../controller/ClientViewStore";
import { TodoBadge } from "../../shared/TodoBadge";
import { todoBadgeKind, type TodoBadgeKind } from "../../state/syncStatusStore";
import { icon } from "./assets";
import { useLocalization } from "../../localization/LocalizationContext";
import { useSettingsProfiles, useVisibleSettingsProfiles } from "../../hooks/useSettingsProfiles";
import { activeSettingsProfile } from "../../services/settingsProfileModel";
import { SettingsProfileBadge, useSettingsProfileName } from "../../shared/SettingsProfilesDialog";
import { useBackLayer } from "../../utils/useBackLayer";

/** Whether this client view can switch to the full view (embedded, or a full editor to open). */
export function canSwitchToFullView(state: ClientViewState, onHome?: () => void): boolean {
  return Boolean(onHome) || state.capabilities.canOpenFullEditor;
}

export function switchToFullView(store: ClientViewStore, onHome?: () => void): void {
  if (onHome) {
    store.syncHostSelectionToFullView();
    onHome();
  } else store.openFullEditor();
}

export const SONG_COLOURS_ICON = "colour-custom.svg";

/** The song colours switch's icon: in colour while on, greyscale while off. */
export function songColoursIconClass(on: boolean): string {
  return `btnImg cv-opt-icon ${on ? "cv-color-icon" : "cv-mono-icon"}`;
}

export function toggleSongColours(): void {
  writePersistedSettings({ clientViewUseSongColours: readPersistedSettings().clientViewUseSongColours !== true });
}

interface MenuItem {
  id: string;
  label: string;
  image: string;
  show: boolean;
  /** Greyed-out but visible (legacy makeDisabled), e.g. Clear/Save on an empty list. */
  disabled?: boolean;
  /** Show the colour-coded attention dot on this item (see shared/TodoBadge). */
  dot?: TodoBadgeKind | null;
  /** Extra content over the icon (the active settings profile's badge). */
  overlay?: ReactNode;
  /** A switch: its state; choosing it keeps the menu open. */
  checked?: boolean;
  /** The icon's classes, when they tell the switch's state. */
  iconClass?: string;
  run: () => void;
}

export function MoreMenu({ onHome }: { onHome?: () => void }) {
  const store = useClientViewStore();
  const { t } = useLocalization();
  const state = useClientViewState();
  const [open, setOpen] = useState(false);
  useBackLayer(() => setOpen(false), { open });
  const profiles = useSettingsProfiles();
  const visibleProfiles = useVisibleSettingsProfiles(profiles);
  const profileName = useSettingsProfileName();
  const activeProfile = activeSettingsProfile(profiles);
  const useSongColours = useClientSongColours();
  const alwaysShowPlaylistActions = useAlwaysShowPlaylistActions();
  const rootRef = useRef<HTMLDivElement>(null);

  // Close on an outside click / tap (the legacy menu closes the same way).
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const caps = state.capabilities;
  const workingPlaylistVisible = state.optionsOpen && state.listMode === "playlist" && caps.canEditWorkingPlaylist;
  const showPlaylistActions = !isViewingRemoteDisplay(state) && (workingPlaylistVisible || alwaysShowPlaylistActions);
  // The options panel's first row ends with one of these (the panel rolls up by its grip).
  const fullViewSwitch = canSwitchToFullView(state, onHome);
  const rowEnd = fullViewSwitch ? "home" : "song-colours";
  const items: MenuItem[] = [
    // Account: the cloud-only affordances (canLogin is false for the host-gated
    // served client and the desktop embed).
    // Sign in anbd out disabled for now
    /*    
    { id: "signin", label: t("CvSignIn"), image: "enter.svg", show: caps.canLogin && !state.authed, run: () => store.openLoginDialog() },
    {
      id: "signout",
      label: state.leader ? `${t("CvSignOut")} (${state.leader.name})` : t("CvSignOut"),
      image: "exit.svg",
      show: caps.canLogin && state.authed,
      run: () => void store.logout(),
    },
*/
    {
      id: "clear-list",
      label: t("CvClearList"),
      image: "clear.svg",
      show: showPlaylistActions && caps.canEditWorkingPlaylist,
      disabled: state.playlist.length === 0,
      run: () => void store.clearPlaylist(),
    },
    {
      id: "save",
      label: t("CvSaveList"),
      image: "save.svg",
      show: showPlaylistActions && caps.canPersistPlaylist,
      disabled: state.playlist.length === 0,
      run: () => void store.openSaveDialog(),
    },
    {
      id: "message",
      label: t("CvProjectMessage"),
      image: "message.svg",
      show: caps.canProjectMessage && !isViewingRemoteDisplay(state),
      run: () => store.openMessageDialog(),
    },
    // Sessions hub — discover/attach + host controls live in the shared SessionsForm dialog.
    // App-mode only: Client mode is a fixed-source follower with no sessions hub.
    {
      id: "sessions",
      label: t("CvSessions"),
      image: "wifi.svg",
      show: canUseSessions(state),
      dot: clientViewTodoBadge(state, false),
      run: () => void store.openSessionsDialog(),
    },
    {
      id: "profiles",
      label: `${t("SettingsProfiles")}: ${profileName(activeProfile)}`,
      image: "user.svg",
      show: true,
      // The badge only tells people apart once there is more than one profile.
      overlay:
        visibleProfiles.length > 1 ? (
          <SettingsProfileBadge profile={activeProfile} name={profileName(activeProfile)} className="cv-more-profile-badge" />
        ) : undefined,
      run: () => store.openSettingsProfiles(),
    },
    {
      id: "song-colours",
      label: t("UseSongTextColours"),
      image: SONG_COLOURS_ICON,
      show: rowEnd !== "song-colours",
      checked: useSongColours,
      iconClass: songColoursIconClass(useSongColours),
      run: toggleSongColours,
    },
    {
      id: "home",
      label: t("CvSwitchUi"),
      image: "full-ui.svg",
      show: fullViewSwitch && rowEnd !== "home",
      dot: todoBadgeKind(state.syncStatus),
      run: () => switchToFullView(store, onHome),
    },
    { id: "about", label: t("CvAbout"), image: "about.svg", show: true, run: () => store.openAbout() },
    { id: "exit", label: t("CvExit"), image: "power.svg", show: state.canExit, run: () => void store.exitApp() },
  ];
  const visible = items.filter((item) => item.show);
  // The button's dot stands for its items' dots (Sessions before the full view, as in
  // clientViewTodoBadge): an item that ends the first row instead takes its own.
  const moreBadge = visible.find((item) => item.dot)?.dot ?? null;
  if (visible.length === 0) return null;

  const choose = (item: MenuItem) => {
    if (item.disabled) return;
    if (item.checked === undefined) setOpen(false);
    item.run();
  };

  return (
    <div className="cv-more" ref={rootRef}>
      <button
        type="button"
        data-tutorial-id="client-more-button"
        className="cv-iconbtn cv-more-btn"
        title={t("CvMore")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <img className="btnImg cv-opt-icon" src={icon("menu.svg")} alt="" />
        {moreBadge && <TodoBadge kind={moreBadge} label={t("CvActionNeeded")} />}
      </button>
      {open && (
        <div className="cv-more-menu" role="menu">
          {visible.map((item) => (
            <button
              key={item.id}
              data-tutorial-id={`client-more-${item.id}`}
              type="button"
              role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
              aria-checked={item.checked}
              className="cv-more-item"
              disabled={item.disabled}
              onClick={() => choose(item)}
              title={item.label}
            >
              <img className={item.iconClass ?? "btnImg cv-opt-icon"} src={icon(item.image)} alt="" />
              {item.overlay}
              {item.dot && <TodoBadge kind={item.dot} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
