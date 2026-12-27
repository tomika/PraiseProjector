import assert from "node:assert/strict";
import test from "node:test";
import { sortByLanRank } from "../lan-address";

const names = (list: [string, string][]) => sortByLanRank(list.map(([name, address]) => ({ name, address }))).map((iface) => iface.name);

test("a real LAN adapter comes before virtual, host-only and link-local ones", () => {
  assert.deepEqual(
    names([
      ["vEthernet (WSL)", "172.28.64.1"],
      ["Local", "169.254.3.4"],
      ["Ethernet 3", "192.168.56.1"],
      ["Office", "10.0.0.7"],
      ["Wi-Fi", "192.168.1.20"],
    ]),
    ["Wi-Fi", "Office", "vEthernet (WSL)", "Ethernet 3", "Local"]
  );
});

test("equally likely adapters keep the system's order, and the input is left alone", () => {
  const input = [
    { name: "b", address: "192.168.2.2" },
    { name: "a", address: "192.168.1.1" },
  ];
  assert.deepEqual(sortByLanRank(input), input);
  assert.notEqual(sortByLanRank(input), input);
});
