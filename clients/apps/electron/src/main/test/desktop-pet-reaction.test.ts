import type { MessagePort } from "node:worker_threads";
import { expect, it, vi } from "vitest";
import {
  PetReactionService,
  reactionForTurn,
  type PetModelRequest,
} from "../modules/desktop-pet/reaction";

const modelCalls = vi.hoisted(() => [] as (PetModelRequest & { port: MessagePort })[]);

vi.mock("node:worker_threads", async (importOriginal) => {
  const { EventEmitter } = await import("node:events");
  const threads = await importOriginal<typeof import("node:worker_threads")>();
  return {
    ...threads,
    Worker: class extends EventEmitter {
      postMessage(call: PetModelRequest & { port: MessagePort }) {
        modelCalls.push(call);
      }
      async terminate() {
        return 0;
      }
    },
  };
});

it("reacts to support in context and lets neutral replies use the resting pose", () => {
  const thresholds = { caring: 0.28, joy: 0.26, pride: 0.28 };
  const reassurance = { caring: 0.65, neutral: 0.1 };
  expect(reactionForTurn({ sadness: 0.5 }, reassurance, thresholds)).toBe("proud");
  expect(reactionForTurn({ neutral: 0.8 }, reassurance, thresholds)).toBeNull();
  expect(reactionForTurn({ joy: 0.45 }, { joy: 0.8, neutral: 0.05 }, thresholds)).toBe(
    "happy"
  );
  expect(reactionForTurn({ joy: 0.7 }, { neutral: 0.9 }, thresholds)).toBeNull();
});

it("accepts the newest pose request while an earlier window's request is in flight", async () => {
  vi.useFakeTimers();
  const warn = vi.fn();
  const service = new PetReactionService("unused", warn);
  try {
    const first = service.pose("托腮");
    const skipped = service.pose("装睡");
    const newest = service.pose("笑一个");
    await expect(skipped).resolves.toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    expect(modelCalls).toHaveLength(1);
    modelCalls[0]!.port.postMessage({ reaction: ["thinking"] }, []);
    modelCalls[0]!.port.close();
    await expect(first).resolves.toEqual(["thinking"]);
    expect(modelCalls[1]).toMatchObject({ kind: "pose", text: "笑一个" });
    modelCalls[1]!.port.postMessage({ reaction: ["happy"] }, []);
    modelCalls[1]!.port.close();
    await expect(newest).resolves.toEqual(["happy"]);
  } finally {
    for (const call of modelCalls) call.port.close();
    service.close();
    vi.useRealTimers();
  }
});
