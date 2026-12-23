import React from "react";
import type { MessageReferenceMode } from "../../../../common/message-reference";
import { useLocalization, type StringKey } from "../../../localization/LocalizationContext";
import { useTooltips, type TooltipKey } from "../../../localization/TooltipContext";

interface MessageReferenceProps {
  mode: MessageReferenceMode;
  /** What the message allows (`referenceModes`). */
  modes: readonly MessageReferenceMode[];
  onChange: (mode: MessageReferenceMode) => void;
}

const MODES: Record<MessageReferenceMode, { icon: string; label: StringKey; tooltip: TooltipKey }> = {
  whole: { icon: "fa-bookmark", label: "MessageReferenceWhole", tooltip: "message_reference_whole" },
  part: { icon: "fa-bookmark-o", label: "MessageReferencePart", tooltip: "message_reference_part" },
  off: { icon: "fa-bookmark-o", label: "MessageReferenceOff", tooltip: "message_reference_off" },
};

/** With the reference required, "off" shows it like "whole". */
const shownMode = (mode: MessageReferenceMode, modes: readonly MessageReferenceMode[]) => (modes.includes(mode) ? mode : "whole");

/** Steps through what the reference under a Bible passage names. */
export const MessageReferenceButton: React.FC<MessageReferenceProps> = ({ mode, modes, onChange }) => {
  const { tt, tl } = useTooltips();
  const shown = shownMode(mode, modes);
  const next = modes[(modes.indexOf(shown) + 1) % modes.length];
  const { icon } = MODES[shown];
  const tooltip = shown === "part" && !modes.includes("off") ? "message_reference_part_required" : MODES[shown].tooltip;
  return (
    <button
      type="button"
      className="message-reference-button"
      data-tutorial-id="message-reference"
      data-mode={shown}
      title={tt(tooltip)}
      aria-label={tl(tooltip)}
      onClick={() => onChange(next)}
    >
      <i className={`fa ${icon}`} />
    </button>
  );
};

/** The same choice with its names. */
export const MessageReferenceSelect: React.FC<MessageReferenceProps> = ({ mode, modes, onChange }) => {
  const shown = shownMode(mode, modes);
  const { t } = useLocalization();
  const { tt, tl } = useTooltips();
  return (
    <label className="message-reference-select" data-tutorial-id="message-reference-select">
      <i className={`fa ${MODES[shown].icon}`} />
      <select
        title={tt("message_reference")}
        aria-label={tl("message_reference")}
        value={shown}
        onChange={(event) => onChange(event.target.value as MessageReferenceMode)}
      >
        {modes.map((choice) => (
          <option key={choice} value={choice}>
            {t(MODES[choice].label)}
          </option>
        ))}
      </select>
    </label>
  );
};
