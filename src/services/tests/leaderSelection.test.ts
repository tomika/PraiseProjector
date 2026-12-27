import assert from "node:assert/strict";
import test from "node:test";
import { NO_LEADER_SELECTION, selectLeaderAutomatically } from "../leaderSelection";

const anna = { id: "anna" };
const bela = { id: "bela" };

test("the only leader is selected and stays so however often the database changes", () => {
  let result = selectLeaderAutomatically([anna], NO_LEADER_SELECTION);
  assert.equal(result.leader, anna);
  for (let i = 0; i < 3; i++) result = selectLeaderAutomatically([{ ...anna }], result.state);
  assert.equal(result.leader?.id, "anna");
});

test("another leader joining does not take the selection away, its own removal does", () => {
  const first = selectLeaderAutomatically([anna], NO_LEADER_SELECTION);
  const second = selectLeaderAutomatically([bela, anna], first.state);
  assert.equal(second.leader, anna);
  assert.equal(selectLeaderAutomatically([bela], second.state).leader, bela);
  assert.equal(selectLeaderAutomatically([], second.state).leader, null);
});

test("a cleared selection stays cleared, but a different only leader is selected", () => {
  const cleared = { automatic: null, cleared: "anna" };
  const result = selectLeaderAutomatically([anna], cleared);
  assert.equal(result.leader, null);
  assert.equal(selectLeaderAutomatically([anna], result.state).leader, null);
  assert.equal(selectLeaderAutomatically([bela], result.state).leader, bela);
});

test("with several leaders none is selected", () => {
  assert.equal(selectLeaderAutomatically([anna, bela], NO_LEADER_SELECTION).leader, null);
});
