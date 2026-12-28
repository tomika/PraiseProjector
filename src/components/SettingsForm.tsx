import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { useDialogResize } from "../hooks/useDialogResize";
import { useUnsavedChanges } from "../hooks/useUnsavedChanges";
import CloudSyncSettings from "./settings/CloudSyncSettings";
import GeneralSettings from "./settings/GeneralSettings";
import ProjectingSettings from "./settings/ProjectingSettings";
import SearchingSettings from "./settings/SearchingSettings";
import LeadersSettings from "./settings/LeadersSettings";
import PlaylistSettings from "./settings/PlaylistSettings";
import SectionsSettings from "./settings/SectionsSettings";
import WebServerSettings from "./settings/WebServerSettings";
import NetDisplaySettings from "./settings/NetDisplaySettings";
import ImagesSettings from "./settings/ImagesSettings";
import AboutSettings from "./settings/AboutSettings";
import ChordProStylesSettings from "./settings/ChordProStylesSettings";
import ClientViewSettings from "./settings/ClientViewSettings";
import HardwareControlSettings from "./settings/HardwareControlSettings";
import PerformanceSettings from "./settings/PerformanceSettings";
import ScoreSettings from "./settings/ScoreSettings";
import ImportSettings from "./settings/ImportSettings";
import ClientsSettings from "./settings/ClientsSettings";
import McpSettings, { isMcpRuntimeAvailable } from "./settings/McpSettings";
import ProfilesSettings from "./settings/ProfilesSettings";
import { useSettingsProfilesDraft } from "./settings/profiles/useSettingsProfilesDraft";
import { SettingsProfileBadge } from "../shared/SettingsProfilesDialog";
import SettingsSearch, { type SettingsSearchResult } from "./settings/SettingsSearch";
import { Leader } from "../../db-common";
import { v4 as uuidv4 } from "uuid";
import "./DialogChrome.css";
import "./SettingsForm.css";
import { useSettings } from "../hooks/useSettings";
import { useVisibleSettingsProfiles } from "../hooks/useSettingsProfiles";
import { useDatabase } from "../hooks/useDatabase";
import { useTooltips } from "../localization/TooltipContext";
import { useLocalization, type LanguageSetting, type StringKey } from "../localization/LocalizationContext";
import { useAuth } from "../contexts/AuthContext";
import { useTheme, type ThemeSetting } from "../contexts/ThemeContext";
import { useUpdate } from "../contexts/UpdateContext";
import { useMessageBox } from "../contexts/MessageBoxContext";
import { TypesenseClient } from "../../common/typesense-client";
import { isWebServerRuntimeAvailable } from "../services/webServerBridge";
import { shutdownHostDevicePpd } from "../services/hostDevicePpd";
import { getAssetPath } from "../utils/assetPath";
import { useBackLayer } from "../utils/useBackLayer";

interface SettingsFormProps {
  onClose: () => void;
  initialTab?: string;
  initialLeaderId?: string | null;
  /** Id of a settings control to reveal and highlight on open, like a settings search hit. */
  initialField?: string;
  onOpenLogs?: () => void;
}

function normalizeSettingsTab(tab: string | undefined, hasWebServerRuntime: boolean = isWebServerRuntimeAvailable()): string {
  const validTabs = new Set([
    "general",
    "profiles",
    "client-view",
    "hardware-control",
    "performance",
    "searching",
    "projecting",
    "images",
    "leaders",
    "playlist",
    "sections",
    "chordpro-styles",
    "score",
    "import",
    "clients",
    "about",
    "cloud-sync",
    ...(hasWebServerRuntime ? ["webserver", "netdisplay"] : []),
    ...(isMcpRuntimeAvailable() ? ["mcp"] : []),
  ]);
  if (tab && validTabs.has(tab)) {
    return tab;
  }
  return "general";
}

type SettingsTabId =
  | "general"
  | "profiles"
  | "searching"
  | "performance"
  | "hardware-control"
  | "import"
  | "projecting"
  | "chordpro-styles"
  | "sections"
  | "score"
  | "images"
  | "client-view"
  | "leaders"
  | "playlist"
  | "clients"
  | "webserver"
  | "netdisplay"
  | "mcp"
  | "cloud-sync"
  | "about";

