/**
 * The item of a menu a key goes to, from the one at `at` (-1: none yet): the arrows go round, a letter
 * finds the next item that begins with it. Undefined for every other key.
 */
export function menuKeyTarget(key: string, labels: readonly string[], at: number): number | undefined {
  const count = labels.length;
  if (!count) return undefined;
  switch (key) {
    case "ArrowDown":
      return (at + 1) % count;
    case "ArrowUp":
      return at <= 0 ? count - 1 : at - 1;
    case "Home":
    case "PageUp":
      return 0;
    case "End":
    case "PageDown":
      return count - 1;
  }
  // Space chooses
  if ([...key].length !== 1 || !key.trim()) return undefined;
  const letter = key.toLocaleLowerCase();
  for (let step = 1; step <= count; step++) {
    const index = (Math.max(at, -1) + step) % count;
    if (labels[index].toLocaleLowerCase().startsWith(letter)) return index;
  }
  return undefined;
}
