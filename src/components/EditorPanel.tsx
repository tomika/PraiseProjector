import React from "react";
import { Song } from "../../db-common/Song";
import type { AbcRange } from "../../common/pp-types";
import "./EditorPanel.css";
import { subscribeEditedSong } from "../state/CurrentSongStore";
import { Settings } from "../types";
import ChordProEditorWithLocalization, { ChordProEditor, ChordProEditorTab } from "./ChordProEditor/ChordProEditor";

export type EditorPanelTab = ChordProEditorTab;

interface EditorPanelProps {
  song: Song | null;
  onLineSelect?: (lineNumber: number) => void;
  onEditModeChange?: (isEditing: boolean) => void;
  onTextChange?: (newText: string) => void;
  onNotationErrorChange?: (invalid: boolean) => void;
  onSongLanguageChange?: (language: string) => void;
  hasUnsavedChanges?: boolean;
  settings?: Settings | null;
  setProjectedSongText?: (newSongText: string) => void;
  // Called before entering edit mode - return Promise<boolean> to allow/cancel
  onBeforeEnterEditMode?: () => Promise<boolean>;
  // Called after leaving edit mode with the current text - parent can decide to prompt save.
  // Return false to cancel exit and stay in edit mode (e.g. title is missing).
  onAfterLeaveEditMode?: (currentText: string, originalText: string) => Promise<boolean | void>;
  // Original song text for comparison (to detect changes)
  originalText?: string;
  onSwipePrev?: () => void;
  onSwipeNext?: () => void;
  prevSong?: Song | null;
  nextSong?: Song | null;
  editMode?: boolean;
  activeTab?: EditorPanelTab;
  onActiveTabChange?: (tab: EditorPanelTab) => void;
  onOpenChordSystemSettings?: () => void;
  /** Why the song cannot be edited (a list's version of it); undefined when it can. */
  editLocked?: string;
}

interface EditorPanelState {
  song: Song | null;
}

/**
 * EditorPanel - Main editor container
 * Contains only the wrapper logic, all editing functionality is in ChordProEditor
 */
class EditorPanel extends React.Component<EditorPanelProps, EditorPanelState> {
  private chordProEditorRef: ChordProEditor | null = null;
  private unsubscribeCurrentSong: (() => void) | null = null;

  constructor(props: EditorPanelProps) {
    super(props);
    this.state = {
      song: props.song,
    };
  }

  componentDidMount() {
    this.unsubscribeCurrentSong = subscribeEditedSong(this.handleCurrentSongChange);
  }

  componentDidUpdate(prevProps: EditorPanelProps) {
    if (prevProps.song !== this.props.song) {
      this.setState({ song: this.props.song });
    }
  }

  componentWillUnmount() {
    this.unsubscribeCurrentSong?.();
  }

  private handleCurrentSongChange = (song: Song | null) => {
    // Update state when edited song changes in store
    if (song?.Id === this.props.song?.Id) {
      this.setState({ song });
    }
  };

  public highlightSectionInEditor(from: number, to: number, abcRange?: AbcRange) {
    this.chordProEditorRef?.highlightSectionInEditor(from, to, abcRange);
  }

  public getCurrentLyrics() {
    return this.chordProEditorRef?.getCurrentLyrics() ?? "";
  }

  public leaveEditMode(skipPrompt = false) {
    this.chordProEditorRef?.leaveEditMode(skipPrompt);
  }

  public enterEditMode() {
    this.chordProEditorRef?.enterEditMode();
  }

  /**
   * Refresh the display when the editor becomes visible after being hidden.
   * Call this when switching to the editor tab in paging mode.
   */
  public refreshDisplay() {
    this.chordProEditorRef?.refreshDisplay();
  }

  public focusMetaTitle() {
    this.chordProEditorRef?.focusMetaTitle();
  }

  render() {
    const { song } = this.state;
    const {
      onLineSelect,
      onEditModeChange,
      settings,
      setProjectedSongText,
      onTextChange,
      onSongLanguageChange,
      hasUnsavedChanges,
      onBeforeEnterEditMode,
      onAfterLeaveEditMode,
      originalText,
      onSwipePrev,
      onSwipeNext,
      prevSong,
      nextSong,
      editMode,
      activeTab,
      onActiveTabChange,
    } = this.props;

    return (
      <div className="editor-panel-wrapper">
        <ChordProEditorWithLocalization
          ref={(ref) => {
            this.chordProEditorRef = ref as unknown as ChordProEditor;
          }}
          song={song}
          onLineSelect={onLineSelect}
          onEditModeChange={onEditModeChange}
          settings={settings}
          setProjectedSongText={setProjectedSongText}
          onTextChange={onTextChange}
          onNotationErrorChange={this.props.onNotationErrorChange}
          onSongLanguageChange={onSongLanguageChange}
          hasUnsavedChanges={hasUnsavedChanges}
          onBeforeEnterEditMode={onBeforeEnterEditMode}
          onAfterLeaveEditMode={onAfterLeaveEditMode}
          originalText={originalText}
          onSwipePrev={onSwipePrev}
          onSwipeNext={onSwipeNext}
          prevSong={prevSong}
          nextSong={nextSong}
          editMode={editMode}
          activeTab={activeTab}
          onActiveTabChange={onActiveTabChange}
          onOpenChordSystemSettings={this.props.onOpenChordSystemSettings}
          editLocked={this.props.editLocked}
          pageTurnMode={settings?.fullViewChordProPageTurnMode ?? "auto"}
          readingMetaLayout
        />
      </div>
    );
  }
}

export default EditorPanel;