interface SettingsTabGroup {
  readonly id: string;
  readonly label?: StringKey;
  readonly tabs: readonly { readonly id: SettingsTabId; readonly label: StringKey; readonly icon: string }[];
}

/** The tabs, grouped: a sidebar in a wide dialog, one scrolling row in a narrow one. */
const SETTINGS_TAB_GROUPS: readonly SettingsTabGroup[] = [
  {
    id: "application",
    label: "SettingsGroupApplication",
    tabs: [
      { id: "general", label: "SettingsPageGeneral", icon: "fa-cog" },
      { id: "profiles", label: "SettingsPageProfiles", icon: "fa-user-circle" },
      { id: "performance", label: "SettingsPagePerformance", icon: "fa-tachometer" },
      { id: "hardware-control", label: "SettingsPageHardwareControl", icon: "fa-keyboard-o" },
    ],
  },
  {
    id: "database",
    label: "SettingsGroupDatabase",
    tabs: [
      { id: "leaders", label: "SettingsPageLeaders", icon: "fa-users" },
      { id: "playlist", label: "SettingsPagePlaylist", icon: "fa-list" },
      { id: "cloud-sync", label: "SettingsPageCloudSync", icon: "fa-cloud" },
      { id: "searching", label: "SettingsPageSearching", icon: "fa-search" },
      { id: "import", label: "SettingsPageImport", icon: "fa-camera" },
    ],
  },
  {
    id: "display",
    label: "SettingsGroupDisplay",
    tabs: [
      { id: "projecting", label: "SettingsPageProjecting", icon: "fa-television" },
      { id: "chordpro-styles", label: "SettingsPageChordProStyles", icon: "fa-paint-brush" },
      { id: "sections", label: "SettingsPageSections", icon: "fa-list-ol" },
      { id: "score", label: "SettingsPageScore", icon: "fa-music" },
      { id: "images", label: "SettingsPageImages", icon: "fa-picture-o" },
      { id: "client-view", label: "SettingsPageClientView", icon: "fa-mobile" },
    ],
  },
  {
    id: "network",
    label: "SettingsGroupNetwork",
    tabs: [
      { id: "webserver", label: "SettingsPageWebServer", icon: "fa-globe" },
      { id: "clients", label: "SettingsPageClients", icon: "fa-handshake-o" },
      { id: "netdisplay", label: "SettingsPageNetDisplay", icon: "fa-desktop" },
      { id: "mcp", label: "SettingsPageMcp", icon: "fa-magic" },
    ],
  },
  { id: "about", tabs: [{ id: "about", label: "SettingsPageAbout", icon: "fa-info-circle" }] },
];

const SETTINGS_TABS = SETTINGS_TAB_GROUPS.flatMap((group) => group.tabs);

/** Below this dialog width the tabs form one scrolling row instead of a sidebar. */
const HORIZONTAL_NAV_MAX_WIDTH = 640;

/** Up to this window width the dialog always fills the window (see the CSS). */
const MOBILE_MAX_WIDTH = 768;

/**
 * The dialog opens maximized when 50 x 37.5 rem does not fit 90% of the window.
 * Its default height (see the CSS) is larger, but just gets capped on such windows.
 */
function isSmallScreen() {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return window.innerWidth * 0.9 < 50 * rem || window.innerHeight * 0.9 < 37.5 * rem;
}

/** Moves a positioned floating dialog back inside the window. */
function clampDialog(dialog: HTMLElement) {
  const left = parseFloat(dialog.style.left) || 0;
  const top = parseFloat(dialog.style.top) || 0;
  const newLeft = Math.max(0, Math.min(window.innerWidth - dialog.offsetWidth, left));
  const newTop = Math.max(0, Math.min(window.innerHeight - dialog.offsetHeight, top));
  if (newLeft !== left) dialog.style.left = `${newLeft}px`;
  if (newTop !== top) dialog.style.top = `${newTop}px`;
}

/** The sidebar shows only its icons; remembered on this device. */
const NAV_COLLAPSED_KEY = "pp-settings-nav-collapsed";

