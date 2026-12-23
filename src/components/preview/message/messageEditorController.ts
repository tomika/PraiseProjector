import {
  formatMessage,
  marksOf,
  messageDocument,
  messageLength,
  messageMarksAt,
  messageStyleAt,
  messageText,
  plainMessage,
  replaceInMessage,
  sameMessage,
  sliceMessage,
  styleMessage,
  type MessageAlign,
  type MessageDocument,
  type MessageMarks,
  type MessageMarksPatch,
  type MessageParagraph,
  type MessageParagraphStyle,
} from "../../../../common/message-document";
import type { PlannedPicture } from "../../../../common/image-fingerprint";
import { keepCommonPicture, setMessagePicture, withPicture } from "../../../../common/message-pictures";
import { followReferences } from "../../../../common/message-reference";
import { readMessage, renderMessage, selectMessage } from "./messageEditorDom";
import { messageFromHtml, messageToHtml } from "./messageHtml";

export interface MessageEditorState {
  marks: MessageMarks;
  /** undefined = the projection's own alignment, null = the selected paragraphs differ. */
  align: MessageAlign | undefined | null;
  /** The paragraphs are shown under every part of a long message. */
  repeat: boolean;
  canUndo: boolean;
  canRedo: boolean;
  empty: boolean;
}

interface Selection {
  anchor: number;
  focus: number;
}

interface HistoryEntry {
  document: MessageDocument;
  selection: Selection;
}

const HISTORY_LIMIT = 200;
/** Edits of the same kind closer than this are undone together. */
const MERGE_MS = 1000;

/** The last text copied from a message editor: pasted back exactly, also its empty lines. */
let copied: { text: string; document: MessageDocument } | null = null;

/**
 * A formatted text editor over a contenteditable element. The document is the source of truth:
 * edits are made on it and drawn again. Only what an input method composes is left to the browser
 * and read back from the DOM.
 */
export class MessageEditorController {
  private onChange: (document: MessageDocument) => void = () => undefined;
  private onState: (state: MessageEditorState) => void = () => undefined;
  private document: MessageDocument;
  private selection: Selection = { anchor: 0, focus: 0 };
  /** Marks chosen at a caret, for the text typed next. */
  private pending: MessageMarks | null = null;
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private lastEdit = { kind: "", time: 0 };
  /** References whose passage has been taken out of the text; it may be pasted back. */
  private lost: MessageParagraph[] = [];
  private composition: { from: number; length: number } | null = null;

  constructor(
    private readonly root: HTMLElement,
    document: MessageDocument,
    private shownColour: (colour: string) => string
  ) {
    this.document = document;
    this.draw();
  }

  listen(onChange: (document: MessageDocument) => void, onState: (state: MessageEditorState) => void): void {
    this.onChange = onChange;
    this.onState = onState;
  }

  /** Listens to the element; returns the cleanup. */
  attach(): () => void {
    const { root } = this;
    const dom = root.ownerDocument;
    const listeners: [EventTarget, string, (event: never) => void][] = [
      [root, "beforeinput", this.handleBeforeInput],
      [root, "input", this.handleInput],
      [root, "compositionstart", this.handleCompositionStart],
      [root, "compositionend", this.handleCompositionEnd],
      [root, "keydown", this.handleKeyDown],
      [root, "copy", this.handleCopy],
      [root, "cut", this.handleCopy],
      [root, "paste", this.handlePaste],
      [root, "focus", this.handleFocus],
      [root, "dragstart", this.handleDragStart],
      [root, "drop", this.handleDrop],
      [dom, "selectionchange", this.handleSelectionChange],
    ];
    for (const [target, type, listener] of listeners) target.addEventListener(type, listener as EventListener);
    return () => {
      for (const [target, type, listener] of listeners) target.removeEventListener(type, listener as EventListener);
    };
  }

