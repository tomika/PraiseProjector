import { useCallback, useEffect, useRef } from "react";
import type { LeaderChoice } from "../contexts/LeaderContext";
import { applySettingsProfileBinding } from "../services/settingsProfiles";

/**
 * Activates the settings profile bound to a user when the device's account changes
 * to that user (a sign-in, also over another account), and the one bound to a leader
 * when the user selects that leader. Starting the app keeps the profile that was
 * active when it was closed, online or offline alike (the startup question owns that
 * moment): the account it starts with is the local identity once the startup load
 * has settled, not the cloud session, so a session restored late (or not at all,
 * offline) switches nothing; restoring the selected leader does not either. A sign-in
 * as the same user again (re-authentication) is no change of account.
 * The switch waits a tick, so the sign-in's or selection's own settings writes land
 * first. A sign-in that also selects the account's leader applies both as one binding,
 * where the user's profile goes before the leader's (findBoundSettingsProfile).
 */
export function useSettingsProfileBindings(account: string | null | undefined, authSettled: boolean, leaderChoice: LeaderChoice | null): void {
  // The account last seen while auth was settled; undefined until the startup load settles.
  const settledAccount = useRef<string | null | undefined>(undefined);
  // A choice made before this hook mounted (a remount) is not made again.
  const handledChoice = useRef(leaderChoice);
  const pending = useRef<{ user?: string; leaderId?: string }>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const schedule = useCallback((binding: { user?: string; leaderId?: string }) => {
    pending.current = { ...pending.current, ...binding };
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      const next = pending.current;
      pending.current = {};
      applySettingsProfileBinding(next);
    }, 0);
  }, []);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      pending.current = {};
    },
    []
  );

  useEffect(() => {
    if (!authSettled) return;
    const current = account ?? null;
    if (settledAccount.current === undefined || current === settledAccount.current) {
      settledAccount.current = current;
      return;
    }
    settledAccount.current = current;
    if (current) schedule({ user: current });
  }, [account, authSettled, schedule]);

  useEffect(() => {
    if (!leaderChoice || leaderChoice === handledChoice.current) return;
    handledChoice.current = leaderChoice;
    schedule({ leaderId: leaderChoice.leaderId });
  }, [leaderChoice, schedule]);
}
