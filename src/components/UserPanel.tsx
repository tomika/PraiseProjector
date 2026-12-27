import React, { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { Icon, IconType } from "../services/IconService";
import { useLeader } from "../contexts/LeaderContext";
import { isLocalDatabaseSwitchError, useAuth } from "../contexts/AuthContext";
import { useMessageBox } from "../contexts/MessageBoxContext";
import { useLocalization } from "../localization/LocalizationContext";
import { useTooltips } from "../localization/TooltipContext";
import { cloudApi, isCloudApiErrorKind } from "../../common/cloudApi";
import { useSettings } from "../hooks/useSettings";
import { Database } from "../../db-common/Database";
import AuthDialog from "./AuthDialog";
import { suppressCloudNetworkToast } from "../utils/cloudNetworkToastSuppression";
import { setSyncStatus } from "../state/syncStatusStore";
import { SETTINGS_PROFILES_CLOUD_CHANGED_EVENT, countPendingSettingsProfileChanges } from "../services/settingsProfileCloud/accountProfiles";
import { HELD_SONGS_CHANGED_EVENT, HeldSongRef, pruneHeldSongAcknowledgements, unacknowledgedHeldSongs } from "../state/heldSongsStore";
import { useUpdate } from "../contexts/UpdateContext";
import { requestTutorialContinueWhenUnblocked } from "../tutorial/tutorialEvents";
import { deriveFullViewPpdFollowUi } from "../services/ppdFollowUi";
import { useTheme } from "../contexts/ThemeContext";
import { useSettingsProfiles, useVisibleSettingsProfiles } from "../hooks/useSettingsProfiles";
import { SettingsProfileBadge, SettingsProfilesDialog, useSettingsProfileName } from "../shared/SettingsProfilesDialog";
import type { SettingsProfile } from "../services/settingsProfileModel";

const MIN_PEEK_INTERVAL_SECONDS = 10;
const PEEK_POLL_TICK_MS = 1000; // check every second whether it's time to query

interface UserPanelProps {
  onOpenLeaderSettings?: (leaderId: string | null) => void;
  onOpenSessions?: () => void;
  onSyncClick?: (continueTutorialAfterSync?: boolean) => void;
  onRemoteChangeCountChange?: (count: number) => void;
  onExportDatabase?: () => void;
  onImportDatabase?: () => void;
  onReplaceDatabase?: () => void;
  onSettingsClick?: (initialTab?: string) => void;
  onSongCheckClick?: () => void;
  following?: boolean;
  ppdLeaderModeAvailable?: boolean;
  ppdLeaderMode?: boolean;
  onTogglePpdLeaderMode?: () => void;
}

const UserPanel: React.FC<UserPanelProps> = ({
  onOpenLeaderSettings,
  onOpenSessions,
  onSyncClick,
  onRemoteChangeCountChange,
  onExportDatabase,
  onImportDatabase,
  onReplaceDatabase,
  onSettingsClick,
  onSongCheckClick,
  following = false,
  ppdLeaderModeAvailable = false,
  ppdLeaderMode = false,
  onTogglePpdLeaderMode,
}) => {
  const { selectedLeader, setSelectedLeaderId, allLeaders } = useLeader();
  const {
    authStatus,
    networkUnavailable,
    isGuest,
    isAuthenticated,
    isLoading: isAuthLoading,
    username,
    user,
    logout,
    login,
    commitSession,
    setOnLoginSuccess,
  } = useAuth();
  const { settings } = useSettings();
  const { hasUpdate } = useUpdate();
  const { showMessage, showConfirmAsync } = useMessageBox();
  const { t } = useLocalization();
  const { tt, tl } = useTooltips();
  const [showAuthDialog, setShowAuthDialog] = useState(false);
  const [authDialogInitialUsername, setAuthDialogInitialUsername] = useState("");
  const [showSyncMenu, setShowSyncMenu] = useState(false);
  const [pendingSongCount, setPendingSongCount] = useState(0);
  // The user's own versions held back on the way to the public list (only with
  // the setting on); informational, so shown apart from pendingSongCount.
  const [heldSongs, setHeldSongs] = useState<HeldSongRef[]>([]);
  // Bumped when an acknowledgement (kept outside React) changes the count.
  const [, setHeldAcknowledgements] = useState(0);
  const [cloudDbVersion, setCloudDbVersion] = useState<number | null>(null);
  const [localDbVersion, setLocalDbVersion] = useState(0);
  const [updatedSongCount, setUpdatedSongCount] = useState(0);
  const [updatedProfileCount, setUpdatedProfileCount] = useState(0);
  // The signed-in account's settings profile changes waiting for upload.
  const [pendingSettingsProfileCount, setPendingSettingsProfileCount] = useState(() => countPendingSettingsProfileChanges());
  const [cloudAuthFailed, setCloudAuthFailed] = useState(false);
  const lastPeekedLocalDbVersionRef = useRef<number | null>(null);
  const syncMenuRef = useRef<HTMLDivElement>(null);
  const lastPeekCheckRef = useRef(0);
  const peekRequestRef = useRef(0);
  // Tracks which action to perform after successful login (null = none).
  const pendingActionAfterLoginRef = useRef<(() => void) | null>(null);
  const deferredPostLoginActionRef = useRef<(() => void) | null>(null);
  const continueTutorialOnAuthCancelRef = useRef(false);
  // Keep refs to the latest callbacks so deferred calls after login
  // always use the re-rendered callback with fresh auth state.
  const onSyncClickRef = useRef(onSyncClick);
  const onSongCheckClickRef = useRef(onSongCheckClick);

  useEffect(() => {
    onSyncClickRef.current = onSyncClick;
    onSongCheckClickRef.current = onSongCheckClick;
  }, [onSyncClick, onSongCheckClick]);

  useEffect(() => {
    // Execute deferred actions only after auth state is fully settled.
    // This avoids a race where sync is retriggered before isAuthenticated updates,
    // which would reopen the auth dialog unnecessarily.
    if (!deferredPostLoginActionRef.current) return;
    if (isAuthLoading || !isAuthenticated) return;

    const action = deferredPostLoginActionRef.current;
    deferredPostLoginActionRef.current = null;
    setTimeout(() => action?.(), 0);
  }, [isAuthLoading, isAuthenticated]);

  const showHeldSongs = !!settings?.showHeldSongs;
  const peekIntervalSeconds = Math.max(MIN_PEEK_INTERVAL_SECONDS, (settings?.serverPeekIntervalMinutes ?? 60) * 60);
  const peekIntervalMs = peekIntervalSeconds * 1000;

  // Keep cloudApi's peek cache TTL in sync with the user-configured interval.
  useEffect(() => {
    // Set TTL slightly shorter than the interval to ensure the cache expires before we check it again.
    cloudApi.setPeekCacheTtl(Math.max(1000, peekIntervalMs - 100));
  }, [peekIntervalMs]);

  const fetchPeek = useCallback(
    async (options?: { force?: boolean }) => {
      const requestId = ++peekRequestRef.current;
      const shouldInvalidateCache = options?.force || lastPeekedLocalDbVersionRef.current !== localDbVersion;
      if (shouldInvalidateCache) {
        cloudApi.invalidatePeekCache();
      }

      try {
        const peek = await cloudApi.fetchPeek(true, showHeldSongs);
        if (requestId !== peekRequestRef.current) return;
        setPendingSongCount(peek.pendingSongCount ?? 0);
        // An older server leaves the field out: then nothing is known, prune nothing.
        if (showHeldSongs && peek.heldSongs) pruneHeldSongAcknowledgements(peek.heldSongs);
        setHeldSongs(showHeldSongs ? (peek.heldSongs ?? []) : []);
        setCloudDbVersion(peek.dbVersion ?? null);
        setCloudAuthFailed(false);
        lastPeekedLocalDbVersionRef.current = localDbVersion;
      } catch (error) {
        if (requestId !== peekRequestRef.current) return;
        // Only flag cloud auth failed for explicit auth failures.
        if (isCloudApiErrorKind(error, "auth") && isAuthenticated && !isAuthLoading) {
          setCloudAuthFailed(true);
        } else {
          setCloudAuthFailed(false);
        }
        setPendingSongCount(0);
        setHeldSongs([]);
        setCloudDbVersion(null);
      }
      lastPeekCheckRef.current = Date.now();
    },
    [isAuthenticated, isAuthLoading, localDbVersion, showHeldSongs]
  );

  // Keep a stable ref so the polling effect doesn't need fetchPeek in its deps.
  // Polling reads the latest auth and database state through this ref.
  const fetchPeekRef = useRef(fetchPeek);
  useEffect(() => {
    fetchPeekRef.current = fetchPeek;
  }, [fetchPeek]);

  const userDisplayName = isAuthLoading ? user?.login || username || t("Loading") : !isGuest ? user?.login || username : t("Guest");

  useEffect(() => {
    let cleanupDbListener = () => {};
    let mounted = true;

    const subscribeToDb = async () => {
      cleanupDbListener();
      const db = await Database.waitForReady();
      if (!mounted) return;
      setLocalDbVersion(db.version);
      setUpdatedSongCount(db.countUpdatedSongs());
      setUpdatedProfileCount(db.countUpdatedProfiles());
      const onDbUpdated = () => {
        setLocalDbVersion(db.version);
        setUpdatedSongCount(db.countUpdatedSongs());
        setUpdatedProfileCount(db.countUpdatedProfiles());
      };
      db.emitter.on("db-updated", onDbUpdated);
      cleanupDbListener = () => db.emitter.off("db-updated", onDbUpdated);
    };

    const handleDatabaseSwitched = () => {
      subscribeToDb();
    };

    subscribeToDb();
    window.addEventListener("pp-database-switched", handleDatabaseSwitched);

    return () => {
      mounted = false;
      cleanupDbListener();
      window.removeEventListener("pp-database-switched", handleDatabaseSwitched);
    };
  }, []);

  useEffect(() => {
    if (isAuthLoading) return;
    const peekRequests = peekRequestRef;
    const tick = setInterval(() => {
      if (Date.now() - lastPeekCheckRef.current >= peekIntervalMs) {
        fetchPeekRef.current();
      }
    }, PEEK_POLL_TICK_MS);

    const kickoff = setTimeout(() => {
      fetchPeekRef.current({ force: true });
    }, 0);

    return () => {
      clearInterval(tick);
      clearTimeout(kickoff);
      peekRequests.current++;
    };
  }, [username, authStatus, isAuthLoading, peekIntervalMs]);

  useEffect(() => {
    const recount = () => setPendingSettingsProfileCount(countPendingSettingsProfileChanges());
    recount();
    window.addEventListener(SETTINGS_PROFILES_CLOUD_CHANGED_EVENT, recount);
    return () => window.removeEventListener(SETTINGS_PROFILES_CLOUD_CHANGED_EVENT, recount);
  }, []);

  // Listen for external refresh requests (e.g. after SongCheckDialog processes songs)
  useEffect(() => {
    const handleRefresh = () => {
      fetchPeekRef.current({ force: true });
    };
    window.addEventListener("pp-pending-songs-changed", handleRefresh);
    return () => window.removeEventListener("pp-pending-songs-changed", handleRefresh);
  }, []);

  // Turning the held-songs setting on or off changes what peek asks for.
  const showHeldSongsRef = useRef(showHeldSongs);
  useEffect(() => {
    if (showHeldSongsRef.current === showHeldSongs) return;
    showHeldSongsRef.current = showHeldSongs;
    fetchPeekRef.current({ force: true });
  }, [showHeldSongs]);

  // An acknowledgement only hides a held song locally: recount, no network.
  useEffect(() => {
    const handleAcknowledged = () => setHeldAcknowledgements((n) => n + 1);
    window.addEventListener(HELD_SONGS_CHANGED_EVENT, handleAcknowledged);
    return () => window.removeEventListener(HELD_SONGS_CHANGED_EVENT, handleAcknowledged);
  }, []);
  const heldSongCount = unacknowledgedHeldSongs(heldSongs).length;

  useEffect(() => {
    if (lastPeekedLocalDbVersionRef.current !== localDbVersion) {
      fetchPeekRef.current({ force: true });
    }
  }, [localDbVersion]);

  // Register callback for auto-selecting leader after login
  useEffect(() => {
    setOnLoginSuccess((leaderId?: string) => {
      if (leaderId) {
        setSelectedLeaderId(leaderId);
      }
    });
  }, [setOnLoginSuccess, setSelectedLeaderId]);

  // Close sync menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (syncMenuRef.current && !syncMenuRef.current.contains(event.target as Node)) {
        setShowSyncMenu(false);
      }
    };

    if (showSyncMenu) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [showSyncMenu]);

  // Allow other parts of the app to request the login dialog with an optional
  // pending action to execute after successful login.
  useEffect(() => {
    const handleOpenAuthDialog = (e: Event) => {
      const action = (e as CustomEvent).detail?.action;
      const continueTutorialAfterSync = (e as CustomEvent).detail?.continueTutorialAfterSync === true;
      // Re-auth flow (e.g. token expired): prefill current username.
      setAuthDialogInitialUsername(user?.login || username || "");
      if (action === "songCheck") {
        pendingActionAfterLoginRef.current = () => onSongCheckClickRef.current?.();
        continueTutorialOnAuthCancelRef.current = false;
      } else {
        // Default: sync
        pendingActionAfterLoginRef.current = () => onSyncClickRef.current?.(continueTutorialAfterSync);
        continueTutorialOnAuthCancelRef.current = continueTutorialAfterSync;
      }
      setShowAuthDialog(true);
    };

    window.addEventListener("pp-open-auth-dialog", handleOpenAuthDialog);
    return () => window.removeEventListener("pp-open-auth-dialog", handleOpenAuthDialog);
  }, [user?.login, username]);

  // Handle leader selection change (matching C# cmbLeader.SelectedIndexChanged)
  const handleLeaderChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const leaderId = event.target.value || null;
    setSelectedLeaderId(leaderId);
  };

  // The user button opens the settings profiles (the user name box next to it
  // keeps the account switch); it carries the active profile's badge.
  const { theme } = useTheme();
  const settingsProfiles = useSettingsProfiles();
  const visibleProfiles = useVisibleSettingsProfiles(settingsProfiles);
  const settingsProfileName = useSettingsProfileName();
  const [showSettingsProfiles, setShowSettingsProfiles] = useState(false);
  const activeSettingsProfile = settingsProfiles.profiles.find((profile) => profile.id === settingsProfiles.activeId);
  const activeSettingsProfileName = activeSettingsProfile ? settingsProfileName(activeSettingsProfile) : "";
  const settingsProfilesLabel = t("SettingsProfilesButton").replace("{0}", activeSettingsProfileName);
  const closeSettingsProfiles = useCallback(() => setShowSettingsProfiles(false), []);
  const confirmSettingsProfileDelete = useCallback(
    (profile: SettingsProfile, name: string) =>
      showConfirmAsync(
        t("SettingsProfileDelete"),
        `${t(profile.remote ? "SettingsProfileDeleteFromHostConfirm" : profile.account ? "SettingsProfileDeleteFromAccountConfirm" : "SettingsProfileDeleteConfirm")}\n\n${name}`,
        {
          confirmText: t("Delete"),
          confirmDanger: true,
        }
      ),
    [showConfirmAsync, t]
  );
  const confirmRemoveGuestProfiles = useCallback(
    (names: readonly string[]) =>
      showConfirmAsync(t("SettingsProfilesRemoveGuests"), t("SettingsProfilesRemoveGuestsConfirm").replace("{0}", names.join("\n")), {
        confirmText: t("Delete"),
        confirmDanger: true,
      }),
    [showConfirmAsync, t]
  );
  // By event, not onSettingsClick: the regular desktop layout gives this panel no
  // settings callback (its settings button is in the toolbar); App answers the event.
  const manageSettingsProfiles = useCallback(() => {
    setShowSettingsProfiles(false);
    window.dispatchEvent(new CustomEvent("pp-open-settings", { detail: { tab: "profiles" } }));
  }, []);

  const handleUserButtonClick = () => {
    // Explicit account switch flow: start with empty username.
    setAuthDialogInitialUsername("");
    continueTutorialOnAuthCancelRef.current = false;
    setShowAuthDialog(true);
  };

  const handleAuthConfirm = async (username: string, password: string, token: string) => {
    try {
      // If token is provided, use it; otherwise use password for authentication
      const success = await login(username, token || password);
      if (success) {
        setCloudAuthFailed(false);
        setShowAuthDialog(false);
        fetchPeek();

        // In Electron mode, ask user whether to persist login (Remember Me).
        const isElectron = typeof window !== "undefined" && !!window.electronAPI;
        if (isElectron) {
          showConfirmAsync(t("RememberMeTitle"), t("RememberMeMessage"), {
            confirmText: t("Yes"),
          }).then((rememberMe) => {
            if (rememberMe) {
              commitSession();
              window.electronAPI?.persistCookies?.();
            } else {
              window.electronAPI?.clearSessionCookies?.({ keepSession: true });
            }
          });
        }

        if (pendingActionAfterLoginRef.current) {
          const action = pendingActionAfterLoginRef.current;
          pendingActionAfterLoginRef.current = null;
          deferredPostLoginActionRef.current = action;
        }
        continueTutorialOnAuthCancelRef.current = false;
      } else {
        showMessage(t("LoginFailed"), t("LoginFailedCheckCredentials"));
      }
    } catch (error) {
      if (isCloudApiErrorKind(error, "network")) {
        suppressCloudNetworkToast();
        showMessage(t("LoginFailed"), t("CloudNetworkErrorMessage"));
        return;
      }
      if (isLocalDatabaseSwitchError(error)) {
        showMessage(t("LoginFailed"), t("LoginLocalDatabaseError"));
        return;
      }
      showMessage(t("LoginFailed"), t("LoginFailedCheckCredentials"));
    }
  };

  const handleLogout = async () => {
    await logout();
    pendingActionAfterLoginRef.current = null;
    deferredPostLoginActionRef.current = null;
    setShowAuthDialog(false);
    if (continueTutorialOnAuthCancelRef.current) {
      continueTutorialOnAuthCancelRef.current = false;
      requestAnimationFrame(() => requestTutorialContinueWhenUnblocked("full", ".auth-dialog-backdrop, .messagebox-overlay"));
    }
    fetchPeek();
  };

  const handleLeaderSettingsClick = () => {
    if (following) {
      onTogglePpdLeaderMode?.();
      return;
    }
    onOpenLeaderSettings?.(selectedLeader?.id || null);
  };

  const showSyncControls = !!(onSyncClick || onExportDatabase || onImportDatabase || onReplaceDatabase);
  const localChangeCount = updatedSongCount + updatedProfileCount + pendingSettingsProfileCount;
  const remoteChangeCount = isAuthenticated && cloudDbVersion !== null ? cloudDbVersion - localDbVersion : 0;
  // Being unreachable and having a stale session are one icon here but two
  // different badge colours (orange vs red), so publish them separately below.
  const isOffline = networkUnavailable || (!isGuest && authStatus === "offline");
  const showCloudAccessFailed = isOffline || cloudAuthFailed;
  const leaderControl = deriveFullViewPpdFollowUi(following, ppdLeaderModeAvailable, ppdLeaderMode);

  useEffect(() => {
    onRemoteChangeCountChange?.(remoteChangeCount);
  }, [onRemoteChangeCountChange, remoteChangeCount]);

  // Mirror the full-view "todo" status into the shared store so the embedded client
  // view can show attention badges without re-polling anything (single writer).
  useEffect(() => {
    setSyncStatus({
      authenticated: isAuthenticated,
      localChangeCount,
      remoteChangeCount,
      pendingSongCount,
      updateAvailable: hasUpdate,
      offline: isOffline,
      cloudAuthFailed,
    });
  }, [isAuthenticated, localChangeCount, remoteChangeCount, pendingSongCount, hasUpdate, isOffline, cloudAuthFailed]);

  return (
    <div data-tutorial-id="full-profile-database">
      <div className="form-group d-flex align-items-center mb-1">
        <button
          className="btn btn-light mr-1 sidebar-icon-btn position-relative"
          data-tutorial-id="full-settings-profiles"
          aria-label={settingsProfilesLabel}
          title={settingsProfilesLabel}
          onClick={() => setShowSettingsProfiles(true)}
        >
          <Icon type={IconType.USER} />
          {activeSettingsProfile && visibleProfiles.length > 1 && (
            <SettingsProfileBadge profile={activeSettingsProfile} name={activeSettingsProfileName} className="settings-profiles-button-badge" />
          )}
        </button>
        <div className="user-login-input-wrapper mr-1">
          <input
            type="text"
            readOnly
            className="form-control user-login-input user-login-input-clickable"
            value={userDisplayName ?? ""}
            aria-label={t("Username")}
            onClick={handleUserButtonClick}
          />
        </div>
        {showSyncControls && (
          <div className="btn-group position-relative user-sync-group" ref={syncMenuRef}>
            <button
              className="btn btn-light user-sync-main-btn"
              aria-label={tl("toolbar_sync")}
              title={tt("toolbar_sync")}
              onClick={() => onSyncClick?.()}
              onContextMenu={(event) => {
                event.preventDefault();
                setShowSyncMenu(true);
              }}
            >
              <Icon type={IconType.SYNC} />
              {localChangeCount && isAuthenticated ? (
                <span className="pending-badge-abs sync-version-indicator-topleft" aria-hidden="true">
                  ↑
                </span>
              ) : null}
              {remoteChangeCount ? (
                <span className="pending-badge-abs sync-version-indicator-bottomleft" aria-hidden="true">
                  ↓
                </span>
              ) : null}
            </button>
            <button
              className="btn btn-light dropdown-toggle-split sync-menu-toggle"
              aria-label={t("SyncMenu")}
              title={t("SyncMenu")}
              onClick={() => setShowSyncMenu(!showSyncMenu)}
            >
              <span className="sync-menu-indicator">▾</span>
            </button>
            {showCloudAccessFailed ? (
              <span className="pending-badge-abs cloud-auth-failed" title={t("PleaseLoginAgain")}>
                <Icon type={IconType.CLOUD_ACCESS_FAILED} />
              </span>
            ) : pendingSongCount > 0 ? (
              <span className="badge bg-danger rounded-pill pending-badge-abs">{pendingSongCount > 99 ? "99+" : pendingSongCount}</span>
            ) : heldSongCount > 0 ? (
              <span className="badge bg-info rounded-pill pending-badge-abs" title={t("SongCheckHeldTitle")}>
                {heldSongCount > 99 ? "99+" : heldSongCount}
              </span>
            ) : null}
            {showSyncMenu && (
              <div className="dropdown-menu show sync-dropdown-menu">
                <button
                  className="dropdown-item d-flex align-items-center justify-content-between"
                  onClick={() => {
                    setShowSyncMenu(false);
                    onSyncClick?.();
                  }}
                >
                  {t("MenuSyncDatabase")}
                  {(localChangeCount && isAuthenticated) || remoteChangeCount ? (
                    <span className="sync-menu-item-version-indicator" aria-hidden="true">
                      {localChangeCount && isAuthenticated ? "↑" : ""}
                      {remoteChangeCount ? "↓" : ""}
                    </span>
                  ) : null}
                </button>
                {onSongCheckClick && isAuthenticated && (
                  <button
                    type="button"
                    className="dropdown-item d-flex align-items-center justify-content-between"
                    onClick={() => {
                      setShowSyncMenu(false);
                      onSongCheckClick();
                    }}
                  >
                    {t("SongCheckTitle")}
                    {(pendingSongCount > 0 || heldSongCount > 0) && (
                      <span>
                        {pendingSongCount > 0 && (
                          <span className="badge bg-danger rounded-pill ms-2">{pendingSongCount > 99 ? "99+" : pendingSongCount}</span>
                        )}
                        {heldSongCount > 0 && (
                          <span className="badge bg-info rounded-pill ms-2" title={t("SongCheckHeldTitle")}>
                            {heldSongCount > 99 ? "99+" : heldSongCount}
                          </span>
                        )}
                      </span>
                    )}
                  </button>
                )}
                <button
                  className="dropdown-item"
                  onClick={() => {
                    setShowSyncMenu(false);
                    onExportDatabase?.();
                  }}
                >
                  {t("MenuExportDatabase")}
                </button>
                <button
                  className="dropdown-item text-danger"
                  onClick={() => {
                    setShowSyncMenu(false);
                    onImportDatabase?.();
                  }}
                >
                  {t("MenuImportDatabase")}
                </button>
                <div className="dropdown-divider"></div>
                <button
                  className="dropdown-item text-danger"
                  onClick={() => {
                    setShowSyncMenu(false);
                    onReplaceDatabase?.();
                  }}
                >
                  {t("MenuReplaceDatabase")}
                </button>
              </div>
            )}
          </div>
        )}
        {onSettingsClick && (
          <button
            className="btn btn-light user-sync-main-btn user-sync-height-btn ml-1 position-relative"
            data-tutorial-id="full-user-settings"
            aria-label={tl("toolbar_settings")}
            title={tt("toolbar_settings")}
            onClick={() => onSettingsClick()}
          >
            <Icon type={IconType.SETTINGS} />
            {hasUpdate && <span className="update-dot update-dot-abs" />}
          </button>
        )}
      </div>
      <div className="form-group d-flex align-items-center mb-1">
        <button
          className={`btn btn-light mr-1 sidebar-icon-btn${following ? " full-view-leader-mode-btn" : ""}${leaderControl.leaderModeActive ? " btn-active" : ""}`}
          data-tutorial-id="full-leader-settings"
          aria-label={t(following ? "LeaderMode" : "Leader")}
          aria-pressed={following ? leaderControl.leaderModeActive : undefined}
          title={following ? t(leaderControl.leaderModeActive ? "LeaderModeOnHint" : "LeaderModeOffHint") : undefined}
          disabled={leaderControl.leaderButtonDisabled}
          onClick={handleLeaderSettingsClick}
        >
          <Icon type={IconType.LEADER} />
        </button>
        <div className="flex-grow-1 user-leader-select-wrapper">
          <select
            className="form-control"
            aria-label={t("LeaderSelection")}
            value={selectedLeader?.id || ""}
            onChange={handleLeaderChange}
            disabled={leaderControl.leaderSelectDisabled || allLeaders.length === 0}
          >
            <option value=""></option>
            {[...allLeaders]
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((leader) => (
                <option key={leader.id} value={leader.id}>
                  {leader.name}
                </option>
              ))}
          </select>
        </div>
        {onOpenSessions && (
          <button
            type="button"
            className="btn btn-light user-sync-main-btn user-sync-height-btn user-session-btn ml-1"
            aria-label={tl("toolbar_sessions_form")}
            title={tt("toolbar_sessions_form")}
            onClick={onOpenSessions}
          >
            <Icon type={IconType.SESSIONS} />
          </button>
        )}
      </div>
      {showSettingsProfiles &&
        createPortal(
          <SettingsProfilesDialog
            variant="desktop"
            isDark={theme === "dark"}
            onClose={closeSettingsProfiles}
            confirmDelete={confirmSettingsProfileDelete}
            confirmRemoveGuests={confirmRemoveGuestProfiles}
            onManage={manageSettingsProfiles}
          />,
          document.body
        )}
      {showAuthDialog && (
        <AuthDialog
          onConfirm={handleAuthConfirm}
          onCancel={() => {
            pendingActionAfterLoginRef.current = null;
            deferredPostLoginActionRef.current = null;
            setShowAuthDialog(false);
            if (continueTutorialOnAuthCancelRef.current) {
              continueTutorialOnAuthCancelRef.current = false;
              requestAnimationFrame(() => requestTutorialContinueWhenUnblocked("full", ".auth-dialog-backdrop, .messagebox-overlay"));
            }
          }}
          showOffline={true}
          onLogout={handleLogout}
          initialUsername={authDialogInitialUsername}
        />
      )}
    </div>
  );
};

export default UserPanel;
