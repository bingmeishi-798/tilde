import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { NativeOperationError } from "./ipc/operation-error";
import {
  localDevelopmentRunSchema,
  type LocalDevelopmentHistory,
  type LocalDevelopmentLaunchInput,
  type LocalDevelopmentLaunchOutput,
  type LocalDevelopmentStatus,
} from "@tilde/native-bridge";
import { z } from "zod";
import { realMainClock, type MainClock } from "../clock";
import { claudeProgress } from "./local-development-claude";

type Agent = LocalDevelopmentLaunchInput["agents"][number];
type Run = LocalDevelopmentLaunchOutput["runs"][number];
const exec = promisify(execFile);
const maxDiffBytes = 256 * 1024;
const historyLimit = 40;
const recordSchema = z.object({
  run: localDevelopmentRunSchema,
  base: z
    .string()
    .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u)
    .optional(),
});
type Record = z.infer<typeof recordSchema>;

interface RunStore {
  load(): Promise<unknown>;
  save(value: Record[]): Promise<void>;
}

export function localDevelopmentStore(file: string): RunStore {
  return {
    async load() {
      try {
        if ((await stat(file)).size > 4 * 1024 * 1024)
          throw new Error("Local development history exceeds its limit.");
        return JSON.parse(await readFile(file, "utf8")) as unknown;
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT")
          return [];
        throw error;
      }
    },
    async save(value) {
      await mkdir(dirname(file), { recursive: true });
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(value), { flag: "wx" });
        await rename(temporary, file);
      } finally {
        await rm(temporary, { force: true });
      }
    },
  };
}

async function executable(candidates: readonly string[]): Promise<string | undefined> {
  const directories = (process.env.PATH ?? "")
    .split(delimiter)
    .map((entry) => entry.replace(/^"|"$/gu, ""))
    .filter((entry) => isAbsolute(entry));
  for (const directory of directories) {
    for (const name of candidates) {
      const path = join(directory, name);
      if ((await stat(path).catch(() => undefined))?.isFile()) return path;
    }
  }
  return undefined;
}

function agentExecutable(agent: Agent) {
  const platform = process.arch === "arm64" ? "aarch64" : "x86_64";
  const architecture = process.arch === "arm64" ? "arm64" : "x64";
  return executable(
    agent === "codex"
      ? [
          "codex.exe",
          `node_modules/@openai/codex/node_modules/@openai/codex-win32-${architecture}/vendor/${platform}-pc-windows-msvc/bin/codex.exe`,
        ]
      : ["claude.exe", "node_modules/@anthropic-ai/claude-code/bin/claude.exe"]
  );
}

// Git reads only Main's chosen directory. Never forward a parent Git command's
// index, object directories, or worktree overrides into the user's repository.
const nativeEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !/^(GIT_|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$|CODEX_THREAD_ID$)/iu.test(key)
    )
  );

type Git = (cwd: string, args: string[], index?: string) => Promise<string>;
const git: Git = async (cwd, args, index) => {
  const file = await executable(["git.exe"]);
  if (!file) throw new Error("Git is unavailable.");
  const { stdout } = await exec(file, ["-c", "core.hooksPath=NUL", ...args], {
    cwd,
    env: { ...nativeEnv(), ...(index ? { GIT_INDEX_FILE: index } : {}) },
    maxBuffer: maxDiffBytes,
    timeout: 45_000,
    windowsHide: true,
  });
  return stdout;
};

interface Dependencies {
  git: Git;
  availableAgents: () => Promise<Agent[]>;
  hasGit: () => Promise<boolean>;
  makeWorktreeDirectory: (repository: string) => Promise<string>;
  runAgent: (
    agent: Agent,
    cwd: string,
    prompt: string,
    output: (chunk: string) => void
  ) => Promise<string>;
}

