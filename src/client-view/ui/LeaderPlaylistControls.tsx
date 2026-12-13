/**
 * LeaderPlaylistControls — the leader + date selectors, the list filter and the
 * replace button for the leader-playlists mode. They live in the search row
 * (#filterRow), in place of the song filter, while the chosen playlist's songs
 * render below in LeaderPlaylistPicker.
 *
 * The leader select groups the user's own synced leaders, the leaders of the
 * user's group circle (every list, read-only) and other leaders' public
 * (read-only) lists; the tree button arranges the latter two by the group tree
 * (useLeaderTreeView, saved in the settings). The playlist select lists the
 * dated playlists and,
 * in a separate group, the leader's named personal lists. The filter input searches
 * ALL of the selected leader's playlists; while it is non-empty the date select
 * is hidden (matches span every list) and the picker below shows the matches
 * with their list label. The
 * `:=` button always replaces the LOCAL working playlist with the selected
 * leader playlist — never the other way around — so it stays active while
 * filtering (tapping a match first selects that match's dated list).
 */

import { useState } from "react";
import { PERSONAL_LIST_ICON } from "../../../common/personal-playlists";
import type { LeaderDBProfile, PlayList } from "../../../common/pp-types";
import { useLeaderTreeView } from "../../hooks/useLeaderTreeView";
import { GroupedPicker } from "../../shared/GroupedPicker";
import { useClientViewState, useClientViewStore } from "../controller/ClientViewContext";
import { icon } from "./assets";
import { useLocalization } from "../../localization/LocalizationContext";
import { StoredPlaylistActions, StoredPlaylistRenameDialog } from "./StoredPlaylistActions";

export function LeaderPlaylistControls() {
  const store = useClientViewStore();
  const { t } = useLocalization();
  const state = useClientViewState();
  const [treeView, setTreeView] = useLeaderTreeView();
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const [renameTarget, setRenameTarget] = useState<{ profile: LeaderDBProfile; playlist: PlayList }>();

  const profiles = state.leaderProfiles;
  const selectedProfile = profiles.find((profile) => profile.leaderId === state.selectedLeaderId);
  const playlistsByLabel = new Map(selectedProfile?.playlists.map((playlist) => [playlist.label, playlist]));
  const groups = store.groupedLeaderProfiles();
  const dates = store.leaderPlaylistOptions();
  const entries = store.selectedLeaderEntries();
  const filtering = state.leaderFilterText.trim().length > 0;
  // Until the mirror refresh ends, no leaders means "not yet", not "none".
  const awaitingLeaders = state.leaderProfilesLoading || state.leaderProfilesRefreshing;

  const treeItems = (list: LeaderDBProfile[]) => list.map((p) => ({ id: p.leaderId, name: p.leaderName, groupPath: p.groupPath }));
  const hasListedLeaders = groups.group.length + groups.public.length > 0;

  const playlistOptions = (list: typeof dates) => list.map(({ label, text }) => ({ id: label, name: text }));

  return (
    <div className="cv-leaderlists-controls">
      <div className="cv-leaderlists-fields">
        <GroupedPicker
          searchable
          className="cv-leader-select"
          buttonClassName="cv-leader-select-button"
          label={t("Leader")}
          emptyText={t(awaitingLeaders ? "CvLoading" : "CvNoLeaders")}
          value={state.selectedLeaderId}
          disabled={state.leaderProfilesLoading || profiles.length === 0}
          onChange={(id) => store.selectLeader(id)}
          sections={[
            { id: "own", label: t("CvMyLeaders"), items: treeItems(groups.own) },
            { id: "group", label: t("CvMyGroup"), items: treeItems(groups.group), tree: treeView, flatWhenOnePath: true },
            { id: "public", label: t("CvPublic"), items: treeItems(groups.public), tree: treeView },
          ]}
        />

        {hasListedLeaders && (
          <button
            type="button"
            className={`cv-leader-tree-btn${treeView ? " cv-leader-tree-on" : ""}`}
            title={t("CvGroupTreeView")}
            aria-label={t("CvGroupTreeView")}
            aria-pressed={treeView}
            onClick={() => setTreeView(!treeView)}
          >
            <img src={icon("group-tree.svg")} alt="" aria-hidden="true" />
          </button>
        )}

        {!filtering && (
          <GroupedPicker
            className="cv-date-select"
            buttonClassName="cv-date-select-button"
            label={t("CvPlaylistDate")}
            value={state.selectedPlaylistLabel}
            emptyText="—"
            disabled={state.leaderProfilesLoading || dates.length === 0}
            onChange={(id) => store.selectLeaderDate(id)}
            renderItemAction={(id) => {
              const playlist = playlistsByLabel.get(id);
              return selectedProfile && playlist ? (
                <StoredPlaylistActions
                  profile={selectedProfile}
                  playlist={playlist}
                  disabled={actionBusy}
                  onBusyChange={setActionBusy}
                  onError={setActionError}
                  onRename={() => {
                    setActionError(undefined);
                    setRenameTarget({ profile: selectedProfile, playlist });
                  }}
                />
              ) : null;
            }}
            sections={[
              { id: "dates", label: t("CvDates"), items: playlistOptions(dates.filter((d) => !d.personal)) },
              {
                id: "personalLists",
                label: `${PERSONAL_LIST_ICON} ${t("CvPersonalLists")}`,
                items: playlistOptions(dates.filter((d) => d.personal)),
              },
            ]}
          />
        )}

        <input
          className="cv-leader-filter"
          type="text"
          aria-label={t("CvSearchLeaderLists")}
          title={t("CvSearchLeaderLists")}
          placeholder={t("CvSearchLists")}
          value={state.leaderFilterText}
          disabled={state.leaderProfilesLoading || profiles.length === 0}
          onChange={(e) => store.setLeaderFilterText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              store.setLeaderFilterText("");
            }
          }}
        />
      </div>

      <button
        type="button"
        className="cv-leader-replace-btn"
        title={t("CvReplacePlaylist")}
        aria-label={t("CvReplacePlaylist")}
        disabled={entries.length === 0}
        onClick={() => void store.replaceWithLeaderPlaylist()}
      >
        :=
      </button>
      {actionError && (
        <div className="cv-leaderlist-action-error" role="alert">
          {actionError}
        </div>
      )}
      {renameTarget && <StoredPlaylistRenameDialog {...renameTarget} onClose={() => setRenameTarget(undefined)} />}
    </div>
  );
}
