import type { AbcEditor } from "abc-gui";
import type { ChordSystemCode } from "../common/pp-types";
import { convertAbcChordNotation, mapAbcChordOffset, type AbcChordEdit, type ChordNotationIssue } from "./chord-system-conversion";

export class AbcRawDraft {
  private readonly actions = document.createElement("div");
  private readonly applyButton = document.createElement("button");
  private readonly discardButton = document.createElement("button");
  private readonly frame = document.createElement("div");
  private readonly notationLabel = document.createElement("small");
  private readonly issue = document.createElement("div");
  private readonly toolbar: HTMLElement | null;
  private readonly scoreControls: NodeListOf<HTMLElement>;
  private readonly textarea: HTMLTextAreaElement;
  private readonly system: ChordSystemCode;
  private readonly edits: AbcChordEdit[] = [];

  constructor(
    host: HTMLElement,
    private readonly nativeTextarea: HTMLTextAreaElement,
    private readonly editor: AbcEditor,
    requestedSystem: ChordSystemCode,
    private readonly describeIssue: (issue: ChordNotationIssue) => string
  ) {
    const opening = convertAbcChordNotation(editor.getValue(), "S", requestedSystem, { exact: true });
    this.system = opening.issues.length ? "S" : requestedSystem;
    this.textarea = this.system === "G" ? (nativeTextarea.cloneNode() as HTMLTextAreaElement) : nativeTextarea;
    if (this.textarea !== nativeTextarea) {
      // The dependency's textarea uses parser offsets. Keep that surface in
      // ABC notation while the editable draft uses the selected chord names.
      nativeTextarea.hidden = true;
      nativeTextarea.style.display = "none";
      nativeTextarea.after(this.textarea);
      nativeTextarea.addEventListener("select", () => this.reflectSelection());
      this.textarea.addEventListener("click", () => this.forwardSelection(new MouseEvent("click")));
      this.textarea.addEventListener("keyup", (event) => this.forwardSelection(new KeyboardEvent("keyup", { key: event.key })));
    }
    this.toolbar = host.querySelector(".abc-gui-toolbar-host");
    this.scoreControls = host.querySelectorAll(".abc-gui-body, .abc-gui-status-host");
    this.frame.className = "pp-abc-raw-draft";
    this.notationLabel.className = "text-muted px-1";
    this.actions.className = "pp-abc-raw-actions";
    this.actions.hidden = true;

    this.applyButton.type = this.discardButton.type = "button";
    this.applyButton.className = "abc-toolbar-btn abc-apply-btn";
    this.discardButton.className = "abc-toolbar-btn abc-cancel-btn";
    this.applyButton.textContent = "✓";
    this.discardButton.textContent = "✕";
    this.applyButton.addEventListener("click", () => this.finish(true));
    this.discardButton.addEventListener("click", () => this.finish(false));
    this.issue.setAttribute("role", "alert");
    this.issue.hidden = true;
    this.actions.append(this.applyButton, this.discardButton, this.issue);
    this.textarea.before(this.frame);
    this.frame.append(this.notationLabel, this.textarea, this.actions);
    this.sync();

    // abc-gui binds input directly to its document. Intercept it in the parent
    // so the native textarea retains its caret, composition and undo history.
    this.frame.addEventListener(
      "input",
      (event) => {
        if (event.target !== this.textarea) return;
        event.stopPropagation();
        this.setEditing(this.textarea.value !== this.committedText());
        this.setIssue(this.convertDraft().issues[0]);
      },
      true
    );
    const keepDraftSelection = (event: Event) => {
      if (event.target === this.textarea && !this.actions.hidden) event.stopPropagation();
    };
    this.frame.addEventListener("click", keepDraftSelection, true);
    this.frame.addEventListener("keyup", keepDraftSelection, true);
  }

  get editing(): boolean {
    return !this.actions.hidden;
  }

  readForApply(): string | null {
    if (!this.editing) return this.editor.getValue();
    const result = this.convertDraft();
    this.setIssue(result.issues[0]);
    return result.issues.length ? null : result.text;
  }

  sync() {
    if (this.editing || this.system !== "G") return;
    this.edits.length = 0;
    const source = this.editor.getValue().replace(/\r\n?/g, "\n");
    const projected = convertAbcChordNotation(source, "S", this.system, { edits: this.edits }).text;
    if (this.textarea.value !== projected) this.textarea.value = projected;
    this.reflectSelection();
  }

  private reflectSelection() {
    if (this.editing) return;
    this.textarea.setSelectionRange(
      mapAbcChordOffset(this.edits, this.nativeTextarea.selectionStart, true),
      mapAbcChordOffset(this.edits, this.nativeTextarea.selectionEnd, true)
    );
  }

  private forwardSelection(event: Event) {
    if (this.editing) return;
    this.nativeTextarea.setSelectionRange(
      mapAbcChordOffset(this.edits, this.textarea.selectionStart, false),
      mapAbcChordOffset(this.edits, this.textarea.selectionEnd, false)
    );
    this.nativeTextarea.dispatchEvent(event);
  }

  private convertDraft() {
    return convertAbcChordNotation(this.textarea.value, this.system, "S", { validateStandard: true });
  }

  private setIssue(issue?: ChordNotationIssue) {
    this.issue.textContent = issue ? this.describeIssue(issue) : "";
    this.issue.hidden = !issue;
    this.applyButton.disabled = !!issue;
    this.textarea.setAttribute("aria-invalid", String(!!issue));
  }

  setLabels(apply: string, discard: string, german: string, standard: string) {
    this.applyButton.title = apply;
    this.applyButton.setAttribute("aria-label", apply);
    this.discardButton.title = discard;
    this.discardButton.setAttribute("aria-label", discard);
    const notation = this.system === "G" ? german : standard;
    this.notationLabel.textContent = notation;
    this.textarea.setAttribute("aria-label", notation);
    // abc-gui rebuilds the toolbar when the locale changes.
    this.updateToolbar();
  }

  private committedText(): string {
    // Textareas normalize CRLF and CR to LF.
    return convertAbcChordNotation(this.editor.getValue().replace(/\r\n?/g, "\n"), "S", this.system).text;
  }

  private finish(apply: boolean) {
    if (apply) {
      const source = this.readForApply();
      if (source === null) return;
      this.editor.setValue(source);
    } else {
      const { selectionStart, selectionEnd, scrollTop, scrollLeft } = this.textarea;
      this.textarea.value = this.committedText();
      this.textarea.setSelectionRange(selectionStart, selectionEnd);
      this.textarea.scrollTop = scrollTop;
      this.textarea.scrollLeft = scrollLeft;
    }
    this.setEditing(false);
    this.setIssue();
    this.sync();
    this.textarea.focus({ preventScroll: true });
  }

  private setEditing(editing: boolean) {
    if (editing === !this.actions.hidden) return;
    this.actions.hidden = !editing;
    this.frame.classList.toggle("editing", editing);
    // Structured edits or selection changes would write back to the same field.
    for (const control of this.scoreControls) control.inert = editing;
    this.updateToolbar();
  }

  private updateToolbar() {
    if (!this.toolbar) return;
    for (const button of this.toolbar.querySelectorAll("button")) {
      // The pinned abc-gui toolbar identifies Stop by its locale-independent glyph.
      button.inert = !this.actions.hidden && button.textContent !== "■";
    }
  }
}
