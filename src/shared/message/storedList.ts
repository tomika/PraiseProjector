/** A list kept in localStorage, in one JSON text, as a store for `useSyncExternalStore`. */
export interface StoredList<T> {
  /** The same array until it changes. */
  read(): T[];
  /** Throws when it cannot be stored. */
  store(items: readonly T[]): void;
  subscribe(listener: () => void): () => void;
  /** Something kept beside the list has changed. */
  changed(): void;
}

export function storedList<T>(key: string, parse: (stored: string | null) => T[]): StoredList<T> {
  const event = `${key}-changed`;
  let cachedText: string | null = null;
  let cached: T[] = [];
  const changed = () => void window.dispatchEvent(new Event(event));
  return {
    read() {
      const text = localStorage.getItem(key);
      if (text !== cachedText) {
        cachedText = text;
        cached = parse(text);
      }
      return cached;
    },
    store(items) {
      localStorage.setItem(key, JSON.stringify(items));
      changed();
    },
    changed,
    subscribe(listener) {
      window.addEventListener(event, listener);
      window.addEventListener("storage", listener);
      return () => {
        window.removeEventListener(event, listener);
        window.removeEventListener("storage", listener);
      };
    },
  };
}
