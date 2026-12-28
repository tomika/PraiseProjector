import { useState } from "react";
import {
  PERSONAL_NAME_MAX_LENGTH,
  personalNameFromLabel,
  isPersonalPlaylist,
  playlistDisplayLabel,
  samePersonalName,
  validatePersonalName,
} from "../../../common/personal-playlists";
import type { LeaderDBProfile, PlayList } from "../../../common/pp-types";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";
import { buildPlaylistShareUrl, sharePublicLink } from "../../services/shareService";
import { unpublishedListNote, unpublishedListSongs } from "../../services/publicListNotice";
import type { StoredPlaylistChange } from "../api/ClientApi";
import { useClientViewStore } from "../controller/ClientViewContext";
import { icon } from "./assets";
import { useBackLayer } from "../../utils/useBackLayer";

const changeErrors: Record<string, StringKey> = {
  EXPIRED: "PlaylistTooOldToStore",
  OVERWRITE: "PlaylistPublicSyncFirst",
  CONFLICT: "StoredPlaylistChanged",
  LABEL_TAKEN: "PersonalNameDuplicate",
  PERSONAL: "PersonalListCannotShare",
};

const nameErrors = {
  empty: "PersonalNameEmpty",
  slash: "PersonalNameSlash",
  tooLong: "PersonalNameTooLong",
} as const;

interface StoredPlaylistActionsProps {
  profile: LeaderDBProfile;
  playlist: PlayList;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onError: (message: string | undefined) => void;
  onRename: () => void;
}

export function StoredPlaylistActions({ profile, playlist, disabled, onBusyChange, onError, onRename }: StoredPlaylistActionsProps) {
  const { t } = useLocalization();
  const store = useClientViewStore();
  const own = store.canManageStoredPlaylists(profile);
  const personal = isPersonalPlaylist(playlist);
  const isPublic = playlist.public ?? profile.visibility === "public";
  // A personal list is never shared (see common/personal-playlists).
  const canShare = !personal && (own || isPublic);
  const { leaderId } = profile;
  const { label } = playlist;
  const shownLabel = playlistDisplayLabel(label);
  const visibilityTitle = t(playlist.public ? "PlaylistPublicMakePrivate" : "PlaylistPrivateMakePublic");

  /** Which songs of the list others see in another version (services/publicListNotice). */
  const unpublishedNote = async () => unpublishedListNote(await unpublishedListSongs(leaderId, playlist.songs), t);

  const confirmMakePublic = async () =>
    store.confirmMessage("MakePlaylistPublicTitle", "AskMakePlaylistPublic", {
      confirmKey: "MakePlaylistPublicConfirm",
      values: [shownLabel],
      note: await unpublishedNote(),
    });

  async function change(operation: StoredPlaylistChange, fallback: StringKey): Promise<boolean> {
    const result = await store.changeStoredPlaylist(leaderId, label, profile.version, operation);
    if (result === "OK") return true;
    onError(t(changeErrors[result] ?? fallback));
    return false;
  }

  async function run(action: () => Promise<void>, fallback: StringKey) {
    onBusyChange(true);
    onError(undefined);
    try {
      await action();
    } catch (failure) {
      console.warn("StoredPlaylistActions", failure);
      onError(t(fallback));
    } finally {
      onBusyChange(false);
    }
  }

  async function toggleVisibility() {
    if (!playlist.public && !(await confirmMakePublic())) return;
    await change({ kind: "visibility", makePublic: !playlist.public }, "PlaylistPublicChangeFailed");
  }

  async function share() {
    if (!isPublic) {
      if (!(await confirmMakePublic())) return;
      if (!(await change({ kind: "visibility", makePublic: true }, "PlaylistPublicChangeFailed"))) return;
    } else if (own) {
      const note = await unpublishedNote();
      if (
        note &&
        !(await store.confirmMessage("PublicListUnpublishedTitle", "AskSharePublicListAnyway", {
          confirmKey: "SharePlaylist",
          values: [shownLabel],
          note,
        }))
      )
        return;
    }
    if ((await sharePublicLink(buildPlaylistShareUrl(leaderId, label), label, t("ShareLinkCopied"))) === "unavailable") {
      onError(t("ShareLinkFailed"));
    }
  }

  async function remove() {
    if (
      await store.confirmMessage("DeletePlaylistTitle", "AskDeletePlaylist", {
        confirmKey: "Delete",
        danger: true,
        values: [profile.leaderName, shownLabel],
      })
    ) {
      await change({ kind: "delete" }, "SaveFailed");
    }
  }

  return (
    <div className="cv-stored-playlist-actions">
      {own && !personal && (
        <button
          type="button"
          className="cv-iconbtn"
          data-playlist-action="visibility"
          title={visibilityTitle}
          aria-label={visibilityTitle}
          disabled={disabled}
          onClick={() => void run(toggleVisibility, "PlaylistPublicChangeFailed")}
        >
          <img className={`btnImg${playlist.public ? "" : " cv-stored-playlist-private"}`} src={icon("public-list.svg")} alt="" />
        </button>
      )}
      <button
        type="button"
        className="cv-iconbtn"
        data-playlist-action="share"
        title={t(canShare ? "SharePlaylist" : personal ? "PersonalListCannotShare" : "PlaylistNotPublicCannotShare")}
        aria-label={t("ShareNamedPlaylist").replace("{0}", shownLabel)}
        disabled={disabled || !canShare}
        onClick={() => void run(share, "ShareLinkFailed")}
      >
        <img className="btnImg" src={icon("share.svg")} alt="" />
      </button>
      {own && personal && (
        <button
          type="button"
          className="cv-iconbtn"
          data-playlist-action="rename"
          title={t("RenamePersonal")}
          aria-label={t("RenamePersonal")}
          disabled={disabled}
          onClick={onRename}
        >
          <span aria-hidden="true">✎</span>
        </button>
      )}
      {own && (
        <button
          type="button"
          className="cv-iconbtn"
          data-playlist-action="delete"
          title={t("DeletePlaylistTitle")}
          aria-label={t("DeletePlaylistTitle")}
          disabled={disabled}
          onClick={() => void run(remove, "SaveFailed")}
        >
          <img className="btnImg" src={icon("trashcan.svg")} alt="" />
        </button>
      )}
    </div>
  );
}

