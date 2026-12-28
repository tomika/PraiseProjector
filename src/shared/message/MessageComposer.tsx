import React, { useEffect, useMemo, useState } from "react";
import { passageMessage } from "../../../common/bible";
import { messageForTransport, type MessageControlAnswer, type MessageControlRequest } from "../../../common/message-control";
import { plainMessage, type MessageDocument } from "../../../common/message-document";
import { rememberDocument } from "./messageHistory";
import { useLocalization, type StringKey } from "../../localization/LocalizationContext";
import { hostBibles, localBibles, type MessageControlSend } from "../../services/bible/bibleSource";
import { BibleBrowser, type BibleGroup, type ChosenPassage } from "../bible/BibleBrowser";
import { MessagePicker, type CategoryPlace, type EarlierMessage } from "./MessagePicker";
import "./messageControl.css";
import { useBackLayer } from "../../utils/useBackLayer";

/** Whose Bibles and messages are offered: this device's ("own": it projects itself), the host's, or both. */
export type MessageComposerContent = "own" | "host" | "both";

type Pane = "bible" | "earlier" | "text";

const PANES: Record<Pane, { icon: string; label: StringKey }> = {
  bible: { icon: "fa-book", label: "MessagePaneBible" },
  earlier: { icon: "fa-history", label: "MessagePaneHistory" },
  text: { icon: "fa-pencil", label: "MessagePaneText" },
};

const REFUSALS: Record<Exclude<MessageControlAnswer["status"], "ok">, StringKey> = {
  stale: "MessageProjectFailed",
  missing: "MessageHostMissing",
  empty: "MessageNothingToShow",
  unavailable: "MessageProjectFailed",
};

/** What is asked of the projection, and the message itself when it is one of this device. */
interface Projection {
  request: MessageControlRequest;
  own?: MessageDocument;
}

/** What the window goes on with when it is opened again: the next message of a planned sermon. */
interface ComposerMemory {
  /** The page the last message was projected from. */
  pane: Pane;
  category: CategoryPlace | null;
  /** The message of the category projected last. */
  after: string | null;
}

const MEMORY_KEY = "pp-cv-message-window";

function readMemory(): ComposerMemory {
  try {
    const { pane, category, after } = (JSON.parse(localStorage.getItem(MEMORY_KEY) ?? "null") ?? {}) as Partial<ComposerMemory>;
    const known = category && (category.from === "own" || category.from === "host") && typeof category.id === "string";
    return {
      pane: pane === "earlier" || pane === "text" ? pane : "bible",
      category: known ? { from: category.from, id: category.id } : null,
      after: known && typeof after === "string" ? after : null,
    };
  } catch {
    return { pane: "bible", category: null, after: null };
  }
}

function writeMemory(memory: ComposerMemory): void {
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memory));
  } catch {
    // Only a convenience
  }
}

interface MessageComposerProps {
  content: MessageComposerContent;
  /** Has to stay the same while the window is open. */
  send: MessageControlSend;
  /** The longest document (JSON bytes) that can be sent. */
  maxDocumentBytes: number;
  /** Also called when the message has been projected. */
  onClose: () => void;
}

