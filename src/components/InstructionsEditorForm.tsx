import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Song } from "../../db-common/Song";
import type { ChordSystemCode } from "../../chordpro/chordpro_base";
import { useTooltips } from "../localization/TooltipContext";
import { useLocalization, StringKey } from "../localization/LocalizationContext";
import InstructionsEditor from "../shared/InstructionsEditor";
import {
  picturesOfInstructions,
  type InstructionPictureHost,
  type InstructionPictureTarget,
  type PictureUse,
  type PlannedPicture,
} from "../../chordpro/instruction-pictures";
import { useSettings } from "../hooks/useSettings";
import { usePlannedPictures } from "../hooks/usePlannedPictures";
import InstructionPictureDialog from "./InstructionPictureDialog";

interface InstructionsEditorFormProps {
  song: Song;
  initialInstructions: string;
  isInProfile: boolean;
  onSave: (instructions: string, storeInProfile: boolean) => void;
  onClose: () => void;
}

/** Track the desktop app's dark mode (driven by the documentElement data-theme). */
function useDataThemeDark(): boolean {
  const [isDark, setIsDark] = useState(() => typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark");
  useEffect(() => {
    const apply = () => setIsDark(document.documentElement.getAttribute("data-theme") === "dark");
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return isDark;
}

/**
 * Desktop GUI instructions editor. Thin wrapper over the shared
 * <InstructionsEditor>: maps the Song entity to song data, derives dark mode
 * from the app theme, and supplies localized text labels + the desktop features
 * (panel-collapse captions and the "store in profile" checkbox).
 */
const InstructionsEditorForm: React.FC<InstructionsEditorFormProps> = ({ song, initialInstructions, isInProfile, onSave, onClose }) => {
  const { tt } = useTooltips();
  const { t } = useLocalization();
  const { settings } = useSettings();
  const isDark = useDataThemeDark();
  const [uses, setUses] = useState<readonly PictureUse[]>(() => picturesOfInstructions(initialInstructions));
  const pictures = usePlannedPictures(
    uses.map(({ picture }) => picture.reference),
    true
  );
  const [target, setTarget] = useState<{ place: InstructionPictureTarget; set: (pass: number, picture: PlannedPicture | null) => void } | null>(null);
  const view = useCallback<InstructionPictureHost["view"]>(
    ({ reference }) => {
      const state = pictures.get(reference);
      return { src: state?.picture?.thumbnail, state: state?.lookup.status ?? "loading" };
    },
    [pictures]
  );
  const pictureSupport = useMemo(
    () => ({
      view,
      changed: setUses,
      edit: (place: InstructionPictureTarget, set: (pass: number, picture: PlannedPicture | null) => void) => setTarget({ place, set }),
    }),
    [view]
  );

  const editor = (
    <InstructionsEditor
      pictures={settings?.instructionsPictureEditing ? pictureSupport : undefined}
      variant="desktop"
      songData={{ text: song.Text, system: (song.System || "G") as ChordSystemCode, language: song.Language }}
      initialInstructions={initialInstructions}
      isDark={isDark}
      localeHandler={(s) => t(s.replace(/ /g, "") as StringKey)}
      title={t("InstructionsEditorTitle")}
      closeLabel={t("Close")}
      collapse={{
        showText: true,
        left: {
          short: t("InstructionsEditorLeftPanelShort"),
          showLabel: t("InstructionsEditorShowLeftPanel"),
          hideLabel: t("InstructionsEditorCollapseLeftPanel"),
        },
        middle: {
          short: t("InstructionsEditorMiddlePanelShort"),
          showLabel: t("InstructionsEditorShowMiddlePanel"),
          hideLabel: t("InstructionsEditorCollapseMiddlePanel"),
        },
        right: {
          short: t("InstructionsEditorRightPanelShort"),
          showLabel: t("InstructionsEditorShowRightPanel"),
          hideLabel: t("InstructionsEditorCollapseRightPanel"),
        },
      }}
      storeInProfile={{ label: t("InstructionsEditorStoreInProfile"), isInProfile, defaultChecked: true }}
      action={{
        style: "text",
        clearLabel: t("InstructionsEditorClear"),
        resetLabel: t("InstructionsEditorReset"),
        saveLabel: t("Save"),
        saveTitle: tt("instructions_save"),
      }}
      onSave={onSave}
      onClose={onClose}
    />
  );
  return (
    <>
      {editor}
      {target && (
        <InstructionPictureDialog target={target.place} uses={uses} pictures={pictures} onSet={target.set} onClose={() => setTarget(null)} />
      )}
    </>
  );
};

export default InstructionsEditorForm;