export function StoredPlaylistRenameDialog({ profile, playlist, onClose }: { profile: LeaderDBProfile; playlist: PlayList; onClose: () => void }) {
  const { t } = useLocalization();
  const store = useClientViewStore();
  const [name, setName] = useState(() => personalNameFromLabel(playlist.label));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const nameError = validatePersonalName(name);
  useBackLayer(() => !busy && onClose());
  const duplicate = profile.playlists.some((other) => other !== playlist && samePersonalName(personalNameFromLabel(other.label), name));
  const nameErrorMessage = nameError
    ? t(nameErrors[nameError]).replace("{0}", String(PERSONAL_NAME_MAX_LENGTH))
    : duplicate
      ? t("PersonalNameDuplicate")
      : null;

  async function rename() {
    if (busy || nameErrorMessage) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await store.changeStoredPlaylist(profile.leaderId, playlist.label, profile.version, { kind: "rename", name });
      if (result === "OK") onClose();
      else setError(t(changeErrors[result] ?? "SaveFailed"));
    } catch (failure) {
      console.warn("StoredPlaylistRenameDialog", failure);
      setError(t("SaveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cv-modal-backdrop" onClick={() => !busy && onClose()}>
      <div
        className="cv-dialog cv-text-confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("RenamePersonal")}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            if (!busy) onClose();
          }
        }}
      >
        <div className="cv-dialog-title">{t("RenamePersonal")}</div>
        <label>
          {t("PersonalName")}
          <input
            className="cv-stored-playlist-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void rename();
              }
            }}
            autoFocus
            maxLength={PERSONAL_NAME_MAX_LENGTH}
            disabled={busy}
          />
        </label>
        {(nameErrorMessage || error) && <div role="alert">{nameErrorMessage || error}</div>}
        <div className="cv-dialog-actions">
          <button type="button" className="cv-dialog-cancel" disabled={busy} onClick={onClose}>
            {t("Cancel")}
          </button>
          <button type="button" className="cv-dialog-ok" disabled={busy || !!nameErrorMessage} onClick={() => void rename()}>
            {t("Save")}
          </button>
        </div>
      </div>
    </div>
  );
}
