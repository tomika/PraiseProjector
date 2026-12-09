export const CHORD_TRANSITION_STYLES = ["pop", "cadential"] as const;
export type ChordTransitionStyle = (typeof CHORD_TRANSITION_STYLES)[number];
export type ChordTransitionPlacement = "previous" | "next";
/**
 * Which capo a transition's chords are shown for: none (sounding pitch), the
 * previous or the next song's. `skip` shows them for the capo both songs share
 * and offers no transition when their capos differ.
 */
export const CHORD_TRANSITION_CAPO_MODES = ["skip", "none", "previous", "next"] as const;
export type ChordTransitionCapoMode = (typeof CHORD_TRANSITION_CAPO_MODES)[number];
export const MAX_CHORD_TRANSITION_STEPS = 32;
export const MAX_CHORD_TRANSITION_SECONDS = 300;
export const MAX_CHORD_TRANSITION_RECOMMENDATIONS = 20;
/** Bounds of the minimized corner button's opacity, in percent. */
export const MIN_CHORD_TRANSITION_MINI_OPACITY = 20;
export const MAX_CHORD_TRANSITION_MINI_OPACITY = 100;

export interface ChordTransitionSettings {
  enabled: boolean;
  autoClose: boolean;
  seconds: number;
  styles: ChordTransitionStyle[];
  minSteps: number;
  maxSteps: number;
  maxRecommendations: number;
  order: "steps" | "quality";
  placement: ChordTransitionPlacement;
  capo: ChordTransitionCapoMode;
  /** Show the dialog as a small button in the song view's corner. The
   *  dialog's minimize button turns it on, a tap on the small button off. */
  minimized: boolean;
  /** Opacity of the minimized corner button, in percent. */
  miniOpacity: number;
}

export function normalizeChordTransitionSettings(value?: Partial<ChordTransitionSettings> | null): ChordTransitionSettings {
  const bounded = (input: unknown, fallback: number, min: number, max: number) =>
    typeof input === "number" && Number.isFinite(input) ? Math.min(max, Math.max(min, Math.trunc(input))) : fallback;
  const styles = Array.isArray(value?.styles) ? CHORD_TRANSITION_STYLES.filter((style) => value.styles?.includes(style)) : [];
  const minSteps = bounded(value?.minSteps, 0, 0, MAX_CHORD_TRANSITION_STEPS);
  return {
    enabled: value?.enabled === true,
    autoClose: value?.autoClose !== false,
    seconds: bounded(value?.seconds, 8, 1, MAX_CHORD_TRANSITION_SECONDS),
    styles: styles.length ? styles : [...CHORD_TRANSITION_STYLES],
    minSteps,
    maxSteps: Math.max(minSteps, bounded(value?.maxSteps, 4, 0, MAX_CHORD_TRANSITION_STEPS)),
    maxRecommendations: bounded(value?.maxRecommendations, 5, 1, MAX_CHORD_TRANSITION_RECOMMENDATIONS),
    order: value?.order === "steps" ? "steps" : "quality",
    placement: value?.placement === "previous" ? "previous" : "next",
    capo: CHORD_TRANSITION_CAPO_MODES.find((mode) => mode === value?.capo) ?? "skip",
    minimized: value?.minimized === true,
    miniOpacity: bounded(value?.miniOpacity, 85, MIN_CHORD_TRANSITION_MINI_OPACITY, MAX_CHORD_TRANSITION_MINI_OPACITY),
  };
}
