import type { KeyboardEvent } from "react";

/** The keys that open a list, close it or leave it. */
const PASSED = new Set(["Tab", "Escape", "Enter", " ", "F4"]);

/**
 * For a select whose choice does something at once: a closed one would choose with every arrow key or
 * letter typed on it (Windows, Linux). These keys open the list instead, where they only move in it.
 */
export function openSelectByKeys(event: KeyboardEvent<HTMLSelectElement>): void {
  const { key } = event;
  if (event.altKey || event.ctrlKey || event.metaKey || PASSED.has(key)) return;
  if (key.length > 1 && !/^(Arrow|Page|Home$|End$)/.test(key)) return;
  event.preventDefault();
  try {
    event.currentTarget.showPicker?.();
  } catch {
    // Not allowed here: Space, Enter and Alt+Down still open it
  }
}
