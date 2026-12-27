import { networkInterfaces } from "os";
import { sortByLanRank } from "../common/lan-address";

/**
 * The machine's IPv4 address that other devices most likely reach it at (not 0.0.0.0 or ::),
 * or "127.0.0.1" without a network. Asked again on every call: the address can change meanwhile.
 */
export function getMachineIpAddress(): string {
  const candidates = Object.entries(networkInterfaces()).flatMap(([name, nets]) =>
    (nets ?? []).filter((net) => net.family === "IPv4" && !net.internal).map((net) => ({ name, address: net.address }))
  );
  const [best] = sortByLanRank(candidates);
  if (best) return best.address;
  return "127.0.0.1";
}
