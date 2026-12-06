/**
 * InstructionsEditorDialog — client-view host for the shared <InstructionsEditor>.
 *
 * It keeps the client-view-specific concerns (loading the song from the store,
 * loading/error states, saving through the controller) and renders the shared
 * editor with the client-view skin: the desktop layout reskinned with the
 * client-view colours and icon buttons in place of text labels.
 */

import { useEffect, useState } from "react";
import type { SongData } from "../../../common/pp-types";
import { useClientViewState, useClientViewStore } from "../controller/ClientViewContext";
import { InstructionsEditor } from "../../shared/InstructionsEditor";
import { icon } from "./assets";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";

export function InstructionsEditorDialog() {
  const store = useClientViewStore();
  const { t } = useLocalization();
  const state = useClientViewState();

  const [songData, setSongData] = useState<SongData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<StringKey | null>(null);

  useEffect(() => {
    let active = true;

    // Match legacy editInstructions(): prefer the already-projected song that
    // the viewer is rendering, and only fall back to a song lookup when needed.
    const projectedSongText = state.display.song?.trim();
    if (projectedSongText) {
      // Syncing already-projected song text (external store data) into local
      // state when the dialog opens — a legitimate external-system sync.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSongData({
        text: state.display.song,
        system: state.display.system,
        ...(state.display.language ? { language: state.display.language } : {}),
      });
      setLoading(false);
      setError(null);
      return () => {
        active = false;
      };
    }

    const songId = state.display.songId;
    if (!songId) {
      setLoading(false);
      setError("NoSongSelected");
      return;
    }
    setLoading(true);
    setError(null);
    setSongData(null);
    void store
      .getSongData(songId)
      .then((data) => {
        if (active) setSongData(data);
      })
      .catch(() => {
        if (active) setError("CvInstructionsLoadError");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [state.display.song, state.display.system, state.display.language, state.display.songId, store]);

  return (
    <InstructionsEditor
      variant="cv"
      songData={songData}
      initialInstructions={state.instructionsEditorText}
      loading={loading}
      error={error && t(error)}
      loadingText={t("CvInstructionsLoading")}
      isDark={state.isDark}
      localeHandler={(s) => t(s.replace(/ /g, "") as StringKey)}
      title={t("InstructionsEditorTitle")}
      closeLabel={t("Close")}
      collapse={{
        showText: false,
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
      action={{
        style: "icon",
        clearIcon: icon("reset.svg"),
        resetIcon: icon("revert.svg"),
        saveIcon: icon("ok.svg"),
        clearTitle: t("CvClearInstructions"),
        resetTitle: t("CvRevertInstructions"),
        saveTitle: t("CvSaveInstructions"),
      }}
      onSave={(instructions) => store.saveInstructions(instructions)}
      onClose={() => store.closeInstructionsEditor()}
    />
  );
}
