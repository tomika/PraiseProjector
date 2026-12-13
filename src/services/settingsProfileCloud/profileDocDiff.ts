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
