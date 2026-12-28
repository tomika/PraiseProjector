/**
 * SchedulePicker — the single, shared "pick a date for a playlist" dialog used by
 * BOTH the Electron desktop GUI and the client-view.
 *
 * It owns the calendar / date-list logic; everything visual and contextual is
 * driven by props so each host supplies its own look and data, exactly like the
 * shared {@link InstructionsEditor}:
 *   - `variant` selects the CSS skin ("desktop" base styling vs the "cv" reskin
 *     applied through the `.schedule-picker--cv` modifier).
 *   - `action` renders the footer buttons as text labels (desktop) or icons (cv).
 *   - All strings are INJECTED (title, weekday names, OK/Cancel, …) — the
 *     component imports no localization context, so the served client-view bundle
 *     can include it.
 *
 * `scheduledDates` are the days that already have a saved playlist; they are
 * "signed" in the calendar (and listed in load mode) so the user can see which
 * dates would overwrite an existing playlist. Desktop feeds this from the local
 * leader schedule, the cloud client from the leader's stored playlists.
 *
 * With `personalLists` the dialog shows two tabs: the dated playlists and the named
 * personal playlists (see common/personal-playlists). In save mode the personal lists
 * tab asks for a name; an existing name overwrites that personal list, a new one gets
 * a free personal list date. `deleteAction` and `personalLists.onRename` add the row edit
 * buttons; hosts omit them for read-only leaders.
 *
 * IMPORTANT: this component must stay free of Electron imports.
 */

import { useState, type ReactNode } from "react";
import { formatLocalDateKey } from "../../common/date-only";
import {
  PERSONAL_LIST_ICON,
  allocatePersonalDate,
  isPersonalScheduleDate,
  samePersonalName,
  validatePersonalName,
  type PersonalNameError,
} from "../../common/personal-playlists";
import { removeDiacretics } from "../../common/stringTools";
import { weekStartLocale } from "../../common/utils";
import "./SchedulePicker.css";
import { useBackLayer } from "../utils/useBackLayer";

type ScheduleAction =
  | { style: "text"; okLabel: string; cancelLabel: string }
  | { style: "icon"; okIcon: string; cancelIcon: string; okTitle: string; cancelTitle: string };

export interface ScheduleConfirmOptions {
  shareAfterSave: boolean;
  /** Set when a personal list is saved: the name the user typed (without the ★ prefix). */
  personalName?: string;
  /** Save with the songs' current versions; set only with `versionRefresh`. */
  refreshVersions?: boolean;
}

/** Save mode: the switch that stores the songs' current versions instead of the
 *  ones the list was made with (chordpro/playlist-version-refresh). */
export interface ScheduleVersionRefresh {
  label: string;
  hint: string;
  /** What stays as it is even then; shown while the switch is on. */
  note?: string;
  /** The switch follows the chosen day (null: a new personal list) until the user sets it. */
  onByDefault: (date: Date | null) => boolean;
}

export interface ScheduleShareAction {
  icon: string;
  title: string;
  afterSaveLabel?: string;
  onShare: (date: Date) => void | Promise<void>;
}

/** Load mode: shows whether each listed playlist is public in the cloud and
 *  switches it. Hosts pass it only for leaders the user may edit. */
export interface SchedulePublicAction {
  icon: string;
  isPublic: (date: Date) => boolean;
  /** Title of a public row's button (clicking makes the list private). */
  publicTitle: string;
  /** Title of a private row's button (clicking makes the list public). */
  privateTitle: string;
  onToggle: (date: Date, makePublic: boolean) => void | Promise<void>;
}

export interface ScheduleDeleteAction {
  icon: string;
  title: string;
  /** Deletes the playlist of that date; the host confirms and re-renders the dialog. */
  onDelete: (date: Date) => void | Promise<void>;
}

export interface SchedulePersonalItem {
  date: Date;
  /** Display name (without the ★ prefix). */
  name: string;
  /** True when the stored label has no name (an older client replaced it with a
   *  date label): `name` is then only a placeholder, never matched or reused. */
  unnamed?: boolean;
}

