import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as songLanguage from "../../../../common/song-language";
import * as chordNotation from "../../../../chordpro/chord-system-conversion";
import { Song } from "../../../../db-common/Song";

// Render the actual wrapper with only its browser/desktop dependencies stubbed.
// Compare/import editors deliberately omit settings to retain their own display.
const code = ts
  .transpileModule(readFileSync(new URL("../ChordProEditor.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  })
  .outputText.replaceAll("import.meta.env", "({})");

function loadEditor(globalSettings: Record<string, unknown> = {}) {
  const react = {
    Component: class {
      state: Record<string, unknown> = {};
      constructor(readonly props: Record<string, unknown>) {}
      setState(update: Record<string, unknown> | ((state: Record<string, unknown>) => Record<string, unknown>)) {
        this.state = { ...this.state, ...(typeof update === "function" ? update(this.state) : update) };
      }
    },
    forwardRef: (render: unknown) => render,
    useCallback: (callback: unknown) => callback,
    useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  };
  type RawEditor = {
    loadSong(): void;
    renderChordProTab(): { props: { value: string; onChange: (event: { target: { value: string } }) => void } };
    renderMetaTab(): unknown;
    getCurrentLyrics(): string;
  };
  const exports = {} as {
    default: (props: Record<string, unknown>, ref: null) => { props: Record<string, unknown> };
    ChordProEditor: new (props: Record<string, unknown>) => RawEditor;
  };
  runInNewContext(code, {
    exports,
    require: (name: string) => {
      if (name === "react") return react;
      if (name === "react/jsx-runtime")
        return { jsx: (type: unknown, props: unknown) => ({ type, props }), jsxs: (type: unknown, props: unknown) => ({ type, props }) };
      if (name.endsWith("/LocalizationContext")) return { useLocalization: () => ({ t: (key: string) => key, language: "hu" }) };
      if (name.endsWith("/TooltipContext")) return { useTooltips: () => ({}) };
      if (name.endsWith("/MessageBoxContext")) return { useMessageBox: () => ({}) };
      if (name.endsWith("/useSettings")) return { useSettings: () => ({ settings: globalSettings }) };
      if (name.endsWith("/common/song-language")) return songLanguage;
      if (name.endsWith("/chordpro/chord-system-conversion")) return chordNotation;
      if (name.endsWith("/chordpro/pageFlip")) return { PageFlip: class {} };
      return {};
    },
  });
  return exports;
}

test("language defaults do not inject global display settings into compare/import editors", () => {
  const globalSettings = {
    hideChordsInReadonlyEditor: true,
    chordProStyles: { custom: true },
    sectionSelByEditorLineSel: true,
    songLanguageFilter: ["en"],
    editorChordSystem: "S",
  };
  const { default: wrapper } = loadEditor(globalSettings);
  const preview = wrapper({ song: null }, null).props;
  assert.equal(preview.settings, undefined);
  assert.equal(preview.frequentSongLanguages, globalSettings.songLanguageFilter);
  assert.equal(preview.editorChordSystem, undefined);

  const importer = wrapper({ song: null, onTextChange: () => {} }, null).props;
  assert.equal(importer.settings, undefined);
  assert.equal(importer.editorChordSystem, "S");

  const explicit = { hideChordsInReadonlyEditor: false, songLanguageFilter: ["hu"] };
  const editor = wrapper({ song: null, settings: explicit }, null).props;
  assert.equal(editor.settings, explicit);
  assert.equal(editor.frequentSongLanguages, explicit.songLanguageFilter);

  // Showing every language leaves the default language for new songs on top.
  const allLanguages = { songLanguageFilter: null, defaultSongLanguage: "de" };
  assert.deepEqual(wrapper({ song: null, settings: allLanguages }, null).props.frequentSongLanguages, ["de"]);
});

test("the raw editor keeps an invalid draft local and publishes only canonical song text", () => {
  const { ChordProEditor } = loadEditor();
  const song = new Song("{title: Song}\n{key: B}\n[B]Amen", "G");
  const errors: boolean[] = [];
  const editor = new ChordProEditor({
    song,
    editMode: true,
    activeTab: "chordpro",
    editorChordSystem: "S",
    onNotationErrorChange: (invalid: boolean) => errors.push(invalid),
    onTextChange: (text: string) => song.updateChordProText(text),
  });
  editor.loadSong();
  assert.equal(editor.renderChordProTab().props.value, "{title: Song}\n{key: Bb}\n[Bb]Amen");

  const invalid = "{title: Song}\n{key: Bb}\n[H]Amen";
  editor.renderChordProTab().props.onChange({ target: { value: invalid } });
  assert.equal(editor.renderChordProTab().props.value, invalid);
  assert.equal(editor.getCurrentLyrics(), "{title: Song}\n{key: B}\n[B]Amen");
  assert.equal(song.Text, "{title: Song}\n{key: B}\n[B]Amen");
  assert.equal(errors.at(-1), true);

  const valid = "{title: Song}\n{key: B}\n[B]Amen";
  editor.renderChordProTab().props.onChange({ target: { value: valid } });
  assert.equal(editor.renderChordProTab().props.value, valid);
  assert.equal(song.Text, "{title: Song}\n{key: H}\n[H]Amen");
  assert.equal(song.System, "G");
  assert.equal(errors.at(-1), false);
});

test("the metadata key field uses the selected notation and writes the song's stored key", () => {
  type Field = { value: string; onChange: (event: { target: { value: string } }) => void };
  function findKey(node: unknown): Field | undefined {
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = findKey(child);
        if (found) return found;
      }
    } else if (node && typeof node === "object" && "props" in node) {
      const { props } = node as { props: Field & { children?: unknown; "aria-label"?: string } };
      if (props["aria-label"] === "MetaKey value") return props;
      return findKey(props.children);
    }
  }
  const { ChordProEditor } = loadEditor();
  const song = new Song("{title: Song}\n{key: B}\n[B]Amen", "G");
  const editor = new ChordProEditor({
    song,
    editMode: true,
    activeTab: "meta",
    editorChordSystem: "S",
    onTextChange: (text: string) => song.updateChordProText(text),
  });
  editor.loadSong();
  const field = findKey(editor.renderMetaTab());
  assert.equal(field?.value, "Bb");
  field!.onChange({ target: { value: "B" } });
  assert.equal(findKey(editor.renderMetaTab())?.value, "B");
  assert.equal(song.Text, "{title: Song}\n{key: H}\n[B]Amen");
});

test("a stored spelling that would not convert back keeps the song's notation, so an unrelated edit saves it unchanged", () => {
  const { ChordProEditor } = loadEditor();
  // German "Bb" reads as A; in standard notation it would be shown and saved as "A".
  const song = new Song("{title: Song}\n[Bb]Amen [H]here", "G");
  const editor = new ChordProEditor({
    song,
    editMode: true,
    activeTab: "chordpro",
    editorChordSystem: "S",
    onTextChange: (text: string) => song.updateChordProText(text),
  });
  editor.loadSong();
  assert.equal(editor.renderChordProTab().props.value, "{title: Song}\n[Bb]Amen [H]here");
  assert.deepEqual((editor as unknown as { state: { notationFallback?: unknown } }).state.notationFallback, { line: 2, token: "Bb" });

  editor.renderChordProTab().props.onChange({ target: { value: "{title: Song}\n[Bb]Amen [H]there" } });
  assert.equal(song.Text, "{title: Song}\n[Bb]Amen [H]there");
});
