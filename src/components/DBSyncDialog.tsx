import React, { lazy, Suspense, useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { Song } from "../../db-common/Song";
import { Leader } from "../../db-common/Leader";
import { Database } from "../../db-common/Database";
import { useAuth } from "../contexts/AuthContext";
import { useMessageBox } from "../contexts/MessageBoxContext";
import { useLocalization } from "../localization/LocalizationContext";
import { cloudApi, isCloudApiErrorKind } from "../../common/cloudApi";
import { convertHistoryEntryToSongWithHistory } from "./compareDialogUtils";
import LeaderDataMergeDialog from "./LeaderDataMergeDialog";
import "./DBSyncDialog.css";
import { SyncRequest, SyncResponse } from "../../common/pp-types";
import { useTooltips } from "../localization/TooltipContext";
import { useCompactRow } from "../hooks/useCompactRow";
import { suppressCloudNetworkToast } from "../utils/cloudNetworkToastSuppression";
import { parseCloudProfilesSyncResponse } from "../../common/settings-profiles-cloud";
import {
  EMPTY_SETTINGS_PROFILES_SYNC_SUMMARY,
  applySettingsProfilesSync,
  listPendingSettingsProfileChanges,
  prepareSettingsProfilesSync,
  revertSettingsProfileChange,
  type PendingSettingsProfileChange,
  type SettingsProfilesSyncSummary,
} from "../services/settingsProfileCloud/accountProfiles";
import type { SyncedProfileDoc } from "../../common/settings-profiles-sync";
import { readSettingsProfiles } from "../services/settingsProfiles";
import { DEFAULT_SETTINGS_PROFILE_ID } from "../services/settingsProfileModel";
import { useBackLayer } from "../utils/useBackLayer";

const CompareDialog = lazy(() => import("./CompareDialog"));
const SettingsProfileCompareDialog = lazy(() => import("./SettingsProfileCompareDialog"));

enum SyncItemType {
  Song = "song",
  Leader = "leader",
  /** An account settings profile (no conflicts: the later change wins). */
  SettingsProfile = "settings-profile",
}

/** The item list. Its Compare buttons keep only their icon while a title does not fit beside the label. */
const SyncItemList: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const listRef = useRef<HTMLDivElement>(null);
  const compact = useCompactRow(listRef);
  return (
    <div ref={listRef} className={`sync-list ${compact ? "sync-list-compact" : ""}`}>
      {children}
    </div>
  );
};

type SyncDecision = "upload" | "revert" | "skip";

/** The data of a downloaded settings profile item: its version on this device before, if any. */
interface PulledSettingsProfile {
  name: string;
  previous?: SyncedProfileDoc;
  current: SyncedProfileDoc;
}

/** The two versions shown in the settings profile compare window. */
interface SettingsProfileCompareState {
  id: string;
  name: string;
  left?: SyncedProfileDoc;
  right?: SyncedProfileDoc;
  leftLabel: string;
  rightLabel: string;
  /** Set when the window decides the profile's change (left: revert, right: upload). */
  decide?: boolean;
}

enum SyncItemGroup {
  Pushed = "pushed",
  Pulled = "pulled",
  Conflict = "conflict",
  Denied = "denied",
  Checking = "checking",
}

interface SyncListItem {
  id: string;
  title: string;
  type: SyncItemType;
  group: SyncItemGroup;
  data: unknown; // Song, Leader, or conflict pair
}

// Feature flag: disable leader fetching in guest mode for now
const guestFetchingLeaders = false;

interface DBSyncDialogProps {
  database: Database;
  updateableLeaders?: Set<string>;
  onClose: () => void;
  onComplete?: () => void;
  autoStart?: boolean;
  cloudHostBasePath: string;
  clientId: string;
}

enum SyncState {
  Idle = "idle",
  Authenticating = "authenticating",
  Syncing = "syncing",
  Processing = "processing",
  Complete = "complete",
}

