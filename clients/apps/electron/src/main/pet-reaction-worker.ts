import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parentPort, workerData, type MessagePort } from "node:worker_threads";
import { Tokenizer } from "@huggingface/tokenizers";
import { InferenceSession, Tensor } from "onnxruntime-node";
import { reactionForTurn, type PetModelRequest } from "./modules/desktop-pet/reaction";
import { loadPoseModel } from "./modules/desktop-pet/pose-model";

async function readJson<T>(name: string): Promise<T> {
  return JSON.parse(await readFile(join(workerData as string, name), "utf8")) as T;
}

async function load() {
  const [session, tokenizerData, tokenizerConfig, config, thresholds] =
    await Promise.all([
      InferenceSession.create(join(workerData as string, "model_quantized.onnx"), {
        executionProviders: ["cpu"],
        intraOpNumThreads: 2,
      }),
      readJson<object>("tokenizer.json"),
      readJson<object>("tokenizer_config.json"),
      readJson<{ id2label: Record<number, string> }>("config.json"),
      readJson<Record<string, number>>("thresholds.json"),
    ]);
  return {
    config,
    session,
    thresholds,
    tokenizer: new Tokenizer(tokenizerData, tokenizerConfig),
  };
}

let model: ReturnType<typeof load> | undefined;
let poseModel: ReturnType<typeof loadPoseModel> | undefined;

parentPort?.on(
  "message",
  async ({ port, ...request }: PetModelRequest & { port: MessagePort }) => {
    try {
      if (request.kind === "pose") {
        const predict = await (poseModel ??= loadPoseModel(workerData as string));
        port.postMessage({ reaction: await predict(request.text) });
        return;
      }
      const { question, reply } = request;
      const { config, session, thresholds, tokenizer } = await (model ??= load());
      const ids = [question, reply].map((text) => {
        const { ids: tokens } = tokenizer.encode(text, { add_special_tokens: true });
        return tokens.length > 256
          ? [...tokens.slice(0, 160), ...tokens.slice(-96)]
          : tokens;
      });
      const length = Math.max(...ids.map((row) => row.length));
      const vector = (rows: number[][]) =>
        new Tensor("int64", BigInt64Array.from(rows.flat(), BigInt), [
          rows.length,
          length,
        ]);
      const output = await session.run({
        attention_mask: vector(
          ids.map((row) =>
            Array.from({ length }, (_, index) => Number(index < row.length))
          )
        ),
        input_ids: vector(
          ids.map((row) => Array.from({ length }, (_, index) => row[index] ?? 0))
        ),
      });
      const logits = output.logits?.data;
      if (!(logits instanceof Float32Array))
        throw new Error("The reaction model did not return scores.");
      const labels = Object.values(config.id2label);
      const scores = (row: number) =>
        Object.fromEntries(
          labels.map((label, index) => [
            label,
            1 / (1 + Math.exp(-logits[row * labels.length + index]!)),
          ])
        );
      port.postMessage({ reaction: reactionForTurn(scores(0), scores(1), thresholds) });
    } catch (error) {
      port.postMessage({ error: String(error) });
    } finally {
      port.close();
    }
  }
);
