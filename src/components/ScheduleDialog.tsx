import React, { useState } from "react";
import { Leader } from "../../db-common/Leader";
import { formatLocalDateLabel } from "../../common/date-only";
import { PERSONAL_LIST_ICON, PERSONAL_NAME_MAX_LENGTH, personalNameFromLabel, isPersonalScheduleDate } from "../../common/personal-playlists";
import { useMessageBox } from "../contexts/MessageBoxContext";
import { useLocalization } from "../localization/LocalizationContext";
import { SchedulePicker, type SchedulePersonalItem } from "../shared/SchedulePicker";
import { scheduleVersionRefresh } from "../shared/scheduleVersionRefresh";
import type { PlaylistPlace, PlaylistVersionRefresh } from "../../chordpro/playlist-version-refresh";
import { GroupedPicker } from "../shared/GroupedPicker";
import { useLeaderTreeView } from "../hooks/useLeaderTreeView";
import { getAssetPath } from "../utils/assetPath";

interface ScheduleDialogProps {
  leader: Leader;
  mode: "save" | "load";
  /** `personalName` is set when a personal list is saved (see common/personal-playlists). */
  onConfirm: (date: Date, leader: Leader, shareAfterSave: boolean, personalName?: string, refreshVersions?: boolean) => void;
  /** Save mode: the songs of the working list with a newer version, and where that list came from. */
  versionRefresh?: { refresh: PlaylistVersionRefresh; source: PlaylistPlace | null };
  /** Deletes a playlist of an own leader (already confirmed by the dialog). */
  onDeletePlaylist?: (date: Date, leader: Leader) => void;
  /** Renames a personal list of an own leader. */
  onRenamePersonal?: (date: Date, leader: Leader, name: string) => void;
  /** Makes a stored playlist of an own leader public or private in the cloud. */
  onTogglePublic?: (date: Date, leader: Leader, makePublic: boolean) => Promise<void>;
  onShare: (date: Date, leader: Leader) => void | Promise<void>;
  onCancel: () => void;
  initialDate?: Date | null;
  /** Load mode only: the user's own (synced) leaders selectable in the dialog. */
  ownLeaders?: Leader[];
  /** Load mode only: other leaders' read-only public lists. */
  publicLeaders?: Leader[];
  /** Load mode only: re-fetch the public-leader mirror on demand (the 🔄 button). */
  onRefreshPublic?: () => Promise<void>;
  /** Whether the user may change a synchronized leader's stored lists (delete,
   *  rename, public switch). Saving is not limited by it. Default: yes. */
  canUpdateLeader?: (leaderId: string) => boolean;
}

/**
 * Desktop GUI date picker. Thin wrapper over the shared {@link SchedulePicker}:
 * sources the leader's already-scheduled dates from the local profile, supplies
 * localized text labels, and wires the overwrite confirmation to the app's
 * MessageBox — mirroring how InstructionsEditorForm wraps the shared editor.
 *
 * In load mode the header slot carries a leader switcher (own + public groups)
 * and a refresh button, so any leader's list can be loaded without leaving the
 * dialog. Save mode has no switcher — saving always targets the own leader.
 */
