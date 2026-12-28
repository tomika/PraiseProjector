import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { diffWords } from "diff";
import { Song, SongChange } from "../../db-common/Song";
import { SongLanguageLabel } from "./SongLanguageSelect";
import { Database } from "../../db-common/Database";
import { PendingSongState } from "../../common/pp-types";
import { useLocalization, StringKey } from "../localization/LocalizationContext";
import ChordProEditor from "./ChordProEditor/ChordProEditor";
import { useCompareScrollSync } from "./useCompareScrollSync";
import "./CompareDialog.css";
import { useBackLayer } from "../utils/useBackLayer";

// Result type for Import mode decisions
export interface ImportDecision {
  /** `skip`: not imported at all (the importer goes on with its next song or file). */
  action: "import" | "import-and-group" | "skip";
  groupWithSong?: Song; // the song to group with (for "import-and-group")
}

// Result type for SongCheck mode decisions
export type SongCheckDecision = "approve" | "reject" | "revoke";

interface CompareDialogProps {
  originalSong?: Song | null;
  songsToCompare?: Song[];
  mode: "ViewOnly" | "Verify" | "Import" | "Conflict" | "History" | "SongCheck" | "ComparePairs";
  comparePairs?: Array<{ left: Song; right: Song }>;
  initialPairIndex?: number;
  onClose: (mergedSong?: Song, importDecision?: ImportDecision) => void;
  leftLabel?: string;
  rightLabel?: string;
  leftButtonLabel?: string;
  rightButtonLabel?: string;
  initialLeftCollapsed?: boolean;
  /** SongCheck mode: callback when user approves/rejects/revokes */
  onSongCheckDecision?: (decision: SongCheckDecision) => void;
  /** SongCheck mode: if true, reject button shows "Revoke" instead */
  songCheckCanRevoke?: boolean;
  /** SongCheck mode: the current state of the pending song */
  songCheckState?: PendingSongState;
  /** SongCheck mode: username of the person who submitted the song */
  requesterName?: string;
  /** Optional external prev navigation (shows << button when provided) */
  onNavigatePrev?: () => void;
  /** Optional external next navigation (shows >> button when provided) */
  onNavigateNext?: () => void;
  /** Import mode: offer Skip, which leaves the song out (a duplicate of the song importer). */
  allowSkip?: boolean;
  /** Shown above the versions. */
  notice?: React.ReactNode;
  /** More buttons of the footer, before Close. */
  actions?: ReadonlyArray<{ id: string; label: string; className?: string; onClick: () => void }>;
}

// Helper to get version display text from song's Change property
const getVersionLabel = (
  song: Song,
  isActual: boolean,
  actualSongText: string,
  t: (key: StringKey) => string,
  actualChangeOverride?: SongChange
): string => {
  const change = isActual ? actualChangeOverride : song.Change;
  // The server leaves the uploader empty when the caller may not see that login.
  const changeLabel = change ? (change.uploader ? `${change.uploader} @ ` : "") + change.created.toLocaleString() : "";
  if (isActual && song.Text === actualSongText) {
    return change ? `${changeLabel} (${t("ActualSong")})` : t("ActualSong");
  }
  return change ? changeLabel : t("UnknownVersion");
};

