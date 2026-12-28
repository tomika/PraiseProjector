import React, { useCallback, useState } from "react";
import { passageMessage } from "../../../../common/bible";
import type { MessageDocument } from "../../../../common/message-document";
import { useLocalization } from "../../../localization/LocalizationContext";
import { useTooltips } from "../../../localization/TooltipContext";
import { localBibles } from "../../../services/bible/bibleSource";
import { BibleBrowser, type BibleGroup, type ChosenPassage } from "../../../shared/bible/BibleBrowser";
import { BibleManager } from "./BibleManager";
import { MessageCategoryButton, type NameNewCategory } from "./MessageCategoryButton";

interface BiblePanelProps {
  autoFocus: boolean;
  onInsert: (document: MessageDocument) => void;
  onReplace: (document: MessageDocument) => void;
  /** The selected passage, before it is put into the message. */
  onOffer: (offer: PassageOffer | null) => void;
  onNewCategory: NameNewCategory;
}

export interface PassageOffer {
  reference: string;
  document: MessageDocument;
}

const GROUPS: readonly BibleGroup[] = [{ key: "", source: localBibles }];

/** Finds a passage in the Bibles of this device and turns it into a message. */
export const BiblePanel: React.FC<BiblePanelProps> = ({ autoFocus, onInsert, onReplace, onOffer, onNewCategory }) => {
  const { t } = useLocalization();
  const { tt } = useTooltips();
  const [offer, setOffer] = useState<PassageOffer | null>(null);
  const choose = useCallback(
    (chosen: ChosenPassage | null) => {
      const next = chosen && { reference: chosen.reference, document: passageMessage(chosen.bible, chosen.passage, chosen.options) };
      setOffer(next);
      onOffer(next);
    },
    [onOffer]
  );
  const take = (deliver: (document: MessageDocument) => void) => {
    if (offer) deliver(offer.document);
  };
  return (
    <BibleBrowser
      groups={GROUPS}
      memoryKey="pp-bible-panel"
      autoFocus={autoFocus}
      onChoose={choose}
      onConfirm={() => take(onInsert)}
      manage={(bibles, onAdded) => <BibleManager bibles={bibles} onAdded={onAdded} />}
      actions={
        <div className="bible-actions-row bible-actions-take">
          <button type="button" className="message-button" title={tt("bible_insert")} onClick={() => take(onInsert)}>
            {t("BibleInsert")}
          </button>
          <button type="button" className="message-button message-button-primary" title={tt("bible_replace")} onClick={() => take(onReplace)}>
            {t("BibleReplace")}
          </button>
          {offer && <MessageCategoryButton document={offer.document} onNewCategory={onNewCategory} />}
        </div>
      }
    />
  );
};
