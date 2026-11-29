/**
 * Which capo a chord transition's chords are shown for. Transitions are
 * recommended and saved at sounding pitch; a capo on fret N shows chords N
 * semitones lower, like the song view does for the song itself.
 *
 * The transition dialog cycles the states offered for the two songs' capos:
 * no capo, the previous song's and the next song's. A song without a capo
 * offers no state of its own, and two equal capos share one state.
 */
import type { ChordTransitionCapoMode } from "../../../common/chord-transition-settings";

export type TransitionCapoState = "none" | "previous" | "next";

/** The effective capos (0 for none) of the outgoing and the incoming song. */
export interface TransitionCapos {
  readonly previous: number;
  readonly next: number;
}

/** The capo the song view applies: none while capo handling is off, and a negative value is no capo. */
export function effectiveCapo(capo: number | undefined, useCapo: boolean): number {
  return useCapo ? Math.max(capo ?? 0, 0) : 0;
}

/** The states the dialog offers, in cycle order. */
export function transitionCapoStates(capos: TransitionCapos): TransitionCapoState[] {
  const states: TransitionCapoState[] = ["none"];
  if (capos.previous > 0) states.push("previous");
  if (capos.next > 0 && capos.next !== capos.previous) states.push("next");
  return states;
}

/** `state`, or the one standing for it when its song has no capo of its own. */
function offeredState(state: TransitionCapoState, capos: TransitionCapos): TransitionCapoState {
  if (state === "next" && capos.next > 0 && capos.next === capos.previous) return "previous";
  return transitionCapoStates(capos).includes(state) ? state : "none";
}

/** The state the setting starts with; `skip` uses the capo both songs share. */
export function initialTransitionCapoState(mode: ChordTransitionCapoMode, capos: TransitionCapos): TransitionCapoState {
  if (mode === "skip") return capos.previous === capos.next ? offeredState("previous", capos) : "none";
  return offeredState(mode, capos);
}

export function nextTransitionCapoState(state: TransitionCapoState, capos: TransitionCapos): TransitionCapoState {
  const states = transitionCapoStates(capos);
  return states[(states.indexOf(offeredState(state, capos)) + 1) % states.length];
}

/** The capo frets of a state. */
export function transitionCapoFrets(state: TransitionCapoState, capos: TransitionCapos): number {
  return state === "none" ? 0 : capos[state];
}

/** How the dialog's button shows a state: a plain C stands for two equal capos. */
export function transitionCapoLabel(state: TransitionCapoState, capos: TransitionCapos): "none" | "previous" | "next" | "same" {
  const offered = offeredState(state, capos);
  return offered === "previous" && capos.next === capos.previous ? "same" : offered;
}

/** With the `skip` setting no transition is offered between songs on different capos. */
export function skipsTransition(mode: ChordTransitionCapoMode, capos: TransitionCapos): boolean {
  return mode === "skip" && capos.previous !== capos.next;
}
