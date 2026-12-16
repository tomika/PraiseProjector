import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { LeaderChoice } from "../../contexts/LeaderContext";

type Binding = { user?: string | null; leaderId?: string | null };
type Hook = (account: string | null | undefined, authSettled: boolean, leaderChoice: LeaderChoice | null) => void;

const code = ts.transpileModule(readFileSync(new URL("../useSettingsProfileBindings.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

// Runs the production hook with a deterministic hook scheduler (refs, callbacks and
// effects with dependency arrays); `applied` records the bindings it activates.
function fixture(context: TestContext) {
  const applied: Binding[] = [];
  const slots: unknown[] = [];
  const cleanups: ((() => void) | undefined)[] = [];
  let cursor = 0;
  const pending: (() => void)[] = [];
  const react = {
    useRef: <T>(initial: T) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useCallback: <T>(callback: T, deps: unknown[]) => {
      const index = cursor++;
      const old = slots[index] as { callback: T; deps: unknown[] } | undefined;
      if (!old || deps.some((dep, i) => !Object.is(dep, old.deps[i]))) slots[index] = { callback, deps };
      return (slots[index] as { callback: T }).callback;
    },
    useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
      const index = cursor++;
      const old = slots[index] as unknown[] | undefined;
      if (old && deps.every((dep, i) => Object.is(dep, old[i]))) return;
      slots[index] = deps;
      pending.push(() => {
        cleanups[index]?.();
        cleanups[index] = effect() || undefined;
      });
    },
  };
  const exports = {} as { useSettingsProfileBindings: Hook };
  runInNewContext(code, {
    exports,
    setTimeout,
    clearTimeout,
    require: (id: string) => {
      if (id === "react") return react;
      assert.equal(id, "../services/settingsProfiles");
      // Copied: objects made inside the sandbox have another realm's prototype.
      return { applySettingsProfileBinding: (binding: Binding) => applied.push({ ...binding }) };
    },
  });
  context.after(() => cleanups.forEach((cleanup) => cleanup?.()));
  const render = (account: string | null, authSettled: boolean, leaderChoice: LeaderChoice | null = null) => {
    cursor = 0;
    exports.useSettingsProfileBindings(account, authSettled, leaderChoice);
    pending.splice(0).forEach((run) => run());
  };
  return { render, applied };
}

test("a start keeps the active profile, online or offline, also when the session is restored later", async (context) => {
  const { render, applied } = fixture(context);
  render(null, false);
  render("alice", false); // the stored account opens before the session is verified
  render("alice", true);
  await settle();
  // A restore (network back, offline start) reloads credentials without changing the account.
  render("alice", false);
  render("alice", true);
  await settle();
  assert.deepEqual(applied, []);
});

test("a sign-in, also over another account, activates the profile bound to that user", async (context) => {
  const { render, applied } = fixture(context);
  render(null, true);
  render(null, false);
  render("bob", false);
  assert.deepEqual(applied, [], "nothing while the sign-in is still loading");
  render("bob", true);
  await settle();
  assert.deepEqual(applied, [{ user: "bob" }]);
  render("bob", false);
  render("alice", true);
  await settle();
  assert.deepEqual(applied, [{ user: "bob" }, { user: "alice" }]);
});

test("re-authenticating the same user and signing out switch nothing; signing in again does", async (context) => {
  const { render, applied } = fixture(context);
  render("alice", true);
  render("alice", false);
  render("alice", true);
  await settle();
  render(null, true);
  await settle();
  assert.deepEqual(applied, []);
  render("alice", true);
  await settle();
  assert.deepEqual(applied, [{ user: "alice" }]);
});

test("only a leader the user chooses activates its profile, once per choice", async (context) => {
  const { render, applied } = fixture(context);
  const earlier = { leaderId: "l0" };
  render("alice", true, earlier);
  await settle();
  assert.deepEqual(applied, [], "a choice made before mounting is not repeated");
  const choice = { leaderId: "l1" };
  render("alice", true, choice);
  render("alice", true, choice);
  await settle();
  assert.deepEqual(applied, [{ leaderId: "l1" }]);
  render("alice", true, { leaderId: "l2" });
  await settle();
  assert.deepEqual(applied, [{ leaderId: "l1" }, { leaderId: "l2" }]);
});

test("a sign-in that also selects the account's leader applies one binding, the user's first", async (context) => {
  const { render, applied } = fixture(context);
  render(null, true);
  render(null, false);
  render("alice", true, { leaderId: "l1" });
  await settle();
  assert.deepEqual(applied, [{ user: "alice", leaderId: "l1" }]);
});
