import type { Settings } from "../../types";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";
import { SettingInfo } from "./SettingInfo";

type PlaylistCheckboxKey =
  | "playlistShowUnreachableVersionMarks"
  | "fullViewPlaylistShowButtons"
  | "fullViewPlaylistShowKey"
  | "clientViewAlwaysShowPlaylistActions";

interface Props {
  settings: Settings;
  updateSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}

/** Settings → Playlist: how the playlists of both views look and what they mark. */
export default function PlaylistSettings({ settings, updateSetting }: Props) {
  const { t } = useLocalization();
  const checkbox = (key: PlaylistCheckboxKey, label: StringKey, description: StringKey) => (
    <div className="form-group mt-2">
      <SettingInfo description={t(description)}>
        <label className="d-flex align-items-center gap-2 mb-0" htmlFor={key}>
          <input id={key} type="checkbox" checked={settings[key]} onChange={(event) => updateSetting(key, event.target.checked)} />
          {t(label)}
        </label>
      </SettingInfo>
    </div>
  );
  return (
    <div className="playlist-settings">
      <h5>{t("SettingsPlaylistSongVersions")}</h5>
      {checkbox(
        "playlistShowUnreachableVersionMarks",
        "SettingsPlaylistShowUnreachableVersionMarks",
        "SettingsPlaylistShowUnreachableVersionMarksDescription"
      )}
      <hr />
      <h5>{t("SettingsPlaylistFullView")}</h5>
      {checkbox("fullViewPlaylistShowButtons", "PlaylistShowButtons", "PlaylistShowButtonsDescription")}
      {checkbox("fullViewPlaylistShowKey", "PlaylistShowKey", "PlaylistShowKeyDescription")}
      <hr />
      <h5>{t("SettingsPlaylistClientView")}</h5>
      {checkbox(
        "clientViewAlwaysShowPlaylistActions",
        "SettingsClientViewAlwaysShowPlaylistActions",
        "SettingsClientViewAlwaysShowPlaylistActionsDescription"
      )}
    </div>
  );
}
