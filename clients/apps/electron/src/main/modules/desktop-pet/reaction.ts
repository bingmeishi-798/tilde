import { join } from "node:path";
import { MessageChannel, Worker } from "node:worker_threads";
import type { DesktopPetPose, DesktopPetReaction } from "@tilde/native-bridge";

type Scores = Record<string, number>;
type Turn = { question: string; reply: string };
export type PetModelRequest =
  | ({ kind: "reaction" } & Turn)
  | { kind: "pose"; text: string };

/** Scores describe each speaker's meaning. The reply leads, with the question
 * disambiguating encouragement, shared frustration and mild positive signals. */
export function reactionForTurn(
  question: Scores,
  reply: Scores,
  threshold: Scores
): DesktopPetReaction | null {
  const score = (label: string) => reply[label] ?? 0;
  const confidence = (label: string) =>
    (score(label) - (threshold[label] ?? 1)) / (1 - (threshold[label] ?? 0));
  const context = (...labels: string[]) =>
    Math.max(...labels.map((label) => question[label] ?? 0));
  const concern = context(
    "sadness",
    "disappointment",
    "fear",
    "nervousness",
    "confusion"
  );
  const neutral = score("neutral");
  const candidates = {
    happy:
      Math.max(
        confidence("joy"),
        confidence("excitement") * 0.8,
        confidence("amusement") * 0.75
      ) +
      context("joy", "excitement") * 0.15,
    proud: Math.max(
      confidence("pride"),
      confidence("admiration"),
      confidence("optimism"),
      concern >= 0.24 ? confidence("caring") : 0
    ),
    surprised: confidence("surprise"),
    angry: context("anger", "annoyance") >= 0.25 ? confidence("anger") : 0,
  } satisfies Record<DesktopPetReaction, number>;
  const ranked = (Object.keys(candidates) as DesktopPetReaction[]).toSorted(
    (left, right) => candidates[right] - candidates[left]
  );
  const best = ranked[0]!;
  return candidates[best] > 0.25 + neutral * 0.28 ? best : null;
}

/** One lazy worker with at most one request per model for the single pet window. */
export class PetReactionService {
  #worker: Worker | undefined;
  readonly #running = new Set<PetModelRequest["kind"]>();
  #recognizingPoses = false;
  #pendingPose: { text: string; resolve(poses: DesktopPetPose[]): void } | undefined;

  constructor(
    private readonly directory: string,
    private readonly warn: (message: string) => void
  ) {}

  classify(turn: Turn): Promise<DesktopPetReaction | null> {
    return this.#infer<DesktopPetReaction>({ kind: "reaction", ...turn });
  }

  pose(text: string): Promise<DesktopPetPose[]> {
    return new Promise((resolve) => {
      // The chat windows share one model, with room for the newest pending turn.
      this.#pendingPose?.resolve([]);
      this.#pendingPose = { text, resolve };
      if (!this.#recognizingPoses) void this.#recognizePoses();
    });
  }

  async #recognizePoses(): Promise<void> {
    this.#recognizingPoses = true;
    try {
      while (this.#pendingPose) {
        const { text, resolve } = this.#pendingPose;
        this.#pendingPose = undefined;
        const poses = await this.#infer<DesktopPetPose[]>({ kind: "pose", text });
        resolve(poses ?? []);
      }
    } finally {
      this.#recognizingPoses = false;
    }
  }

  async #infer<T>(request: PetModelRequest): Promise<T | null> {
    if (this.#running.has(request.kind)) return null;
    this.#running.add(request.kind);
    try {
      const worker = (this.#worker ??= new Worker(
        join(__dirname, "pet-reaction-worker.js"),
        {
          workerData: this.directory,
        }
      ));
      const { port1, port2 } = new MessageChannel();
      return await new Promise<T | null>((resolve, reject) => {
        const finish = () => {
          clearTimeout(timeout);
          port1.close();
          worker.off("error", failed);
          worker.off("exit", exited);
        };
        const failed = (error: Error) => {
          finish();
          reject(error);
        };
        const exited = () => failed(new Error("The reaction worker stopped."));
        const timeout = setTimeout(
          () => failed(new Error("The reaction model timed out.")),
          15_000
        );
        worker.once("error", failed);
        worker.once("exit", exited);
        port1.once("message", (result: { error: string } | { reaction: T | null }) => {
          finish();
          if ("error" in result) reject(new Error(result.error));
          else resolve(result.reaction);
        });
        try {
          worker.postMessage({ ...request, port: port2 }, [port2]);
        } catch (error) {
          port2.close();
          finish();
          reject(error);
        }
      });
    } catch (error) {
      this.#stopWorker();
      this.warn(`The desktop pet reaction model could not run: ${String(error)}`);
      return null;
    } finally {
      this.#running.delete(request.kind);
    }
  }

  close(): void {
    this.#pendingPose?.resolve([]);
    this.#pendingPose = undefined;
    this.#stopWorker();
  }

  #stopWorker(): void {
    void this.#worker?.terminate().catch(() => undefined);
    this.#worker = undefined;
  }
}
