import React from "react";
import { MESSAGE_DIVISIONS, type MessageDivision } from "../../../common/message-document";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";
import { useTooltips, type TooltipKey } from "../../localization/tooltipTexts";

interface MessageDivisionSwitchProps {
  division: MessageDivision;
  onChange: (division: MessageDivision) => void;
  /** Names the choices beside their icons. */
  labels?: boolean;
}

const CHOICES: Record<MessageDivision, { icon: string; label: StringKey; tooltip: TooltipKey }> = {
  whole: { icon: "fa-file-text-o", label: "MessageDivisionWhole", tooltip: "message_division_whole" },
  auto: { icon: "fa-clone", label: "MessageDivisionAuto", tooltip: "message_division_auto" },
  verse: { icon: "fa-list-ol", label: "MessageDivisionVerse", tooltip: "message_division_verse" },
};

/** One picture, as much on each as fits, or a verse on each. */
export const MessageDivisionSwitch: React.FC<MessageDivisionSwitchProps> = ({ division, onChange, labels }) => {
  const { t } = useLocalization();
  const { tt, tl } = useTooltips();
  return (
    <div className="message-division" role="group" aria-label={t("MessageDivision")} data-tutorial-id="message-division">
      {MESSAGE_DIVISIONS.map((choice) => {
        const { icon, label, tooltip } = CHOICES[choice];
        return (
          <button
            key={choice}
            type="button"
            data-division={choice}
            title={tt(tooltip)}
            aria-label={labels ? undefined : tl(tooltip)}
            aria-pressed={division === choice}
            onClick={() => onChange(choice)}
          >
            <i className={`fa ${icon}`} />
            {labels && <span>{t(label)}</span>}
          </button>
        );
      })}
    </div>
  );
};
