import { useState } from "react";
import {
  FAVORITE_NAME_MAX_LENGTH,
  favoriteNameFromLabel,
  isFavoritePlaylist,
  sameFavoriteName,
  validateFavoriteName,
} from "../../../common/favorite-playlists";
import type { LeaderDBProfile, PlayList } from "../../../common/pp-types";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";
import { buildPlaylistShareUrl, sharePublicLink } from "../../services/shareService";
import type { StoredPlaylistChange } from "../api/ClientApi";
import { useClientViewStore } from "../controller/ClientViewContext";
import { icon } from "./assets";

const changeErrors: Record<string, StringKey> = {
  EXPIRED: "PlaylistTooOldToStore",
  OVERWRITE: "PlaylistPublicSyncFirst",
  CONFLICT: "StoredPlaylistChanged",
  LABEL_TAKEN: "FavoriteNameDuplicate",
};

const nameErrors = {
  empty: "FavoriteNameEmpty",
  slash: "FavoriteNameSlash",
  tooLong: "FavoriteNameTooLong",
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
  const isPublic = playlist.public ?? profile.visibility === "public";
  const canShare = own || isPublic;
  const { leaderId } = profile;
  const { label } = playlist;
  const visibilityTitle = t(playlist.public ? "PlaylistPublicMakePrivate" : "PlaylistPrivateMakePublic");

  const confirmMakePublic = () =>
    store.confirmMessage("MakePlaylistPublicTitle", "AskMakePlaylistPublic", {
      confirmKey: "MakePlaylistPublicConfirm",
      values: [label],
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
        values: [profile.leaderName, label],
      })
    ) {
      await change({ kind: "delete" }, "SaveFailed");
    }
  }

  return (
    <div className="cv-stored-playlist-actions">
      {own && (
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
        title={t(canShare ? "SharePlaylist" : "PlaylistNotPublicCannotShare")}
        aria-label={t("ShareNamedPlaylist").replace("{0}", label)}
        disabled={disabled || !canShare}
        onClick={() => void run(share, "ShareLinkFailed")}
      >
        <img className="btnImg" src={icon("share.svg")} alt="" />
      </button>
      {own && isFavoritePlaylist(playlist) && (
        <button
          type="button"
          className="cv-iconbtn"
          data-playlist-action="rename"
          title={t("RenameFavorite")}
          aria-label={t("RenameFavorite")}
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
  const [name, setName] = useState(() => favoriteNameFromLabel(playlist.label));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const nameError = validateFavoriteName(name);
  const duplicate = profile.playlists.some((other) => other !== playlist && sameFavoriteName(favoriteNameFromLabel(other.label), name));
  const nameErrorMessage = nameError
    ? t(nameErrors[nameError]).replace("{0}", String(FAVORITE_NAME_MAX_LENGTH))
    : duplicate
      ? t("FavoriteNameDuplicate")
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
        aria-label={t("RenameFavorite")}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            if (!busy) onClose();
          }
        }}
      >
        <div className="cv-dialog-title">{t("RenameFavorite")}</div>
        <label>
          {t("FavoriteName")}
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
            maxLength={FAVORITE_NAME_MAX_LENGTH}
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