export interface SchedulePersonalLabels {
  datesTab: string;
  personalListsTab: string;
  /** Shown at the top of the personal lists tab: they are never shared. */
  notice?: string;
  nameLabel: string;
  namePlaceholder: string;
  existingHeading: string;
  emptyText: string;
  filterPlaceholder: string;
  renameTitle: string;
  renameSave: string;
  renameCancel: string;
  /** Hint under the name field when the name matches an existing personal list. */
  willOverwrite: string;
  /** Rename error: another personal list already has this name. */
  duplicate: string;
  /** Save error: every personal-list slot of the leader is taken. */
  noFreeSlot: string;
  errors: Record<PersonalNameError, string>;
}

export interface SchedulePersonalLists {
  items: SchedulePersonalItem[];
  labels: SchedulePersonalLabels;
  /** Save mode: asks before overwriting an existing personal list; resolve false to abort. */
  confirmOverwrite?: (item: SchedulePersonalItem) => Promise<boolean>;
  /** Renames a personal list; omitted for read-only leaders. */
  onRename?: (date: Date, name: string) => void | Promise<void>;
}

export type ScheduleTab = "dates" | "personalLists";

export interface SchedulePickerProps {
  /** Selects the CSS skin: desktop base styling or the client-view reskin. */
  variant: "desktop" | "cv";
  /** "save" shows a calendar to pick any date; "load" lists the scheduled dates. */
  mode: "save" | "load";
  /** Days that already have a saved playlist — marked in the calendar and listed
   *  in load mode. Personal lists are passed separately in `personalLists`. */
  scheduledDates: Date[];
  /** Pre-selected date (e.g. the date the working list was last saved to/loaded).
   *  A personal-list date pre-selects that personal list. */
  initialDate?: Date | null;
  /** Fully-formed dialog title (e.g. "Save playlist for Anna"). */
  title: string;
  /** Short weekday names, Sunday first (length 7) — injected for localization. */
  weekdays: string[];
  /** Label for the "jump to today" button. */
  todayLabel: string;
  /** Shown in load mode when there are no scheduled playlists. */
  noSchedulesText?: string;
  /** Locale for the month/day labels; defaults to the browser locale. */
  locale?: string;
  action: ScheduleAction;
  /** Optional playlist sharing controls for load rows and save confirmation. */
  shareAction?: ScheduleShareAction;
  /** Optional public/private switch on the listed playlists (load mode). */
  publicAction?: SchedulePublicAction;
  /** Optional delete button on the listed playlists (dates in load mode and personal lists). */
  deleteAction?: ScheduleDeleteAction;
  /** Optional "with the songs' current versions" switch (save mode). */
  versionRefresh?: ScheduleVersionRefresh;
  /** Optional personal lists tab. */
  personalLists?: SchedulePersonalLists;
  /** Tab opened first; defaults to the tab used last. */
  initialTab?: ScheduleTab;
  /**
   * Optional overwrite guard, fired in save mode when the chosen date already has
   * a playlist; resolve false to abort the confirm. Desktop supplies it because
   * its save writes straight to the local schedule with no server round-trip; the
   * cloud client omits it and lets the upload's OVERWRITE response drive the
   * confirm instead.
   */
  confirmOverwrite?: (date: Date) => Promise<boolean>;
  /** Optional host-supplied controls rendered above the calendar/date list —
   *  e.g. the desktop load dialog's leader switcher. Stays a plain ReactNode so
   *  this component remains Electron- and localization-free. */
  headerSlot?: ReactNode;
  onConfirm: (date: Date, options: ScheduleConfirmOptions) => void;
  onCancel: () => void;
}

const TAB_STORAGE_KEY = "pp-schedule-picker-tab";
/** The personal lists tab gets a filter field above this many entries. */
const PERSONAL_FILTER_THRESHOLD = 8;