  /** Takes over a document changed elsewhere; the editor's own last change coming back is none. */
  setDocument(document: MessageDocument): void {
    if (sameMessage(document, this.document) || this.composition) return;
    this.document = document;
    this.lost = [];
    this.undoStack = [];
    this.redoStack = [];
    this.lastEdit = { kind: "", time: 0 };
    this.pending = null;
    const length = messageLength(document);
    this.selection = { anchor: Math.min(this.selection.anchor, length), focus: Math.min(this.selection.focus, length) };
    this.draw();
    this.report();
  }

  setShownColour(shownColour: (colour: string) => string): void {
    this.shownColour = shownColour;
    if (!this.composition) this.draw();
  }

  focus(atEnd = false): void {
    if (atEnd) this.selection = { anchor: messageLength(this.document), focus: messageLength(this.document) };
    this.root.focus({ preventScroll: true });
    selectMessage(this.root, this.selection.anchor, this.selection.focus);
    this.report();
  }

  toggle(mark: "bold" | "italic" | "underline" | "superscript"): void {
    this.takeSelection();
    this.applyMarks({ [mark]: this.currentMarks()[mark] ? null : true }, mark);
  }

  applyMarks(patch: MessageMarksPatch, kind = "marks"): void {
    this.takeSelection();
    const [from, to] = this.range();
    if (from === to) {
      const next: Record<string, unknown> = { ...this.currentMarks() };
      for (const [key, value] of Object.entries(patch)) next[key] = value ?? undefined;
      this.pending = marksOf(next as MessageMarks);
      this.report();
      return;
    }
    this.commit(formatMessage(this.document, from, to, patch), this.selection, `marks:${kind}:${from}:${to}`);
  }

  /** Removes the formatting of the selection, or of the whole text without one. */
  clearFormatting(): void {
    this.takeSelection();
    let [from, to] = this.range();
    if (from === to) [from, to] = [0, messageLength(this.document)];
    const patch: MessageMarksPatch = { bold: null, italic: null, underline: null, superscript: null, colour: null, size: null };
    this.pending = null;
    this.commit(styleMessage(formatMessage(this.document, from, to, patch), from, to, { align: undefined }), this.selection, "clear");
  }

  style(style: MessageParagraphStyle): void {
    this.takeSelection();
    this.commit(styleMessage(this.document, ...this.range(), style), this.selection, "style");
  }

  /** The background picture of the whole message; null takes it away. */
  setPicture(picture: PlannedPicture | null): void {
    this.pending = null;
    this.commit(setMessagePicture(this.document, picture), this.selection, "picture");
  }

  /** Text put into the range takes the picture of its surroundings, unless it has one of its own. */
  private adopt(insert: MessageDocument, from: number, to: number): MessageDocument {
    return keepCommonPicture(this.document, withPicture(insert, messageMarksAt(this.document, from, to).picture));
  }

  /** Puts a message at the caret, on lines of its own; what it repeats goes to the end of the text. */
  insert(document: MessageDocument): void {
    this.takeSelection();
    // Text after a repeated paragraph would keep it from standing under the parts
    const { paragraphs } = this.document;
    const own = paragraphs.length - [...paragraphs].reverse().findIndex(({ repeat }) => !repeat);
    const end = own > paragraphs.length ? 0 : messageLength({ version: 1, paragraphs: paragraphs.slice(0, own) });
    const [from, to] = this.range().map((offset) => Math.min(offset, end));
    const adopted = this.adopt(document, from, to);
    const [body, repeated] = [false, true].map((repeat) => adopted.paragraphs.filter((item) => !!item.repeat === repeat));
    const text = messageText(this.document);
    const lineBefore = from > 0 && text[from - 1] !== "\n";
    const lineAfter = to < text.length && text[to] !== "\n";
    const lines = [...(lineBefore ? [{ runs: [] }] : []), ...body, ...(lineAfter ? [{ runs: [] }] : [])];
    let result = lines.length > 0 ? replaceInMessage(this.document, from, to, { version: 1, paragraphs: lines }) : this.document;
    const caret = from + (lines.length > 0 ? messageLength({ version: 1, paragraphs: lines }) : 0) - (lineAfter ? 1 : 0);
    if (repeated.length > 0) {
      // A passage added to the one before it: both references stay, one under the other
      result = { version: 1, paragraphs: [...result.paragraphs, ...repeated] };
    }
    this.pending = null;
    this.commit(result, { anchor: caret, focus: caret }, "insert");
  }

