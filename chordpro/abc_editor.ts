// Thin wrapper around the `abc-gui` package (github:tomika/abc-gui).
// Preserves the AbcWysiwygEditor public surface that chordpro_editor.ts uses:
//   - constructor(parentElement, callbacks, isDark, localize, tooltip, locale)
//   - open(abc: string)
//   - close(apply: boolean)
//   - setDark(isDark: boolean)
//   - setLocale(locale)
//   - dispose()
//   - isOpen

import { mount, type AbcEditor, type HeaderOptionDefaults, type LocaleId } from "abc-gui";
import "abc-gui/style.css";
import { AbcRawDraft } from "./abc-raw-draft";
import { lookupChordInfo } from "./allchords";
import { ChordProChordBase, getChordSystem, type ChordSystemCode } from "./chordpro_base";
import { chordSymbolInSystem, convertAbcChordNotation, type ChordNotationIssue } from "./chord-system-conversion";

const NOTE_BASE_MIDI: Record<string, number> = {
  C: 60,
  D: 62,
  E: 64,
  F: 65,
  G: 67,
  A: 69,
  B: 71,
};

function accidentalShift(a: string | undefined): number {
  if (!a) return 0;
  if (a === "#" || a === "\u266F") return 1;
  if (a === "b" || a === "\u266D") return -1;
  return 0;
}