const defaults: Dependencies = {
  git,
  async availableAgents() {
    if (process.platform !== "win32") return [];
    const agents = ["codex", "claude"] as const;
    const installed = await Promise.all(agents.map(agentExecutable));
    return agents.filter((_, index) => installed[index] !== undefined);
  },
  hasGit: async () => process.platform === "win32" && !!(await executable(["git.exe"])),
  makeWorktreeDirectory: (repository) =>
    mkdtemp(join(dirname(repository), ".tilde-worktree-")),
  async runAgent(agent, cwd, prompt, output) {
    const file = await agentExecutable(agent);
    if (!file) throw new Error("Agent is unavailable.");
    const args =
      agent === "codex"
        ? [
            "--ask-for-approval",
            "never",
            "exec",
            "--sandbox",
            "workspace-write",
            "--",
            prompt,
          ]
        : [
            "--print",
            "--verbose",
            "--output-format",
            "stream-json",
            "--permission-mode",
            "acceptEdits",
            "--",
            prompt,
          ];
    return new Promise((resolve, reject) => {
      const child = spawn(file, args, {
        cwd,
        env: nativeEnv(),
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      const cancelDeadline = realMainClock.setTimer(30 * 60_000, () => child.kill());
      let tail = "";
      const receive = (chunk: string) => {
        tail = (tail + chunk).slice(-8000);
        output(chunk);
      };
      child.stdout
        .setEncoding("utf8")
        .on("data", agent === "claude" ? claudeProgress(receive) : receive);
      child.stderr.setEncoding("utf8").on("data", receive);
      child.once("error", (error) => {
        cancelDeadline();
        reject(error);
      });
      child.once("close", (code) => {
        cancelDeadline();
        if (code === 0) resolve(tail);
        else reject(new Error("Agent process exited."));
      });
    });
  },
};

export class LocalDevelopmentProvider {
  #picked: string | undefined;
  #preparing = false;
  #records: Record[] = [];
  #loaded: Promise<void> | undefined;
  #writes = Promise.resolve();
  #outputTimer: (() => void) | undefined;

  constructor(
    private readonly pickFolder: () => Promise<string | undefined>,
    private readonly deps: Dependencies = defaults,
    private readonly options: {
      store?: RunStore;
      publish?: (history: LocalDevelopmentHistory) => void;
      onError?: () => void;
      clock?: MainClock;
    } = {}
  ) {}

  #load(): Promise<void> {
    this.#loaded ??= (async () => {
      const saved = await this.options.store?.load();
      if (saved === undefined) return;
      this.#records = z
        .array(recordSchema)
        .max(historyLimit)
        .parse(saved)
        .map(({ run, base }) => ({
          base,
          run: run.state === "running" ? { ...run, state: "interrupted" } : run,
        }));
    })();
    return this.#loaded;
  }

  #snapshot(): LocalDevelopmentHistory {
    return { runs: this.#records.map(({ run }) => run) };
  }

  async history(_input?: void): Promise<LocalDevelopmentHistory> {
    await this.#load();
    return this.#snapshot();
  }

  #save(): Promise<void> {
    this.#outputTimer?.();
    this.#outputTimer = undefined;
    const records = [...this.#records];
    this.options.publish?.(this.#snapshot());
    const store = this.options.store;
    if (!store) return Promise.resolve();
    this.#writes = this.#writes.catch(() => undefined).then(() => store.save(records));
    return this.#writes;
  }

  async status(_input?: void): Promise<LocalDevelopmentStatus> {
    const [gitReady, agents, history] = await Promise.all([
      this.deps.hasGit(),
      this.deps.availableAgents(),
      this.history(),
    ]);
    return { gitReady, agents, ...history };
  }

  async pickRepository(_input?: void): Promise<{ path: string | null }> {
    const selected = await this.pickFolder();
    if (!selected) return { path: null };
    const path = (
      await this.deps.git(selected, ["rev-parse", "--show-toplevel"])
    ).trim();
    if (!path) throw new Error("Choose a Git repository.");
    this.#picked = path;
    return { path };
  }

  async launch(
    input: LocalDevelopmentLaunchInput
  ): Promise<LocalDevelopmentLaunchOutput> {
    await this.#load();
    if (
      input.path !== this.#picked ||
      this.#preparing ||
      this.#records.some(({ run }) => run.state === "running")
    )
      throw new Error("Choose a repository and wait for the current run.");
    this.#preparing = true;
    try {
      const installed = await this.deps.availableAgents();
      if (input.agents.some((agent) => !installed.includes(agent)))
        throw new Error("The selected agent is unavailable.");
      const base = await this.#resolveBase(input.path, input.base);
      const ids = new Set<string>();
      for (const agent of input.agents) {
        const id = randomUUID();
        ids.add(id);
        const branch = `tilde/${agent}-${id.slice(0, 8)}`;
        let path: string | undefined;
        try {
          path = await this.deps.makeWorktreeDirectory(input.path);
          await this.deps.git(input.path, [
            "worktree",
            "add",
            "-b",
            branch,
            "--",
            path,
            base,
          ]);
        } catch {
          // Remove only an empty directory we just created. Preserve a checkout
          // if Git materialized any files before failing.
          if (path) await rmdir(path).catch(() => undefined);
          this.#records.unshift({
            run: {
              id,
              agent,
              state: "setup_failed",
              repository: input.path,
              prompt: input.prompt,
            },
          });
          this.#records.length = Math.min(this.#records.length, historyLimit);
          continue;
        }
        const run = {
          id,
          agent,
          branch,
          path,
          repository: input.path,
          prompt: input.prompt,
        };
        this.#records.unshift({ base, run: { ...run, state: "running" } });
        this.#records.length = Math.min(this.#records.length, historyLimit);
        try {
          await this.#save();
        } catch (error) {
          this.#finish(id, { ...run, state: "failed" });
          throw error;
        }
        void this.deps
          .runAgent(agent, path, input.prompt, (chunk) => this.#append(id, chunk))
          .then(
            (output) =>
              this.#finish(id, { ...run, state: "done", output: output.slice(-8000) }),
            () => this.#finish(id, { ...run, state: "failed" })
          );
      }
      await this.#save();
      return {
        runs: this.#snapshot()
          .runs.filter((run) => ids.has(run.id))
          .toReversed(),
      };
    } finally {
      this.#preparing = false;
    }
  }

  async #resolveBase(path: string, ref = "HEAD"): Promise<string> {
    const resolve = (revision: string) =>
      this.deps
        .git(path, [
          "rev-parse",
          "--verify",
          "--quiet",
          "--end-of-options",
          `${revision}^{commit}`,
        ])
        .then((commit) => commit.trim())
        .catch((error: unknown) => {
          if (error instanceof Error && "code" in error && error.code === 1) return "";
          throw error;
        });
    const commit = await resolve(ref);
    if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(commit)) return commit;
    const refs = await this.deps.git(path, [
      "for-each-ref",
      "--count=1",
      "--format=%(objectname)",
      "refs/heads",
      "refs/remotes",
      "refs/tags",
    ]);
    if (!refs.trim() && (ref === "HEAD" || !(await resolve("HEAD"))))
      throw new NativeOperationError(
        "The repository has no commits.",
        "LOCAL_DEVELOPMENT_NO_COMMITS"
      );
    throw new NativeOperationError(
      "The starting branch has no commit.",
      "LOCAL_DEVELOPMENT_BASE_MISSING"
    );
  }

  #finish(id: string, result: Run) {
    this.#records = this.#records.map((record) =>
      record.run.id === id ? { ...record, run: { ...record.run, ...result } } : record
    );
    void this.#save().catch(() => this.options.onError?.());
  }

  #append(id: string, chunk: string) {
    this.#records = this.#records.map((record) =>
      record.run.id === id
        ? {
            ...record,
            run: {
              ...record.run,
              output: ((record.run.output ?? "") + chunk).slice(-8000),
            },
          }
        : record
    );
    this.#outputTimer ??= (this.options.clock ?? realMainClock).setTimer(250, () => {
      void this.#save().catch(() => this.options.onError?.());
    });
  }

  async readChanges({
    id,
    file,
    list,
  }: {
    id: string;
    file?: string | undefined;
    list?: true | undefined;
  }): Promise<{ diff: string; files?: string[]; truncated?: boolean }> {
    await this.#load();
    const record = this.#records.find(({ run }) => run.id === id);
    const path = record?.run.path;
    const base = record?.base;
    if (!path || !base) throw new Error("The worktree is unavailable.");
    // Include untracked files through a temporary index. The agent's index
    // and its staged changes stay intact.
    const temporary = await mkdtemp(join(tmpdir(), "tilde-diff-"));
    const index = join(temporary, "index");
    try {
      await this.deps.git(path, ["read-tree", "HEAD"], index);
      await this.deps.git(path, ["add", "-N", "--", "."], index);
      if (list) {
        const names = await this.deps.git(
          path,
          ["diff", "--name-only", "--no-renames", "-z", base, "--"],
          index
        );
        const files = names.split("\0").filter(Boolean);
        return { diff: "", files: files.slice(0, 500), truncated: files.length > 500 };
      }
      const diff = await this.deps.git(
        path,
        [
          "--literal-pathspecs",
          "diff",
          "--no-ext-diff",
          "--no-textconv",
          "--no-color",
          "--no-renames",
          base,
          "--",
          ...(file ? [file] : []),
        ],
        index
      );
      return { diff };
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
}
