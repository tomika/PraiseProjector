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
import { SchedulePicker, type SchedulePersonalItem } from "../../shared/SchedulePicker";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";
import { useClientViewState, useClientViewStore } from "../controller/ClientViewContext";
import { icon } from "./assets";

const saveErrors: Record<string, StringKey> = {
  EXPIRED: "PlaylistTooOldToStore",
  LABEL_TAKEN: "PersonalNameDuplicate",
};

export function SavePlaylistDialog() {
  const store = useClientViewStore();
  const { saveDialog: dialog } = useClientViewState();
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

  const save = async (date: Date, personalName: string | undefined) => {
    // The picker has already asked about a list it showed on that day.
    const known = isPersonalScheduleDate(date)
      ? dialog.personal.some((item) => item.date.getTime() === date.getTime())
      : dialog.dates.some((day) => formatLocalDateKey(day) === formatLocalDateKey(date));
    setBusy(true);
    setError(null);
    try {
      let result = await store.saveWorkingPlaylist(date, personalName, known);
      if (result === "OVERWRITE" && (await askOverwrite(date, personalName))) {
        result = await store.saveWorkingPlaylist(date, personalName, true);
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
        if (!busy && !dialog.loading) void save(date, options.personalName);
      }}
      onCancel={() => store.closeSaveDialog()}
    />
  );
}
