import React, { useEffect, useRef } from "react";
import type { MessageDivision, MessageDocument } from "../../../../common/message-document";
import type { MessageReferenceMode } from "../../../../common/message-reference";
import { useLocalization } from "../../../localization/LocalizationContext";
import { useTooltips } from "../../../localization/TooltipContext";
import { MessageDivisionSwitch } from "../../../shared/message/MessageDivisionSwitch";
import { MessageReferenceButton } from "../../../shared/message/MessageReferenceControls";
import { MessageText } from "../../../shared/message/MessageText";

interface MessagePartListProps {
  parts: readonly MessageDocument[];
  selected: number;
  next: number;
  checked: readonly boolean[];
  textClassName: string;
  tooltip?: string;
  onSelect: (index: number) => void;
  onToggle: (index: number) => void;
  /** What stands behind the text of the row. */
  background: (part: MessageDocument) => React.ReactNode;
}

interface MessageListHeaderProps {
  /** Empty when the message is shown whole. */
  parts: readonly MessageDocument[];
  selected: number;
  division: MessageDivision;
  onDivisionChange: (division: MessageDivision) => void;
  reference: MessageReferenceMode;
  /** The choices the message leaves; none: it has no Bible reference. */
  referenceModes: readonly MessageReferenceMode[];
  onReferenceChange: (mode: MessageReferenceMode) => void;
  /** Back to the song. */
  onClose: () => void;
}

/** Stands above the section list while the message is projected. */
export const MessageListHeader: React.FC<MessageListHeaderProps> = ({
  parts,
  selected,
  division,
  onDivisionChange,
  reference,
  referenceModes,
  onReferenceChange,
  onClose,
}) => {
  const { t } = useLocalization();
  const { tt, tl } = useTooltips();
  return (
    <div className="message-parts-head" data-tutorial-id="message-parts-head">
      <i className="fa fa-comment-o" />
      <span>{parts.length > 0 ? `${t("MessageParts")} · ${selected + 1}/${parts.length}` : t("Message")}</span>
      {referenceModes.length > 0 && <MessageReferenceButton mode={reference} modes={referenceModes} onChange={onReferenceChange} />}
      <MessageDivisionSwitch division={division} onChange={onDivisionChange} />
      <button type="button" data-tutorial-id="message-parts-close" title={tt("message_close")} aria-label={tl("message_close")} onClick={onClose}>
        <i className="fa fa-times" />
      </button>
    </div>
  );
};

/** The parts of a long message in the section list, in place of the song's sections while it is projected. */
export const MessagePartList: React.FC<MessagePartListProps> = ({
  parts,
  selected,
  next,
  checked,
  textClassName,
  tooltip,
  onSelect,
  onToggle,
  background,
}) => {
  const { t } = useLocalization();
  const items = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    items.current[next]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [next]);
  useEffect(() => {
    // The part on show has priority over the next one, and of a long one its beginning
    const item = items.current[selected];
    const tall = !!item?.parentElement && item.offsetHeight > item.parentElement.clientHeight * 0.8;
    item?.scrollIntoView({ block: tall ? "start" : "nearest", behavior: "smooth" });
  }, [selected]);

  return (
    <>
      {parts.map((part, index) => {
        // What every part repeats would only take room here
        const own = part.paragraphs.filter(({ repeat }) => !repeat);
        return (
          <div
            key={index}
            ref={(element) => {
              items.current[index] = element;
            }}
            className={`list-group-item list-group-item-action section-item${index === selected ? " active" : ""}${index === next ? " section-next" : ""}`}
            data-message-part={index}
            title={tooltip}
            onClick={() => onSelect(index)}
          >
            {background(part)}
            <div className="d-flex align-items-start">
              <input
                type="checkbox"
                className="section-checkbox mr-1 mt-1"
                checked={checked[index]}
                aria-label={t("MessagePartInclude").replace("{number}", String(index + 1))}
                onClick={(event) => event.stopPropagation()}
                onChange={() => onToggle(index)}
              />
              <div className="section-text-wrap">
                <span className={textClassName}>
                  <MessageText paragraphs={own.length > 0 ? own : part.paragraphs} />
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
};
