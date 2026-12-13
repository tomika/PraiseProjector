/**
 * Group-tree arrangement of the leader pickers (the full-view load dialog and
 * the client view; see the `leaderTreeView` setting). The cloud sends every
 * listed leader's groups from the root down (`groupPath`).
 *
 * Pure: no React, no Electron, no localization.
 */
import type { LeaderGroupRef } from "../../common/pp-types";

export interface LeaderTreeItem {
  id: string;
  name: string;
  groupPath?: readonly LeaderGroupRef[];
}

/** A match can span the leader's name and any of the groups above them. */
export function filterLeaderTreeItems(items: LeaderTreeItem[], query: string): LeaderTreeItem[] {
  const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const words = fold(query).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((item) => {
    const text = fold([item.name, ...(item.groupPath ?? []).map((group) => group.name)].join(" "));
    return words.every((word) => text.includes(word));
  });
}

export type LeaderTreeRow = { kind: "group"; key: string; name: string; depth: number } | { kind: "leader"; id: string; name: string; depth: number };
type GroupRow = Extract<LeaderTreeRow, { kind: "group" }>;

interface GroupNode {
  name: string;
  groups: Map<string, GroupNode>;
  leaders: LeaderTreeItem[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/**
 * The rows of the group tree. Each group (sorted by name) is followed by its own
 * leaders (sorted by name) one level deeper, then by its subgroups. Only groups
 * with a leader somewhere below them appear. Leaders without a group path come
 * last, at the top level.
 */
export function buildLeaderGroupTree(items: readonly LeaderTreeItem[]): LeaderTreeRow[] {
  const root: GroupNode = { name: "", groups: new Map(), leaders: [] };
  for (const item of items) {
    let node = root;
    for (const group of item.groupPath ?? []) {
      let child = node.groups.get(group.id);
      if (!child) node.groups.set(group.id, (child = { name: group.name, groups: new Map(), leaders: [] }));
      node = child;
    }
    node.leaders.push(item);
  }

  const rows: LeaderTreeRow[] = [];
  const leaderRows = (leaders: LeaderTreeItem[], depth: number) =>
    [...leaders].sort(byName).forEach((leader) => rows.push({ kind: "leader", id: leader.id, name: leader.name, depth }));
  const visit = (node: GroupNode, depth: number, keyPrefix: string) => {
    const groups = [...node.groups.entries()].sort(([, a], [, b]) => byName(a, b));
    for (const [id, group] of groups) {
      const key = `${keyPrefix}/${id}`;
      rows.push({ kind: "group", key, name: group.name, depth });
      leaderRows(group.leaders, depth + 1);
      visit(group, depth + 1, key);
    }
  };
  visit(root, 0, "");
  leaderRows(root.leaders, 0);
  return rows;
}

/** True when every leader has the very same group path (no path counts as one
 *  too): a tree would only repeat the same headers above all of them. The
 *  "my group" section then stays a flat list even in tree mode. */
export function sharesOneGroupPath(items: readonly LeaderTreeItem[]): boolean {
  const pathKey = (item: LeaderTreeItem) => (item.groupPath ?? []).map((group) => group.id).join("/");
  const first = items[0];
  return !first || items.every((item) => pathKey(item) === pathKey(first));
}

export function visibleLeaderTreeRows(rows: LeaderTreeRow[], isExpanded: (row: GroupRow) => boolean): LeaderTreeRow[] {
  let collapsedDepth = Infinity;
  return rows.filter((row) => {
    if (row.depth > collapsedDepth) return false;
    collapsedDepth = row.kind === "group" && !isExpanded(row) ? row.depth : Infinity;
    return true;
  });
}
