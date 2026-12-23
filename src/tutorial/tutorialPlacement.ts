export const SCREEN_MARGIN = 12;
const TARGET_GAP = 14;
/** Text lines (px) that must stay readable before a window is made this low. */
const LEAST_TEXT = 160;

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface WizardPosition {
  left: number;
  top: number;
  maxHeight: number;
}

/** The size of the tutorial window with its whole text, and how much of the height is the text. */
export interface WizardSize {
  width: number;
  height: number;
  text: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

/**
 * Puts the tutorial window beside its target, as high as its text needs. It is
 * made lower (its text scrolls then) only where the screen ends, or to keep the
 * target in sight when it fits whole on no side of it.
 */
export function placeWizard(target: Rect, wizard: WizardSize, screen: { width: number; height: number }): WizardPosition {
  const full = screen.height - 2 * SCREEN_MARGIN;
  const height = Math.min(wizard.height, full);
  const targetBottom = target.top + target.height;
  const targetRight = target.left + target.width;
  const maxLeft = screen.width - wizard.width - SCREEN_MARGIN;
  const centeredLeft = clamp(target.left + target.width / 2 - wizard.width / 2, SCREEN_MARGIN, maxLeft);
  const besideTop = clamp(target.top, SCREEN_MARGIN, screen.height - height - SCREEN_MARGIN);
  const below = screen.height - targetBottom - TARGET_GAP - SCREEN_MARGIN;
  const above = target.top - TARGET_GAP - SCREEN_MARGIN;

  if (below >= height) return { left: centeredLeft, top: targetBottom + TARGET_GAP, maxHeight: full };
  if (above >= height) return { left: centeredLeft, top: target.top - height - TARGET_GAP, maxHeight: full };
  if (screen.width - targetRight >= wizard.width + TARGET_GAP + SCREEN_MARGIN)
    return { left: targetRight + TARGET_GAP, top: besideTop, maxHeight: full };
  if (target.left >= wizard.width + TARGET_GAP + SCREEN_MARGIN)
    return { left: target.left - wizard.width - TARGET_GAP, top: besideTop, maxHeight: full };

  const least = Math.min(height, wizard.height - wizard.text + Math.min(wizard.text, LEAST_TEXT));
  const room = Math.max(below, above);
  if (room >= least) return { left: centeredLeft, top: below >= above ? targetBottom + TARGET_GAP : SCREEN_MARGIN, maxHeight: room };

  // Over the target, at the end with more room; lower on a small screen, which would show nothing of the target otherwise
  const compact = screen.width <= 560 || screen.height <= 520;
  const covering = compact ? screen.height * 0.6 : Math.max(screen.height * 0.75, 520);
  const maxHeight = Math.min(full, Math.max(least, covering));
  return {
    left: Math.max(SCREEN_MARGIN, maxLeft),
    top: above > below ? SCREEN_MARGIN : screen.height - Math.min(height, maxHeight) - SCREEN_MARGIN,
    maxHeight,
  };
}
