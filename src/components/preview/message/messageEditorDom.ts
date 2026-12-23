import {
  messageDocument,
  parseMessageMarks,
  parseMessageReference,
  type MessageDocument,
  type MessageParagraph,
  type MessageParagraphStyle,
} from "../../../../common/message-document";
import { referenceOf } from "../../../../common/message-reference";

/**
 * The editable DOM of a formatted message. Each paragraph is a <div>, each formatted run a <span>
 * that carries its marks as data: the reader goes by the data only, so the inline styles a browser
 * adds while typing or joining lines never become formatting.
 */

const BLOCK_TAGS = new Set(["DIV", "P", "LI", "UL", "OL", "BLOCKQUOTE", "PRE"]);

export function renderMessage(root: HTMLElement, document: MessageDocument, shownColour: (colour: string) => string): void {
  const dom = root.ownerDocument;
  root.replaceChildren(
    ...document.paragraphs.map((paragraph) => {
      const { align, repeat, reference, runs } = paragraph;
      const block = dom.createElement("div");
      if (align) {
        block.dataset.align = align;
        block.style.textAlign = align;
      }
      if (repeat) block.dataset.repeat = "true";
      if (reference) block.dataset.reference = JSON.stringify(reference);
      if (referenceOf(paragraph)) block.dataset.referenceLine = reference?.required ? "required" : "true";
      if (runs.length === 0) block.append(dom.createElement("br"));
      for (const { text, ...marks } of runs) {
        if (Object.keys(marks).length === 0) {
          block.append(text);
          continue;
        }
        const span = dom.createElement("span");
        span.dataset.marks = JSON.stringify(marks);
        if (marks.bold) span.style.fontWeight = "bold";
        if (marks.italic) span.style.fontStyle = "italic";
        if (marks.underline) span.style.textDecoration = "underline";
        if (marks.superscript) span.style.verticalAlign = "super";
        const size = (marks.size ?? 1) * (marks.superscript ? 0.6 : 1);
        if (size !== 1) span.style.fontSize = `${size}em`;
        if (marks.colour) span.style.color = shownColour(marks.colour);
        span.append(text);
        block.append(span);
      }
      return block;
    })
  );
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Not written by this editor
    return undefined;
  }
}

export interface ReadMessage {
  document: MessageDocument;
  /** The text offset of a DOM position inside the editor. */
  offsetOf(node: Node, offset: number): number;
}

export function readMessage(root: HTMLElement): ReadMessage {
  const lines: MessageParagraph[] = [];
  const starts = new Map<Node, number>();
  const ends = new Map<Node, number>();
  let at = 0;
  let open = false;
  /** The open line has no content yet. */
  let fresh = false;
  /** A <br> breaks the line only when something follows it. */
  let pendingBreak = false;

  const openLine = (style: MessageParagraphStyle) => {
    if (lines.length > 0) at++;
    lines.push({ ...style, runs: [] });
    open = true;
    fresh = true;
    pendingBreak = false;
  };
  const beforeContent = (style: MessageParagraphStyle) => {
    if (!open || pendingBreak) openLine(style);
    fresh = false;
  };

  const walk = (node: Node, marks: ReturnType<typeof parseMessageMarks>, style: MessageParagraphStyle) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue ?? "";
      if (text) beforeContent(style);
      starts.set(node, at);
      text.split("\n").forEach((part, index) => {
        if (index > 0) openLine(style);
        if (part) lines[lines.length - 1].runs.push({ ...marks, text: part });
        at += part.length;
      });
      ends.set(node, at);
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === "BR") {
      beforeContent(style);
      starts.set(node, at);
      ends.set(node, at);
      pendingBreak = true;
      return;
    }
    const block = node !== root && BLOCK_TAGS.has(node.tagName);
    if (node.dataset.marks) marks = parseMessageMarks(readJson(node.dataset.marks));
    if (block) {
      const own = node.dataset.align;
      if (own === "left" || own === "center" || own === "right") style = { ...style, align: own };
      if (node.dataset.repeat) style = { ...style, repeat: true };
      const reference = node.dataset.reference && parseMessageReference(readJson(node.dataset.reference));
      if (reference) style = { ...style, reference };
      if (!open || !fresh) openLine(style);
    }
    starts.set(node, at);
    for (const child of Array.from(node.childNodes)) walk(child, marks, style);
    ends.set(node, at);
    if (block) {
      open = false;
      pendingBreak = false;
    }
  };
  walk(root, {}, {});

  return {
    document: messageDocument(lines),
    offsetOf(node, offset) {
      if (node.nodeType === Node.TEXT_NODE) return (starts.get(node) ?? 0) + Math.min(offset, node.nodeValue?.length ?? 0);
      const child = node.childNodes[offset];
      const start = child && starts.get(child);
      return start ?? ends.get(node) ?? starts.get(node) ?? 0;
    },
  };
}

/** The DOM position of a text offset in what `renderMessage` drew. Between two runs: the end of the first one. */
function positionAt(root: HTMLElement, offset: number): [Node, number] {
  let at = 0;
  for (const block of Array.from(root.childNodes)) {
    const length = block.textContent?.length ?? 0;
    if (offset <= at + length) {
      for (const child of Array.from(block.childNodes)) {
        const text = child.nodeType === Node.TEXT_NODE ? child : child.firstChild;
        const childLength = text?.nodeValue?.length ?? 0;
        if (text && childLength > 0 && offset <= at + childLength) return [text, Math.max(0, offset - at)];
        at += childLength;
      }
      return [block, 0];
    }
    at += length + 1;
  }
  return [root, root.childNodes.length];
}

export function selectMessage(root: HTMLElement, anchor: number, focus: number): void {
  const selection = root.ownerDocument.getSelection();
  selection?.setBaseAndExtent(...positionAt(root, anchor), ...positionAt(root, focus));
}
