/**
 * MoreMenu — the overflow menu (menu.svg) in the options-panel header, mirroring
 * the legacy index.html #btnMore dropdown (save / online / report /
 * power / about). Each item is gated off a capability so the same menu degrades
 * gracefully across the served, cloud and embedded contexts:
 *
 *   - Sync             → always (refresh backend-derived collections / follow)
 *   - Open full editor → capabilities.canOpenFullEditor (browser/desktop only)
 *   - Clear list       → playlist editor mode (confirm, disabled when empty)
 *   - Save list        → capabilities.canPersistPlaylist (leader/profile target)
 *   - About            → always
 *   - Exit             → state.canExit (native host shells only)
 *
 * Behaviour-only items dispatch a controller action; nothing here touches the
 * backend directly.
 */

import { useEffect, useRef, useState } from "react";
import { useClientViewState, useClientViewStore } from "../controller/ClientViewContext";
import { canUseSessions, clientViewTodoBadge, hasBackgroundSessionsFound } from "../controller/ClientViewStore";
import { TodoBadge } from "../../shared/TodoBadge";
import { todoBadgeKind, type TodoBadgeKind } from "../../state/syncStatusStore";
import { icon } from "./assets";
import { useLocalization } from "../../localization/LocalizationContext";

interface MenuItem {
  id: string;
  label: string;
  image: string;
  show: boolean;
  /** Greyed-out but visible (legacy makeDisabled), e.g. Clear/Save on an empty list. */
  disabled?: boolean;
  /** Show the colour-coded attention dot on this item (see shared/TodoBadge). */
  dot?: TodoBadgeKind | null;
  run: () => void;
}

export function MoreMenu({ onHome }: { onHome?: () => void }) {
  const store = useClientViewStore();
  const { t } = useLocalization();
  const state = useClientViewState();
  const [open, setOpen] = useState(false);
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
      show: caps.canEditWorkingPlaylist,
      disabled: state.playlist.length === 0,
      run: () => void store.clearPlaylist(),
    },
    // Sessions hub — discover/attach + host controls live in the shared SessionsForm dialog.
    // App-mode only: Client mode is a fixed-source follower with no sessions hub.
    {
      id: "sessions",
      label: t("CvSessions"),
      image: "wifi.svg",
      show: canUseSessions(state),
      dot: hasBackgroundSessionsFound(state) ? "other" : null,
      run: () => void store.openSessionsDialog(),
    },
    {
      id: "home",
      label: t("CvSwitchUi"),
      image: "full-ui.svg",
      show: Boolean(onHome) || caps.canOpenFullEditor,
      dot: todoBadgeKind(state.syncStatus),
      run: () => {
        if (onHome) {
          store.syncHostSelectionToFullView();
          onHome();
        } else store.openFullEditor();
      },
    },
    { id: "about", label: t("CvAbout"), image: "about.svg", show: true, run: () => store.openAbout() },
    { id: "exit", label: t("CvExit"), image: "power.svg", show: state.canExit, run: () => void store.exitApp() },
  ];
  const visible = items.filter((item) => item.show);
  const moreBadge = clientViewTodoBadge(state);
  if (visible.length === 0) return null;

  const choose = (item: MenuItem) => {
    if (item.disabled) return;
    setOpen(false);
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
              role="menuitem"
              className="cv-more-item"
              disabled={item.disabled}
              onClick={() => choose(item)}
              title={item.label}
            >
              <img className="btnImg cv-opt-icon" src={icon(item.image)} alt="" />
              {item.dot && <TodoBadge kind={item.dot} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