function readRememberedTab(): ScheduleTab {
  try {
    const remembered = localStorage.getItem(TAB_STORAGE_KEY);
    // "favorites": the value stored before the tab was renamed.
    return remembered === "personalLists" || remembered === "favorites" ? "personalLists" : "dates";
  } catch {
    return "dates";
  }
}

function rememberTab(tab: ScheduleTab): void {
  try {
    localStorage.setItem(TAB_STORAGE_KEY, tab);
  } catch {
    /* ignore */
  }
}

const foldText = (text: string) => removeDiacretics(text).toLocaleLowerCase();

export function SchedulePicker({
  variant,
  mode,
  scheduledDates,
  initialDate,
  title,
  weekdays,
  todayLabel,
  noSchedulesText,
  locale,
  action,
  shareAction,
  publicAction,
  deleteAction,
  versionRefresh,
  personalLists,
  initialTab,
  confirmOverwrite,
  headerSlot,
  onConfirm,
  onCancel,
}: SchedulePickerProps) {
  const initialPersonal = initialDate ? personalLists?.items.find((item) => item.date.getTime() === initialDate.getTime()) : undefined;
  // A personal-list date of another leader (the working list may come from one) is
  // not a calendar date: ignore it instead of opening the calendar in 1980.
  const initialDatedDate = initialDate && !isPersonalScheduleDate(initialDate) ? initialDate : null;

  const [tab, setTab] = useState<ScheduleTab>(() => {
    if (!personalLists) return "dates";
    if (initialPersonal) return "personalLists";
    return initialTab ?? (initialDatedDate ? "dates" : readRememberedTab());
  });
  const [selectedDate, setSelectedDate] = useState<Date | null>(initialDatedDate);
  const [currentMonth, setCurrentMonth] = useState(initialDatedDate ?? new Date());
  const [shareAfterSave, setShareAfterSave] = useState(false);
  /** The user's own choice; until then the switch follows the chosen day. */
  const [refreshVersionsChoice, setRefreshVersionsChoice] = useState<boolean | null>(null);

  // Personal lists tab state.
  const [selectedPersonalTime, setSelectedPersonalTime] = useState<number | null>(initialPersonal?.date.getTime() ?? null);
  const [personalName, setPersonalName] = useState(mode === "save" ? (initialPersonal?.name ?? "") : "");
  const [personalNameTouched, setPersonalNameTouched] = useState(false);
  const [personalFilter, setPersonalFilter] = useState("");
  const [renamingTime, setRenamingTime] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [allocationFailed, setAllocationFailed] = useState(false);

  // First day of the week for the active locale (0 = Sun … 6 = Sat), so both the
  // weekday header and the calendar grid start on the locale's first day.
  const localeStr = locale ?? (typeof navigator !== "undefined" ? navigator.language : "en");
  const weekStart = weekStartLocale(localeStr);

  const switchTab = (next: ScheduleTab) => {
    setTab(next);
    rememberTab(next);
  };

  // Check if a date already has a saved playlist.
  const hasSchedule = (date: Date): boolean => {
    const dateKey = formatLocalDateKey(date);
    return scheduledDates.some((d) => formatLocalDateKey(d) === dateKey);
  };

  // Generate calendar days for current month (always 6 weeks = 42 days).
  const getCalendarDays = (): Date[] => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const days: Date[] = [];

    // Padding days from the previous month — count from the locale's week start.
    const leadingDays = (firstDay.getDay() - weekStart + 7) % 7;
    for (let i = leadingDays - 1; i >= 0; i--) {
      days.push(new Date(year, month, -i));
    }

    // Current month days.
    for (let i = 1; i <= lastDay.getDate(); i++) {
      days.push(new Date(year, month, i));
    }

    // Padding days from the next month to complete 6 weeks (42 days).
    const remainingDays = 42 - days.length;
    for (let i = 1; i <= remainingDays; i++) {
      days.push(new Date(year, month + 1, i));
    }

    return days;
  };

  const handleDateClick = (date: Date) => {
    // Normalize to midnight so equality checks are date-only.
    setSelectedDate(new Date(date.getFullYear(), date.getMonth(), date.getDate()));
  };

  const confirmDate = async (date: Date) => {
    // Personal-list dates are never picked from the calendar or the date list.
    if (isPersonalScheduleDate(date)) return;
    // Load mode requires a date that actually has a schedule.
    if (mode === "load" && !hasSchedule(date)) return;

    // Save mode: confirm before overwriting an existing playlist (desktop only —
    // the cloud client handles overwrite via the upload response).
    if (mode === "save" && confirmOverwrite && hasSchedule(date)) {
      if (!(await confirmOverwrite(date))) return;
    }

    onConfirm(date, { shareAfterSave: mode === "save" && shareAfterSave, ...versionOptions });
  };

  // ── personal lists ────────────────────────────────────────────────────────────────

  const personalItems = personalLists?.items ?? [];
  const selectedPersonal = personalItems.find((item) => item.date.getTime() === selectedPersonalTime);
  const trimmedPersonalName = personalName.trim();
  const personalNameError = validatePersonalName(personalName);
  const matchingPersonal = trimmedPersonalName
    ? personalItems.find((item) => !item.unnamed && samePersonalName(item.name, trimmedPersonalName))
    : undefined;

  const offeredRefresh = mode === "save" ? versionRefresh : undefined;
  const saveDate = tab === "personalLists" && personalLists ? (matchingPersonal?.date ?? null) : selectedDate;
  const refreshVersions = !!offeredRefresh && (refreshVersionsChoice ?? offeredRefresh.onByDefault(saveDate));
  const versionOptions: Pick<ScheduleConfirmOptions, "refreshVersions"> = offeredRefresh ? { refreshVersions } : {};

  const confirmPersonalLoad = (item: SchedulePersonalItem | undefined) => {
    if (!item) return;
    onConfirm(item.date, { shareAfterSave: false });
  };

  const confirmPersonalSave = async () => {
    if (!personalLists) return;
    if (personalNameError) {
      setPersonalNameTouched(true);
      return;
    }
    // A personal list is never shared (see common/personal-playlists).
    const options = { shareAfterSave: false, personalName: trimmedPersonalName, ...versionOptions };
    if (matchingPersonal) {
      if (personalLists.confirmOverwrite && !(await personalLists.confirmOverwrite(matchingPersonal))) return;
      onConfirm(matchingPersonal.date, options);
      return;
    }
    let date: Date;
    try {
      date = allocatePersonalDate(personalItems.map((item) => item.date));
    } catch (error) {
      console.error("SchedulePicker", "Cannot allocate a personal playlist date", error);
      setAllocationFailed(true);
      return;
    }
    onConfirm(date, options);
  };

  const startRename = (item: SchedulePersonalItem) => {
    setRenamingTime(item.date.getTime());
    setRenameText(item.unnamed ? "" : item.name);
    setRenameError(null);
  };

  const cancelRename = () => {
    setRenamingTime(null);
    setRenameError(null);
  };

  useBackLayer(() => (renamingTime === null ? onCancel() : cancelRename()));

  const commitRename = async (item: SchedulePersonalItem) => {
    if (!personalLists?.onRename) return;
    const name = renameText.trim();
    const error = validatePersonalName(name);
    if (error) {
      setRenameError(personalLists.labels.errors[error]);
      return;
    }
    if (personalItems.some((other) => !other.unnamed && other.date.getTime() !== item.date.getTime() && samePersonalName(other.name, name))) {
      setRenameError(personalLists.labels.duplicate);
      return;
    }
    if (item.unnamed || name !== item.name) await personalLists.onRename(item.date, name);
    cancelRename();
  };

  // ── OK button ────────────────────────────────────────────────────────────────

  const onPersonalListsTab = tab === "personalLists" && !!personalLists;
  // A load-mode date deleted in the dialog stays selected but has no playlist.
  const okDisabled = onPersonalListsTab
    ? mode === "load"
      ? !selectedPersonal
      : !!personalNameError
    : !selectedDate || isPersonalScheduleDate(selectedDate) || (mode === "load" && !hasSchedule(selectedDate));

  const handleOK = async () => {
    if (onPersonalListsTab) {
      if (mode === "load") confirmPersonalLoad(selectedPersonal);
      else await confirmPersonalSave();
      return;
    }
    if (!selectedDate) return;
    await confirmDate(selectedDate);
  };

  const prevMonth = () => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  const nextMonth = () => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  const goToToday = () => {
    const today = new Date();
    setCurrentMonth(new Date(today.getFullYear(), today.getMonth(), 1));
    handleDateClick(today);
  };

  // ── rendering ────────────────────────────────────────────────────────────────

  const renderShareButton = (date: Date) =>
    shareAction && (
      <button
        type="button"
        className="schedule-share-btn"
        title={shareAction.title}
        aria-label={shareAction.title}
        onClick={(event) => {
          event.stopPropagation();
          void shareAction.onShare(date);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <img src={shareAction.icon} alt="" aria-hidden="true" />
      </button>
    );

  const renderPublicButton = (date: Date) => {
    if (!publicAction || mode !== "load") return null;
    const isPublic = publicAction.isPublic(date);
    const title = isPublic ? publicAction.publicTitle : publicAction.privateTitle;
    return (
      <button
        type="button"
        className={`schedule-share-btn schedule-public-btn${isPublic ? " is-public" : ""}`}
        title={title}
        aria-label={title}
        aria-pressed={isPublic}
        onClick={(event) => {
          event.stopPropagation();
          void publicAction.onToggle(date, !isPublic);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <img src={publicAction.icon} alt="" aria-hidden="true" />
      </button>
    );
  };

  const renderDeleteButton = (date: Date) =>
    deleteAction && (
      <button
        type="button"
        className="schedule-share-btn schedule-delete-btn"
        title={deleteAction.title}
        aria-label={deleteAction.title}
        onClick={(event) => {
          event.stopPropagation();
          void deleteAction.onDelete(date);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <img src={deleteAction.icon} alt="" aria-hidden="true" />
      </button>
    );

  const renderTabs = () =>
    personalLists && (
      <div className="schedule-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "dates"}
          className={`schedule-tab${tab === "dates" ? " active" : ""}`}
          onClick={() => switchTab("dates")}
        >
          📅 {personalLists.labels.datesTab}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "personalLists"}
          className={`schedule-tab${tab === "personalLists" ? " active" : ""}`}
          onClick={() => switchTab("personalLists")}
        >
          {PERSONAL_LIST_ICON} {personalLists.labels.personalListsTab}
        </button>
      </div>
    );

  const renderCalendar = () => {
    const days = getCalendarDays();
    const monthName = currentMonth.toLocaleDateString(locale, { month: "long", year: "numeric" });

    return (
      <div className="schedule-calendar">
        <div className="calendar-header">
          <button type="button" onClick={prevMonth} className="btn btn-sm calendar-nav-btn">
            ‹
          </button>
          <span className="calendar-month">{monthName}</span>
          <button type="button" onClick={goToToday} className="btn btn-sm btn-outline-secondary calendar-today-btn" title={todayLabel}>
            {todayLabel}
          </button>
          <button type="button" onClick={nextMonth} className="btn btn-sm calendar-nav-btn">
            ›
          </button>
        </div>
        <div className="calendar-weekdays">
          {weekdays.map((_, idx) => (
            <div key={idx} className="calendar-weekday">
              {weekdays[(weekStart + idx) % 7]}
            </div>
          ))}
        </div>
        <div className="calendar-days">
          {days.map((date, idx) => {
            const isCurrentMonth = date.getMonth() === currentMonth.getMonth();
            const isSelected = selectedDate && formatLocalDateKey(date) === formatLocalDateKey(selectedDate);
            const isScheduled = hasSchedule(date);

            return (
              <div
                key={idx}
                className={`calendar-day${!isCurrentMonth ? " other-month" : ""}${isSelected ? " selected" : ""}${isScheduled ? " scheduled" : ""}`}
                onClick={() => isCurrentMonth && handleDateClick(date)}
              >
                {date.getDate()}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderDateList = () => {
    // Newest first.
    const sortedDates = [...scheduledDates].sort((a, b) => b.getTime() - a.getTime());

    return (
      <div className="schedule-list">
        {sortedDates.length === 0 ? (
          <div className="no-schedules">{noSchedulesText}</div>
        ) : (
          <ul className="date-list">
            {sortedDates.map((date, idx) => {
              const isSelected = selectedDate && formatLocalDateKey(date) === formatLocalDateKey(selectedDate);
              return (
                <li
                  key={`${date.getTime()}-${idx}`}
                  className={`date-item${isSelected ? " selected" : ""}`}
                  onClick={() => setSelectedDate(date)}
                  onDoubleClick={() => {
                    setSelectedDate(date);
                    void confirmDate(date);
                  }}
                >
                  <span className="date-item-label">{date.toLocaleDateString(locale)}</span>
                  {renderPublicButton(date)}
                  {renderShareButton(date)}
                  {renderDeleteButton(date)}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  };

  const renderPersonalRow = (item: SchedulePersonalItem) => {
    if (!personalLists) return null;
    const time = item.date.getTime();
    const isSelected = mode === "load" ? time === selectedPersonalTime : item === matchingPersonal;

    if (renamingTime === time) {
      return (
        <li key={time} className="date-item personal-item renaming">
          <div className="personal-rename">
            <div className="personal-rename-row">
              <input
                type="text"
                className="form-control form-control-sm personal-rename-input"
                value={renameText}
                autoFocus
                aria-label={personalLists.labels.renameTitle}
                onChange={(event) => {
                  setRenameText(event.target.value);
                  setRenameError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void commitRename(item);
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    cancelRename();
                  }
                }}
              />
              <button
                type="button"
                className="schedule-share-btn"
                title={personalLists.labels.renameSave}
                aria-label={personalLists.labels.renameSave}
                onClick={() => void commitRename(item)}
              >
                ✓
              </button>
              <button
                type="button"
                className="schedule-share-btn"
                title={personalLists.labels.renameCancel}
                aria-label={personalLists.labels.renameCancel}
                onClick={cancelRename}
              >
                ✕
              </button>
            </div>
            {renameError && <div className="personal-error">{renameError}</div>}
          </div>
        </li>
      );
    }

    return (
      <li
        key={time}
        className={`date-item personal-item${isSelected ? " selected" : ""}`}
        onClick={() => {
          if (mode === "load") setSelectedPersonalTime(time);
          else if (!item.unnamed) setPersonalName(item.name);
        }}
        onDoubleClick={() => {
          if (mode === "load") {
            setSelectedPersonalTime(time);
            confirmPersonalLoad(item);
          } else if (!item.unnamed) {
            setPersonalName(item.name);
          }
        }}
      >
        <span className="date-item-label">{item.name}</span>
        {personalLists.onRename && (
          <button
            type="button"
            className="schedule-share-btn schedule-rename-btn"
            title={personalLists.labels.renameTitle}
            aria-label={personalLists.labels.renameTitle}
            onClick={(event) => {
              event.stopPropagation();
              startRename(item);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            ✎
          </button>
        )}
        {renderDeleteButton(item.date)}
      </li>
    );
  };

  const renderPersonalLists = () => {
    if (!personalLists) return null;
    const { labels } = personalLists;
    const showFilter = mode === "load" && personalItems.length > PERSONAL_FILTER_THRESHOLD;
    const filter = showFilter ? foldText(personalFilter.trim()) : "";
    const visibleItems = filter ? personalItems.filter((item) => foldText(item.name).includes(filter)) : personalItems;

    return (
      <div className="schedule-list personal-list">
        {labels.notice && <div className="personal-notice">{labels.notice}</div>}
        {mode === "save" && (
          <div className="personal-name-field">
            <label className="personal-name-label" htmlFor="schedule-personal-name">
              {labels.nameLabel}
            </label>
            <input
              id="schedule-personal-name"
              type="text"
              className="form-control personal-name-input"
              value={personalName}
              placeholder={labels.namePlaceholder}
              autoFocus
              onChange={(event) => {
                setPersonalName(event.target.value);
                setPersonalNameTouched(true);
                setAllocationFailed(false);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void confirmPersonalSave();
                }
              }}
            />
            {allocationFailed ? (
              <div className="personal-error">{labels.noFreeSlot}</div>
            ) : personalNameTouched && personalNameError ? (
              <div className="personal-error">{labels.errors[personalNameError]}</div>
            ) : (
              matchingPersonal && <div className="personal-hint">{labels.willOverwrite}</div>
            )}
            {personalItems.length > 0 && <div className="personal-existing-heading">{labels.existingHeading}</div>}
          </div>
        )}
        {showFilter && (
          <input
            type="search"
            className="form-control form-control-sm personal-filter"
            value={personalFilter}
            placeholder={labels.filterPlaceholder}
            aria-label={labels.filterPlaceholder}
            onChange={(event) => setPersonalFilter(event.target.value)}
          />
        )}
        {personalItems.length === 0 ? (
          mode === "load" && <div className="no-schedules">{labels.emptyText}</div>
        ) : (
          <ul className="date-list">{visibleItems.map(renderPersonalRow)}</ul>
        )}
      </div>
    );
  };

  const cvModifier = variant === "cv" ? " schedule-picker--cv" : "";
  // Personal lists are never shared.
  const offersShareAfterSave = mode === "save" && !!shareAction?.afterSaveLabel && !onPersonalListsTab;

  const cancelTitle = action.style === "text" ? action.cancelLabel : action.cancelTitle;

  return (
    <div className={`schedule-dialog-overlay${cvModifier}`} onClick={onCancel}>
      <div className={`schedule-dialog${cvModifier}`} onClick={(e) => e.stopPropagation()}>
        <div className="dialog-header">
          <h3>{title}</h3>
          <button type="button" className="schedule-close-btn" onClick={onCancel} title={cancelTitle} aria-label={cancelTitle}>
            ×
          </button>
        </div>
        <div className="dialog-body">
          {headerSlot}
          {renderTabs()}
          {onPersonalListsTab ? renderPersonalLists() : mode === "save" ? renderCalendar() : renderDateList()}
        </div>
        {offeredRefresh && (
          <div className="schedule-version-refresh" data-tutorial-id="schedule-version-refresh">
            <label title={offeredRefresh.hint}>
              <input type="checkbox" checked={refreshVersions} onChange={(event) => setRefreshVersionsChoice(event.target.checked)} />
              <span>{offeredRefresh.label}</span>
            </label>
            {refreshVersions && offeredRefresh.note && <div className="schedule-version-refresh-note">{offeredRefresh.note}</div>}
          </div>
        )}
        <div className={`dialog-footer${offersShareAfterSave ? " schedule-dialog-footer--share" : ""}`}>
          {offersShareAfterSave && (
            <label className="schedule-share-after-save">
              <input type="checkbox" checked={shareAfterSave} onChange={(event) => setShareAfterSave(event.target.checked)} />
              <span>{shareAction.afterSaveLabel}</span>
            </label>
          )}
          {action.style === "text" ? (
            <button type="button" className="btn btn-primary schedule-ok-btn" onClick={() => void handleOK()} disabled={okDisabled}>
              {action.okLabel}
            </button>
          ) : (
            <button
              type="button"
              className="schedule-iconbtn schedule-ok-btn"
              title={action.okTitle}
              aria-label={action.okTitle}
              onClick={() => void handleOK()}
              disabled={okDisabled}
            >
              <img className="btnImg" src={action.okIcon} alt={action.okTitle} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default SchedulePicker;
