import { cloudProfileSignature } from "../../../common/settings-profiles-cloud";
import type { SyncedProfileDoc } from "../../../common/settings-profiles-sync";
import { ELIGIBLE_PROFILE_KEYS } from "../settingsProfileModel";

/**
 * The rows of a side-by-side comparison of two versions of a settings profile
 * (the synchronization's compare window). Pure: the labels and value texts are
 * the view's job.
 */

export type ProfileDocDiffRow =
  | { kind: "name"; key: string; left: unknown; right: unknown; changed: boolean }
  | { kind: "color"; key: string; left: unknown; right: unknown; changed: boolean }
  | { kind: "setting"; key: string; left: unknown; right: unknown; changed: boolean }
  /** One field of a participant's state (a whole value when it is not an object: `field` is null). */
  | { kind: "extra"; key: string; participant: string; field: string | null; left: unknown; right: unknown; changed: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const same = (a: unknown, b: unknown) => cloudProfileSignature(a) === cloudProfileSignature(b);

/** The settings keys in the order the Profiles page lists them, unknown ones (a newer version's) last. */
function orderedKeys(keys: Iterable<string>): string[] {
  const known = ELIGIBLE_PROFILE_KEYS as readonly string[];
  const set = new Set(keys);
  return [...known.filter((key) => set.has(key)), ...[...set].filter((key) => !known.includes(key)).sort()];
}

/** Every row of the two documents (a missing document: every value absent). */
export function diffProfileDocs(left: SyncedProfileDoc | undefined, right: SyncedProfileDoc | undefined): ProfileDocDiffRow[] {
  const rows: ProfileDocDiffRow[] = [
    { kind: "name", key: "name", left: left?.name, right: right?.name, changed: left?.name !== right?.name },
    { kind: "color", key: "color", left: left?.color, right: right?.color, changed: left?.color !== right?.color },
  ];
  const leftSettings = left?.settings ?? {};
  const rightSettings = right?.settings ?? {};
  for (const key of orderedKeys([...Object.keys(leftSettings), ...Object.keys(rightSettings)])) {
    const a = leftSettings[key];
    const b = rightSettings[key];
    if (a === undefined && b === undefined) continue;
    rows.push({ kind: "setting", key, left: a, right: b, changed: !same(a, b) });
  }
  const leftExtras = left?.extras ?? {};
  const rightExtras = right?.extras ?? {};
  for (const participant of [...new Set([...Object.keys(leftExtras), ...Object.keys(rightExtras)])].sort()) {
    const a = leftExtras[participant];
    const b = rightExtras[participant];
    if ((isRecord(a) || a === undefined) && (isRecord(b) || b === undefined) && (a !== undefined || b !== undefined)) {
      const fields = [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].sort();
      for (const field of fields) {
        const x = (a as Record<string, unknown> | undefined)?.[field];
        const y = (b as Record<string, unknown> | undefined)?.[field];
        if (x === undefined && y === undefined) continue;
        rows.push({ kind: "extra", key: `${participant}.${field}`, participant, field, left: x, right: y, changed: !same(x, y) });
      }
      continue;
    }
    if (a === undefined && b === undefined) continue;
    rows.push({ kind: "extra", key: participant, participant, field: null, left: a, right: b, changed: !same(a, b) });
  }
  return rows;
}

/** One leaf of a complex value's comparison: its path below the setting and the two values. */
export interface ProfileValueLeaf {
  /** The keys (array items: their `name` or `id`, else their position) from the setting down to the leaf. */
  path: string[];
  /** The path for the reader: object keys as words, array items as named. */
  labels: string[];
  /** Stable identity of the leaf within the value. */
  key: string;
  left: unknown;
  right: unknown;
  changed: boolean;
}

const isPrimitive = (value: unknown) => value === null || typeof value !== "object";

/** An object or an array of objects: compared field by field rather than as one value. */
export function isExpandableProfileValue(value: unknown): boolean {
  return isRecord(value) || (Array.isArray(value) && !value.every(isPrimitive));
}

/** How the comparison names and splits a complex value; every part is optional. */
export interface ProfileValueNaming {
  /** An object key for the reader (default: the key as words). */
  fieldLabel?: (key: string) => string;
  /** An array item for the reader (default: its `name`, else its `id`, else its position). */
  itemLabel?: (item: unknown, index: number, path: readonly string[]) => string | undefined;
  /** A value compared and shown as a whole even though it is an object. */
  isAtomic?: (value: unknown, path: readonly string[]) => boolean;
}

interface ValueChild {
  segment: string;
  label: string;
  value: unknown;
}

interface WalkContext {
  fieldLabel: (key: string) => string;
  itemLabel?: ProfileValueNaming["itemLabel"];
  isAtomic?: ProfileValueNaming["isAtomic"];
  out: ProfileValueLeaf[];
}

/** The children of an expandable value, keyed so the two sides' matching items meet. */
function valueChildren(value: unknown, path: readonly string[], context: WalkContext): Map<string, ValueChild> {
  const children = new Map<string, ValueChild>();
  if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) children.set(`.${key}`, { segment: key, label: context.fieldLabel(key), value: child });
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => {
      const record = isRecord(item) ? item : undefined;
      const id = record && (typeof record.id === "string" || typeof record.id === "number") ? String(record.id) : undefined;
      const name = record && typeof record.name === "string" && record.name.trim() ? record.name : undefined;
      let key = id !== undefined ? `#id:${id}` : `#${index}`;
      if (children.has(key)) key = `${key}#${index}`;
      const segment = name ?? id ?? `#${index + 1}`;
      children.set(key, { segment, label: context.itemLabel?.(item, index, path) ?? segment, value: item });
    });
  }
  return children;
}

function walkValue(left: unknown, right: unknown, path: string[], labels: string[], key: string, context: WalkContext): void {
  if (left === undefined && right === undefined) return;
  const atomic = (value: unknown) => value !== undefined && !!context.isAtomic?.(value, path);
  const shape = (value: unknown) =>
    value === undefined ? "none" : atomic(value) || !isExpandableProfileValue(value) ? "leaf" : Array.isArray(value) ? "array" : "record";
  const a = shape(left);
  const b = shape(right);
  const expand = a !== "leaf" && b !== "leaf" && (a === b || a === "none" || b === "none");
  if (expand) {
    const leftChildren = valueChildren(left, path, context);
    const rightChildren = valueChildren(right, path, context);
    const keys = [...new Set([...leftChildren.keys(), ...rightChildren.keys()])];
    if (keys.length > 0) {
      for (const childKey of keys) {
        const x = leftChildren.get(childKey);
        const y = rightChildren.get(childKey);
        const child = (x ?? y)!;
        walkValue(x?.value, y?.value, [...path, child.segment], [...labels, child.label], key + childKey, context);
      }
      return;
    }
  }
  context.out.push({ path, labels, key, left, right, changed: !same(left, right) });
}

/** The leaves of two versions of a complex value (an absent side: every leaf absent). */
export function diffProfileValue(left: unknown, right: unknown, naming: ProfileValueNaming = {}): ProfileValueLeaf[] {
  const out: ProfileValueLeaf[] = [];
  walkValue(left, right, [], [], "", {
    fieldLabel: naming.fieldLabel ?? humanizeProfileKey,
    itemLabel: naming.itemLabel,
    isAtomic: naming.isAtomic,
    out,
  });
  return out;
}

/** A key as words: `plainView` → "Plain view", `wrap_mode` → "Wrap mode". */
export function humanizeProfileKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}