function chordToMidi(chord: string): number[] {
  if (!chord) return [];
  // The quality may hold a slash ("6/9") or spaces ("7(#5 #9)"); a bass is a note name.
  const m = /^\s*([A-G])([#b\u266F\u266D]?)(.*?)(?:\s*\/\s*([A-G])([#b\u266F\u266D]?))?\s*$/.exec(chord);
  if (!m) return [];
  const rootBase = NOTE_BASE_MIDI[m[1]];
  if (rootBase === undefined) return [];
  const root = rootBase + accidentalShift(m[2]);
  const quality = (m[3] ?? "").trim();
  const info = lookupChordInfo(ChordProChordBase.formatSymbol(quality));
  const steps = info && info.steps.length > 0 ? info.steps : [0, 4, 7];
  const notes = steps.map((s) => root + s);
  if (m[4]) {
    const bassBase = NOTE_BASE_MIDI[m[4]];
    if (bassBase !== undefined) {
      const bass = bassBase + accidentalShift(m[5]) - 12;
      notes.unshift(bass);
    }
  }
  return notes;
}

export interface AbcEditorCallbacks {
  onAbcTextChanged?: (newText: string) => void;
  onClose?: (newText: string | undefined) => void;
  onOpenChordSelector?: (currentChord: string, onSelected: (chord?: string) => void) => void;
}

export class AbcWysiwygEditor {
  private backdrop: HTMLDivElement;
  private container: HTMLDivElement;
  private host: HTMLDivElement;
  private readonly sourceIssue = document.createElement("div");
  private splashOverlay: HTMLDivElement | null = null;

  private editor: AbcEditor | null = null;
  private rawDraft: AbcRawDraft | null = null;
  private originalAbc = "";
  private currentAbc = "";
  private chordSystem: ChordSystemCode = "S";
  private isDark = false;
  private locale: LocaleId = "en";
  private disposed = false;
  private localizeFn?: (s: string) => string;

  get isOpen(): boolean {
    return this.backdrop.style.display !== "none";
  }

  constructor(
    private parentElement: HTMLElement,
    private callbacks: AbcEditorCallbacks = {},
    isDark = false,
    localize?: (s: string) => string,
    _tooltip?: (key: string) => string | undefined,
    locale: LocaleId = "en"
  ) {
    this.isDark = isDark;
    this.localizeFn = localize;
    this.locale = locale;

    this.backdrop = document.createElement("div");
    this.backdrop.className = "abc-editor-backdrop";
    this.backdrop.style.display = "none";
    this.backdrop.addEventListener("mousedown", (e) => {
      if (e.target === this.backdrop) {
        e.preventDefault();
        e.stopPropagation();
      }
    });

    this.container = document.createElement("div");
    this.container.className = "abc-wysiwyg-editor" + (this.isDark ? " dark" : "");
    this.backdrop.appendChild(this.container);

    const header = document.createElement("div");
    header.className = "abc-editor-header";

    const title = document.createElement("span");
    title.className = "abc-editor-title";
    title.textContent = this.L("ABC Notation Editor");
    header.appendChild(title);

    const btns = document.createElement("span");
    btns.className = "abc-editor-header-btns";

    const helpBtn = document.createElement("button");
    helpBtn.type = "button";
    helpBtn.className = "abc-toolbar-btn";
    helpBtn.textContent = "\u2753 " + this.L("Help");
    helpBtn.title = this.L("Show tutorial");
    helpBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.showSplash();
    });

    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "abc-toolbar-btn abc-apply-btn";
    applyBtn.textContent = "\u2713 " + this.L("Apply");
    applyBtn.title = this.L("Apply changes and close");
    applyBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.close(true);
    });

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "abc-toolbar-btn abc-cancel-btn";
    cancelBtn.textContent = "\u2715 " + this.L("Cancel");
    cancelBtn.title = this.L("Discard changes and close");
    cancelBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.close(false);
    });

    btns.appendChild(helpBtn);
    btns.appendChild(applyBtn);
    btns.appendChild(cancelBtn);
    header.appendChild(btns);
    this.container.appendChild(header);
    this.sourceIssue.className = "alert alert-warning py-1 mb-0";
    this.sourceIssue.setAttribute("role", "alert");
    this.sourceIssue.hidden = true;
    this.container.appendChild(this.sourceIssue);

    this.host = document.createElement("div");
    this.host.className = "abc-gui-host";
    this.host.style.flex = "1 1 auto";
    this.host.style.minHeight = "0";
    this.host.style.overflow = "hidden";
    this.host.addEventListener(
      "keydown",
      (event) => {
        // Keep native textarea and button actions while blocking score shortcuts on the host.
        if (this.rawDraft?.editing) event.stopPropagation();
      },
      true
    );
    this.container.appendChild(this.host);

    // Attach to document.body so the editor covers the full client area
    // (like CompareDialog) rather than just the chordpro parent element.
    document.body.appendChild(this.backdrop);
  }

  open(abcText: string, headerOptionDefaults: HeaderOptionDefaults = {}) {
    if (this.disposed) return;
    this.originalAbc = abcText;
    this.currentAbc = abcText;
    this.sourceIssue.hidden = true;
    this.chordSystem = headerOptionDefaults.germanAlphabet?.value ? "G" : "S";
    this.backdrop.style.display = "";

    if (this.editor) {
      this.editor.destroy();
      this.editor = null;
    }
    this.host.innerHTML = "";

    this.editor = mount(this.host, {
      value: abcText,
      theme: this.isDark ? "dark" : "light",
      locale: this.locale,
      onChange: (abc) => {
        this.currentAbc = abc;
        this.sourceIssue.hidden = true;
        this.rawDraft?.sync();
      },
      chordEditor: (seed) => this.invokeChordEditor(seed),
      chordVerifier: (chordName, useGermanAlphabet) => this.verifyChord(chordName, useGermanAlphabet),
      headerOptionDefaults,
    });
    const textarea = this.host.querySelector<HTMLTextAreaElement>(".abc-gui-raw-view-textarea");
    this.rawDraft = textarea ? new AbcRawDraft(this.host, textarea, this.editor, this.chordSystem, (issue) => this.describeSourceIssue(issue)) : null;
    this.updateRawDraftLabels();
  }

  close(apply: boolean) {
    if (!this.isOpen) return;
    // onChange is debounced by abc-gui; read synchronously before destroying it.
    const newText = apply && this.rawDraft ? this.rawDraft.readForApply() : (this.editor?.getValue() ?? this.currentAbc);
    if (newText === null) return;
    if (apply && newText !== this.originalAbc) {
      const previous = new Map<string, number>();
      for (const { token } of convertAbcChordNotation(this.originalAbc, "S", "S", { validateStandard: true }).issues) {
        previous.set(token, (previous.get(token) ?? 0) + 1);
      }
      for (const issue of convertAbcChordNotation(newText, "S", "S", { validateStandard: true }).issues) {
        const remaining = previous.get(issue.token) ?? 0;
        if (!remaining) {
          this.sourceIssue.textContent = this.describeSourceIssue(issue);
          this.sourceIssue.hidden = false;
          return;
        }
        previous.set(issue.token, remaining - 1);
      }
    }
    this.backdrop.style.display = "none";
    this.closeSplash();

    if (this.editor) {
      this.editor.destroy();
      this.editor = null;
    }
    this.rawDraft = null;
    this.host.innerHTML = "";

    if (apply && newText !== this.originalAbc) {
      this.callbacks.onAbcTextChanged?.(newText);
    }
    this.callbacks.onClose?.(apply ? newText : undefined);
  }

  setDark(isDark: boolean) {
    this.isDark = isDark;
    this.container.classList.toggle("dark", isDark);
    this.editor?.setTheme(isDark ? "dark" : "light");
  }

  setLocale(locale: LocaleId) {
    this.locale = locale;
    this.editor?.setLocale(locale);
    this.updateRawDraftLabels();
  }

  setHeaderOptionDefaults(defaults: HeaderOptionDefaults) {
    this.editor?.setHeaderOptionDefaults(defaults);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.closeSplash();
    if (this.editor) {
      this.editor.destroy();
      this.editor = null;
    }
    this.rawDraft = null;
    this.backdrop.remove();
  }

  private invokeChordEditor(seed: string): Promise<{ chordName: string; chordMidiValues: number[] }> {
    return new Promise((resolve, reject) => {
      const cb = this.callbacks.onOpenChordSelector;
      if (!cb) {
        reject();
        return;
      }
      cb(seed, (chord) => {
        const chordName = chord && chordSymbolInSystem(chord, this.chordSystem, "S");
        if (chordName) resolve({ chordName, chordMidiValues: chordToMidi(chordName) });
        else reject();
      });
    });
  }

  private verifyChord(chordName: string, germanAlphabet: boolean): boolean {
    const systemCode: ChordSystemCode = germanAlphabet ? "G" : "S";
    return getChordSystem(systemCode).identifyChord(chordName) !== null;
  }

  private L(s: string): string {
    return this.localizeFn?.(s) ?? s;
  }

  private describeSourceIssue(issue: ChordNotationIssue): string {
    return this.L("RawChordNotationIssue").replace("{line}", String(issue.line)).replace("{token}", issue.token.trim());
  }

  private updateRawDraftLabels() {
    this.rawDraft?.setLabels(
      this.L("Apply raw ABC changes"),
      this.L("Discard raw ABC changes"),
      this.L("RawGermanNotation"),
      this.L("RawStandardNotation")
    );
  }

  private showSplash() {
    if (!this.editor) return;
    this.closeSplash();

    const overlay = document.createElement("div");
    overlay.className = "abc-splash-overlay";

    const card = document.createElement("div");
    card.className = "abc-splash-card";

    const title = document.createElement("h3");
    title.className = "abc-splash-title";
    title.textContent = this.L("Tutorial Title");
    card.appendChild(title);

    const tutorial = document.createElement("div");
    tutorial.className = "abc-splash-tutorial";
    tutorial.innerHTML = this.editor.getTutorialHtml();
    const rawDraftHelp = document.createElement("p");
    rawDraftHelp.textContent = this.L("RawDraftTutorial");
    tutorial.appendChild(rawDraftHelp);
    card.appendChild(tutorial);

    const btnRow = document.createElement("div");
    btnRow.className = "abc-splash-btns";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "abc-toolbar-btn abc-apply-btn";
    closeBtn.textContent = this.L("Tutorial Close");
    closeBtn.addEventListener("click", () => this.closeSplash());

    btnRow.appendChild(closeBtn);
    card.appendChild(btnRow);
    overlay.appendChild(card);

    this.container.appendChild(overlay);
    this.splashOverlay = overlay;
  }

  private closeSplash() {
    if (this.splashOverlay) {
      this.splashOverlay.remove();
      this.splashOverlay = null;
    }
  }
}
