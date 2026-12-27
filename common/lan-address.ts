/** Which of a machine's IPv4 addresses other devices most likely reach it at. */

export interface AddressedInterface {
  name: string;
  address: string;
}

/** Adapters unlikely to carry real LAN sessions (VM host-only / virtual / tunnel
 *  NICs). They stay selectable but sort LAST so the default targets a real LAN. */
const VIRTUAL_IFACE = /virtualbox|virtual|vmware|vmnet|hyper-?v|vethernet|host-only|docker|wsl|\btap\b|\btun\b|loopback|bluetooth/i;
const HOST_ONLY_SUBNETS = [/^192\.168\.56\./]; // VirtualBox default

function ifaceRank(iface: AddressedInterface): number {
  if (iface.address.startsWith("169.254.")) return 30;
  if (HOST_ONLY_SUBNETS.some((pattern) => pattern.test(iface.address))) return 20;
  if (VIRTUAL_IFACE.test(iface.name)) return 20;

  if (iface.address.startsWith("192.168.")) return 0;
  if (iface.address.startsWith("10.")) return 1;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(iface.address)) return 1;

  return 5;
}

/** Real LAN adapters first, virtual / host-only / link-local ones last; otherwise in the order given. */
export function sortByLanRank<T extends AddressedInterface>(interfaces: readonly T[]): T[] {
  return interfaces.slice().sort((a, b) => ifaceRank(a) - ifaceRank(b));
}