function readNavCollapsed() {
  try {
    return localStorage.getItem(NAV_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

const SettingsForm: React.FC<SettingsFormProps> = ({ onClose, initialTab, initialLeaderId, initialField, onOpenLogs }) => {
  useUnsavedChanges(true);
  const { settings, initialSettings, updateSetting, saveSettings, revertSettings, resetSettingsToDefaults, replaceSettings, getDefaultSettings } =
    useSettings();
  const profilesDraft = useSettingsProfilesDraft(settings, replaceSettings, updateSetting, getDefaultSettings);
  const visibleProfiles = useVisibleSettingsProfiles(profilesDraft.state, settings?.showDisconnectedGuestProfiles, [
    profilesDraft.editingId,
    profilesDraft.pendingActiveId,
  ]).filter((profile) => !profilesDraft.guestCopiesToRemove.has(profile.id));
  const { leaders, setLeaders, saveLeaders, revertLeaders } = useDatabase();
  const { tt } = useTooltips();
  const { t, languageSetting, setLanguageSetting } = useLocalization();
  const theme = useTheme();
  /** Theme and language as they were before the first reset of this dialog (applied live), for Cancel. */
  const liveChoicesBeforeReset = useRef<{ theme: ThemeSetting; language: LanguageSetting } | null>(null);
  const { isGuest, username } = useAuth();
  const { hasUpdate } = useUpdate();
  const { showMessage, showConfirmAsync } = useMessageBox();
  const [hasWebServerRuntime, setHasWebServerRuntime] = useState(() => isWebServerRuntimeAvailable());
  const [activeTab, setActiveTab] = useState(() => normalizeSettingsTab(initialTab, hasWebServerRuntime));
  const [selectedLeaderId, setSelectedLeaderId] = useState<string | null>(initialLeaderId ?? null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const draggedRef = useRef(false);
  const [isMobile, setIsMobile] = useState(() => window.innerWidth <= MOBILE_MAX_WIDTH);
  const [saving, setSaving] = useState(false);
  const [isMaximized, setIsMaximized] = useState(isSmallScreen);
  const { handleResizeMouseDown } = useDialogResize(dialogRef, { disabled: isMobile || isMaximized });
  const navRef = useRef<HTMLElement>(null);
  const [searchResult, setSearchResult] = useState<SettingsSearchResult | null>(null);
  const [horizontalNav, setHorizontalNav] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(readNavCollapsed);
  const toggleNavCollapsed = () => {
    const collapsed = !navCollapsed;
    setNavCollapsed(collapsed);
    try {
      localStorage.setItem(NAV_COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch {
      // Not persisted: the toggle still works for this session.
    }
  };
  const tabAvailable = (tab: SettingsTabId) =>
    tab === "webserver" || tab === "netdisplay" ? hasWebServerRuntime : tab === "mcp" ? isMcpRuntimeAvailable() : true;

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth <= MOBILE_MAX_WIDTH);
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  // A narrow dialog gets the scrolling row. The dialog element exists only once
  // the settings have loaded.
  const settingsLoaded = !!settings;
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setHorizontalNav(dialog.clientWidth < HORIZONTAL_NAV_MAX_WIDTH));
    observer.observe(dialog);
    return () => observer.disconnect();
  }, [settingsLoaded]);

  // The secondary footer buttons drop their labels only when the footer
  // cannot hold them. Measured with the labels shown, anew at every change: the
  // font size, and so the width they need, follows the window.
  const footerRef = useRef<HTMLDivElement>(null);
  const footerLabelsKey = [t("Logs"), t("ResetToDefaults"), t("ExitApp")].join("|");
  useLayoutEffect(() => {
    const footer = footerRef.current;
    if (!footer) return;
    const update = () => {
      footer.classList.remove("compact");
      const style = getComputedStyle(footer);
      const gap = parseFloat(style.columnGap) || 0;
      const children = Array.from(footer.children) as HTMLElement[];
      const content = children.reduce(
        (sum, child) => sum + (child.classList.contains("settings-footer-spacer") ? 0 : child.getBoundingClientRect().width),
        0
      );
      const needed = content + gap * Math.max(0, children.length - 1) + (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      footer.classList.toggle("compact", needed > footer.clientWidth + 0.5);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(footer);
    return () => observer.disconnect();
  }, [settingsLoaded, footerLabelsKey]);

  // Keep the active tab visible in the scrolling row (and in a long sidebar).
  useEffect(() => {
    navRef.current?.querySelector(".settings-nav-item.active")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTab, horizontalNav]);

  // Auto-select first leader if none selected - using setTimeout to avoid synchronous setState warning
  useEffect(() => {
    if (leaders.items.length > 0 && selectedLeaderId === null) {
      const firstLeader = leaders.items[0];
      if (firstLeader) {
        const timerId = setTimeout(() => {
          setSelectedLeaderId(firstLeader.id);
        }, 0);
        return () => clearTimeout(timerId);
      }
    }
  }, [leaders, selectedLeaderId]);

  useEffect(() => {
    const refresh = () => setHasWebServerRuntime(isWebServerRuntimeAvailable());
    refresh();
    const timeout = window.setTimeout(refresh, 100);
    return () => window.clearTimeout(timeout);
  }, []);

  useEffect(() => {
    setActiveTab(normalizeSettingsTab(initialTab, hasWebServerRuntime));
    setSearchResult(null);
  }, [initialTab, hasWebServerRuntime]);

  useEffect(() => {
    if (!initialField || !settingsLoaded) return;
    const control = dialogRef.current?.querySelector<HTMLElement>(`#${CSS.escape(initialField)}`);
    const pane = control?.closest<HTMLElement>("[data-settings-tab]");
    const tab = pane?.dataset.settingsTab;
    if (!control || !tab) return;
    setActiveTab(tab);
    setSearchResult({
      tab,
      category: pane.dataset.settingsCategory ?? "",
      label: "",
      target: control.closest<HTMLElement>(".form-group") ?? control,
    });
    control.focus({ preventScroll: true });
  }, [initialField, settingsLoaded]);

  useEffect(() => {
    if (initialLeaderId !== undefined) {
      setSelectedLeaderId(initialLeaderId);
    }
  }, [initialLeaderId]);

  // Place the floating dialog: centered until the user drags it, then where they
  // left it. A maximized one is left alone, so restoring returns to that place.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || isMobile || isMaximized) return;

    const placeDialog = () => {
      // A size set by the resize handle must not outgrow a shrunken window.
      if (parseFloat(dialog.style.width) > window.innerWidth) dialog.style.width = `${window.innerWidth}px`;
      if (parseFloat(dialog.style.height) > window.innerHeight) dialog.style.height = `${window.innerHeight}px`;
      if (draggedRef.current) {
        clampDialog(dialog);
        return;
      }
      dialog.style.left = `${Math.max(0, (window.innerWidth - dialog.offsetWidth) / 2)}px`;
      dialog.style.top = `${Math.max(0, (window.innerHeight - dialog.offsetHeight) / 2)}px`;
    };

    placeDialog();
    window.addEventListener("resize", placeDialog);
    return () => window.removeEventListener("resize", placeDialog);
  }, [isMobile, isMaximized, settingsLoaded]);

  // Clamp the floating dialog within the viewport when its size changes (e.g. due to font-size change).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || isMobile || isMaximized || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      if (!dialog.style.left && !dialog.style.top) return; // not yet positioned
      clampDialog(dialog);
    });

    observer.observe(dialog);
    return () => observer.disconnect();
  }, [isMobile, isMaximized, settingsLoaded]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (isMobile || isMaximized || !dialogRef.current) return;
    // Primary button only, and not on the header's own controls.
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, select")) return;

    const rect = dialogRef.current.getBoundingClientRect();
    setDragOffset({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    });
    setIsDragging(true);
  };

  useEffect(() => {
    if (!isDragging) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!dialogRef.current) return;
      draggedRef.current = true;

      // Keep dialog within viewport
      const maxLeft = window.innerWidth - dialogRef.current.offsetWidth;
      const maxTop = window.innerHeight - dialogRef.current.offsetHeight;

      dialogRef.current.style.left = `${Math.max(0, Math.min(maxLeft, e.clientX - dragOffset.x))}px`;
      dialogRef.current.style.top = `${Math.max(0, Math.min(maxTop, e.clientY - dragOffset.y))}px`;
    };

    const handleMouseUp = () => setIsDragging(false);

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isDragging, dragOffset]);

  const editingProfile = profilesDraft.state.profiles.find((profile) => profile.id === profilesDraft.editingId);

  const handleCancel = () => {
    // Revert all changes and close
    revertSettings();
    revertLeaders();
    // A reset applied theme and language live: Cancel takes them back too.
    const beforeReset = liveChoicesBeforeReset.current;
    if (beforeReset) {
      theme.setThemeSetting(beforeReset.theme);
      setLanguageSetting(beforeReset.language);
    }
    onClose();
  };
  useBackLayer(handleCancel);

  if (!settings) {
    return <div>Loading...</div>;
  }

  const handleOk = async () => {
    // Validate typesense if user just switched to it
    setSaving(true);
    try {
      if (settings.searchMethod === "typesense" && initialSettings?.searchMethod !== "typesense") {
        const error = await TypesenseClient.verifyConnection(settings.typesenseUrl, settings.typesenseApiKey);
        if (error) {
          if (error === "unhealthy") {
            showMessage(t("TypesenseValidationTitle"), t("TypesenseValidationUnhealthy"));
          } else {
            showMessage(t("TypesenseValidationTitle"), error);
          }
          return;
        }
      }
      // The active profile's settings go to pp-settings; the other profiles' values,
      // and the profile to activate, are stored after that.
      const profilesCommit = profilesDraft.prepareCommit();
      await saveSettings(profilesCommit?.activeSettings);
      profilesCommit?.finalize();
      await saveLeaders();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleResetToDefaults = async () => {
    const confirmed = await showConfirmAsync(t("ResetSettingsConfirmTitle"), t("ResetSettingsConfirm"), {
      confirmText: t("ResetToDefaults"),
      confirmDanger: true,
    });
    if (!confirmed) return;
    resetSettingsToDefaults();
    // Theme and language of the active profile are live choices owned by their
    // own contexts (the General tab shows those, not the draft): reset them there.
    if (profilesDraft.editingId === profilesDraft.activeId) {
      liveChoicesBeforeReset.current ??= { theme: theme.themeSetting, language: languageSetting };
      const defaults = getDefaultSettings();
      theme.setThemeSetting(defaults.theme);
      setLanguageSetting(defaults.language);
    }
  };

  const handleExitApp = async () => {
    const confirmed = await showConfirmAsync(t("ExitAppConfirmTitle"), t("ExitAppConfirm"), {
      confirmText: t("ExitApp"),
      confirmDanger: true,
    });
    if (!confirmed) return;
    try {
      await shutdownHostDevicePpd();
    } catch (error) {
      console.warn("SettingsForm", "PPD shutdown before app exit failed", error);
    }
    try {
      await Promise.resolve(window.hostDevice?.exit?.());
    } catch (error) {
      console.warn("SettingsForm", "Native app exit failed", error);
    }
  };

  const handleAddLeader = (name: string) => {
    const newLeader = new Leader(uuidv4(), name); // Leader constructor is (id, name, version)
    const newLeaders = leaders.clone();
    newLeaders.add(newLeader);
    setLeaders(newLeaders);
    setSelectedLeaderId(newLeader.id);
    if (isGuest) {
      saveLeaders(newLeaders).catch((error) => {
        console.error("Settings", "Failed to save guest leaders", error);
      });
    }
  };

  const handleRemoveLeader = () => {
    if (selectedLeaderId !== null) {
      const leaderToRemove = leaders.find(selectedLeaderId);
      if (leaderToRemove) {
        const newLeaders = leaders.clone();
        newLeaders.remove(leaderToRemove);
        setLeaders(newLeaders);
        const firstLeader = newLeaders.items[0];
        setSelectedLeaderId(newLeaders.items.length > 0 && firstLeader ? firstLeader.id : null);
        if (isGuest) {
          saveLeaders(newLeaders).catch((error) => {
            console.error("Settings", "Failed to save guest leaders", error);
          });
        }
      }
    }
  };

  const renderTabContent = () => {
    const tabs = {
      general: (
        <GeneralSettings settings={settings} updateSetting={updateSetting} editingOtherProfile={profilesDraft.editingId !== profilesDraft.activeId} />
      ),
      profiles: (
        <ProfilesSettings
          draft={profilesDraft}
          profiles={visibleProfiles}
          leaders={leaders.items.map((leader) => ({ id: leader.id, name: leader.name }))}
          currentUser={username}
          showDisconnectedGuests={settings.showDisconnectedGuestProfiles}
          onShowDisconnectedGuestsChange={(show) => updateSetting("showDisconnectedGuestProfiles", show)}
          shareSource={settings.settingsProfilesShareSource}
          onShareSourceChange={(source) => updateSetting("settingsProfilesShareSource", source)}
        />
      ),
      "client-view": <ClientViewSettings settings={settings} updateSetting={updateSetting} />,
      "hardware-control": <HardwareControlSettings settings={settings} updateSetting={updateSetting} isActive={activeTab === "hardware-control"} />,
      performance: <PerformanceSettings settings={settings} updateSetting={updateSetting} />,
      searching: <SearchingSettings settings={settings} updateSetting={updateSetting} />,
      projecting: <ProjectingSettings settings={settings} updateSetting={updateSetting} />,
      leaders: (
        <LeadersSettings
          settings={settings}
          updateSetting={updateSetting}
          leaders={leaders}
          selectedLeaderId={selectedLeaderId}
          onSelectedLeaderChange={setSelectedLeaderId}
          onAddLeader={handleAddLeader}
          onRemoveLeader={handleRemoveLeader}
          isGuest={isGuest}
        />
      ),
      playlist: <PlaylistSettings settings={settings} updateSetting={updateSetting} />,
      sections: <SectionsSettings settings={settings} updateSetting={updateSetting} />,
      "chordpro-styles": <ChordProStylesSettings settings={settings} updateSetting={updateSetting} />,
      score: <ScoreSettings settings={settings} updateSetting={updateSetting} />,
      import: <ImportSettings settings={settings} updateSetting={updateSetting} isActive={activeTab === "import"} />,
      images: <ImagesSettings settings={settings} updateSetting={updateSetting} />,
      clients: <ClientsSettings settings={settings} updateSetting={updateSetting} />,
      webserver: <WebServerSettings settings={settings} updateSetting={updateSetting} />,
      netdisplay: <NetDisplaySettings settings={settings} updateSetting={updateSetting} />,
      mcp: <McpSettings settings={settings} updateSetting={updateSetting} />,
      "cloud-sync": <CloudSyncSettings settings={settings} updateSetting={updateSetting} />,
      about: <AboutSettings />,
    };

    return (
      <div className="settings-tab-content p-3">
        {SETTINGS_TABS.map(({ id, label }) => (
          <div
            key={id}
            className={`settings-tab-pane ${activeTab === id ? "active" : ""}`}
            data-settings-tab={id}
            data-settings-category={tabAvailable(id) ? t(label) : undefined}
          >
            {tabs[id]}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="settings-modal-backdrop">
      <div
        ref={dialogRef}
        className={`settings-modal-dialog${isMaximized ? " maximized" : ""}${horizontalNav ? " narrow" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="settings-modal-header" onMouseDown={handleMouseDown}>
          <h5 className="settings-modal-title">{t("Settings")}</h5>
          {editingProfile && visibleProfiles.length > 1 && (
            <label className="settings-profile-picker" title={t("SettingsProfileEditingHint")}>
              <SettingsProfileBadge profile={editingProfile} name={editingProfile.name || t("SettingsProfileDefaultName")} />
              <span className="visually-hidden">{t("SettingsProfileEditing")}</span>
              <select
                className="form-select form-select-sm"
                data-tutorial-id="settings-profile-editing"
                aria-label={t("SettingsProfileEditing")}
                value={profilesDraft.editingId}
                onChange={(e) => profilesDraft.setEditing(e.target.value)}
              >
                {visibleProfiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name || t("SettingsProfileDefaultName")}
                    {profile.id === profilesDraft.activeId ? ` (${t("SettingsProfileActive")})` : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="settings-header-buttons">
            {!isMobile && (
              <button
                type="button"
                className={`btn-header-maximize${isMaximized ? " active" : ""}`}
                onClick={() => setIsMaximized(!isMaximized)}
                aria-label={t(isMaximized ? "RestoreWindow" : "MaximizeWindow")}
                title={t(isMaximized ? "RestoreWindow" : "MaximizeWindow")}
              >
                <i className={`fa ${isMaximized ? "fa-window-restore" : "fa-window-maximize"}`}></i>
              </button>
            )}
            <button type="button" className="btn-close" onClick={handleCancel} aria-label={t("Close")}></button>
          </div>
        </div>
        <div className="settings-modal-body">
          <div className={`settings-sidebar${!horizontalNav && navCollapsed ? " collapsed" : ""}`}>
            <nav
              ref={navRef}
              className={`settings-nav ${horizontalNav ? "horizontal" : "vertical"}`}
              role="tablist"
              aria-orientation={horizontalNav ? "horizontal" : "vertical"}
            >
              {SETTINGS_TAB_GROUPS.map((group) => {
                const groupTabs = group.tabs.filter((tab) => tabAvailable(tab.id));
                if (groupTabs.length === 0) return null;
                return (
                  <div className="settings-nav-group" key={group.id} role="presentation">
                    {group.label && <div className="settings-nav-group-title">{t(group.label)}</div>}
                    {groupTabs.map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={activeTab === tab.id}
                        className={`settings-nav-item${activeTab === tab.id ? " active" : ""}`}
                        title={t(tab.label)}
                        onClick={() => {
                          setActiveTab(tab.id);
                          setSearchResult(null);
                        }}
                      >
                        <i className={`fa ${tab.icon} fa-fw`} aria-hidden="true"></i>
                        <span className="settings-nav-label">{t(tab.label)}</span>
                        {tab.id === "about" && hasUpdate && <span className="update-dot update-dot-inline ms-1" />}
                      </button>
                    ))}
                  </div>
                );
              })}
            </nav>
            {!horizontalNav && (
              <button
                type="button"
                className="settings-nav-toggle"
                onClick={toggleNavCollapsed}
                title={t(navCollapsed ? "SettingsNavExpand" : "SettingsNavCollapse")}
                aria-label={t(navCollapsed ? "SettingsNavExpand" : "SettingsNavCollapse")}
                aria-expanded={!navCollapsed}
              >
                <i className={`fa ${navCollapsed ? "fa-angle-double-right" : "fa-angle-double-left"} fa-fw`} aria-hidden="true"></i>
              </button>
            )}
            <SettingsSearch
              dialogRef={dialogRef}
              activeTab={activeTab}
              collapsed={!horizontalNav && navCollapsed}
              onExpand={toggleNavCollapsed}
              selected={searchResult}
              onSelect={(result) => {
                setSearchResult(result);
                if (result?.tab) setActiveTab(result.tab);
              }}
            />
          </div>
          {renderTabContent()}
        </div>
        <div ref={footerRef} className="settings-modal-footer" data-settings-category={t("Settings")}>
          {(!!window.electronAPI?.logs || onOpenLogs) && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary settings-log-button"
              onClick={() => {
                if (window.electronAPI?.logs) {
                  window.electronAPI.logs.openWindow();
                } else {
                  onOpenLogs?.();
                }
                onClose();
              }}
              title={t("ViewBackendLogs")}
              aria-label={t("Logs")}
            >
              <i className="fa fa-terminal" aria-hidden="true"></i>
              <span className="settings-footer-label">{t("Logs")}</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-outline-danger settings-reset-button"
            onClick={handleResetToDefaults}
            title={t("ResetToDefaults")}
            aria-label={t("ResetToDefaults")}
          >
            <i className="fa fa-undo" aria-hidden="true"></i>
            <span className="settings-footer-label">{t("ResetToDefaults")}</span>
          </button>
          {!window.electronAPI && typeof window.hostDevice?.exit === "function" && (
            <button type="button" className="btn btn-sm settings-exit-button" onClick={handleExitApp} title={t("ExitApp")} aria-label={t("ExitApp")}>
              <img src={getAssetPath("images/power.svg")} alt="" className="settings-exit-icon" />
              <span className="settings-footer-label">{t("ExitApp")}</span>
            </button>
          )}
          <div className="settings-footer-spacer"></div>
          <button type="button" className="btn btn-sm btn-secondary" title={tt("settings_cancel")} onClick={handleCancel}>
            {t("Cancel")}
          </button>
          <button type="button" className="btn btn-sm btn-primary settings-ok-button" title={tt("settings_ok")} onClick={handleOk} disabled={saving}>
            {saving && <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>}
            {t("OK")}
          </button>
        </div>
        {!isMobile && !isMaximized && <div className="dialog-resize-handle" onMouseDown={handleResizeMouseDown} />}
      </div>
    </div>
  );
};

export default SettingsForm;
