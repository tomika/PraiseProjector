import type { AbcEditor } from "abc-gui";

export class AbcRawDraft {
  private readonly actions = document.createElement("div");
  private readonly applyButton = document.createElement("button");
  private readonly discardButton = document.createElement("button");
  private readonly frame = document.createElement("div");
  private readonly toolbar: HTMLElement | null;
  private readonly scoreControls: NodeListOf<HTMLElement>;

  constructor(
    host: HTMLElement,
    private readonly textarea: HTMLTextAreaElement,
    private readonly editor: AbcEditor
  ) {
    this.toolbar = host.querySelector(".abc-gui-toolbar-host");
    this.scoreControls = host.querySelectorAll(".abc-gui-body, .abc-gui-status-host");
    this.frame.className = "pp-abc-raw-draft";
    this.actions.className = "pp-abc-raw-actions";
    this.actions.hidden = true;

    this.applyButton.type = this.discardButton.type = "button";
    this.applyButton.className = "abc-toolbar-btn abc-apply-btn";
    this.discardButton.className = "abc-toolbar-btn abc-cancel-btn";
    this.applyButton.textContent = "✓";
    this.discardButton.textContent = "✕";
    this.applyButton.addEventListener("click", () => this.finish(true));
    this.discardButton.addEventListener("click", () => this.finish(false));
    this.actions.append(this.applyButton, this.discardButton);
    this.textarea.before(this.frame);
    this.frame.append(this.textarea, this.actions);

    // abc-gui binds input directly to its document. Intercept it in the parent
    // so the native textarea retains its caret, composition and undo history.
    this.frame.addEventListener(
      "input",
      (event) => {
        if (event.target !== this.textarea) return;
        event.stopPropagation();
        this.setEditing(this.textarea.value !== this.committedText());
      },
      true
    );
    const keepDraftSelection = (event: Event) => {
      if (event.target === this.textarea && !this.actions.hidden) event.stopPropagation();
    };
    this.frame.addEventListener("click", keepDraftSelection, true);
    this.frame.addEventListener("keyup", keepDraftSelection, true);
  }

  get value(): string | undefined {
    return this.actions.hidden ? undefined : this.textarea.value;
  }

  setLabels(apply: string, discard: string) {
    this.applyButton.title = apply;
    this.applyButton.setAttribute("aria-label", apply);
    this.discardButton.title = discard;
    this.discardButton.setAttribute("aria-label", discard);
    // abc-gui rebuilds the toolbar when the locale changes.
    this.updateToolbar();
  }

  private committedText(): string {
    // Textareas normalize CRLF and CR to LF.
    return this.editor.getValue().replace(/\r\n?/g, "\n");
  }

  private finish(apply: boolean) {
    if (apply) {
      this.editor.setValue(this.textarea.value);
    } else {
      const { selectionStart, selectionEnd, scrollTop, scrollLeft } = this.textarea;
      this.textarea.value = this.committedText();
      this.textarea.setSelectionRange(selectionStart, selectionEnd);
      this.textarea.scrollTop = scrollTop;
      this.textarea.scrollLeft = scrollLeft;
    }
    this.setEditing(false);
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
