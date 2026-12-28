import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { parseMessageView, type MessageView as PartOnShow } from "../../../../common/message-control";
import { parseMessageDocument, plainMessage, type MessageDocument, type MessageParagraph } from "../../../../common/message-document";
import { MessageText } from "../../../shared/message/MessageText";
import { useLocalization } from "../../../localization/LocalizationContext";
import { readMessagePages } from "../../../services/bible/bibleSource";
import { useClientViewState, useClientViewStore } from "../../controller/ClientViewContext";
import type { ProjectedMessage } from "./useMessageUi";

/** How soon the texts of the parts are asked for again after a failure. */
const RETRY_MS = 3000;
const SMALLEST_FONT = 16;
const LARGEST_FONT = 72;

/** The part on show, which comes with the display; from a host that leaves a long one out, its plain text. */
export function usePartOnShow(): PartOnShow {
  const { messageView, display } = useClientViewState();
  const text = display.message ?? "";
  return useMemo(() => parseMessageView(messageView) ?? { title: "", document: plainMessage(text) }, [messageView, text]);
}

/** The whole text of every part, asked for when another message (or another division) is shown; null until they are there. */
function useMessageTexts(rev: string): readonly MessageDocument[] | null {
  const { message } = useClientViewStore();
  const [texts, setTexts] = useState<{ rev: string; parts: MessageDocument[] } | null>(null);
  useEffect(() => {
    let timer = 0;
    let current = true;
    const ask = () => {
      // Texts of a message shown meanwhile are left alone: its revision is on its way, or this one comes back
      let same = true;
      readMessagePages(
        message.request,
        { op: "text" },
        (answer) => answer.texts,
        (_, answer) => (same &&= answer.rev === rev) && current
      ).then(
        (items) => {
          if (!current) return;
          if (same) setTexts({ rev, parts: items.map((item) => parseMessageDocument(item) ?? plainMessage("")) });
          else timer = window.setTimeout(ask, RETRY_MS);
        },
        (error) => {
          if (!current) return;
          console.warn("Message", "The text of the projected message could not be read", error);
          timer = window.setTimeout(ask, RETRY_MS);
        }
      );
    };
    ask();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [message, rev]);
  return texts?.rev === rev && texts.parts.length > 0 ? texts.parts : null;
}

const Paragraphs = ({ paragraphs }: { paragraphs: readonly MessageParagraph[] }) =>
  paragraphs.map((paragraph, index) => (
    <span key={index} className="message-view-line" data-repeat={paragraph.repeat}>
      <MessageText paragraphs={[paragraph]} />
    </span>
  ));

/** One picture's text, as large as it fits. */
function SinglePart({ document }: { document: MessageDocument }) {
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const frame = box.current;
    const content = text.current;
    if (!frame || !content) return;
    const fit = () => {
      content.style.overflowWrap = "normal";
      const fits = (size: number) => {
        content.style.fontSize = `${size}px`;
        return content.offsetHeight <= frame.clientHeight && content.scrollWidth <= content.clientWidth;
      };
      let [low, high] = [SMALLEST_FONT, LARGEST_FONT];
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (fits(middle)) low = middle;
        else high = middle - 1;
      }
      // A word is cut only where the smallest font leaves no room for it
      if (!fits(low)) content.style.overflowWrap = "anywhere";
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [document]);
  return (
    <div className="message-view-single" ref={box}>
      <div ref={text}>
        <Paragraphs paragraphs={document.paragraphs} />
      </div>
    </div>
  );
}

function PartList({ texts, projected }: { texts: readonly MessageDocument[]; projected: ProjectedMessage }) {
  const { t } = useLocalization();
  const { part, rev, send } = projected;
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const frame = list.current;
    const shown = frame?.children[part];
    if (!frame || !(shown instanceof HTMLElement)) return;
    // In the middle, or a longer one from its beginning
    const room = Math.max(0, frame.clientHeight - shown.offsetHeight);
    frame.scrollTop = shown.offsetTop - room / 2;
  }, [part, texts]);
  return (
    <ol className="message-view-parts" ref={list} aria-label={t("MessageParts")} data-tutorial-id="client-message-part-list">
      {texts.map(({ paragraphs }, index) => {
        // What every part repeats (the reference) stands in the bar
        const own = paragraphs.filter(({ repeat }) => !repeat);
        return (
          <li key={index}>
            <button type="button" aria-current={index === part} onClick={() => send({ op: "select", part: index, rev })}>
              <b>{index + 1}</b>
              <span>
                <Paragraphs paragraphs={own.length > 0 ? own : paragraphs} />
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function LeaderView({ projected }: { projected: ProjectedMessage }) {
  const texts = useMessageTexts(projected.rev);
  const { document } = usePartOnShow();
  return texts && texts.length > 1 ? <PartList texts={texts} projected={projected} /> : <SinglePart document={texts?.[0] ?? document} />;
}

function ViewerView() {
  return <SinglePart document={usePartOnShow().document} />;
}

/** The projected message in the song's place: all of its parts for the one who leads, the part on show for the others. */
export function MessageView({ projected }: { projected: ProjectedMessage }) {
  const { isDark } = useClientViewState();
  return (
    <div className="message-ui message-view" data-dark={isDark} data-tutorial-id="client-message-view">
      {projected.leads ? <LeaderView projected={projected} /> : <ViewerView />}
    </div>
  );
}
