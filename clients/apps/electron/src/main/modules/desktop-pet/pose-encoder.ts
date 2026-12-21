import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Tokenizer } from "@huggingface/tokenizers";
import { InferenceSession, Tensor } from "onnxruntime-node";

export async function loadPoseEncoder(directory: string) {
  const json = async (name: string) =>
    JSON.parse(await readFile(join(directory, name), "utf8")) as object;
  const [session, tokenizerData, config] = await Promise.all([
    InferenceSession.create(join(directory, "pose_model.onnx"), {
      executionProviders: ["cpu"],
      intraOpNumThreads: 2,
    }),
    json("pose_tokenizer.json"),
    json("pose_tokenizer_config.json"),
  ]);
  const tokenizer = new Tokenizer(tokenizerData, config);

  async function embed(texts: readonly string[]) {
    const tokens = texts.map((text) =>
      tokenizer
        .encode(`query: ${text}`, {
          add_special_tokens: true,
        })
        .ids.slice(0, 128)
    );
    const length = Math.max(...tokens.map((row) => row.length));
    const shape = [tokens.length, length];
    const tensor = (token: (row: number[], index: number) => number) =>
      new Tensor(
        "int64",
        BigInt64Array.from(
          tokens.flatMap((row) =>
            Array.from({ length }, (_, index) => token(row, index))
          ),
          BigInt
        ),
        shape
      );
    const output = await session.run({
      attention_mask: tensor((row, index) => Number(index < row.length)),
      input_ids: tensor((row, index) => row[index] ?? 1),
      ...(session.inputNames.includes("token_type_ids")
        ? { token_type_ids: tensor(() => 0) }
        : {}),
    });
    const hidden = output.last_hidden_state;
    if (!hidden || !(hidden.data instanceof Float32Array) || hidden.dims.length !== 3)
      throw new Error("The pose model did not return embeddings.");
    const width = hidden.dims[2]!;
    const data = hidden.data;
    return tokens.map((row, index) => {
      const vector = new Float32Array(width);
      for (let word = 0; word < row.length; word++) {
        const offset = (index * length + word) * width;
        for (let i = 0; i < width; i++) vector[i] = vector[i]! + data[offset + i]!;
      }
      const norm = Math.hypot(...vector);
      return vector.map((value) => value / norm);
    });
  }

  return embed;
}