const DBSyncDialog: React.FC<DBSyncDialogProps> = ({
  database,
  updateableLeaders,
  onClose,
  onComplete,
  autoStart = false,
  cloudHostBasePath,
  clientId,
}) => {
  const { token, updateToken, markSessionExpired } = useAuth();
  const { showMessage, showConfirmAsync } = useMessageBox();
  const { t } = useLocalization();
  const { tt } = useTooltips();
  // With autoStart the sync begins in the mount effect below, so start in the
  // Syncing state instead of flashing the Idle (Synchronize/Close) buttons.
  const [state, setState] = useState<SyncState>(autoStart ? SyncState.Syncing : SyncState.Idle);
  const [items, setItems] = useState<SyncListItem[]>([]);
  const [progress, setProgress] = useState({ current: 0, max: 100 });
  const [progressStyle, setProgressStyle] = useState<"marquee" | "blocks">("marquee");
  const loopCountRef = useRef(0);
  const [_uploadDenied, _setUploadDenied] = useState(false);

  // Store pending version - only apply when all conflicts resolved
  const [pendingVersion, setPendingVersion] = useState<number | null>(null);

  // Store initial database state for cancel/reload functionality
  const initialDatabaseStateRef = useRef<string | null>(null);

  // Flag to trigger conflict resolution completion side effects
  const [conflictsJustResolved, setConflictsJustResolved] = useState(false);

  // Track if we're in guest mode (unauthenticated public song fetch)
  // When guest mode conflicts are resolved, we should close the dialog instead of re-syncing
  const [isGuestMode, setIsGuestMode] = useState(false);

  // Dialog states for conflicts
  const [compareDialogItem, setCompareDialogItem] = useState<SyncListItem | null>(null);
  const [leaderMergeDialogItem, setLeaderMergeDialogItem] = useState<SyncListItem | null>(null);

  // In-memory backups for recently pulled items (captured before DB overwrite)
  const pulledSongBackupRef = useRef<Map<string, Song>>(new Map());
  const pulledLeaderBackupRef = useRef<Map<string, Leader>>(new Map());

  // State for locally updated songs decision dialog
  const [showUpdatedSongsDialog, setShowUpdatedSongsDialog] = useState(false);
  const [updatedSongsDecisions, setUpdatedSongsDecisions] = useState<Map<string, "upload" | "revert" | "skip">>(new Map());
  const [updatedSongsWithBackups, setUpdatedSongsWithBackups] = useState<Array<{ song: Song; backup: { version: number; song: Song } }>>([]);

  // State for locally updated leaders/profiles decision dialog
  const [updatedLeadersWithBackups, setUpdatedLeadersWithBackups] = useState<Array<{ leader: Leader; backup: { version: number; leader: Leader } }>>(
    []
  );
  const [updatedLeadersDecisions, setUpdatedLeadersDecisions] = useState<Map<string, "upload" | "revert" | "skip">>(new Map());

  // Compare dialog state for updated songs: supports backup and server comparisons
  const [updatedSongCompare, setUpdatedSongCompare] = useState<{
    localSong: Song;
    otherSong: Song;
    compareType: "backup" | "server";
  } | null>(null);

  // State for leader profile compare with backup or server
  const [updatedLeaderCompare, setUpdatedLeaderCompare] = useState<{
    leader: Leader;
    otherLeader: Leader;
    compareType: "backup" | "server";
  } | null>(null);

  // The account's settings profile changes waiting for upload, and what to do with them.
  const [pendingSettingsProfiles, setPendingSettingsProfiles] = useState<PendingSettingsProfileChange[]>([]);
  const [settingsProfileDecisions, setSettingsProfileDecisions] = useState<Map<string, SyncDecision>>(new Map());
  const skippedSettingsProfileIdsRef = useRef<Set<string>>(new Set());
  const [settingsProfileCompare, setSettingsProfileCompare] = useState<SettingsProfileCompareState | null>(null);

  // Cache fetched server versions to avoid re-downloading
  const serverSongCacheRef = useRef<Map<string, Song>>(new Map());

  // Cache fetched server leader versions to avoid re-downloading
  const serverLeaderCacheRef = useRef<Map<string, Leader>>(new Map());

  // In-memory merged leaders (not saved to DB until upload succeeds)
  const pendingMergedLeadersRef = useRef<Map<string, Leader>>(new Map());

  // Track songs to skip from upload (persist across sync calls)
  const skippedSongIdsRef = useRef<Set<string>>(new Set());

  // Track leaders to skip from upload (persist across sync calls)
  const skippedLeaderIdsRef = useRef<Set<string>>(new Set());

  // Track when decisions were confirmed to apply them on next syncDB call
  const decisionsReadyToApplyRef = useRef(false);

  // Track in-flight sync cancellation
  const syncAbortRef = useRef<AbortController | null>(null);
  const syncInProgressRef = useRef(false);
  // Monotonic id of the current sync run. Cancelling (or closing) bumps it, so
  // a request that resolves or rejects afterwards can no longer touch dialog
  // state — it must not re-open a progress bar, pop an error box or call
  // onClose() on top of whatever the user is doing now.
  const syncRunIdRef = useRef(0);

  const isStaleRun = (runId: number) => syncRunIdRef.current !== runId;

  // Abandon the in-flight run: invalidate it, release the re-entrancy guard so
  // the Synchronize button responds immediately, and abort the HTTP request.
  const abandonInFlightSync = () => {
    syncRunIdRef.current += 1;
    syncInProgressRef.current = false;
    syncAbortRef.current?.abort();
    syncAbortRef.current = null;
  };

  // Collapsed groups state
  const [collapsedGroups, setCollapsedGroups] = useState<Set<SyncItemGroup>>(new Set());

  // Keep updateable leaders stable across renders
  const updateableLeadersRef = useRef<Set<string>>(updateableLeaders ?? new Set());
  const updateableLeadersSet = updateableLeadersRef.current;

  const toggleGroupCollapse = (group: SyncItemGroup) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(group)) {
        next.delete(group);
      } else {
        next.add(group);
      }
      return next;
    });
  };

  // Configure cloudApi with base URL and token
  useEffect(() => {
    cloudApi.setBaseUrl(cloudHostBasePath);
  }, [cloudHostBasePath]);

  const applyPendingVersion = useCallback((): boolean => {
    if (pendingVersion === null) return false;
    console.info("Sync", `All conflicts resolved. Applying pending version: ${pendingVersion}`);
    database.version = pendingVersion;
    database.forceSave();
    setPendingVersion(null);
    initialDatabaseStateRef.current = null;
    return true;
  }, [database, pendingVersion]);

  const showSyncFailureAndClose = useCallback(
    (title: string, message: string) => {
      showMessage(title, message, () => {
        onClose();
      });
    },
    [showMessage, onClose]
  );

  // Handle side effects when all conflicts are resolved
  useEffect(() => {
    if (!conflictsJustResolved) return;
    setConflictsJustResolved(false);

    // Apply pending version
    applyPendingVersion();

    // Continue based on mode
    if (isGuestMode) {
      // In guest mode (unauthenticated), just close the dialog
      setTimeout(() => {
        onComplete?.();
        onClose();
      }, 100);
    } else {
      // In authenticated mode, auto-start sync to upload changes
      setTimeout(() => handleSyncClick(true), 100);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conflictsJustResolved]);

  // Clear skipped songs/leaders and decisions on mount (fresh sync session)
  useEffect(() => {
    skippedSongIdsRef.current.clear();
    skippedLeaderIdsRef.current.clear();
    skippedSettingsProfileIdsRef.current.clear();
    pendingMergedLeadersRef.current.clear();
    setUpdatedSongsDecisions(new Map());
    setUpdatedLeadersDecisions(new Map());
    setSettingsProfileDecisions(new Map());
    decisionsReadyToApplyRef.current = false;
  }, []);

  // Fetch public songs without authentication (incremental update)
  // Now with conflict detection for local songs with version=0 (matching C# DBSyncForm)
  const fetchPublicSongs = async (runId: number): Promise<void> => {
    setState(SyncState.Syncing);
    setProgressStyle("marquee");
    setIsGuestMode(true); // Mark as guest mode for conflict resolution

    syncAbortRef.current?.abort();
    const abortController = new AbortController();
    syncAbortRef.current = abortController;

    try {
      const result = await database.updateFromServer(undefined, guestFetchingLeaders, "select", { signal: abortController.signal });
      if (isStaleRun(runId)) return; // cancelled while fetching
      // Guests get every leader's playlists as read-only "public" sources;
      // non-blocking, failure is silent (offline).
      void database.updatePublicLeaders();
      const total = result.songsUpdated + result.leadersUpdated;
      const hasConflicts = result.songConflicts.length > 0 || result.leaderConflicts.length > 0;

      if (hasConflicts) {
        // Build conflict items list for UI
        const conflictItems: SyncListItem[] = [];

        for (const conflict of result.songConflicts) {
          conflictItems.push({
            id: conflict.serverSong.Id,
            title: conflict.serverSong.Title,
            type: SyncItemType.Song,
            group: SyncItemGroup.Conflict,
            data: { original: conflict.serverSong, current: conflict.localSong },
          });
        }

        for (const conflict of result.leaderConflicts) {
          conflictItems.push({
            id: conflict.serverLeader.id,
            title: conflict.serverLeader.name,
            type: SyncItemType.Leader,
            group: SyncItemGroup.Conflict,
            data: [conflict.localLeader, conflict.serverLeader],
          });
        }

        // Add pulled items info
        if (result.songsUpdated > 0) {
          conflictItems.unshift({
            id: "summary-songs",
            title: `${result.songsUpdated} song(s) downloaded`,
            type: SyncItemType.Song,
            group: SyncItemGroup.Pulled,
            data: null,
          });
        }
        if (result.leadersUpdated > 0) {
          conflictItems.unshift({
            id: "summary-leaders",
            title: `${result.leadersUpdated} leader(s) downloaded`,
            type: SyncItemType.Leader,
            group: SyncItemGroup.Pulled,
            data: null,
          });
        }

        setItems(conflictItems);
        // Complete (not Processing): the bulk conflict-resolution buttons and
        // the Close button only render in Complete, so Processing would leave
        // the dialog with no way forward at all.
        setState(SyncState.Complete);
      } else if (total > 0) {
        const message = t("FetchedPublicSongs").replace("{songs}", String(result.songsUpdated)).replace("{leaders}", String(result.leadersUpdated));
        showMessage(t("SyncComplete"), message);
        onComplete?.();
        onClose();
      } else {
        showMessage(t("SyncComplete"), t("NoNewSongsAvailable"));
        onComplete?.();
        onClose();
      }
    } catch (error) {
      if (isStaleRun(runId)) return; // cancelled — the failure is no longer relevant
      console.error("Sync", "Failed to fetch public songs", error);
      if (isCloudApiErrorKind(error, "network")) {
        suppressCloudNetworkToast();
        showSyncFailureAndClose(t("SyncError"), t("CloudNetworkErrorMessage"));
      } else {
        showSyncFailureAndClose(t("SyncError"), t("FailedToFetchPublicSongs"));
      }
      setState(SyncState.Idle);
    }
  };

  const syncDB = async (runId: number): Promise<boolean> => {
    if (loopCountRef.current >= 5) {
      showSyncFailureAndClose(t("SyncLimitReached"), t("SyncCountLimitReached"));
      return false;
    }

    if (!token) {
      // Not logged in - guest sync was already confirmed before dialog opened
      // Start fetching public songs directly
      await fetchPublicSongs(runId);
      return false;
    }

    // Check for locally updated songs with backups and let user decide
    const updatedSongs = database.getUpdatedSongs();
    const updatedLeadersLocal = database.getUpdatedLeaders();
    // The account's settings profiles travel with the database.
    const syncLogin = Database.getCurrentUsername();
    const settingsProfilesToDecide = decisionsReadyToApplyRef.current
      ? []
      : listPendingSettingsProfileChanges(syncLogin).filter((change) => !skippedSettingsProfileIdsRef.current.has(change.id));
    if ((updatedSongs.length > 0 || updatedLeadersLocal.length > 0 || settingsProfilesToDecide.length > 0) && !decisionsReadyToApplyRef.current) {
      const songsWithBackups = database.getUpdatedSongsWithBackups();
      const leadersWithBackups = database.getUpdatedLeadersWithBackups();

      // Filter out items that were already skipped in this sync session
      const songsToDecide = songsWithBackups.filter((item) => !skippedSongIdsRef.current.has(item.song.Id));
      const leadersToDecide = leadersWithBackups.filter((item) => !skippedLeaderIdsRef.current.has(item.leader.id));

      // Show dialog only if there are items to decide
      if (songsToDecide.length > 0 || leadersToDecide.length > 0 || settingsProfilesToDecide.length > 0) {
        // Show decision dialog for items with backups (excluding already skipped)
        setUpdatedSongsWithBackups(songsToDecide);
        setUpdatedLeadersWithBackups(leadersToDecide);
        // Default all decisions to 'upload'
        const defaultSongDecisions = new Map<string, "upload" | "revert" | "skip">();
        songsToDecide.forEach((item) => defaultSongDecisions.set(item.song.Id, "upload"));
        setUpdatedSongsDecisions(defaultSongDecisions);
        const defaultLeaderDecisions = new Map<string, "upload" | "revert" | "skip">();
        leadersToDecide.forEach((item) => defaultLeaderDecisions.set(item.leader.id, "upload"));
        setUpdatedLeadersDecisions(defaultLeaderDecisions);
        setPendingSettingsProfiles(settingsProfilesToDecide);
        setSettingsProfileDecisions(new Map(settingsProfilesToDecide.map((change) => [change.id, "upload" as const])));
        setShowUpdatedSongsDialog(true);
        setState(SyncState.Idle);
        return false;
      }
    }

    // Apply decisions if they were confirmed by user
    if (decisionsReadyToApplyRef.current) {
      decisionsReadyToApplyRef.current = false; // Reset flag

      // Apply song decisions
      if (updatedSongsDecisions.size > 0) {
        for (const [songId, decision] of updatedSongsDecisions.entries()) {
          if (decision === "revert") {
            database.revertSongFromBackup(songId);
          } else if (decision === "skip") {
            // Keep song marked as updated but don't upload - track it for filtering
            skippedSongIdsRef.current.add(songId);
          }
          // 'upload' decision means keep song as-is and upload it
        }
        // Clear decisions for next sync
        setUpdatedSongsDecisions(new Map());
      }

      // Apply leader decisions
      if (updatedLeadersDecisions.size > 0) {
        for (const [leaderId, decision] of updatedLeadersDecisions.entries()) {
          if (decision === "revert") {
            database.revertLeaderFromBackup(leaderId);
            pendingMergedLeadersRef.current.delete(leaderId);
          } else if (decision === "skip") {
            skippedLeaderIdsRef.current.add(leaderId);
            pendingMergedLeadersRef.current.delete(leaderId);
          } else if (decision === "upload") {
            // Apply pending merged leader to database if one exists
            const mergedLeader = pendingMergedLeadersRef.current.get(leaderId);
            if (mergedLeader) {
              database.updateLeader(mergedLeader);
              pendingMergedLeadersRef.current.delete(leaderId);
            }
          }
        }
        // Clear decisions for next sync
        setUpdatedLeadersDecisions(new Map());
      }

      // Apply settings profile decisions (upload: nothing to do, it is pending already)
      for (const [profileId, decision] of settingsProfileDecisions.entries()) {
        if (decision === "revert") revertSettingsProfileChange(syncLogin, profileId);
        else if (decision === "skip") skippedSettingsProfileIdsRef.current.add(profileId);
      }
      setSettingsProfileDecisions(new Map());
      setPendingSettingsProfiles([]);
    }

    // Capture initial database state for potential rollback (only on first sync)
    if (initialDatabaseStateRef.current === null) {
      initialDatabaseStateRef.current = database.serializeForBackup();
    }

    loopCountRef.current += 1;
    setState(SyncState.Syncing);
    setProgressStyle("marquee");

    try {
      let uploadedSongs = database.getUpdatedSongs();
      let uploadedLeaders = database.getUpdatedLeaders();

      // Filter out songs that user chose to skip
      if (skippedSongIdsRef.current.size > 0) {
        uploadedSongs = uploadedSongs.filter((song) => !skippedSongIdsRef.current.has(song.Id));
      }

      // Filter out leaders that user chose to skip
      if (skippedLeaderIdsRef.current.size > 0) {
        uploadedLeaders = uploadedLeaders.filter((leader) => !skippedLeaderIdsRef.current.has(leader.id));
      }

      // The account's settings profiles travel with the database (the newer change wins: no conflicts).
      const settingsProfiles = prepareSettingsProfilesSync(syncLogin, skippedSettingsProfileIdsRef.current);
      const request: SyncRequest = {
        version: database.version,
        clientId,
        songs: uploadedSongs.map((s) => s.ToUpdate()),
        profiles: uploadedLeaders.map((l) => l.toJSON()),
        ...(settingsProfiles ? { settingsProfiles } : {}),
      };

      syncAbortRef.current?.abort();
      const abortController = new AbortController();
      syncAbortRef.current = abortController;

      const response = await cloudApi.syncDatabase(request, { signal: abortController.signal });
      if (isStaleRun(runId)) return false; // cancelled while the request was in flight
      console.debug("Sync", "Got response", response);
      let settingsProfilesSummary = EMPTY_SETTINGS_PROFILES_SYNC_SUMMARY;
      if (settingsProfiles) {
        try {
          settingsProfilesSummary = applySettingsProfilesSync(syncLogin, settingsProfiles, parseCloudProfilesSyncResponse(response.settingsProfiles));
        } catch (error) {
          // The profiles must not fail the database synchronization: their changes stay pending.
          console.error("Sync", "Applying the account's settings profiles failed", error);
        }
      }
      await processDBResponse(response, uploadedSongs, uploadedLeaders, settingsProfileItems(settingsProfilesSummary));
      // Refresh the read-only public-leader mirror alongside the synced DB, then
      // the song versions the coming lists were made with (kept for offline use);
      // non-blocking, failure must not affect the sync result.
      void database.updatePublicLeaders().then(() => database.refreshListSongVersions({ from: listSongVersionsFrom() }));
      return true;
    } catch (error: unknown) {
      // A cancelled run must stay silent: no error box, no state change, no
      // onClose() — the dialog may already be showing a newer sync attempt.
      if (isStaleRun(runId)) return false;

      console.error("Sync", "Sync error", error);
      const err = error as Error;

      if (isCloudApiErrorKind(error, "aborted")) {
        setState(SyncState.Idle);
        return false;
      }

      if (isCloudApiErrorKind(error, "auth")) {
        markSessionExpired();
        showMessage(t("AuthenticationFailed"), t("PleaseLoginAgain"));
        onClose();
        return false;
      }

      if (isCloudApiErrorKind(error, "network")) {
        suppressCloudNetworkToast();
        showSyncFailureAndClose(t("SyncError"), t("CloudNetworkErrorMessage"));
        setState(SyncState.Idle);
        return false;
      }

      if (err.message.includes("aborted")) {
        setState(SyncState.Idle);
        return false;
      }
      if (err.message.includes("401")) {
        markSessionExpired();
        showMessage(t("AuthenticationFailed"), t("PleaseLoginAgain"));
        onClose();
        return false;
      }

      // Don't recursively retry - let the user retry manually
      showSyncFailureAndClose(t("SyncError"), `${t("Error")}: ${err.message}`);
      setState(SyncState.Idle);
      return false;
    }
  };

  /** The report rows of what the synchronization did to the account's settings profiles. */
  const settingsProfileItems = (summary: SettingsProfilesSyncSummary): SyncListItem[] => [
    ...summary.uploaded.map((item) => ({
      id: `settings-profile-pushed-${item.id}`,
      title: item.deleted ? `${item.name} (${t("SyncSettingsProfileDeletedSuffix")})` : item.name,
      type: SyncItemType.SettingsProfile,
      group: SyncItemGroup.Pushed,
      data: null,
    })),
    ...summary.downloaded.map((item) => ({
      id: `settings-profile-pulled-${item.id}`,
      title: item.name,
      type: SyncItemType.SettingsProfile,
      group: SyncItemGroup.Pulled,
      data: { name: item.name, previous: item.previous, current: item.current } satisfies PulledSettingsProfile,
    })),
    ...summary.removed.map((item) => ({
      id: `settings-profile-removed-${item.id}`,
      title: `${item.name} (${t(item.keptAsDeviceProfile ? "SyncSettingsProfileKeptSuffix" : "SyncSettingsProfileRemovedSuffix")})`,
      type: SyncItemType.SettingsProfile,
      group: SyncItemGroup.Pulled,
      data: null,
    })),
  ];

  const processDBResponse = async (response: SyncResponse, uploadedSongs?: Song[], uploadedLeaders?: Leader[], extraItems: SyncListItem[] = []) => {
    console.debug(
      "Sync",
      `Processing response with version: ${response.version}, songs: ${response.songs.length}, leaders: ${response.leaders.length}`
    );
    setState(SyncState.Processing);
    setProgressStyle("blocks");

    const responseSongs = Array.isArray(response.songs) ? response.songs : [];
    const responseLeaders = Array.isArray(response.leaders) ? response.leaders : [];
    if (!Array.isArray(response.songs) || !Array.isArray(response.leaders)) {
      console.warn("Sync", "Unexpected sync payload shape", {
        songsType: typeof response.songs,
        leadersType: typeof response.leaders,
      });
    }

    // Disable auto-save during bulk processing (like C# does)
    database.autoSave = false;

    try {
      const newItems: SyncListItem[] = [...extraItems];
      pulledSongBackupRef.current.clear();
      pulledLeaderBackupRef.current.clear();
      _setUploadDenied(!response.upload_enabled);

      // Process downloaded songs
      for (const s of responseSongs) {
        const songdata = "songdata" in s ? s.songdata : undefined;
        if (s.version == null) {
          if (!songdata) {
            // Deleted on server
            database.removeSong(s.songId);
          }
          continue;
        }

        if (s.version <= 0) {
          database.removeSong(s.songId);
          continue;
        }

        if (!songdata) {
          // Just version update (no song data provided)
          const song = database.getSong(s.songId);
          if (song) {
            song.version = s.version;
            database.setSong(song);
          }
          continue;
        }

        const song = Song.fromServer({
          songId: s.songId,
          title: "title" in s ? s.title : "",
          version: s.version,
          groupId: "groupId" in s ? s.groupId : undefined,
          songdata,
        });

        const existing = database.getSong(s.songId);

        if (existing && existing.version === 0) {
          if (existing.hasSameContent(song)) {
            // Exact match - safe to overwrite
            database.setSong(song);
          } else {
            // Conflict - clone local version BEFORE overwriting
            // Use clone() to preserve original local data for conflict resolution
            const localClone = existing.clone();
            newItems.push({
              id: s.songId,
              title: song.Title,
              type: SyncItemType.Song,
              group: SyncItemGroup.Conflict,
              data: { original: song, current: localClone },
            });
            // Do NOT save server version yet - wait for conflict resolution
          }
        } else {
          if (existing) {
            pulledSongBackupRef.current.set(s.songId, existing.clone());
          }
          /*          
          const similar = database.findSimilarSongs(song, false).filter((x) => x.Id !== s.songId);
          if (similar.length > 0) {
            newItems.push({
              id: s.songId,
              title: song.Title,
              type: SyncItemType.Song,
              group: SyncItemGroup.Checking,
              data: { song, similar },
            });
            // Save song for checking group (no conflict)
            database.setSong(song);
          } else */ {
            newItems.push({
              id: s.songId,
              title: song.Title,
              type: SyncItemType.Song,
              group: SyncItemGroup.Pulled,
              data: song,
            });
            // Save pulled song
            database.setSong(song);
          }
        }
      }

      // Process downloaded leaders
      for (const l of responseLeaders) {
        database.recordLeaderUpdateable(l.leaderId, l.updateable);
        if (l.updateable) {
          updateableLeadersSet.add(l.leaderId);
        } else {
          updateableLeadersSet.delete(l.leaderId);
        }

        if (l.version == null) {
          continue;
        }

        if (l.version <= 0) {
          // Remove or migrate leader (matching C# fallback logic)
          let leader = database.getLeaderById(l.leaderId);
          if (!leader) {
            // Fallback: find by name for name-based ID migration
            leader = database.getLeaderByName(l.leaderName);
          }
          if (leader && leader.id === leader.name) {
            const clone = leader.cloneWithId(l.leaderId);
            database.removeLeader(leader.id);
            database.updateLeader(clone);
          }
          continue;
        }

        if (l.preferences === null || l.playlists === null || !Array.isArray(l.preferences) || !Array.isArray(l.playlists)) {
          // Just version update - no full data was sent (C# requires BOTH to be non-null arrays)
          const leader = database.getLeaderById(l.leaderId);
          if (leader) {
            leader.version = l.version;
            database.updateLeader(leader);
          }
          continue;
        }

        // Create new leader with full data from sync (both playlists and preferences are non-null)
        const leader = new Leader(l.leaderId, l.leaderName, 0); // Start with version 0, set after loading data

        // Deserialize playlists
        for (const pl of l.playlists) {
          leader.addSyncedPlaylist(pl);
        }

        // Deserialize preferences
        for (const pref of l.preferences) {
          leader.storeSyncedPreference(pref, database);
        }

        // Restore version after updates (like C# does)
        leader.version = l.version;

        const existing = database.getLeaderById(l.leaderId);
        if (
          !existing ||
          (existing.version > 0 && existing.version <= leader.version) ||
          existing.equals(leader) ||
          !updateableLeadersSet.has(l.leaderId)
        ) {
          if (existing) {
            pulledLeaderBackupRef.current.set(l.leaderId, existing.clone());
          }
          newItems.push({
            id: l.leaderId,
            title: l.leaderName,
            type: SyncItemType.Leader,
            group: SyncItemGroup.Pulled,
            data: leader,
          });
          // Save pulled leader (no conflict)
          database.updateLeader(leader);
        } else {
          // Conflict - clone local version BEFORE any changes
          const localClone = existing.clone();
          newItems.push({
            id: l.leaderId,
            title: l.leaderName,
            type: SyncItemType.Leader,
            group: SyncItemGroup.Conflict,
            data: { local: localClone, remote: leader },
          });
          // Do NOT save server version yet - wait for conflict resolution
        }
      }

      // Remove local leaders not present in server response (matching C# leadersToDrop logic)
      const leadersToKeep = new Set(responseLeaders.map((l) => l.leaderId));
      const leadersToDrop: string[] = [];
      for (const localLeader of database.getAllLeaders()) {
        if (!leadersToKeep.has(localLeader.id)) {
          leadersToDrop.push(localLeader.id);
        }
      }
      for (const leaderId of leadersToDrop) {
        database.removeLeader(leaderId);
      }

      // Build sets of version-updated and conflicting IDs for Pushed/Denied classification
      const updatedSongIds = new Set<string>();
      const updatedLeaderIds = new Set<string>();
      const conflictingIds = new Set(newItems.filter((i) => i.group === SyncItemGroup.Conflict).map((i) => i.id));

      for (const s of responseSongs) {
        if (s.version != null && s.version > 0) {
          const songdata = "songdata" in s ? s.songdata : undefined;
          if (!songdata) updatedSongIds.add(s.songId);
        }
      }
      for (const l of responseLeaders) {
        if (
          l.version != null &&
          l.version > 0 &&
          (l.preferences === null || l.playlists === null || !Array.isArray(l.preferences) || !Array.isArray(l.playlists))
        ) {
          updatedLeaderIds.add(l.leaderId);
        }
      }

      // Process uploaded songs: classify as Pushed or Denied (matching C# logic)
      if (uploadedSongs) {
        for (const song of uploadedSongs) {
          if (updatedSongIds.has(song.Id)) {
            // Server accepted and assigned a new version
            const serverEntry = responseSongs.find((s) => s.songId === song.Id);
            if (serverEntry?.version != null) {
              song.version = serverEntry.version;
              database.setSong(song);
            }
            // Clear backup since song was successfully uploaded
            database.clearSongBackup(song.Id);
            newItems.push({
              id: `pushed-${song.Id}`,
              title: song.Title,
              type: SyncItemType.Song,
              group: SyncItemGroup.Pushed,
              data: song,
            });
          } else if (!conflictingIds.has(song.Id)) {
            const s = database.getSong(song.Id);
            if (s && s.version === 0) {
              newItems.push({
                id: `denied-${song.Id}`,
                title: song.Title,
                type: SyncItemType.Song,
                group: SyncItemGroup.Denied,
                data: song,
              });
            }
          }
        }
      }

      // Process uploaded leaders: classify as Pushed or Denied (matching C# logic)
      if (uploadedLeaders) {
        for (const leader of uploadedLeaders) {
          if (updatedLeaderIds.has(leader.id)) {
            // Server accepted and assigned a new version
            const serverEntry = responseLeaders.find((l) => l.leaderId === leader.id);
            if (serverEntry?.version != null) {
              leader.version = serverEntry.version;
              database.updateLeader(leader);
            }
            // Clear profile backup since leader was successfully uploaded
            database.clearProfileBackup(leader.id);
            newItems.push({
              id: `pushed-${leader.id}`,
              title: leader.name,
              type: SyncItemType.Leader,
              group: SyncItemGroup.Pushed,
              data: leader,
            });
          } else if (!conflictingIds.has(leader.id)) {
            const l = database.getLeaderById(leader.id);
            if (l && l.version === 0) {
              newItems.push({
                id: `denied-${leader.id}`,
                title: leader.name,
                type: SyncItemType.Leader,
                group: SyncItemGroup.Denied,
                data: leader,
              });
            }
          }
        }
      }

      // Check if there are any conflicts - if so, delay version update
      const hasConflicts = newItems.some((item) => item.group === SyncItemGroup.Conflict);

      if (hasConflicts) {
        // Store pending version - will be applied when all conflicts are resolved
        console.info("Sync", `Conflicts found. Storing pending version: ${response.version} (current: ${database.version})`);
        setPendingVersion(response.version);
        database.forceSave(); // Save non-conflicting items
      } else {
        // No conflicts - safe to update version immediately
        console.info("Sync", `No conflicts. Updating database version from ${database.version} to ${response.version}`);
        database.version = response.version;
        database.forceSave();
        // Clear any pending version and initial state
        setPendingVersion(null);
        initialDatabaseStateRef.current = null;
      }

      // Save refreshed token from sync response (matching C# token persistence)
      if (response.token) {
        updateToken(response.token);
      }

      setItems(newItems);
      openDetails(newItems);
    } finally {
      // Re-enable auto-save
      database.autoSave = true;
    }
  };

  const openDetails = (newItems: SyncListItem[]) => {
    setProgressStyle("blocks");
    setProgress({ current: 100, max: 100 });

    // Check if there are any items to show (excluding denied items which are just informational)
    const hasTodo = newItems.some((item) => item.group !== SyncItemGroup.Denied);

    if (newItems.length === 0) {
      // No items at all - sync was successful with nothing to report
      console.debug("Sync", "No sync items to display, closing dialog");
      setState(SyncState.Complete);
      onComplete?.();
      onClose();
    } else if (!hasTodo) {
      // Only denied items - show them but allow closing
      console.debug("Sync", "Only denied items, showing close button");
      setState(SyncState.Complete);
    } else {
      // Has actionable items (conflicts, pushed, pulled)
      setState(SyncState.Complete);
    }
  };

  // handleSyncClick is intentionally not wrapped in useCallback: it closes over
  // a large amount of dialog state and is only invoked from user actions, so
  // deriving a correct dependency list for it would be error-prone for no gain.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const handleSyncClick = async (skipConflictCheck = false) => {
    if (syncInProgressRef.current) {
      return;
    }
    syncInProgressRef.current = true;
    const runId = ++syncRunIdRef.current;

    if (!skipConflictCheck) {
      const conflicts = items.filter((item) => item.group === SyncItemGroup.Conflict);
      if (conflicts.length > 0) {
        const choice = await showConfirmAsync(t("SyncConflicts"), t("AskKeepLocalOrResolve"), {
          confirmText: t("KeepLocalVersions"),
          confirmDanger: true,
        });
        if (isStaleRun(runId)) return; // dialog closed / cancelled while confirming
        if (choice) {
          applyPendingVersion();
          // Keep local versions
          setItems((prev) => prev.filter((item) => item.group !== SyncItemGroup.Conflict));
        } else {
          syncInProgressRef.current = false;
          return;
        }
      }
    }

    setItems([]);
    loopCountRef.current = 0;
    try {
      await syncDB(runId);
    } finally {
      // Only the run that still owns the guard may release it: a cancelled run
      // already released it, and a newer run may be holding it by now.
      if (!isStaleRun(runId)) syncInProgressRef.current = false;
    }
  };

  // Stable ref so the auto-start effect doesn't re-fire on every render.
  const handleSyncClickRef = useRef(handleSyncClick);
  handleSyncClickRef.current = handleSyncClick;

  // Auto-start: use setTimeout so StrictMode cleanup can cancel the timer
  // before it fires, preventing the double-sync problem.
  useEffect(() => {
    if (!autoStart) return;
    const timer = setTimeout(() => {
      handleSyncClickRef.current();
    }, 0);
    return () => {
      clearTimeout(timer);
      abandonInFlightSync();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStop = () => {
    abandonInFlightSync();
    setState(SyncState.Idle);
  };

  // Always available escape hatch: cancel whatever is running, then close.
  const closeDialog = (complete: boolean) => {
    abandonInFlightSync();
    if (complete) onComplete?.();
    onClose();
  };

  /** Shows a downloaded settings profile next to its previous version on this device. */
  const openPulledSettingsProfileCompare = useCallback(
    (item: SyncListItem) => {
      const pulled = item.data as PulledSettingsProfile | null;
      if (item.group !== SyncItemGroup.Pulled || !pulled?.previous) return;
      setSettingsProfileCompare({
        id: item.id,
        name: pulled.name,
        left: pulled.previous,
        right: pulled.current,
        leftLabel: t("SyncPreviousVersion"),
        rightLabel: t("SyncUpdatedVersion"),
      });
    },
    [t]
  );

  const handleItemDoubleClick = (item: SyncListItem) => {
    if (canCompareRecentPulledItem(item)) return handleRecentCompareClick(item);
    if (item.type === SyncItemType.Song) {
      if (item.group === SyncItemGroup.Conflict) {
        // Song conflict - open CompareDialog in Conflict mode
        setCompareDialogItem(item);
      } else if (item.group === SyncItemGroup.Checking) {
        // Songs to check - open CompareDialog in ViewOnly mode
        setCompareDialogItem(item);
      }
    } else if (item.type === SyncItemType.Leader) {
      if (item.group === SyncItemGroup.Conflict) {
        // Leader conflict - open LeaderDataMergeDialog
        setLeaderMergeDialogItem(item);
      }
    }
  };

  const canCompareRecentPulledItem = useCallback((item: SyncListItem): boolean => {
    if (item.group !== SyncItemGroup.Pulled) return false;
    if (item.type === SyncItemType.SettingsProfile) return !!(item.data as PulledSettingsProfile | null)?.previous;
    return item.type === SyncItemType.Song ? pulledSongBackupRef.current.has(item.id) : pulledLeaderBackupRef.current.has(item.id);
  }, []);

  const handleRecentCompareClick = useCallback(
    (item: SyncListItem) => {
      if (item.group !== SyncItemGroup.Pulled) return;
      if (item.type === SyncItemType.SettingsProfile) {
        openPulledSettingsProfileCompare(item);
        return;
      }

      if (item.type === SyncItemType.Song) {
        const pulledSongItems = items.filter((x) => x.group === SyncItemGroup.Pulled && x.type === SyncItemType.Song);
        const pairs: Array<{ left: Song; right: Song; id: string }> = [];

        for (const pulledItem of pulledSongItems) {
          const backup = pulledSongBackupRef.current.get(pulledItem.id);
          const pulled = pulledItem.data as Song | null;
          if (!backup || !pulled) continue;
          pairs.push({ left: backup, right: pulled, id: pulledItem.id });
        }

        if (pairs.length === 0) return;

        const initialPairIndex = Math.max(
          0,
          pairs.findIndex((p) => p.id === item.id)
        );

        setCompareDialogItem({
          ...item,
          data: { pairs, initialPairIndex },
        });
        return;
      }

      const backupLeader = pulledLeaderBackupRef.current.get(item.id);
      const pulledLeader = item.data as Leader;
      if (!backupLeader || !pulledLeader) return;
      setLeaderMergeDialogItem({ ...item, data: { local: backupLeader, remote: pulledLeader } });
    },
    [items, openPulledSettingsProfileCompare]
  );

  // Remove an item from the list and check if we should auto-sync or close
  const removeItemAndCheckSync = useCallback((itemId: string) => {
    setItems((prevItems) => {
      const newItems = prevItems.filter((i) => i.id !== itemId);
      // Check if all conflicts are resolved
      const remainingConflicts = newItems.filter((i) => i.group === SyncItemGroup.Conflict || i.group === SyncItemGroup.Checking);
      if (remainingConflicts.length === 0) {
        // Signal that conflicts are resolved - side effects handled by useEffect
        setConflictsJustResolved(true);
      }
      return newItems;
    });
  }, []);

  // Resolve all conflicts by keeping local versions (discard server changes)
  const handleKeepAllLocal = useCallback(() => {
    // For conflicts, keeping local means we don't need to do anything - local version stays
    // Just remove the conflict items from the list
    const newItems = items.filter((item) => item.group !== SyncItemGroup.Conflict);
    setItems(newItems);

    // Check if we should close or continue
    const remainingConflicts = newItems.filter((i) => i.group === SyncItemGroup.Conflict || i.group === SyncItemGroup.Checking);
    if (remainingConflicts.length === 0) {
      // Signal that conflicts are resolved - side effects handled by useEffect
      setConflictsJustResolved(true);
    }
  }, [items]);

  // Resolve all conflicts by overwriting with server versions
  const handleOverwriteAllWithServer = useCallback(() => {
    const conflictItems = items.filter((item) => item.group === SyncItemGroup.Conflict);

    for (const item of conflictItems) {
      if (item.type === SyncItemType.Song) {
        const data = item.data as { original: Song; current: Song };
        // Use server version (original is server, current is local)
        database.setSong(data.original);
      } else if (item.type === SyncItemType.Leader) {
        const data = item.data as { local: Leader; remote: Leader };
        // Use server (remote) version
        database.updateLeader(data.remote);
      }
    }

    // Remove all conflict items from the list
    const newItems = items.filter((item) => item.group !== SyncItemGroup.Conflict);
    setItems(newItems);

    // Check if we should close or continue
    const remainingConflicts = newItems.filter((i) => i.group === SyncItemGroup.Conflict || i.group === SyncItemGroup.Checking);
    if (remainingConflicts.length === 0) {
      // Signal that conflicts are resolved - side effects handled by useEffect
      setConflictsJustResolved(true);
    }
  }, [items, database]);

  // Check if there are any conflicts that can be bulk-resolved
  const hasConflicts = items.some((item) => item.group === SyncItemGroup.Conflict);

  // Handle compare dialog result for song conflicts
  const handleCompareDialogClose = useCallback(
    (mergedSong?: Song) => {
      const item = compareDialogItem;
      setCompareDialogItem(null);

      if (!item || !mergedSong) return;

      if (item.group === SyncItemGroup.Conflict) {
        // User resolved the conflict
        const data = item.data as { original: Song; current: Song };
        mergedSong.Id = data.original.Id;
        if (!data.current.hasSameContent(mergedSong)) {
          database.setSong(mergedSong);
        }
        removeItemAndCheckSync(item.id);
      }
      // For Checking group, just close - no action needed
    },
    [compareDialogItem, database, removeItemAndCheckSync]
  );

  // Handle leader merge dialog result
  const handleLeaderMergeDialogSave = useCallback(
    (mergedLeader: Leader) => {
      const item = leaderMergeDialogItem;
      setLeaderMergeDialogItem(null);

      if (!item) return;

      if (item.group === SyncItemGroup.Pulled) {
        return;
      }

      database.updateLeader(mergedLeader);
      removeItemAndCheckSync(item.id);
    },
    [leaderMergeDialogItem, database, removeItemAndCheckSync]
  );

  const handleLeaderMergeDialogCancel = useCallback(() => {
    setLeaderMergeDialogItem(null);
  }, []);

  // Handle updated songs/leaders decision dialog
  const handleUpdatedSongDecision = useCallback((songId: string, decision: "upload" | "revert" | "skip") => {
    setUpdatedSongsDecisions((prev) => {
      const next = new Map(prev);
      next.set(songId, decision);
      return next;
    });
  }, []);

  const handleUpdatedLeaderDecision = useCallback((leaderId: string, decision: "upload" | "revert" | "skip") => {
    setUpdatedLeadersDecisions((prev) => {
      const next = new Map(prev);
      next.set(leaderId, decision);
      return next;
    });
    // Clear pending merge if user manually changes to revert/skip
    if (decision === "revert" || decision === "skip") {
      pendingMergedLeadersRef.current.delete(leaderId);
    }
  }, []);

  // Compare leader profile with backup: local (current) vs backup (original)
  const handleCompareLeaderWithBackup = useCallback((leader: Leader, backupLeader: Leader) => {
    // Use pending merged version as "local" if one exists from a previous merge
    const effectiveLocal = pendingMergedLeadersRef.current.get(leader.id) || leader;
    setUpdatedLeaderCompare({ leader: effectiveLocal, otherLeader: backupLeader, compareType: "backup" });
  }, []);

  // Compare leader profile with server version
  const handleCompareLeaderWithServer = useCallback(
    async (leader: Leader) => {
      // Check cache first
      const cached = serverLeaderCacheRef.current.get(leader.id);
      if (cached) {
        const effectiveLocal = pendingMergedLeadersRef.current.get(leader.id) || leader;
        setUpdatedLeaderCompare({ leader: effectiveLocal, otherLeader: cached, compareType: "server" });
        return;
      }

      try {
        const profile = await cloudApi.fetchLeaderProfile(leader.id);
        if (profile) {
          const serverLeader = database.createLeaderFromProfile(profile);
          serverLeaderCacheRef.current.set(leader.id, serverLeader);
          const effectiveLocal = pendingMergedLeadersRef.current.get(leader.id) || leader;
          setUpdatedLeaderCompare({ leader: effectiveLocal, otherLeader: serverLeader, compareType: "server" });
        } else {
          showMessage(t("Message"), t("NoServerVersionFound"));
        }
      } catch (error) {
        console.error("Sync", "Failed to fetch server leader version", error);
        showMessage(t("Error"), t("FailedToFetchServerVersion"));
      }
    },
    [database, showMessage, t]
  );

  // Handle leader compare dialog save: keep merged in-memory only, auto-select decision
  const handleUpdatedLeaderCompareClose = useCallback(
    (mergedLeader?: Leader) => {
      if (mergedLeader && updatedLeaderCompare) {
        const { leader, otherLeader, compareType } = updatedLeaderCompare;
        const leaderId = leader.id;
        const mergedClone = mergedLeader.clone();
        mergedClone.version = 0;

        const backupLeader = updatedLeadersWithBackups.find((entry) => entry.leader.id === leaderId)?.backup.leader;

        // Always prioritize backup equality: if merged == backup then local edits are effectively reverted.
        if (backupLeader && mergedClone.equals(backupLeader)) {
          handleUpdatedLeaderDecision(leaderId, "revert");
          pendingMergedLeadersRef.current.delete(leaderId);
          setUpdatedLeaderCompare(null);
          return;
        }

        if (compareType === "backup") {
          // Backup compare and not equal to backup -> upload merged changes.
          pendingMergedLeadersRef.current.set(leaderId, mergedClone);
          handleUpdatedLeaderDecision(leaderId, "upload");
        } else {
          // Comparing with server: if merged equals server → no need to upload
          // (server already has this version, higher version will be downloaded during sync)
          const serverLeader = otherLeader;
          if (mergedClone.equals(serverLeader)) {
            // User chose server version → revert local changes, server version will be downloaded
            handleUpdatedLeaderDecision(leaderId, "revert");
            pendingMergedLeadersRef.current.delete(leaderId);
          } else {
            // Merged differs from server → upload the merged version
            pendingMergedLeadersRef.current.set(leaderId, mergedClone);
            handleUpdatedLeaderDecision(leaderId, "upload");
          }
        }
      }
      setUpdatedLeaderCompare(null);
    },
    [updatedLeaderCompare, updatedLeadersWithBackups, handleUpdatedLeaderDecision]
  );

  // Compare with backup: left=backup, right=local updated
  const handleCompareWithBackup = useCallback((song: Song, backupSong: Song) => {
    setUpdatedSongCompare({ localSong: song, otherSong: backupSong, compareType: "backup" });
  }, []);

  // Compare with server: fetch server version then show dialog
  const handleCompareWithServer = useCallback(
    async (song: Song) => {
      // Check cache first
      const cached = serverSongCacheRef.current.get(song.Id);
      if (cached) {
        setUpdatedSongCompare({ localSong: song, otherSong: cached, compareType: "server" });
        return;
      }

      try {
        const historyEntries = await cloudApi.fetchSongHistory(song.Id);
        if (historyEntries.length > 0) {
          const serverSong = convertHistoryEntryToSongWithHistory(historyEntries[0]);
          serverSongCacheRef.current.set(song.Id, serverSong);
          setUpdatedSongCompare({ localSong: song, otherSong: serverSong, compareType: "server" });
        } else {
          showMessage(t("Message"), t("NoServerVersionFound"));
        }
      } catch (error) {
        console.error("Sync", "Failed to fetch server song version", error);
        showMessage(t("Error"), t("FailedToFetchServerVersion"));
      }
    },
    [showMessage, t]
  );

  // Handle compare dialog close: if user selected a version, update decision
  const handleUpdatedSongCompareClose = useCallback(
    (songId: string, compareType: "backup" | "server", mergedSong?: Song) => {
      if (mergedSong && updatedSongCompare) {
        const matchesLocal = mergedSong.hasSameContent(updatedSongCompare.localSong);
        const matchesOther = mergedSong.hasSameContent(updatedSongCompare.otherSong);

        if (compareType === "backup") {
          // Left=backup, Right=local. If user picked left (backup) → revert, if right (local) → upload
          if (matchesOther) {
            // User selected backup version → revert
            handleUpdatedSongDecision(songId, "revert");
          } else if (matchesLocal) {
            // User selected local version → upload
            handleUpdatedSongDecision(songId, "upload");
          }
        } else {
          // Left=local, Right=server. If user picked left (local) → upload, if right (server) → revert
          if (matchesLocal) {
            // User selected local version → upload
            handleUpdatedSongDecision(songId, "upload");
          } else if (matchesOther) {
            // User selected server version → revert
            handleUpdatedSongDecision(songId, "revert");
          }
        }
      }
      setUpdatedSongCompare(null);
    },
    [updatedSongCompare, handleUpdatedSongDecision]
  );

  const handleSettingsProfileDecision = useCallback((profileId: string, decision: SyncDecision) => {
    setSettingsProfileDecisions((prev) => new Map(prev).set(profileId, decision));
  }, []);

  /** Last synchronized version (left) next to this device's (right); picking one decides the change. */
  const handleCompareSettingsProfile = (change: PendingSettingsProfileChange) => {
    setSettingsProfileCompare({
      id: change.id,
      name: change.name,
      left: change.synced,
      right: change.local,
      leftLabel: t("SyncSettingsProfileLastSynced"),
      rightLabel: t("YourChanges"),
      decide: change.kind === "changed",
    });
  };

  const handleConfirmUpdatedSongsDecisions = useCallback(() => {
    setShowUpdatedSongsDialog(false);
    // Continue with sync - all default to 'upload' if not explicitly changed
    decisionsReadyToApplyRef.current = true;
    handleSyncClick();
  }, [handleSyncClick]);

  const handleCancelUpdatedSongsDialog = useCallback(() => {
    setShowUpdatedSongsDialog(false);
    setUpdatedSongsDecisions(new Map());
    setUpdatedLeadersDecisions(new Map());
    setSettingsProfileDecisions(new Map());
    setPendingSettingsProfiles([]);
    pendingMergedLeadersRef.current.clear();
    decisionsReadyToApplyRef.current = false;
    onClose();
  }, [onClose]);

  // Determine if an item is interactive (can be clicked to resolve)
  const isInteractiveItem = (item: SyncListItem): boolean => {
    return item.group === SyncItemGroup.Conflict || item.group === SyncItemGroup.Checking;
  };

  const renderGroups = () => {
    const groups = [
      { key: SyncItemGroup.Conflict, title: t("SyncConflictGroup"), isConflict: true },
      { key: SyncItemGroup.Checking, title: t("SyncCheckingGroup"), isConflict: false },
      { key: SyncItemGroup.Pushed, title: t("SyncPushedGroup"), isConflict: false },
      { key: SyncItemGroup.Pulled, title: t("SyncPulledGroup"), isConflict: false },
      { key: SyncItemGroup.Denied, title: t("SyncDeniedGroup"), isConflict: false },
    ];

    return groups.map((group) => {
      const groupItems = items.filter((item) => item.group === group.key);
      if (groupItems.length === 0) return null;

      const isCollapsed = collapsedGroups.has(group.key);

      return (
        <div key={group.key} className="sync-group">
          <h6 className={`sync-group-header ${group.isConflict ? "sync-group-conflict" : ""}`} onClick={() => toggleGroupCollapse(group.key)}>
            <span className="sync-group-collapse-icon">{isCollapsed ? "▶" : "▼"}</span>
            {group.title}
            <span className="sync-group-count">({groupItems.length})</span>
          </h6>
          {!isCollapsed && (
            <div className="sync-group-items">
              {groupItems.map((item) => {
                const interactive = isInteractiveItem(item);
                const hasRecentCompare = canCompareRecentPulledItem(item);
                return (
                  <div
                    key={item.id}
                    className={`sync-item ${interactive ? "sync-item-interactive" : ""} ${hasRecentCompare ? "sync-item-comparable" : ""}`}
                    onDoubleClick={() => handleItemDoubleClick(item)}
                    title={interactive || hasRecentCompare ? tt("dbsync_dblclk_resolve") : undefined}
                  >
                    <div className="sync-item-icon">
                      {item.type === SyncItemType.Song ? (
                        "🎵"
                      ) : item.type === SyncItemType.SettingsProfile ? (
                        <i className="fa fa-sliders" aria-hidden="true"></i>
                      ) : (
                        "👤"
                      )}
                    </div>
                    <div className="sync-item-title">{item.title}</div>
                    {interactive && (
                      <button
                        className="btn btn-sm btn-outline-primary sync-item-resolve-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleItemDoubleClick(item);
                        }}
                        title={t("SyncResolve")}
                      >
                        ⋯
                      </button>
                    )}
                    {hasRecentCompare && (
                      <button
                        className="btn btn-sm btn-outline-info sync-item-resolve-btn sync-item-compare-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRecentCompareClick(item);
                        }}
                        title={t("Compare")}
                        aria-label={t("Compare")}
                      >
                        <i className="fa fa-columns" aria-hidden="true"></i>
                        <span className="sync-item-compare-label">{t("Compare")}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    });
  };

  const showSync = state === SyncState.Idle && items.length === 0;
  const showStop = state === SyncState.Syncing;
  // Only show close when sync is complete AND no conflicts/checking items remain
  // This matches C# behavior: user must resolve all conflicts before closing
  const hasPendingItems = items.some((item) => item.group === SyncItemGroup.Conflict || item.group === SyncItemGroup.Checking);
  // Idle is also reachable by cancelling a running sync, so it must offer Close
  // as well - otherwise a cancelled sync leaves the dialog with no way out.
  const showClose = (state === SyncState.Complete || state === SyncState.Idle) && !hasPendingItems;

  // Show cancel button when there are pending conflicts and we have a backup to restore
  const showCancelSync = hasPendingItems && initialDatabaseStateRef.current !== null && state === SyncState.Complete;

  // Handle cancel sync - restore original database state
  const handleCancelSync = async () => {
    const confirmed = await showConfirmAsync(t("CancelSync"), t("CancelSyncConfirm"), { confirmText: t("DiscardAndRestore"), confirmDanger: true });

    if (confirmed && initialDatabaseStateRef.current) {
      abandonInFlightSync();
      database.restoreFromBackup(initialDatabaseStateRef.current);
      database.forceSave();
      initialDatabaseStateRef.current = null;
      setPendingVersion(null);
      setItems([]);
      onClose();
    }
  };

  // Header close (×). While conflicts are unresolved the non-conflicting server
  // changes are already saved, so closing outright would leave a half-applied
  // sync behind. Never close silently in that state - confirm first.
  const handleHeaderClose = async () => {
    if (hasPendingItems) {
      if (initialDatabaseStateRef.current !== null) {
        // A restore point exists: offer the full rollback, the only in-dialog undo.
        await handleCancelSync();
        return;
      }
      // No restore point - a guest fetch never captures one. Closing here keeps
      // the local side of every unresolved conflict, so ask for that explicitly.
      // The pending version stays unapplied on purpose: leaving the database
      // version behind makes the next sync re-detect these same conflicts.
      const keepLocal = await showConfirmAsync(t("SyncConflicts"), t("AskKeepLocalOrResolve"), {
        confirmText: t("KeepLocalVersions"),
        confirmDanger: true,
      });
      if (!keepLocal) return;
    }
    closeDialog(false);
  };

  useBackLayer(() => void handleHeaderClose());
  useBackLayer(handleCancelUpdatedSongsDialog, { open: showUpdatedSongsDialog });

  // The device profiles (besides the default one) stay on this device: say so while
  // signed in, so a profile missing from the synchronization is no surprise.
  const deviceProfileNames = token
    ? readSettingsProfiles()
        .profiles.filter((profile) => !profile.account && !profile.remote && profile.id !== DEFAULT_SETTINGS_PROFILE_ID)
        .map((profile) => profile.name)
    : [];
  const deviceProfilesNote =
    deviceProfileNames.length > 0 ? (
      <p className="text-muted small sync-device-profiles-note" data-tutorial-id="sync-device-profiles-note">
        <i className="fa fa-info-circle me-1" aria-hidden="true"></i>
        {t("SyncDeviceProfilesNote").replace("{0}", deviceProfileNames.join(", "))}
      </p>
    ) : null;

  // Prepare props for CompareDialog
  const getCompareDialogProps = () => {
    if (!compareDialogItem) return null;

    if (compareDialogItem.group === SyncItemGroup.Conflict) {
      const data = compareDialogItem.data as { original: Song; current: Song };
      return {
        originalSong: data.current, // Local modified version
        songsToCompare: [data.original], // Server version
        mode: "Conflict" as const,
      };
    } else if (compareDialogItem.group === SyncItemGroup.Pulled) {
      const data = compareDialogItem.data as { pairs: Array<{ left: Song; right: Song; id: string }>; initialPairIndex: number };
      if (!data.pairs || data.pairs.length === 0) {
        return null;
      }

      return {
        comparePairs: data.pairs.map((pair) => ({ left: pair.left, right: pair.right })),
        initialPairIndex: data.initialPairIndex,
        mode: "ComparePairs" as const,
        leftLabel: t("SyncPreviousVersion") || "Previous Version",
        rightLabel: t("SyncUpdatedVersion") || "Updated Version",
      };
    } else if (compareDialogItem.group === SyncItemGroup.Checking) {
      const data = compareDialogItem.data as { song: Song; similar: Song[] };
      return {
        originalSong: data.song, // Downloaded song
        songsToCompare: data.similar, // Similar songs in database
        mode: "ViewOnly" as const,
      };
    }
    return null;
  };

  // Prepare props for LeaderDataMergeDialog
  const getLeaderMergeDialogProps = () => {
    if (!leaderMergeDialogItem) return null;

    const data = leaderMergeDialogItem.data as { local: Leader; remote: Leader };
    return {
      localLeader: data.local,
      remoteLeader: data.remote,
      readOnly: leaderMergeDialogItem.group === SyncItemGroup.Pulled,
      localLabel: t("SyncPrevious") || "Previous",
      remoteLabel: t("SyncUpdatedMarked") || "Updated",
      preferRemoteByDefault: leaderMergeDialogItem.group === SyncItemGroup.Pulled,
    };
  };

  const compareDialogProps = getCompareDialogProps();
  const leaderMergeProps = getLeaderMergeDialogProps();

  // Rendered through a portal to document.body so it is a top-level fixed overlay
  // (consistent with MessageBox / LeaderDataMergeDialog). React portals keep the
  // context ancestry, so auth/messagebox/localization still resolve from App.
  return createPortal(
    <>
      <div className="modal-backdrop show dbsync-dialog-backdrop">
        <div className="modal d-block">
          <div className="modal-dialog modal-lg" onClick={(e) => e.stopPropagation()}>
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">{t("SyncFormTitle") || "Synchronize Database"}</h5>
                <button type="button" className="btn-close" aria-label={t("Close")} onClick={handleHeaderClose}></button>
              </div>
              <div className="modal-body">
                <div className="sync-controls">
                  {state === SyncState.Syncing && (
                    <div className="progress mb-3">
                      <div
                        className={`progress-bar progress-bar-dynamic ${progressStyle === "marquee" ? "progress-bar-striped progress-bar-animated progress-bar-width-full" : ""}`}
                        {...{
                          style: {
                            "--progress-width": progressStyle === "marquee" ? "100%" : `${(progress.current / progress.max) * 100}%`,
                          } as React.CSSProperties,
                        }}
                      />
                    </div>
                  )}
                  <div className="sync-buttons">
                    {showSync && (
                      <button className="btn btn-primary" onClick={() => handleSyncClick()}>
                        {t("Synchronize")}
                      </button>
                    )}
                    {showStop && (
                      <button className="btn btn-secondary" onClick={handleStop}>
                        {t("Cancel")}
                      </button>
                    )}
                    {showClose && (
                      // A finished sync reports completion; a cancelled one (Idle)
                      // must not, or it would stamp lastSyncDate for a sync that
                      // never ran.
                      <button className="btn btn-secondary" onClick={() => closeDialog(state === SyncState.Complete)}>
                        {t("Close")}
                      </button>
                    )}
                  </div>
                </div>
                {items.length > 0 && <SyncItemList>{renderGroups()}</SyncItemList>}
                {deviceProfilesNote}
                {/* Bulk conflict resolution buttons at bottom */}
                {hasConflicts && state === SyncState.Complete && (
                  <div className="sync-bulk-buttons mt-3">
                    <button className="btn btn-outline-secondary" onClick={handleKeepAllLocal}>
                      {t("KeepAllLocal") || "Keep All Local"}
                    </button>
                    <button className="btn btn-outline-secondary" onClick={handleOverwriteAllWithServer}>
                      {t("OverwriteAllWithServer") || "Use All Server Versions"}
                    </button>
                    {showCancelSync && (
                      <button className="btn btn-outline-danger" onClick={handleCancelSync}>
                        {t("CancelSync") || "Cancel Sync"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Compare Dialog for song conflicts/checking */}
      {compareDialogProps && (
        <Suspense fallback={<div className="loading-overlay" />}>
          <CompareDialog
            originalSong={compareDialogProps.originalSong}
            songsToCompare={compareDialogProps.songsToCompare}
            comparePairs={compareDialogProps.comparePairs}
            initialPairIndex={compareDialogProps.initialPairIndex}
            mode={compareDialogProps.mode}
            leftLabel={compareDialogProps.leftLabel}
            rightLabel={compareDialogProps.rightLabel}
            onClose={handleCompareDialogClose}
          />
        </Suspense>
      )}

      {/* Leader Merge Dialog for profile conflicts */}
      {leaderMergeProps && (
        <LeaderDataMergeDialog
          localLeader={leaderMergeProps.localLeader}
          remoteLeader={leaderMergeProps.remoteLeader}
          readOnly={leaderMergeProps.readOnly}
          localLabel={leaderMergeProps.localLabel}
          remoteLabel={leaderMergeProps.remoteLabel}
          preferRemoteByDefault={leaderMergeProps.preferRemoteByDefault}
          onSave={handleLeaderMergeDialogSave}
          onCancel={handleLeaderMergeDialogCancel}
        />
      )}

      {/* Updated Songs & Profiles Decision Dialog */}
      {showUpdatedSongsDialog && (
        <div className="modal-backdrop show dbsync-dialog-backdrop">
          <div className="modal d-block">
            <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable" onClick={(e) => e.stopPropagation()}>
              <div className="modal-content">
                <div className="modal-header">
                  <h5 className="modal-title">{t("LocallyUpdatedItems") || "Locally Updated Items"}</h5>
                  <button type="button" className="btn-close" aria-label={t("Close")} onClick={handleCancelUpdatedSongsDialog}></button>
                </div>
                <div className="modal-body">
                  <p>{t("DecideUpdatedItemsMessage") || "You have locally modified items. Please decide what to do with each:"}</p>
                  {updatedSongsWithBackups.length > 0 && (
                    <>
                      <h6>{t("LocallyUpdatedSongs") || "Songs"}</h6>
                      <div className="updated-songs-list">
                        {updatedSongsWithBackups.map(({ song, backup }) => {
                          const decision = updatedSongsDecisions.get(song.Id) || "upload";
                          return (
                            <div key={song.Id} className="updated-song-item" data-decision={decision}>
                              <div className="updated-song-header">
                                <div className="updated-song-title">{song.Title}</div>
                                <div className="updated-song-version">
                                  {t("OriginalVersion") || "Original version"}: {backup.version}
                                </div>
                              </div>
                              <div className="updated-song-actions">
                                <select
                                  className="form-select form-select-sm updated-song-select"
                                  aria-label={t("SyncSongAction")}
                                  value={decision}
                                  onChange={(e) => handleUpdatedSongDecision(song.Id, e.target.value as "upload" | "revert" | "skip")}
                                >
                                  <option value="upload">{t("UploadChanges") || "Upload Changes"}</option>
                                  <option value="revert">{t("RevertToOriginal") || "Revert to Original"}</option>
                                  <option value="skip">{t("SkipForNow") || "Skip for Now"}</option>
                                </select>
                                <button className="btn btn-sm btn-outline-info" onClick={() => handleCompareWithBackup(song, backup.song)}>
                                  {t("CompareWithBackup") || "Compare with Backup"}
                                </button>
                                <button className="btn btn-sm btn-outline-info" onClick={() => handleCompareWithServer(song)}>
                                  {t("CompareWithServer") || "Compare with Server"}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                  {updatedLeadersWithBackups.length > 0 && (
                    <>
                      <h6 className={updatedSongsWithBackups.length > 0 ? "mt-3" : ""}>{t("LocallyUpdatedProfiles") || "Profiles"}</h6>
                      <div className="updated-songs-list">
                        {updatedLeadersWithBackups.map(({ leader, backup }) => {
                          const decision = updatedLeadersDecisions.get(leader.id) || "upload";
                          const displayLeader = pendingMergedLeadersRef.current.get(leader.id) || leader;
                          return (
                            <div key={leader.id} className="updated-song-item" data-decision={decision}>
                              <div className="updated-song-header">
                                <div className="updated-song-title">👤 {displayLeader.name}</div>
                                <div className="updated-song-version">
                                  {t("OriginalVersion") || "Original version"}: {backup.version}
                                </div>
                              </div>
                              <div className="updated-song-actions">
                                <select
                                  className="form-select form-select-sm updated-song-select"
                                  aria-label={t("SyncProfileAction")}
                                  value={decision}
                                  onChange={(e) => handleUpdatedLeaderDecision(leader.id, e.target.value as "upload" | "revert" | "skip")}
                                >
                                  <option value="upload">{t("UploadChanges") || "Upload Changes"}</option>
                                  <option value="revert">{t("RevertToOriginal") || "Revert to Original"}</option>
                                  <option value="skip">{t("SkipForNow") || "Skip for Now"}</option>
                                </select>
                                <button className="btn btn-sm btn-outline-info" onClick={() => handleCompareLeaderWithBackup(leader, backup.leader)}>
                                  {t("CompareWithBackup") || "Compare with Backup"}
                                </button>
                                <button className="btn btn-sm btn-outline-info" onClick={() => handleCompareLeaderWithServer(leader)}>
                                  {t("CompareWithServer") || "Compare with Server"}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                  {pendingSettingsProfiles.length > 0 && (
                    <>
                      <h6 className={updatedSongsWithBackups.length > 0 || updatedLeadersWithBackups.length > 0 ? "mt-3" : ""}>
                        {t("SyncSettingsProfilesSection")}
                      </h6>
                      <div className="updated-songs-list" data-tutorial-id="sync-settings-profiles-decisions">
                        {pendingSettingsProfiles.map((change) => {
                          const decision = settingsProfileDecisions.get(change.id) || "upload";
                          const kindLabel =
                            change.kind === "new"
                              ? t("SyncSettingsProfileNew")
                              : change.kind === "deleted"
                                ? t("SyncSettingsProfileDeleted")
                                : t("SyncSettingsProfileChanged");
                          return (
                            <div key={change.id} className="updated-song-item" data-decision={decision}>
                              <div className="updated-song-header">
                                <div className="updated-song-title">
                                  <span
                                    className="sync-settings-profile-dot"
                                    {...{ style: { "--sync-profile-color": change.color } as React.CSSProperties }}
                                    aria-hidden="true"
                                  />
                                  {change.name}
                                </div>
                                <div className="updated-song-version">{kindLabel}</div>
                              </div>
                              <div className="updated-song-actions">
                                <select
                                  className="form-select form-select-sm updated-song-select"
                                  aria-label={t("SyncSettingsProfileAction")}
                                  value={decision}
                                  onChange={(e) => handleSettingsProfileDecision(change.id, e.target.value as SyncDecision)}
                                >
                                  <option value="upload">
                                    {change.kind === "deleted" ? t("SyncSettingsProfileUploadDeletion") : t("UploadChanges")}
                                  </option>
                                  {change.synced && (
                                    <option value="revert">
                                      {change.kind === "deleted" ? t("SyncSettingsProfileRevertDeletion") : t("SyncSettingsProfileRevert")}
                                    </option>
                                  )}
                                  <option value="skip">{t("SkipForNow")}</option>
                                </select>
                                {change.kind === "changed" && (
                                  <button className="btn btn-sm btn-outline-info" onClick={() => handleCompareSettingsProfile(change)}>
                                    {t("Compare")}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                  {deviceProfilesNote}
                </div>
                <div className="modal-footer">
                  <button className="btn btn-secondary" onClick={handleCancelUpdatedSongsDialog}>
                    {t("Cancel")}
                  </button>
                  <button className="btn btn-primary" onClick={handleConfirmUpdatedSongsDecisions}>
                    {t("Continue") || "Continue"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Compare Dialog for updated song comparison */}
      {updatedSongCompare && (
        <Suspense fallback={<div className="loading-overlay" />}>
          <CompareDialog
            originalSong={updatedSongCompare.compareType === "backup" ? updatedSongCompare.otherSong : updatedSongCompare.localSong}
            songsToCompare={[updatedSongCompare.compareType === "backup" ? updatedSongCompare.localSong : updatedSongCompare.otherSong]}
            mode="Conflict"
            leftLabel={updatedSongCompare.compareType === "backup" ? t("BackupVersion") : t("YourChanges")}
            rightLabel={updatedSongCompare.compareType === "backup" ? t("YourChanges") : t("ServerVersion")}
            leftButtonLabel={updatedSongCompare.compareType === "backup" ? t("UseBackupVersion") : t("KeepYourChanges")}
            rightButtonLabel={updatedSongCompare.compareType === "backup" ? t("KeepYourChanges") : t("UseServerVersion")}
            onClose={(mergedSong) => handleUpdatedSongCompareClose(updatedSongCompare.localSong.Id, updatedSongCompare.compareType, mergedSong)}
          />
        </Suspense>
      )}

      {/* Settings profile compare: a pending change or a downloaded version */}
      {settingsProfileCompare && (
        <Suspense fallback={<div className="loading-overlay" />}>
          <SettingsProfileCompareDialog
            name={settingsProfileCompare.name}
            left={settingsProfileCompare.left}
            right={settingsProfileCompare.right}
            leftLabel={settingsProfileCompare.leftLabel}
            rightLabel={settingsProfileCompare.rightLabel}
            leftAction={settingsProfileCompare.decide ? t("SyncSettingsProfileUseLastSynced") : undefined}
            rightAction={settingsProfileCompare.decide ? t("KeepYourChanges") : undefined}
            onPick={
              settingsProfileCompare.decide
                ? (side) => {
                    handleSettingsProfileDecision(settingsProfileCompare.id, side === "left" ? "revert" : "upload");
                    setSettingsProfileCompare(null);
                  }
                : undefined
            }
            onClose={() => setSettingsProfileCompare(null)}
          />
        </Suspense>
      )}

      {/* Leader profile compare with backup or server */}
      {updatedLeaderCompare && (
        <LeaderDataMergeDialog
          localLeader={updatedLeaderCompare.leader}
          remoteLeader={updatedLeaderCompare.otherLeader}
          localLabel={updatedLeaderCompare.compareType === "backup" ? t("YourChanges") : t("YourChanges")}
          remoteLabel={updatedLeaderCompare.compareType === "backup" ? t("BackupVersion") : t("ServerVersion")}
          onSave={(mergedLeader) => handleUpdatedLeaderCompareClose(mergedLeader)}
          onCancel={() => handleUpdatedLeaderCompareClose()}
        />
      )}
    </>,
    document.body
  );
};

/** The lists whose song versions a synchronization fetches: from yesterday on
 *  (and the personal lists); an older list's are fetched when it is loaded. */
function listSongVersionsFrom(): Date {
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - 1);
  return from;
}
export default DBSyncDialog;
