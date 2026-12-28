import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ownPicture, pictureFor, type InstructionPictureTarget, type PictureUse, type PlannedPicture } from "../../chordpro/instruction-pictures";
import type { PlannedPictureState } from "../hooks/usePlannedPictures";
import { useLocalization } from "../localization/LocalizationContext";
import { loadPicture, pairPicture, referToPicture, type LoadedPicture } from "../services/plannedPictures";
import ImageSelector from "./preview/ImageSelector";
import "./InstructionPictureDialog.css";
import { useBackLayer } from "../utils/useBackLayer";

interface InstructionPictureDialogProps {
  target: InstructionPictureTarget;
  uses: readonly PictureUse[];
  pictures: ReadonlyMap<string, PlannedPictureState>;
  onSet: (pass: number, picture: PlannedPicture | null) => void;
  onClose: () => void;
}

/** The library's pictures that look like the missing one. */
const Candidates: React.FC<{ ids: readonly string[]; label: string; onChoose: (id: string) => void }> = ({ ids, label, onChoose }) => {
  const [images, setImages] = useState<LoadedPicture[]>([]);
  useEffect(() => {
    let cancelled = false;
    void Promise.all(ids.map(loadPicture)).then((loaded) => {
      if (!cancelled) setImages(loaded.filter((image) => !!image));
    });
    return () => {
      cancelled = true;
    };
  }, [ids]);
  return (
    <div className="planned-picture-candidates">
      {images.map(({ id, dataUrl }) => (
        <button key={id} type="button" className="btn btn-outline-secondary" onClick={() => onChoose(id)}>
          <img src={dataUrl} alt="" />
          {label}
        </button>
      ))}
    </div>
  );
};

/** Chooses the picture a section, or the whole song, is projected with. */
const InstructionPictureDialog: React.FC<InstructionPictureDialogProps> = ({ target, uses, pictures, onSet, onClose }) => {
  const { t } = useLocalization();
  useBackLayer(onClose);
  const { section, passes } = target;
  const [pass, setPass] = useState(target.pass ?? 0);
  const own = ownPicture(uses, section, pass);
  const inherited = own ? undefined : pictureFor(uses, section, pass);
  const [pairOnly, setPairOnly] = useState(true);
  const [busy, setBusy] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const lookup = own && pictures.get(own.reference)?.lookup;
  const lost = lookup?.status === "missing" || lookup?.status === "unsure";

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const pair = (id: string) => {
    if (own) pairPicture(own.reference, id);
    onClose();
  };

  const choose = async (id: string | null) => {
    // A click on the picture already chosen changes nothing
    if (!id) return onClose();
    if (lost && pairOnly) return pair(id);
    setBusy(true);
    const picture = await referToPicture(id);
    setBusy(false);
    setUnreadable(!picture);
    if (!picture) return;
    onSet(pass, picture);
    onClose();
  };

  return createPortal(
    <div className="modal-backdrop show planned-picture-backdrop" onClick={onClose}>
      <div className="modal show d-block" role="dialog" aria-modal="true" aria-labelledby="planned-picture-title">
        <div className="modal-dialog modal-lg modal-dialog-scrollable modal-dialog-centered">
          <div className="modal-content" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <h5 className="modal-title" id="planned-picture-title">
                {t("InstructionPictureTitle")}: {section || t("InstructionsPictureSong")}
              </h5>
              <button type="button" className="btn-close" onClick={onClose} aria-label={t("Close")}></button>
            </div>
            <div className="modal-body">
              {passes > 1 && (
                <select
                  className="form-select mb-2"
                  data-tutorial-id="instruction-picture-pass"
                  aria-label={t("InstructionPicturePass")}
                  value={pass}
                  onChange={(event) => setPass(Number(event.target.value))}
                >
                  <option value={0}>{t("InstructionPictureEveryTime")}</option>
                  {Array.from({ length: passes }, (_, index) => (
                    <option key={index + 1} value={index + 1}>
                      {t("InstructionPictureOnlyTime").replace("{n}", String(index + 1))}
                      {ownPicture(uses, section, index + 1) ? " ●" : ""}
                    </option>
                  ))}
                </select>
              )}
              {inherited && <p className="text-muted small mb-2">{t("InstructionPictureInherited").replace("{name}", inherited.name)}</p>}
              {lost && (
                <div className="alert alert-warning py-2">
                  <div>
                    {t(lookup.status === "unsure" ? "InstructionPictureUnsureHelp" : "InstructionPictureMissingHelp").replace("{name}", own!.name)}
                  </div>
                  {lookup.status === "unsure" && <Candidates ids={lookup.candidates} label={t("InstructionPictureThisOne")} onChoose={pair} />}
                  <div className="form-check mt-1">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="plannedPicturePairOnly"
                      checked={pairOnly}
                      onChange={(event) => setPairOnly(event.target.checked)}
                    />
                    <label className="form-check-label" htmlFor="plannedPicturePairOnly">
                      {t("InstructionPicturePairOnly")}
                    </label>
                  </div>
                </div>
              )}
              {unreadable && <div className="alert alert-danger py-2">{t("InstructionPictureUnreadable")}</div>}
              <div className={busy ? "planned-picture-busy" : undefined}>
                <ImageSelector gridOnly selectedImageId={lookup?.status === "found" ? lookup.id : null} onSelectImage={(id) => void choose(id)} />
              </div>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-outline-danger me-auto"
                disabled={!own || busy}
                onClick={() => {
                  onSet(pass, null);
                  onClose();
                }}
              >
                {t("InstructionPictureRemove")}
              </button>
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                {t("Cancel")}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default InstructionPictureDialog;