  /** Another message instead of this one (undo brings it back). */
  replaceAll(document: MessageDocument): void {
    const end = messageLength(document);
    this.pending = null;
    this.commit(document, { anchor: end, focus: end }, "replace");
  }

  undo(): void {
    this.step(this.undoStack, this.redoStack);
  }

  redo(): void {
    this.step(this.redoStack, this.undoStack);
  }

  report(): void {
    const [from, to] = this.range();
    this.onState({
      marks: this.currentMarks(),
      ...messageStyleAt(this.document, from, to),
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      empty: messageLength(this.document) === 0,
    });
  }

  private range(): [number, number] {
    const { anchor, focus } = this.selection;
    return [Math.min(anchor, focus), Math.max(anchor, focus)];
  }

  private currentMarks(): MessageMarks {
    return this.pending ?? messageMarksAt(this.document, ...this.range());
  }

  private hasFocus(): boolean {
    return this.root.ownerDocument.activeElement === this.root;
  }

  private draw(): void {
    renderMessage(this.root, this.document, this.shownColour);
    if (this.hasFocus()) {
      selectMessage(this.root, this.selection.anchor, this.selection.focus);
      this.showCaret();
    }
  }

  /** Scrolls the editor so that the line of the caret is in view (the browser does it only for its own edits). */
  private showCaret(): void {
    const selection = this.root.ownerDocument.getSelection();
    const node = selection?.focusNode;
    if (!selection || !node) return;
    const range = this.root.ownerDocument.createRange();
    range.setStart(node, selection.focusOffset);
    let box = range.getClientRects()[0] as DOMRect | undefined;
    if (!box && node instanceof HTMLElement) box = node.getBoundingClientRect();
    if (!box) return;
    const view = this.root.getBoundingClientRect();
    if (box.bottom > view.bottom) this.root.scrollTop += box.bottom - view.bottom + 4;
    else if (box.top < view.top) this.root.scrollTop -= view.top - box.top + 4;
  }

  private remember(kind: string): void {
    const now = Date.now();
    const merged = kind === this.lastEdit.kind && now - this.lastEdit.time < MERGE_MS && this.undoStack.length > 0;
    this.lastEdit = { kind, time: now };
    this.redoStack = [];
    if (merged) return;
    this.undoStack.push({ document: this.document, selection: this.selection });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
  }

  /** The references say what has become of their passages. */
  private follow(document: MessageDocument): MessageDocument {
    const followed = followReferences(document, this.lost);
    this.lost = followed.lost;
    return followed.document;
  }

  private commit(edited: MessageDocument, selected: Selection, kind: string): void {
    const document = this.follow(edited);
    // Only what stands behind the text changes with it
    const end = messageLength(document);
    const selection = { anchor: Math.min(selected.anchor, end), focus: Math.min(selected.focus, end) };
    if (sameMessage(document, this.document)) {
      this.selection = selection;
      this.draw();
      this.report();
      return;
    }
    this.remember(kind);
    this.document = document;
    this.selection = selection;
    this.draw();
    this.onChange(document);
    this.report();
  }

  private step(from: HistoryEntry[], to: HistoryEntry[]): void {
    const entry = this.composition ? undefined : from.pop();
    if (!entry) return;
    to.push({ document: this.document, selection: this.selection });
    this.lastEdit = { kind: "", time: 0 };
    this.pending = null;
    this.document = entry.document;
    this.selection = entry.selection;
    this.draw();
    this.onChange(this.document);
    this.report();
  }

  private replace(from: number, to: number, insert: MessageDocument, kind: string): void {
    const caret = from + messageLength(insert);
    const document = replaceInMessage(this.document, from, to, this.adopt(insert, from, to));
    this.pending = null;
    this.commit(document, { anchor: caret, focus: caret }, kind);
  }

