export interface AutoFontSizeSearchOptions {
  readonly min: number;
  readonly max: number;
  readonly fits: (fontSize: number) => Promise<boolean>;
  readonly isCancelled?: () => boolean;
  /**
   * An estimate of the answer, asked for once before the first trial. The
   * search starts there and widens its steps until it brackets the answer, so a
   * close estimate settles in two or three trials instead of a bisection of the
   * whole range. The result is the same as without it; null bisects at once.
   */
  readonly guess?: () => number | null;
}

/** Apply the same scale that FIT_WIDTH uses to any logical layout metric. */
export function scaleFitWidthMetric(value: number, paneWidth: number, layoutWidth: number): number {
  return layoutWidth > 0 ? value * (paneWidth / layoutWidth) : Number.POSITIVE_INFINITY;
}

/**
 * Find the largest integer font size that fits. If even the minimum overflows,
 * the minimum is returned so the caller can keep vertical scrolling available.
 */
export async function findLargestFittingFontSize(options: AutoFontSizeSearchOptions): Promise<number | null> {
  let low = Math.ceil(Math.min(options.min, options.max));
  let high = Math.floor(Math.max(options.min, options.max));
  const minimum = low;
  let best = minimum;
  /** Tries `size` and narrows the open range [low, high] by its answer; null when cancelled. */
  const tryAt = async (size: number) => {
    if (options.isCancelled?.()) return null;
    const fits = await options.fits(size);
    if (options.isCancelled?.()) return null;
    if (fits) {
      best = size;
      low = size + 1;
    } else {
      high = size - 1;
    }
    return fits;
  };

  const guess = low <= high ? options.guess?.() : null;
  if (guess != null && Number.isFinite(guess)) {
    // Bracket the answer from the estimate: step away from it, doubling the
    // step, until a trial answers the other way.
    let candidate = Math.min(high, Math.max(low, Math.round(guess)));
    const upward = await tryAt(candidate);
    if (upward === null) return null;
    for (let step = 1; low <= high; step *= 2) {
      candidate = upward ? Math.min(high, candidate + step) : Math.max(low, candidate - step);
      const fits = await tryAt(candidate);
      if (fits === null) return null;
      if (fits !== upward) break;
    }
  }

  while (low <= high) {
    const fits = await tryAt(Math.floor((low + high) / 2));
    if (fits === null) return null;
  }

  return best;
}

export interface GrowingFontSizeSearchOptions {
  readonly base: number;
  readonly max: number;
  readonly fits: (fontSize: number) => Promise<boolean>;
  readonly isCancelled?: () => boolean;
  /** See `AutoFontSizeSearchOptions.guess`; asked for after the first larger size fits. */
  readonly guess?: () => number | null;
}

/**
 * Find a larger fitting integer size without ever shrinking below the natural
 * theme size. `null` means that the caller should keep the natural size.
 */
export async function findLargestLargerFittingFontSize(options: GrowingFontSizeSearchOptions): Promise<number | null> {
  const firstLargerSize = Math.floor(options.base) + 1;
  if (firstLargerSize > options.max || options.isCancelled?.()) return null;

  const firstLargerSizeFits = await options.fits(firstLargerSize);
  if (options.isCancelled?.() || !firstLargerSizeFits) return null;

  return findLargestFittingFontSize({
    min: firstLargerSize,
    max: options.max,
    fits: options.fits,
    isCancelled: options.isCancelled,
    ...(options.guess ? { guess: options.guess } : {}),
  });
}
