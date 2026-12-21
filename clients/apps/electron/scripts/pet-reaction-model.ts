import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, mkdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export const petReactionModelDirectory = resolve(
  import.meta.dirname,
  "../dist/pet-reactions"
);

// Keep the weights, tokenizer, labels, thresholds and attribution from one Apache-2.0 release.
const release =
  "https://huggingface.co/Horizon-Labs/multilingual-emotions-small/resolve/ac26dadbdafc26276e01093790104679bf33aec5";
const files = [
  "config.json",
  "LICENSE",
  "NOTICE",
  "onnx/model_quantized.onnx",
  "thresholds.json",
  "tokenizer.json",
  "tokenizer_config.json",
];
const poseRelease =
  "https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78";
const poseLicense =
  "https://raw.githubusercontent.com/microsoft/unilm/0e31c7c09737df491e7ff74ded19614b884c52b4/LICENSE";
const sha256ByFile: Record<string, string> = {
  "config.json": "eefc10c623f645fae334fb2e25d6b7d342cfaa1f6347d12bf432d2ad0edf4e58",
  LICENSE: "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
  model_quantized: "7fed4f82f2e1c4039452876e87ef948f5eedfdcf45f351470010e0ed65f1e9ee",
  NOTICE: "07707ad0fdcdc412bd4356b6896b8312b9d78586086fd7a027576089ab890b8b",
  "POSE-LICENSE": "904dc4d8749877f1dba1cda48200d2462dccbeb7c134d5e4ef6fa75e0198c8fe",
  pose_model: "4d24e2bc01a447951524466ef533e52944bf48509e6552810bcee1a2711cb02c",
  pose_tokenizer: "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
  pose_tokenizer_config:
    "a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b",
  thresholds: "a223fa19044ebe23d49bf0a123ba4e5ce0c3433ae1f55e694b3ec628a9289761",
  tokenizer: "4379fe7f4a7af10b1ac15ffc8ae90f446f92082393699e9dd54b8c3b5ec0abad",
  tokenizer_config: "ea349495764b24570b4560fe2e4a557e5c0a47e6bce782c2409b1d6445cf8633",
};
const downloads = [
  ...files.map((file) => ({
    name: file.split("/").at(-1)!,
    url: `${release}/${file}`,
  })),
  { name: "pose_model.onnx", url: `${poseRelease}/onnx/model_int8.onnx?download=true` },
  { name: "pose_tokenizer.json", url: `${poseRelease}/tokenizer.json` },
  { name: "pose_tokenizer_config.json", url: `${poseRelease}/tokenizer_config.json` },
  { name: "POSE-LICENSE", url: poseLicense },
].map((entry) => ({
  ...entry,
  sha256:
    sha256ByFile[entry.name] ?? sha256ByFile[entry.name.replace(/\.(onnx|json)$/, "")],
}));

async function fileSha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  );
}

export async function preparePetReactionModel(): Promise<void> {
  await mkdir(petReactionModelDirectory, { recursive: true });
  await Promise.all(
    downloads.map(async ({ name, url, sha256 }) => {
      if (!sha256)
        throw new Error(`Missing pinned SHA-256 for desktop pet model file ${name}.`);
      const target = join(petReactionModelDirectory, name);
      if ((await exists(target)) && (await fileSha256(target)) === sha256) return;
      const temporary = `${target}.part`;
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(300_000),
        });
        if (!response.ok || !response.body)
          throw new Error(
            `Could not fetch desktop pet model file ${name} (${response.status}).`
          );
        const hash = createHash("sha256");
        const hasher = new Transform({
          transform(chunk, _encoding, callback) {
            hash.update(chunk);
            callback(null, chunk);
          },
        });
        await pipeline(
          Readable.fromWeb(response.body),
          hasher,
          createWriteStream(temporary)
        );
        const digest = hash.digest("hex");
        if (digest !== sha256)
          throw new Error(
            `Checksum mismatch for desktop pet model file ${name}: expected ${sha256}, got ${digest}.`
          );
        await rename(temporary, target);
      } finally {
        await rm(temporary, { force: true });
      }
    })
  );
}
