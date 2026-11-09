import { expect, it, vi } from "vitest";
import { LocalDevelopmentProvider } from "../modules/local-development";
import { claudeProgress } from "../modules/local-development-claude";

it("shows Claude tool progress and reply text from split JSON lines", () => {
  const output = vi.fn();
  const receive = claudeProgress(output);
  receive('{"type":"assistant","message":{"content":[{"type":"tool_use",');
  receive(
    '"name":"Read","input":{"file_path":"private.txt"}},{"type":"text","text":"I found the issue."}]}}\n'
  );
  receive('{"type":"result","result":"I found the issue."}\n');
  expect(output.mock.calls.flat().join("")).toBe("[Read]\nI found the issue.\n");
});

it("publishes live output and restores an interrupted worktree for review", async () => {
  const finished = Promise.withResolvers<string>();
  const store = {
    load: vi.fn(async (): Promise<unknown> => store.save.mock.lastCall?.[0] ?? []),
    save: vi.fn(async (_value: unknown) => {}),
  };
  const publish = vi.fn();
  const deps = {
    git: async (_cwd: string, args: string[]) =>
      args.includes("--show-toplevel")
        ? "D:/repo"
        : args.includes("diff")
          ? "+change"
          : "a".repeat(40),
    hasGit: async () => true,
    availableAgents: async () => ["codex" as const],
    makeWorktreeDirectory: async () => "D:/worktree",
    runAgent: vi.fn(
      (
        _agent: "codex" | "claude",
        _cwd: string,
        _prompt: string,
        output: (chunk: string) => void
      ) => {
        output("Agent is editing the file");
        return finished.promise;
      }
    ),
  };
  const provider = new LocalDevelopmentProvider(async () => "D:/repo", deps, {
    store,
    publish,
    clock: { now: () => 0, setTimer: () => () => undefined },
  });
  await provider.pickRepository();
  const { runs } = await provider.launch({
    path: "D:/repo",
    agents: ["codex"],
    prompt: "Fix",
  });
  const id = runs[0]!.id;
  expect(publish).toHaveBeenCalled();
  expect((await provider.status()).runs[0]).toMatchObject({
    id,
    state: "running",
    output: "Agent is editing the file",
  });
  const restarted = new LocalDevelopmentProvider(async () => undefined, deps, {
    store,
  });
  expect((await restarted.status()).runs[0]).toMatchObject({
    id,
    state: "interrupted",
  });
  expect(await restarted.readChanges({ id })).toEqual({ diff: "+change" });
  expect(deps.runAgent).toHaveBeenCalledOnce();
  finished.resolve("Done");
});

it("identifies an unborn repository without creating a worktree", async () => {
  const makeWorktreeDirectory = vi.fn();
  const runAgent = vi.fn();
  const provider = new LocalDevelopmentProvider(async () => "D:/repo", {
    git: async (_cwd, args) => {
      if (args.includes("--show-toplevel")) return "D:/repo";
      if (args[0] === "for-each-ref") return "";
      throw Object.assign(new Error("Needed a single revision"), { code: 1 });
    },
    availableAgents: async () => ["claude"],
    hasGit: async () => true,
    makeWorktreeDirectory,
    runAgent,
  });
  await provider.pickRepository();
  await expect(
    provider.launch({
      path: "D:/repo",
      base: "main",
      agents: ["claude"],
      prompt: "Inspect",
    })
  ).rejects.toMatchObject({ code: "LOCAL_DEVELOPMENT_NO_COMMITS" });
  expect(makeWorktreeDirectory).not.toHaveBeenCalled();
  expect(runAgent).not.toHaveBeenCalled();
});

it("launches both agents in different Git worktrees and reads changes within the selected worktree", async () => {
  const git = vi.fn(async (cwd: string, args: string[]) => {
    if (args.includes("--show-toplevel")) return "D:/repo";
    if (args[0] === "rev-parse") return "a".repeat(40);
    if (args.includes("--name-only")) return "new file.txt\0";
    if (args.includes("diff")) return `diff from ${cwd}`;
    return "";
  });
  const agent = vi.fn(async () => "done");
  let number = 0;
  const provider = new LocalDevelopmentProvider(async () => "D:/repo", {
    git,
    availableAgents: async () => ["codex", "claude"],
    hasGit: async () => true,
    makeWorktreeDirectory: async () => `D:/worktree-${++number}`,
    runAgent: agent,
  });
  await provider.pickRepository();
  const { runs } = await provider.launch({
    path: "D:/repo",
    base: "main",
    agents: ["codex", "claude"],
    prompt: "Fix the test",
  });
  expect(agent.mock.calls.map((args) => args.slice(0, 3))).toEqual([
    ["codex", "D:/worktree-1", "Fix the test"],
    ["claude", "D:/worktree-2", "Fix the test"],
  ]);
  expect(runs).toHaveLength(2);
  expect((await provider.status()).runs.map(({ state }) => state)).toEqual([
    "done",
    "done",
  ]);
  const selected = runs[1]!;
  expect(await provider.readChanges({ id: selected.id, list: true })).toMatchObject({
    files: ["new file.txt"],
  });
  expect(await provider.readChanges({ id: selected.id })).toMatchObject({
    diff: "diff from D:/worktree-2",
  });
  await expect(provider.readChanges({ id: "unknown" })).rejects.toThrow();
});
