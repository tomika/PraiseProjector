import { useEffect, useRef } from "react";
import { applySettingsProfileBinding } from "../services/settingsProfiles";

/**
 * Activates the settings profile bound to a user when that user signs in, and the
 * one bound to a leader when that leader gets selected. Only changes count: the
 * values present at startup do not switch (the startup question owns that moment).
 * The switch waits a tick, so the sign-in's or selection's own settings writes land first.
 */
export function useSettingsProfileBindings(username: string | null | undefined, leaderId: string | null | undefined): void {
  const previousUser = useRef(username ?? null);
  const previousLeader = useRef(leaderId ?? null);

  useEffect(() => {
    const user = username ?? null;
    if (user === previousUser.current) return;
    const timer = setTimeout(() => {
      previousUser.current = user;
      if (user) applySettingsProfileBinding({ user });
    }, 0);
    return () => clearTimeout(timer);
  }, [username]);

  useEffect(() => {
    const leader = leaderId ?? null;
    if (leader === previousLeader.current) return;
    const timer = setTimeout(() => {
      previousLeader.current = leader;
      if (leader) applySettingsProfileBinding({ leaderId: leader });
    }, 0);
    return () => clearTimeout(timer);
  }, [leaderId]);
}