export const ScheduleDialog: React.FC<ScheduleDialogProps> = ({
  leader,
  mode,
  onConfirm,
  onDeletePlaylist,
  onRenamePersonal,
  onTogglePublic,
  onShare,
  onCancel,
  initialDate,
  ownLeaders = [],
  publicLeaders = [],
  onRefreshPublic,
  canUpdateLeader,
  versionRefresh,
}) => {
  const { showConfirmAsync } = useMessageBox();
  const { t } = useLocalization();
  const [activeLeaderId, setActiveLeaderId] = useState(leader.id);
  const [refreshing, setRefreshing] = useState(false);
  // Bumped after a rename/delete, which change the leader in place.
  const [, setRevision] = useState(0);

  const findLeader = (id: string) => ownLeaders.find((l) => l.id === id) ?? publicLeaders.find((l) => l.id === id);

  // After a refresh the leader lists are rebuilt with fresh instances — follow
  // the active id to the new instance so the schedule reflects the fetch.
  const matchingLeader = findLeader(activeLeaderId);
  const fallbackLeader = ownLeaders[0] ?? publicLeaders[0];
  const activeLeader = matchingLeader ?? fallbackLeader ?? leader;

  // Save mode always targets the own selected leader; in load mode only the own
  // leaders' playlists can be renamed or deleted, public ones are read-only. A
  // synchronized leader the cloud gives read access only is read-only too.
  const canEdit = (mode === "save" || ownLeaders.some((l) => l.id === activeLeader.id)) && (canUpdateLeader?.(activeLeader.id) ?? true);

  const schedule = activeLeader.getSchedule();
  const datedSchedule = schedule.filter((date) => !isPersonalScheduleDate(date));
  const personalItems: SchedulePersonalItem[] = schedule
    .filter((date) => isPersonalScheduleDate(date))
    .map((date) => {
      const name = personalNameFromLabel(activeLeader.getPlaylist(date)?.name);
      return name ? { date, name } : { date, name: t("UnnamedPersonal").replace("{0}", formatLocalDateLabel(date)), unnamed: true };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

  const describePlaylist = (date: Date) =>
    isPersonalScheduleDate(date)
      ? `${PERSONAL_LIST_ICON} ${personalItems.find((item) => item.date.getTime() === date.getTime())?.name ?? ""}`
      : date.toLocaleDateString();

  const handleDelete = async (date: Date) => {
    if (!onDeletePlaylist) return;
    const confirmed = await showConfirmAsync(
      t("DeletePlaylistTitle"),
      t("AskDeletePlaylist").replace("{0}", activeLeader.name).replace("{1}", describePlaylist(date)),
      { confirmText: t("Delete"), confirmDanger: true }
    );
    if (!confirmed) return;
    onDeletePlaylist(date, activeLeader);
    setRevision((value) => value + 1);
  };

  const handleRename = (date: Date, name: string) => {
    if (!onRenamePersonal) return;
    onRenamePersonal(date, activeLeader, name);
    setRevision((value) => value + 1);
  };

  const handleTogglePublic = async (date: Date, makePublic: boolean) => {
    if (!onTogglePublic) return;
    await onTogglePublic(date, activeLeader, makePublic);
    setRevision((value) => value + 1);
  };

  const showSwitcher = mode === "load" && ownLeaders.length + publicLeaders.length > 0;
  const [treeView, setTreeView] = useLeaderTreeView();
  // The cloud mirror follows server/database order. Keep its dropdown groups
  // predictable and easy to scan without mutating the source list: the group
  // circle's leaders (every list) first, then the other leaders' public lists.
  const sortedPublicLeaders = [...publicLeaders].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const groupCircleLeaders = sortedPublicLeaders.filter((l) => l.visibility === "group");
  const otherPublicLeaders = sortedPublicLeaders.filter((l) => l.visibility !== "group");

  const treeItems = (list: Leader[]) => list.map((l) => ({ id: l.id, name: l.name, groupPath: l.groupPath }));
  const hasListedLeaders = groupCircleLeaders.length + otherPublicLeaders.length > 0;

  const headerSlot = showSwitcher ? (
    <div className="schedule-leader-row">
      <GroupedPicker
        searchable
        className="schedule-leader-select"
        buttonClassName="form-select form-select-sm"
        label={t("Leader")}
        value={activeLeader.id}
        onChange={setActiveLeaderId}
        sections={[
          { id: "own", label: t("MyLeaders"), items: treeItems(ownLeaders) },
          { id: "group", label: t("GroupLeaders"), items: treeItems(groupCircleLeaders), tree: treeView, flatWhenOnePath: true },
          { id: "public", label: t("PublicLeaders"), items: treeItems(otherPublicLeaders), tree: treeView },
        ]}
      />
      {hasListedLeaders && (
        <button
          type="button"
          className={`btn btn-sm btn-outline-secondary schedule-tree-btn${treeView ? " active" : ""}`}
          title={t("LeaderTreeView")}
          aria-label={t("LeaderTreeView")}
          aria-pressed={treeView}
          onClick={() => setTreeView(!treeView)}
        >
          <img src={getAssetPath("images/group-tree.svg")} alt="" aria-hidden="true" />
        </button>
      )}
      {onRefreshPublic && (
        <button
          type="button"
          className="btn btn-sm btn-outline-secondary schedule-refresh-btn"
          title={t("RefreshLeaderLists")}
          aria-label={t("RefreshLeaderLists")}
          disabled={refreshing}
          onClick={() => {
            setRefreshing(true);
            void onRefreshPublic().finally(() => setRefreshing(false));
          }}
        >
          🔄
        </button>
      )}
    </div>
  ) : undefined;

  return (
    <SchedulePicker
      key={activeLeader.id}
      variant="desktop"
      mode={mode}
      scheduledDates={datedSchedule}
      initialDate={initialDate}
      title={`${mode === "save" ? t("SavePlaylistFor") : t("LoadPlaylistFor")} ${activeLeader.name}`}
      weekdays={[t("WeekdaySun"), t("WeekdayMon"), t("WeekdayTue"), t("WeekdayWed"), t("WeekdayThu"), t("WeekdayFri"), t("WeekdaySat")]}
      todayLabel={t("Today")}
      noSchedulesText={t("NoScheduledPlaylists").replace("{0}", activeLeader.name)}
      action={{ style: "text", okLabel: mode === "save" ? t("Save") : t("Load"), cancelLabel: t("Cancel") }}
      shareAction={{
        icon: getAssetPath("images/share.svg"),
        title: t("SharePlaylist"),
        afterSaveLabel: t("ShareAfterSave"),
        onShare: (date) => onShare(date, activeLeader),
      }}
      publicAction={
        canEdit && onTogglePublic
          ? {
              icon: getAssetPath("images/public-list.svg"),
              isPublic: (date) => !!activeLeader.getPlaylist(date)?.isPublic,
              publicTitle: t("PlaylistPublicMakePrivate"),
              privateTitle: t("PlaylistPrivateMakePublic"),
              onToggle: handleTogglePublic,
            }
          : undefined
      }
      deleteAction={
        canEdit && onDeletePlaylist
          ? { icon: getAssetPath("images/trashcan.svg"), title: t("DeletePlaylistTitle"), onDelete: handleDelete }
          : undefined
      }
      personalLists={{
        items: personalItems,
        labels: {
          datesTab: t("PlaylistTabDates"),
          personalListsTab: t("PlaylistTabPersonalLists"),
          notice: t("PersonalListsNotShared"),
          nameLabel: t("PersonalName"),
          namePlaceholder: t("PersonalNamePlaceholder"),
          existingHeading: t("ExistingPersonalLists"),
          emptyText: t("NoPersonalPlaylists").replace("{0}", activeLeader.name),
          filterPlaceholder: t("FilterPersonalLists"),
          renameTitle: t("RenamePersonal"),
          renameSave: t("Save"),
          renameCancel: t("Cancel"),
          willOverwrite: t("PersonalWillOverwrite"),
          duplicate: t("PersonalNameDuplicate"),
          noFreeSlot: t("PersonalNoFreeSlot"),
          errors: {
            empty: t("PersonalNameEmpty"),
            slash: t("PersonalNameSlash"),
            tooLong: t("PersonalNameTooLong").replace("{0}", String(PERSONAL_NAME_MAX_LENGTH)),
          },
        },
        confirmOverwrite: (item) =>
          showConfirmAsync(t("ConfirmOverwrite"), t("AskOverwritePersonal").replace("{0}", activeLeader.name).replace("{1}", item.name), {
            confirmText: t("OverwritePersonalConfirm"),
            confirmDanger: true,
          }),
        onRename: canEdit && onRenamePersonal ? handleRename : undefined,
      }}
      confirmOverwrite={(date) =>
        showConfirmAsync(
          t("ConfirmOverwrite"),
          t("AskOverwriteSchedule").replace("{0}", activeLeader.name).replace("{1}", date.toLocaleDateString()),
          {
            confirmText: t("OverwriteScheduleConfirm"),
            confirmDanger: true,
          }
        )
      }
      headerSlot={headerSlot}
      versionRefresh={scheduleVersionRefresh(versionRefresh?.refresh, versionRefresh?.source, activeLeader.id, t)}
      onConfirm={(date, options) => onConfirm(date, activeLeader, options.shareAfterSave, options.personalName, options.refreshVersions)}
      onCancel={onCancel}
    />
  );
};
