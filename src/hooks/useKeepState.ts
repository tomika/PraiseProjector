import { useEffect } from "react";

const kept = new Map<string, unknown>();

/** What `useKeepState` kept, to start the state from. */
export const keptState = <T>(key: string, initial: T): T => (kept.has(key) ? (kept.get(key) as T) : initial);

/**
 * Keeps state of a component the app has only once, so that it goes on when that component is built
 * anew. The phone and the desktop layout have a preview panel each, so turning a tablet replaces it,
 * which must not change what is being projected.
 */
export function useKeepState(key: string, value: unknown): void {
  useEffect(() => void kept.set(key, value), [key, value]);
}
