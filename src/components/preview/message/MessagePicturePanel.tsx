import React, { useState } from "react";
import type { PlannedPicture } from "../../../../common/image-fingerprint";
import type { MessageDocument } from "../../../../common/message-document";
import { messagePictures } from "../../../../common/message-pictures";
import { usePlannedPictures } from "../../../hooks/usePlannedPictures";
import { useLocalization } from "../../../localization/LocalizationContext";
import { referToPicture } from "../../../services/plannedPictures";
import ImageSelector from "../ImageSelector";

interface MessagePicturePanelProps {
  document: MessageDocument;
  onSet: (picture: PlannedPicture | null) => void;
}

/** Gives a message its background picture, or takes it away. */
export const MessagePicturePanel: React.FC<MessagePicturePanelProps> = ({ document, onSet }) => {
  const { t } = useLocalization();
  const [busy, setBusy] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const planned = messagePictures(document);
  const lookups = usePlannedPictures(
    planned.map(({ reference }) => reference),
    false
  );
  const [picture] = planned;
  const lookup = planned.length === 1 ? lookups.get(picture.reference)?.lookup : undefined;

  const choose = async (id: string | null) => {
    if (!id) return onSet(null);
    setBusy(true);
    const chosen = await referToPicture(id);
    setBusy(false);
    setUnreadable(!chosen);
    if (chosen) onSet(chosen);
  };
  const state = unreadable
    ? t("InstructionPictureUnreadable")
    : planned.length > 1
      ? t("MessagePictureSeveral")
      : picture
        ? t(lookup && lookup.status !== "found" ? "PlannedPictureLost" : "PlannedPictureShown").replace("{name}", picture.name)
        : t("MessagePictureNone");

  return (
    <>
      <div className="message-picture-state" data-tutorial-id="message-picture-state">
        <span>{state}</span>
        {picture && (
          <button type="button" className="message-button" data-tutorial-id="message-picture-remove" onClick={() => onSet(null)}>
            {t("InstructionPictureRemove")}
          </button>
        )}
      </div>
      <div className="message-side-scroll message-picture-grid" data-busy={busy || undefined}>
        <ImageSelector gridOnly selectedImageId={lookup?.status === "found" ? lookup.id : null} onSelectImage={(id) => void choose(id)} />
      </div>
    </>
  );
};
