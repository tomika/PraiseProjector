/**
 * SavePlaylistDialog — More → Save list: saves the working playlist into a day
 * or a personal list of the leader the adapter saves to (the full view's
 * selected leader when embedded, the signed-in account's leader in the cloud
 * app). The shared <SchedulePicker> in its client-view skin; the store reads the
 * existing lists and saves.
 *
 * The picker asks before overwriting a list it knows about. A list another
 * device stored meanwhile comes back as OVERWRITE: asked again, then saved with
 * `forced`. A failed save keeps the dialog open with the reason.
 */

import { useState } from "react";
import { PERSONAL_NAME_MAX_LENGTH, isPersonalScheduleDate } from "../../../common/personal-playlists";
import { formatLocalDateKey, formatLocalDateLabel } from "../../../common/date-only";
import { applyVersionRefresh } from "../../../chordpro/playlist-version-refresh";
import { unpublishedListNote, unpublishedListSongs } from "../../services/publicListNotice";
import { SchedulePicker, type SchedulePersonalItem } from "../../shared/SchedulePicker";
import { scheduleVersionRefresh } from "../../shared/scheduleVersionRefresh";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";
import { useClientViewState, useClientViewStore } from "../controller/ClientViewContext";
import { icon } from "./assets";

const saveErrors: Record<string, StringKey> = {
  EXPIRED: "PlaylistTooOldToStore",
  LABEL_TAKEN: "PersonalNameDuplicate",
};

export function SavePlaylistDialog() {
  const store = useClientViewStore();
  const { saveDialog: dialog, playlist } = useClientViewState();
  const { t } = useLocalization();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!dialog) return null;

  const { target } = dialog;
  const personalItems: SchedulePersonalItem[] = dialog.personal
    .map(({ date, name }) => (name ? { date, name } : { date, name: t("UnnamedPersonal").replace("{0}", formatLocalDateLabel(date)), unnamed: true }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

  const askOverwrite = (date: Date, personalName: string | undefined) =>
    personalName === undefined
      ? store.confirmMessage("ConfirmOverwrite", "AskOverwriteSchedule", {
          confirmKey: "OverwriteScheduleConfirm",
          danger: true,
          values: [target.leaderName, date.toLocaleDateString()],
        })
      : store.confirmMessage("ConfirmOverwrite", "AskOverwritePersonal", {
          confirmKey: "OverwritePersonalConfirm",
          danger: true,
          values: [target.leaderName, personalName],
        });

  const save = async (date: Date, personalName: string | undefined, refreshVersions: boolean | undefined) => {
    // The picker has already asked about a list it showed on that day.
    const known = isPersonalScheduleDate(date)
      ? dialog.personal.some((item) => item.date.getTime() === date.getTime())
      : dialog.dates.some((day) => formatLocalDateKey(day) === formatLocalDateKey(date));
    setBusy(true);
    setError(null);
    try {
      if (personalName === undefined && dialog.publicDates.some((day) => formatLocalDateKey(day) === formatLocalDateKey(date))) {
        // Saving over a public list publishes what is saved.
        const rows = refreshVersions ? (dialog.versions?.rows ?? []) : [];
        const saved = applyVersionRefresh(playlist, rows, (entry, rev) => ({ ...entry, rev }));
        const note = unpublishedListNote(await unpublishedListSongs(target.leaderId, saved), t);
        const values = [formatLocalDateLabel(date)];
        if (note && !(await store.confirmMessage("PublicListUnpublishedTitle", "AskSavePublicListAnyway", { confirmKey: "Save", values, note })))
          return;
      }
      let result = await store.saveWorkingPlaylist(date, personalName, known, refreshVersions);
      if (result === "OVERWRITE" && (await askOverwrite(date, personalName))) {
        result = await store.saveWorkingPlaylist(date, personalName, true, refreshVersions);
      }
      if (result !== "OK" && result !== "OVERWRITE") setError(t(saveErrors[result] ?? "SaveFailed"));
    } catch (failure) {
      console.warn("SavePlaylistDialog", failure);
      setError(t("SaveFailed"));
    } finally {
      setBusy(false);
    }
  };

  const status = dialog.loading || busy ? t("CvLoading") : error;

  return (
    <SchedulePicker
      variant="cv"
      mode="save"
      scheduledDates={dialog.dates}
      title={`${t("SavePlaylistFor")} ${target.leaderName}`}
      weekdays={[t("WeekdaySun"), t("WeekdayMon"), t("WeekdayTue"), t("WeekdayWed"), t("WeekdayThu"), t("WeekdayFri"), t("WeekdaySat")]}
      todayLabel={t("Today")}
      action={{
        style: "icon",
        okIcon: icon("ok.svg"),
        cancelIcon: icon("cancel.svg"),
        okTitle: t("Save"),
        cancelTitle: t("Cancel"),
      }}
      headerSlot={status && <div className={`schedule-save-status${error && !busy ? " is-error" : ""}`}>{status}</div>}
      versionRefresh={scheduleVersionRefresh(dialog.versions, dialog.source, target.leaderId, t)}
      personalLists={{
        items: personalItems,
        labels: {
          datesTab: t("PlaylistTabDates"),
          personalListsTab: t("PlaylistTabPersonalLists"),
          notice: t("PersonalListsNotShared"),
          nameLabel: t("PersonalName"),
          namePlaceholder: t("PersonalNamePlaceholder"),
          existingHeading: t("ExistingPersonalLists"),
          emptyText: t("NoPersonalPlaylists").replace("{0}", target.leaderName),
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
        confirmOverwrite: (item) => askOverwrite(item.date, item.name),
      }}
      confirmOverwrite={(date) => askOverwrite(date, undefined)}
      onConfirm={(date, options) => {
        if (!busy && !dialog.loading) void save(date, options.personalName, options.refreshVersions);
      }}
      onCancel={() => store.closeSaveDialog()}
    />
  );
}