const CompareDialog: React.FC<CompareDialogProps> = ({
  originalSong = null,
  songsToCompare = [],
  mode,
  comparePairs,
  initialPairIndex = 0,
  onClose,
  leftLabel,
  rightLabel,
  leftButtonLabel,
  rightButtonLabel,
  initialLeftCollapsed = false,
  onSongCheckDecision,
  songCheckCanRevoke,
  songCheckState,
  requesterName,
  onNavigatePrev,
  onNavigateNext,
  allowSkip = false,
  notice,
  actions,
}) => {
  const { t } = useLocalization();
  const [currentIndex, setCurrentIndex] = useState(initialPairIndex);
  const [showDiff, setShowDiff] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState(Boolean(initialLeftCollapsed));
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const autoCollapsedForDiffRef = useRef(false);
  const preDiffCollapseStateRef = useRef<{ leftCollapsed: boolean; rightCollapsed: boolean } | null>(null);
  // Scrolling one panel keeps the matching lines of the others beside it.
  const compareViewRef = useRef<HTMLDivElement>(null);
  useCompareScrollSync(compareViewRef);

  useBackLayer(() => onClose());
  // Esc is the × button, except while something is typed or a window stands over this one.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input:not([readonly]), textarea:not([readonly]), [contenteditable='true']")) return;
      const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      if (!top || !top.closest(".compare-dialog-backdrop")) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // For History mode: track selected indices for left and right panels
  const [leftVersionIndex, setLeftVersionIndex] = useState(0);
  const [rightVersionIndex, setRightVersionIndex] = useState(Math.max(0, Math.min(1, songsToCompare.length - 1)));

  // In History mode, all versions are in songsToCompare (including current)
  // Left panel shows the version at leftVersionIndex, right shows rightVersionIndex
  const isHistoryMode = mode === "History";
  const isImportMode = mode === "Import";
  const isSongCheckMode = mode === "SongCheck";
  const isComparePairsMode = mode === "ComparePairs";

  // Build version list for History mode dropdowns
  const buildVersionList = (): { label: string; song: Song }[] => {
    const versions: { label: string; song: Song }[] = [];
    const actualText = originalSong?.Text || "";
    let actualChange = originalSong?.Change;

    // If current song has no embedded change metadata, reuse it from matching history entry.
    // History entries carry uploader@timestamp in Song.Change.
    if (!actualChange && originalSong) {
      const matchingHistory = songsToCompare.find((s) => s.Text === originalSong.Text && s.Language === originalSong.Language && s.Change);
      if (matchingHistory) {
        actualChange = matchingHistory.Change;
      }
    }

    // Add original song as first item if available
    if (originalSong) {
      versions.push({
        label: getVersionLabel(originalSong, true, actualText, t, actualChange),
        song: originalSong,
      });
    }

    // Add all history versions
    for (const s of songsToCompare) {
      // Skip if it's the same as original
      if (originalSong && s.Text === originalSong.Text && s.Language === originalSong.Language) continue;
      versions.push({
        label: getVersionLabel(s, false, actualText, t),
        song: s,
      });
    }

    return versions;
  };

  const versionList = isHistoryMode ? buildVersionList() : [];

  // Get the actual songs to display based on selected indices
  const getLeftSongForHistory = () => versionList[leftVersionIndex]?.song || originalSong;
  const getRightSongForHistory = () => versionList[rightVersionIndex]?.song || songsToCompare[0];

  // Get current compared song for non-History modes
  const comparedSong = songsToCompare[currentIndex];
  const currentPair = isComparePairsMode && comparePairs && comparePairs.length > 0 ? comparePairs[currentIndex] : null;
  const navItemCount = isComparePairsMode ? (comparePairs?.length ?? 0) : songsToCompare.length;

  const leftContent = isHistoryMode
    ? getLeftSongForHistory()?.Text || ""
    : isComparePairsMode
      ? currentPair?.left.Text || ""
      : originalSong?.Text || "";
  const rightContent = isHistoryMode
    ? getRightSongForHistory()?.Text || ""
    : isComparePairsMode
      ? currentPair?.right.Text || ""
      : comparedSong?.Text || "";

  const compactLeft = leftContent.replace(/[^\S\r\n]+/g, " ");
  const compactRight = rightContent.replace(/[^\S\r\n]+/g, " ");
  const codeDiffChunks = diffWords(compactLeft, compactRight).filter((chunk) => chunk.value.length > 0);
  const hasDifferences = leftContent !== rightContent;
  const hasPreviousVersionInHistory = versionList.length > 1;
  const hasPreviousVersionInSongCheck = !isSongCheckMode || !!originalSong;
  const canShowDifferences = hasDifferences && (!isHistoryMode || hasPreviousVersionInHistory) && hasPreviousVersionInSongCheck;
  const showDiffActive = showDiff && canShowDifferences;
  // A phone has no room for two songs side by side: the comparison opens on the differences, with
  // both versions folded away. Not for a conflict, whose "keep this one" buttons are in the versions.
  const phoneDiffOpenedRef = useRef(false);
  useLayoutEffect(() => {
    if (phoneDiffOpenedRef.current || !canShowDifferences || mode === "Conflict") return;
    phoneDiffOpenedRef.current = true;
    if (!window.matchMedia("(max-width: 599.98px)").matches) return;
    preDiffCollapseStateRef.current = { leftCollapsed, rightCollapsed };
    autoCollapsedForDiffRef.current = true;
    /* eslint-disable react-hooks/set-state-in-effect */
    setLeftCollapsed(true);
    setRightCollapsed(true);
    setShowDiff(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [canShowDifferences, mode, leftCollapsed, rightCollapsed]);
  // Stepping on to a song with nothing to compare ends the differences: the versions folded away
  // for them unfold again, else the dialog would show nothing at all. The next song with
  // differences then opens on them again, as the dialog itself did.
  useLayoutEffect(() => {
    if (canShowDifferences || !autoCollapsedForDiffRef.current) return;
    const restore = preDiffCollapseStateRef.current ?? { leftCollapsed: false, rightCollapsed: false };
    autoCollapsedForDiffRef.current = false;
    preDiffCollapseStateRef.current = null;
    phoneDiffOpenedRef.current = false;
    /* eslint-disable react-hooks/set-state-in-effect */
    setShowDiff(false);
    setLeftCollapsed(restore.leftCollapsed);
    setRightCollapsed(restore.leftCollapsed && restore.rightCollapsed ? false : restore.rightCollapsed);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [canShowDifferences]);

  // Get the actual Song objects for group ID comparison
  const leftSong: Song | null = isHistoryMode ? getLeftSongForHistory() || null : isComparePairsMode ? currentPair?.left || null : originalSong;
  const rightSong: Song | null = isHistoryMode
    ? getRightSongForHistory() || null
    : isComparePairsMode
      ? currentPair?.right || null
      : comparedSong || null;

  // Check if group ID changed between left and right songs
  const leftGroupId = leftSong?.GroupId || "";
  const rightGroupId = rightSong?.GroupId || "";
  const groupIdChanged = leftGroupId !== rightGroupId && (leftGroupId !== "" || rightGroupId !== "");

  const getGroupMembersByTitle = (groupId: string, panelSong: Song | null): Song[] => {
    if (!groupId) return [];

    const allSongs = Database.getInstance().getSongs();
    const members = allSongs.filter((s) => s.GroupId === groupId);

    if (panelSong && panelSong.GroupId === groupId && !members.some((s) => s.Id === panelSong.Id)) {
      members.push(panelSong);
    }

    return members.sort((a, b) => a.Title.localeCompare(b.Title));
  };

  const renderGroupChangeBadge = (groupId: string, panelSong: Song | null) => {
    if (!groupId) {
      return (
        <div className="compare-group-id-badge">
          {t("GroupIdChanged")}: <span className="compare-group-empty">-</span>
        </div>
      );
    }

    const groupMembers = getGroupMembersByTitle(groupId, panelSong);
    return (
      <div className="compare-group-id-badge">
        <details className="compare-group-details">
          <summary>
            {t("GroupIdChanged")} ({groupMembers.length})
          </summary>
          <ul className="compare-group-song-list">
            {groupMembers.map((song) => (
              <li key={song.Id}>{song.Title || t("UntitledSong")}</li>
            ))}
          </ul>
        </details>
      </div>
    );
  };

  const handleSaveLeft = () => {
    if (leftSong) {
      const merged = leftSong.clone();
      merged.updateChordProText(leftContent);
      onClose(merged);
    }
  };

  const handleSaveRight = () => {
    const song = rightSong;
    if (song) {
      const merged = song.clone();
      merged.updateChordProText(rightContent);
      onClose(merged);
    }
  };

  // Import mode handlers
  const handleImportIndependent = () => {
    onClose(undefined, { action: "import" });
  };

  const handleImportAndGroup = () => {
    onClose(undefined, { action: "import-and-group", groupWithSong: comparedSong });
  };

  const handleNext = () => {
    if (currentIndex < navItemCount - 1) {
      setCurrentIndex(currentIndex + 1);
    }
  };

  const handlePrev = () => {
    if (currentIndex > 0) {
      setCurrentIndex(currentIndex - 1);
    }
  };

  const handleToggleDiff = () => {
    const nextShowDiff = !showDiff;
    const usePagingModeNow = window.innerHeight > window.innerWidth || window.innerWidth < 768;
    if (nextShowDiff && canShowDifferences && usePagingModeNow) {
      preDiffCollapseStateRef.current = { leftCollapsed, rightCollapsed };
      autoCollapsedForDiffRef.current = true;
      setLeftCollapsed(true);
      setRightCollapsed(true);
    } else if (!nextShowDiff) {
      if (autoCollapsedForDiffRef.current && leftCollapsed && rightCollapsed && preDiffCollapseStateRef.current) {
        setLeftCollapsed(preDiffCollapseStateRef.current.leftCollapsed);
        setRightCollapsed(preDiffCollapseStateRef.current.rightCollapsed);
      }
      autoCollapsedForDiffRef.current = false;
      preDiffCollapseStateRef.current = null;
    }
    setShowDiff(nextShowDiff);
  };

  const renderHistoryVersionSelector = (selectedIndex: number, onChange: (index: number) => void, ariaLabel: string) => {
    return (
      <select
        className="form-select form-select-sm history-version-select"
        value={selectedIndex}
        onChange={(e) => onChange(parseInt(e.target.value, 10))}
        aria-label={ariaLabel}
      >
        {versionList.map((v, idx) => (
          <option key={idx} value={idx}>
            {v.label}
          </option>
        ))}
      </select>
    );
  };

  const renderContent = () => {
    // When showing diff, all editors should be read-only (like C# EnableEditMode(false))
    const editableInConflict = mode === "Conflict" && !showDiffActive;
    // Always hide toolbar/tabs in CompareDialog (like C# PreviewOnly) - this is a compare view, not an editor
    const usePreviewOnly = true;

    const leftPanelLabel =
      leftLabel ||
      (isSongCheckMode
        ? t("SongCheckCurrentVersion")
        : isImportMode
          ? t("SongToImport")
          : isComparePairsMode
            ? t("OriginalVersion")
            : mode === "Conflict"
              ? t("LocallyModifiedVersion")
              : t("ActualSong"));

    const rightPanelLabel =
      rightLabel ||
      (isSongCheckMode
        ? t("SongCheckProposedVersion")
        : isImportMode
          ? t("SimilarSongInDatabase")
          : isComparePairsMode
            ? t("NewVersionOnServer")
            : mode === "Conflict"
              ? t("NewVersionOnServer")
              : t("SimilarSongInDatabase"));

    return (
      <div ref={compareViewRef} className={`compare-view ${showDiffActive ? "compare-view-with-diff" : ""}`}>
        {/* Left panel - Original/Local version */}
        <div data-compare-panel="left" className={`compare-panel${leftCollapsed ? " compare-panel-collapsed" : ""}`}>
          <div className="compare-panel-header">
            {isHistoryMode && !leftCollapsed ? (
              renderHistoryVersionSelector(leftVersionIndex, setLeftVersionIndex, t("LeftVersion"))
            ) : (
              <label title={leftPanelLabel}>{leftPanelLabel}</label>
            )}
            <button
              className="btn btn-sm compare-panel-collapse-btn"
              onClick={() => setLeftCollapsed((c) => !c)}
              title={leftCollapsed ? t("Expand") : t("Collapse")}
              aria-label={leftCollapsed ? t("Expand") : t("Collapse")}
            >
              {leftCollapsed ? "▶" : "◀"}
            </button>
          </div>
          {!leftCollapsed && (
            <>
              {groupIdChanged && renderGroupChangeBadge(leftGroupId, leftSong)}
              {leftSong && (
                <div className="d-flex align-items-center gap-1">
                  <SongLanguageLabel code={leftSong.Language} />
                </div>
              )}
              {showCode ? (
                <textarea className="compare-code-textarea" value={leftContent} readOnly wrap="off" aria-label={t("CompareLeftCode")} />
              ) : (
                <ChordProEditor
                  key={`left-${isHistoryMode ? leftVersionIndex : currentIndex}`}
                  song={new Song(leftContent, leftSong?.System, undefined, leftSong?.Language)}
                  initialEditMode={editableInConflict}
                  previewOnly={usePreviewOnly}
                  commentDisplay="SHOW"
                />
              )}
              {mode === "Conflict" && !showDiffActive && (
                <button className="btn btn-primary mt-2" onClick={handleSaveLeft}>
                  {leftButtonLabel || t("KeepThisOne")}
                </button>
              )}
            </>
          )}
        </div>

        {/* Middle panel - Diff view for both WYSIWYG and code mode */}
        {showDiffActive && (
          <div data-compare-panel="diff" className="compare-panel diff-panel">
            <label>{t("Differences")}</label>
            {showCode ? (
              <div className="compare-code-diff-compact" aria-label={t("CompareCodeDifferences")}>
                {codeDiffChunks.map((chunk, idx) => (
                  <span
                    key={idx}
                    className={`compare-code-diff-chunk ${chunk.added ? "compare-code-diff-added" : chunk.removed ? "compare-code-diff-removed" : "compare-code-diff-unchanged"}`}
                  >
                    {chunk.value}
                  </span>
                ))}
              </div>
            ) : (
              <ChordProEditor
                key={`diff-${isHistoryMode ? `${leftVersionIndex}-${rightVersionIndex}` : currentIndex}`}
                song={new Song(rightContent, rightSong?.System, undefined, rightSong?.Language)}
                compareBase={leftContent}
                initialEditMode={false}
              />
            )}
          </div>
        )}

        {/* Right panel - Compared/Server version */}
        <div data-compare-panel="right" className={`compare-panel${rightCollapsed ? " compare-panel-collapsed" : ""}`}>
          <div className="compare-panel-header">
            <button
              className="btn btn-sm compare-panel-collapse-btn"
              onClick={() => setRightCollapsed((c) => !c)}
              title={rightCollapsed ? t("Expand") : t("Collapse")}
              aria-label={rightCollapsed ? t("Expand") : t("Collapse")}
            >
              {rightCollapsed ? "◀" : "▶"}
            </button>
            {isHistoryMode && !rightCollapsed ? (
              renderHistoryVersionSelector(rightVersionIndex, setRightVersionIndex, t("RightVersion"))
            ) : (
              <label title={rightPanelLabel}>{rightPanelLabel}</label>
            )}
          </div>
          {!rightCollapsed && (
            <>
              {groupIdChanged && renderGroupChangeBadge(rightGroupId, rightSong)}
              {rightSong && (
                <div className="d-flex align-items-center gap-1">
                  <SongLanguageLabel code={rightSong.Language} />
                </div>
              )}
              {showCode ? (
                <textarea className="compare-code-textarea" value={rightContent} readOnly wrap="off" aria-label={t("CompareRightCode")} />
              ) : (
                <ChordProEditor
                  key={`right-${isHistoryMode ? rightVersionIndex : currentIndex}`}
                  song={new Song(rightContent, rightSong?.System, undefined, rightSong?.Language)}
                  initialEditMode={editableInConflict}
                  previewOnly={usePreviewOnly}
                  commentDisplay="SHOW"
                />
              )}
              {mode === "Conflict" && !showDiffActive && (
                <button className="btn btn-primary mt-2" onClick={handleSaveRight}>
                  {rightButtonLabel || t("KeepThisOne")}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  // Arrows are for read-only browsing flows, or when external navigation callbacks are provided.
  const showNavButtons = mode === "ViewOnly" || isComparePairsMode || !!(onNavigatePrev || onNavigateNext);

  const dialogContent = (
    <div className="modal-backdrop show compare-dialog-backdrop">
      <div className="modal d-block">
        <div className="modal-dialog modal-xl">
          <div className="modal-content">
            <div className="modal-header">
              <h5 className="modal-title">
                {isSongCheckMode ? t("SongCheckTitle") : isHistoryMode ? t("SongHistory") : isImportMode ? t("ImportSong") : t("CompareSongs")}
                {isSongCheckMode && requesterName && (
                  <span className="compare-dialog-requester text-muted fw-normal fs-6 ms-2">({requesterName})</span>
                )}
              </h5>
              <button type="button" className="btn-close" aria-label={t("Close")} onClick={() => onClose()}></button>
            </div>
            <div className="modal-body">
              {notice}
              {renderContent()}
            </div>
            <div className="modal-footer">
              {showNavButtons && (
                <button className="btn btn-secondary" onClick={onNavigatePrev ?? handlePrev} disabled={onNavigatePrev ? false : currentIndex === 0}>
                  &lt;&lt;
                </button>
              )}
              <button className="btn btn-secondary" onClick={handleToggleDiff} disabled={!canShowDifferences}>
                {showDiffActive ? t("HideDifferences") : t("ShowDifferences")}
              </button>
              <button className="btn btn-secondary" onClick={() => setShowCode(!showCode)}>
                {showCode ? t("ShowWysiwyg") : t("ShowChordProCode")}
              </button>
              {showNavButtons && (
                <button
                  className="btn btn-secondary"
                  onClick={onNavigateNext ?? handleNext}
                  disabled={onNavigateNext ? false : currentIndex >= navItemCount - 1}
                >
                  &gt;&gt;
                </button>
              )}
              {isImportMode && (
                <>
                  <button type="button" className="btn btn-primary" onClick={handleImportIndependent}>
                    {t("Import")}
                  </button>
                  <button type="button" className="btn btn-success" onClick={handleImportAndGroup} disabled={songsToCompare.length === 0}>
                    {t("ImportAndGroup")}
                  </button>
                  {allowSkip && (
                    <button type="button" className="btn btn-outline-secondary" onClick={() => onClose(undefined, { action: "skip" })}>
                      {t("SongImportSkip")}
                    </button>
                  )}
                </>
              )}
              {isSongCheckMode && onSongCheckDecision && songCheckState === "PENDING" && (
                <>
                  <button type="button" className="btn btn-success" onClick={() => onSongCheckDecision("approve")}>
                    {t("SongCheckApprove")}
                  </button>
                  <button type="button" className="btn btn-danger" onClick={() => onSongCheckDecision(songCheckCanRevoke ? "revoke" : "reject")}>
                    {songCheckCanRevoke ? t("SongCheckWithdraw") : t("SongCheckReject")}
                  </button>
                </>
              )}
              {isSongCheckMode && onSongCheckDecision && songCheckState === "REJECTED" && (
                <>
                  <button type="button" className="btn btn-success" onClick={() => onSongCheckDecision("approve")}>
                    {t("SongCheckKeep")}
                  </button>
                  <button type="button" className="btn btn-danger" onClick={() => onSongCheckDecision("revoke")}>
                    {t("SongCheckWithdraw")}
                  </button>
                </>
              )}
              {isSongCheckMode && onSongCheckDecision && songCheckState === "KEPT" && (
                <button type="button" className="btn btn-danger" onClick={() => onSongCheckDecision("revoke")}>
                  {t("SongCheckWithdraw")}
                </button>
              )}
              {isSongCheckMode && onSongCheckDecision && songCheckState === "UPSTREAM" && (
                <>
                  <button type="button" className="btn btn-success" onClick={() => onSongCheckDecision("approve")}>
                    {t("SongCheckTakeUpstream")}
                  </button>
                  <button type="button" className="btn btn-primary" onClick={() => onSongCheckDecision("reject")}>
                    {t("SongCheckKeepMine")}
                  </button>
                </>
              )}
              {actions?.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  className={action.className ?? "btn btn-primary"}
                  data-compare-action={action.id}
                  onClick={action.onClick}
                >
                  {action.label}
                </button>
              ))}
              <button className="btn btn-secondary" onClick={() => onClose()}>
                {isImportMode ? t("Cancel") : t("Close")}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;

  return createPortal(dialogContent, document.body);
};

export default CompareDialog;
