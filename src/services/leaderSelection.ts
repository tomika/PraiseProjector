/** Which leader is selected without the user's action (pure). */

export interface LeaderSelectionState {
  /** The leader selected automatically, being the only one; kept until it disappears or the user decides. */
  automatic: string | null;
  /** The leader whose selection the user cleared: it is not selected automatically again. */
  cleared: string | null;
}

export const NO_LEADER_SELECTION: LeaderSelectionState = { automatic: null, cleared: null };

/** The leader to select while the settings store none, and the state to go on with. */
export function selectLeaderAutomatically<T extends { id: string }>(
  leaders: readonly T[],
  state: LeaderSelectionState
): { leader: T | null; state: LeaderSelectionState } {
  const kept = leaders.find((leader) => leader.id === state.automatic);
  const only = leaders.length === 1 && leaders[0].id !== state.cleared ? leaders[0] : undefined;
  const leader = kept ?? only ?? null;
  return { leader, state: { ...state, automatic: leader?.id ?? null } };
}