  private insertText(text: string, [from, to]: [number, number], kind: string): void {
    this.replace(from, to, plainMessage(text, this.pending ?? messageMarksAt(this.document, from, to)), kind);
  }

  private insertParagraph([from, to]: [number, number]): void {
    // What is written on a new line is no part of the verse before it
    const { verse: _, ...marks } = this.pending ?? messageMarksAt(this.document, from, to);
    const align = messageStyleAt(this.document, from, from).align ?? undefined;
    this.replace(
      from,
      to,
      messageDocument([
        { align, runs: [] },
        { align, runs: [] },
      ]),
      "paragraph"
    );
    // Typing goes on with the same formatting on the new line
    if (Object.keys(marks).length > 0) {
      this.pending = marks;
      this.report();
    }
  }

  /** The range an input event is about, which for a deletion is more than the selection. */
  private targetRange(event: InputEvent): [number, number] {
    const target = event.getTargetRanges?.()[0];
    if (!target || !this.root.contains(target.startContainer) || !this.root.contains(target.endContainer)) return this.range();
    const { offsetOf } = readMessage(this.root);
    const from = offsetOf(target.startContainer, target.startOffset);
    const to = offsetOf(target.endContainer, target.endOffset);
    return [Math.min(from, to), Math.max(from, to)];
  }

  private readonly handleBeforeInput = (event: InputEvent): void => {
    if (this.composition || event.isComposing || !event.cancelable) return;
    this.syncSelection();
    const type = event.inputType;
    if (type === "insertText") {
      if (event.data === null) return;
      event.preventDefault();
      this.insertText(event.data, this.range(), "typing");
    } else if (type === "insertReplacementText") {
      const text = event.data ?? event.dataTransfer?.getData("text/plain");
      if (!text) return;
      const range = this.targetRange(event);
      event.preventDefault();
      this.insertText(text, range, "replacement");
    } else if (type === "insertParagraph" || type === "insertLineBreak") {
      event.preventDefault();
      this.insertParagraph(this.range());
    } else if (type === "historyUndo" || type === "historyRedo") {
      event.preventDefault();
      if (type === "historyUndo") this.undo();
      else this.redo();
    } else if (type.startsWith("delete")) {
      const selected = this.range();
      const range = selected[0] < selected[1] ? selected : this.targetRange(event);
      // Without a usable range the browser deletes, and the result is read back
      if (range[0] === range[1]) return;
      event.preventDefault();
      this.replace(range[0], range[1], plainMessage(""), "delete");
    } else if (type.startsWith("format") || type.startsWith("insertFrom") || type.startsWith("insert")) {
      // Formatting has its own commands; paste and drop their own events
      if (type !== "insertCompositionText") event.preventDefault();
    }
  };

  /** Reads back what the browser changed by itself. */
  private readonly handleInput = (): void => {
    const read = keepCommonPicture(this.document, readMessage(this.root).document);
    this.syncSelection();
    // While an input method composes, the DOM stays as it is
    const document = this.composition ? read : this.follow(read);
    if (sameMessage(read, this.document)) return;
    this.remember(this.composition ? "typing" : "native");
    this.document = document;
    if (!this.composition) this.draw();
    this.onChange(document);
    this.report();
  };

  private readonly handleCompositionStart = (): void => {
    this.syncSelection();
    const [from, to] = this.range();
    this.composition = { from, length: messageLength(this.document) - (to - from) };
  };

