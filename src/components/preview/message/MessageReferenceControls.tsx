import React from "react";
import { MESSAGE_REFERENCES, type MessageReferenceMode } from "../../../../common/message-reference";
import { useLocalization, type StringKey } from "../../../localization/LocalizationContext";
import { useTooltips, type TooltipKey } from "../../../localization/TooltipContext";

interface MessageReferenceProps {
  mode: MessageReferenceMode;
  onChange: (mode: MessageReferenceMode) => void;
}

const MODES: Record<MessageReferenceMode, { icon: string; label: StringKey; tooltip: TooltipKey }> = {
  whole: { icon: "fa-bookmark", label: "MessageReferenceWhole", tooltip: "message_reference_whole" },
  part: { icon: "fa-bookmark-o", label: "MessageReferencePart", tooltip: "message_reference_part" },
  off: { icon: "fa-bookmark-o", label: "MessageReferenceOff", tooltip: "message_reference_off" },
};

/** Steps through what the reference under a Bible passage names. */
export const MessageReferenceButton: React.FC<MessageReferenceProps> = ({ mode, onChange }) => {
  const { tt, tl } = useTooltips();
  const { icon, tooltip } = MODES[mode];
  const next = MESSAGE_REFERENCES[(MESSAGE_REFERENCES.indexOf(mode) + 1) % MESSAGE_REFERENCES.length];
  return (
    <button
      type="button"
      className="message-reference-button"
      data-tutorial-id="message-reference"
      data-mode={mode}
      title={tt(tooltip)}
      aria-label={tl(tooltip)}
      onClick={() => onChange(next)}
    >
      <i className={`fa ${icon}`} />
    </button>
  );
};

/** The same choice with its names. */
export const MessageReferenceSelect: React.FC<MessageReferenceProps> = ({ mode, onChange }) => {
  const { t } = useLocalization();
  const { tt, tl } = useTooltips();
  return (
    <label className="message-reference-select" data-tutorial-id="message-reference-select">
      <i className={`fa ${MODES[mode].icon}`} />
      <select
        title={tt("message_reference")}
        aria-label={tl("message_reference")}
        value={mode}
        onChange={(event) => onChange(event.target.value as MessageReferenceMode)}
      >
        {MESSAGE_REFERENCES.map((choice) => (
          <option key={choice} value={choice}>
            {t(MODES[choice].label)}
          </option>
        ))}
      </select>
    </label>
  );
};
