import { useSyncExternalStore } from "react";
import { getLocalNetworkAddresses } from "../services/hostDevicePpd";

/** A changed network (another Wi-Fi, a new lease) has no event of its own everywhere, so it is asked for. */
const REFRESH_MS = 15_000;
const NONE: string[] = [];

let addresses = NONE;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

const refresh = async () => {
  const next = await getLocalNetworkAddresses();
  if (next.length === addresses.length && next.every((address, index) => address === addresses[index])) return;
  addresses = next;
  listeners.forEach((listener) => listener());
};
const onRefresh = () => void refresh();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    timer = setInterval(onRefresh, REFRESH_MS);
    window.addEventListener("focus", onRefresh);
    window.addEventListener("online", onRefresh);
  }
  onRefresh();
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    clearInterval(timer);
    window.removeEventListener("focus", onRefresh);
    window.removeEventListener("online", onRefresh);
  };
}

/** The device's present LAN addresses, the most probable one first; empty without a host bridge. */
export function useLocalNetworkAddresses(): string[] {
  return useSyncExternalStore(subscribe, () => addresses);
}