  private readonly handleCompositionEnd = (): void => {
    const started = this.composition;
    this.composition = null;
    if (!started) return;
    let { document } = readMessage(this.root);
    const { pending } = this;
    this.syncSelection();
    const inserted = messageLength(document) - started.length;
    if (pending && inserted > 0) {
      const all: MessageMarksPatch = { bold: null, italic: null, underline: null, superscript: null, colour: null, size: null, ...pending };
      document = formatMessage(document, started.from, started.from + inserted, all);
    }
    this.pending = null;
    document = this.follow(keepCommonPicture(this.document, document));
    const changed = !sameMessage(document, this.document);
    if (changed) this.remember("typing");
    this.document = document;
    // Drawn again only when needed: an input method keeps its place in the text it wrote
    const clean = this.root.cloneNode(false) as HTMLElement;
    renderMessage(clean, document, this.shownColour);
    if (clean.innerHTML !== this.root.innerHTML) this.draw();
    if (changed) this.onChange(document);
    this.report();
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    const command =
      key === "z"
        ? () => (event.shiftKey ? this.redo() : this.undo())
        : event.shiftKey
          ? undefined
          : { y: () => this.redo(), b: () => this.toggle("bold"), i: () => this.toggle("italic"), u: () => this.toggle("underline") }[key];
    if (!command) return;
    event.preventDefault();
    this.syncSelection();
    command();
  };

  private readonly handleCopy = (event: ClipboardEvent): void => {
    this.syncSelection();
    const [from, to] = this.range();
    if (from === to || !event.clipboardData) return;
    event.preventDefault();
    const document = sliceMessage(this.document, from, to);
    const text = messageText(document);
    event.clipboardData.setData("text/plain", text);
    event.clipboardData.setData("text/html", messageToHtml(document));
    copied = { text, document };
    if (event.type === "cut") this.replace(from, to, plainMessage(""), "cut");
  };

  private readonly handlePaste = (event: ClipboardEvent): void => {
    event.preventDefault();
    if (!event.clipboardData) return;
    this.syncSelection();
    this.insertTransfer(event.clipboardData, this.range(), "paste");
  };

  private insertTransfer(data: DataTransfer, range: [number, number], kind: string): void {
    const text = data.getData("text/plain").replace(/\r\n?/g, "\n");
    const html = data.getData("text/html");
    const document = html ? (copied && copied.text === text ? copied.document : messageFromHtml(html)) : undefined;
    if (document) this.replace(range[0], range[1], document, kind);
    else if (text) this.insertText(text, range, kind);
  }

  /** Focus from the keyboard or the program returns to where the caret was; a click then moves it. */
  private readonly handleFocus = (): void => {
    if (!this.composition) selectMessage(this.root, this.selection.anchor, this.selection.focus);
  };

  private readonly handleDragStart = (event: DragEvent): void => {
    event.preventDefault();
  };

  private readonly handleDrop = (event: DragEvent): void => {
    event.preventDefault();
    if (!event.dataTransfer) return;
    const dom = this.root.ownerDocument as Document & {
      caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?(x: number, y: number): Range | null;
    };
    const position = dom.caretPositionFromPoint?.(event.clientX, event.clientY);
    const range = position ? null : dom.caretRangeFromPoint?.(event.clientX, event.clientY);
    const node = position?.offsetNode ?? range?.startContainer;
    if (node && this.root.contains(node)) {
      const at = readMessage(this.root).offsetOf(node, position?.offset ?? range?.startOffset ?? 0);
      this.selection = { anchor: at, focus: at };
    }
    this.root.focus();
    this.insertTransfer(event.dataTransfer, this.range(), "drop");
  };

  /** A command can come before the browser has reported the last change of the selection. */
  private takeSelection(): void {
    if (this.hasFocus()) this.syncSelection();
  }

  private syncSelection(): boolean {
    const selection = this.root.ownerDocument.getSelection();
    if (!selection?.anchorNode || !selection.focusNode) return false;
    if (!this.root.contains(selection.anchorNode) || !this.root.contains(selection.focusNode)) return false;
    const { offsetOf } = readMessage(this.root);
    const next = {
      anchor: offsetOf(selection.anchorNode, selection.anchorOffset),
      focus: offsetOf(selection.focusNode, selection.focusOffset),
    };
    if (next.anchor === this.selection.anchor && next.focus === this.selection.focus) return false;
    this.selection = next;
    if (!this.composition) {
      this.pending = null;
      // Moving away ends a run of typing
      this.lastEdit = { kind: "", time: 0 };
    }
    return true;
  }

  private readonly handleSelectionChange = (): void => {
    if (this.hasFocus() && this.syncSelection()) this.report();
  };
}