/** Chooses a Bible passage, an earlier message or a written text, and projects it. */
export const MessageComposer: React.FC<MessageComposerProps> = ({ content, send, maxDocumentBytes, onClose }) => {
  const { t } = useLocalization();
  const [memory] = useState(readMemory);
  const [pane, setPane] = useState(memory.pane);
  /** The earlier messages are asked for only when they are looked at. */
  const [earlierSeen, setEarlierSeen] = useState(pane === "earlier");
  const [category, setCategory] = useState(memory.category);
  const [passage, setPassage] = useState<ChosenPassage | null>(null);
  const [earlier, setEarlier] = useState<EarlierMessage | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<StringKey | null>(null);
  // A keyboard that slides up would cover the books
  const [autoFocus] = useState(() => window.matchMedia("(pointer: fine)").matches);

  const own = content !== "host";
  const host = content === "own" ? null : send;
  const hostSource = useMemo(() => host && hostBibles(host), [host]);
  const ownLabel = t("MessageOnThisDevice");
  const hostLabel = t("MessageOnHost");
  const groups = useMemo(
    (): BibleGroup[] => [
      ...(own ? [{ key: "own", label: hostSource ? ownLabel : undefined, source: localBibles }] : []),
      ...(hostSource ? [{ key: "host", label: own ? hostLabel : undefined, source: hostSource }] : []),
    ],
    [own, hostSource, ownLabel, hostLabel]
  );

  useBackLayer(onClose);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const ownMessage = (document: MessageDocument): Projection => ({ request: { op: "show", document: { ...document } }, own: document });
  const projection = (): Projection | null => {
    if (pane === "text") return text.trim() ? ownMessage(plainMessage(text.trimEnd())) : null;
    if (pane === "earlier") {
      if (!earlier) return null;
      return earlier.from === "own"
        ? ownMessage(earlier.document)
        : { request: { op: "show", earlier: earlier.key, ...(earlier.category !== undefined && { category: earlier.category }) } };
    }
    if (!passage) return null;
    const { bible, passage: chosen, options } = passage;
    if (passage.group === "own") return ownMessage(passageMessage(bible, chosen, options));
    const ranges = chosen.ranges.map(({ from, to }) => ({ from: { ...from }, to: { ...to } }));
    return { request: { op: "show", passage: { bible: bible.id, book: chosen.book, ranges, ...options } } };
  };
  const ready = pane === "text" ? !!text.trim() : pane === "earlier" ? !!earlier : !!passage;

  const project = async () => {
    const wanted = busy ? null : projection();
    if (!wanted) return;
    let { request } = wanted;
    if (wanted.own) {
      const document = messageForTransport(wanted.own, maxDocumentBytes);
      if (!document) return setError("MessageTooLong");
      request = { op: "show", document: { ...document } };
    }
    setBusy(true);
    setError(null);
    try {
      const { status } = await send(request);
      if (status !== "ok") return setError(REFUSALS[status]);
      // The host remembers what it projects; this device its own messages
      if (wanted.own && content === "both") rememberDocument(wanted.own);
      const last = pane === "earlier" && earlier ? (earlier.category !== undefined ? earlier.key : null) : memory.after;
      writeMemory({ pane, category, after: last });
      onClose();
    } catch (failure) {
      console.warn("Message", "Could not be projected", failure);
      setError("MessageProjectFailed");
    } finally {
      setBusy(false);
    }
  };
  const choose = (next: Pane) => {
    setPane(next);
    setError(null);
    if (next === "earlier") setEarlierSeen(true);
  };

  const failure = error && (
    <span className="message-composer-error" role="alert">
      {t(error)}
    </span>
  );
  const button = (
    <button
      type="button"
      className="message-button message-button-primary"
      data-tutorial-id="message-window-project"
      disabled={!ready || busy}
      aria-busy={busy}
      onClick={() => void project()}
    >
      {t("MessageProject")}
    </button>
  );
  return (
    <div className="message-composer" data-tutorial-id="message-window">
      <header>
        <div className="message-panes" role="tablist" aria-label={t("CvProjectMessage")} data-tutorial-id="message-window-panes">
          {(Object.keys(PANES) as Pane[]).map((name) => (
            <button key={name} type="button" role="tab" data-choice={name} aria-selected={pane === name} onClick={() => choose(name)}>
              <i className={`fa ${PANES[name].icon}`} />
              {t(PANES[name].label)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="message-tool"
          data-tutorial-id="message-window-close"
          aria-label={t("Close")}
          title={t("Close")}
          onClick={onClose}
        >
          <i className="fa fa-times" />
        </button>
      </header>
      {/* What was chosen on one page stays while another one is looked at */}
      <section hidden={pane !== "bible"}>
        <BibleBrowser
          groups={groups}
          memoryKey="pp-cv-bible-panel"
          autoFocus={autoFocus}
          onChoose={setPassage}
          onConfirm={() => void project()}
          confirm={button}
          notice={failure}
          empty={
            <>
              <i className="fa fa-book" />
              <p>{t(content === "own" ? "MessageNoBible" : content === "host" ? "MessageNoBibleOnHost" : "MessageNoBibleAnywhere")}</p>
            </>
          }
        />
      </section>
      <section hidden={pane !== "earlier"}>
        {earlierSeen && (
          <MessagePicker
            own={own}
            host={host}
            category={category}
            onCategory={(next) => {
              setCategory(next);
              setEarlier(null);
            }}
            after={memory.after}
            chosen={earlier}
            onChoose={setEarlier}
          />
        )}
      </section>
      <section hidden={pane !== "text"}>
        <textarea
          value={text}
          data-tutorial-id="message-window-text"
          placeholder={t("MessageTextPlaceholder")}
          aria-label={t("MessagePaneText")}
          onChange={(event) => setText(event.target.value)}
        />
      </section>
      {pane !== "bible" && (
        <footer>
          {failure}
          {button}
        </footer>
      )}
    </div>
  );
};
