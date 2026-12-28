import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  buildLeaderGroupTree,
  filterLeaderTreeItems,
  sharesOneGroupPath,
  visibleLeaderTreeRows,
  type LeaderTreeItem,
  type LeaderTreeRow,
} from "./leaderGroupTree";
import { useLocalization } from "../localization/LocalizationContext";
import "./LeaderPicker.css";
import { useBackLayer } from "../utils/useBackLayer";

interface PickerSection {
  id: string;
  label: string;
  items: LeaderTreeItem[];
  tree?: boolean;
  flatWhenOnePath?: boolean;
}

interface GroupedPickerProps {
  sections: PickerSection[];
  value: string | null;
  onChange: (id: string) => void;
  label: string;
  emptyText?: string;
  disabled?: boolean;
  searchable?: boolean;
  renderItemAction?: (id: string) => ReactNode;
  className: string;
  buttonClassName: string;
}

export function GroupedPicker({
  sections,
  value,
  onChange,
  label,
  emptyText,
  disabled,
  searchable,
  renderItemAction,
  className,
  buttonClassName,
}: GroupedPickerProps) {
  const { t } = useLocalization();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const selected = sections.flatMap((section) => section.items).find((item) => item.id === value);
  const filtering = query.trim().length > 0;
  const visibleSections = sections
    .map((section) => ({ ...section, matches: filtering ? filterLeaderTreeItems(section.items, query) : section.items }))
    .filter((section) => section.matches.length > 0);
  const selectedPath = new Set(
    (selected?.groupPath ?? []).map(
      (_, index, path) =>
        "/" +
        path
          .slice(0, index + 1)
          .map((group) => group.id)
          .join("/")
    )
  );

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  useBackLayer(close, { open });

  return (
    <div
      className={`leader-picker ${className}`}
      ref={root}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className={`leader-picker-trigger ${buttonClassName}`}
        aria-label={selected ? `${label} – ${selected.name}` : label}
        aria-expanded={open && !disabled}
        aria-controls={panelId}
        title={selected?.name ?? label}
        disabled={disabled}
        onClick={(event) => {
          event.currentTarget.focus();
          if (!open) setQuery("");
          setOpen(!open);
        }}
      >
        <span>{selected?.name ?? emptyText ?? label}</span>
      </button>
      <div className="leader-picker-panel" id={panelId} hidden={!open || disabled}>
        {open && !disabled && searchable && (
          <input
            type="search"
            className="leader-picker-search"
            placeholder={t("SearchLeadersAndGroups")}
            aria-label={t("SearchLeadersAndGroups")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
          />
        )}
        {open && !disabled && filtering && visibleSections.length === 0 && (
          <div className="leader-picker-heading" role="status">
            {t("NoMatchingLeaders")}
          </div>
        )}
        {open &&
          !disabled &&
          visibleSections.map((section) => {
            const tree = section.tree && !(section.flatWhenOnePath && sharesOneGroupPath(section.items));
            const rows: LeaderTreeRow[] = tree
              ? buildLeaderGroupTree(section.matches)
              : section.matches.map(({ id, name }) => ({ kind: "leader", id, name, depth: 0 }));
            const keyFor = (key: string) => section.id + key;
            const isExpanded = ({ key }: { key: string }) =>
              filtering || (expandedGroups[keyFor(key)] ?? (selected !== undefined && section.items.includes(selected) && selectedPath.has(key)));

            return (
              <div className="leader-picker-section" key={section.id} role="group" aria-label={section.label}>
                <div className="leader-picker-heading" aria-hidden="true">
                  {section.label}
                </div>
                {visibleLeaderTreeRows(rows, isExpanded).map((row) => {
                  const key = row.kind === "group" ? row.key : row.id;
                  const action = row.kind === "leader" ? renderItemAction?.(row.id) : null;
                  const button = (
                    <button
                      type="button"
                      className="leader-picker-row"
                      key={key}
                      style={{ paddingInlineStart: `${0.5 + row.depth * 0.9}rem` }}
                      aria-expanded={row.kind === "group" ? isExpanded(row) : undefined}
                      aria-current={row.kind === "leader" && row.id === value ? "true" : undefined}
                      disabled={filtering && row.kind === "group"}
                      onClick={() => {
                        if (row.kind === "group") {
                          setExpandedGroups((groups) => ({ ...groups, [keyFor(row.key)]: !isExpanded(row) }));
                        } else {
                          close();
                          onChange(row.id);
                        }
                      }}
                    >
                      {row.kind === "group" && <span aria-hidden="true">{isExpanded(row) ? "▾" : "▸"}</span>}
                      {row.name}
                    </button>
                  );
                  return action ? (
                    <div className="leader-picker-option-with-action" key={key}>
                      {button}
                      {action}
                    </div>
                  ) : (
                    button
                  );
                })}
              </div>
            );
          })}
      </div>
    </div>
  );
}
