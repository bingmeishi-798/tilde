import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pinyin } from "pinyin-pro";
import type { MicrophoneCapture, MicrophoneSession } from "../audio-capture/microphone";

/** A second detection this soon after the first is the same wake phrase. */
const wakeCooldownMs = 1_500;
const mandarinInitial = /^(zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])(.+)$/u;

export function wakeWordKeywords(word: string, vocabulary: string): string {
  if (!/^\p{Script=Han}{2,12}$/u.test(word))
    throw new Error("Use 2–12 Chinese characters for the offline wake word.");
  const known = new Set(
    vocabulary
      .trim()
      .split(/\r?\n/u)
      .map((line) => line.split(" ")[0])
  );
  const tokens = pinyin(word, { type: "array" }).flatMap((syllable) => {
    const match = mandarinInitial.exec(syllable);
    return match ? [match[1]!, match[2]!] : [syllable];
  });
  if (tokens.some((token) => !known.has(token)))
    throw new Error(
      "The offline model does not recognize that wake word's pronunciation."
    );
  return `${tokens.join(" ")} @${word}\n`;
}

export function loadWakeWordKeywords(directory: string, word: string): string {
  return wakeWordKeywords(word, readFileSync(join(directory, "tokens.txt"), "utf8"));
}

interface KwsStream {
  acceptWaveform(sampleRate: number, samples: Float32Array): void;
  free(): void;
}

interface Kws {
  createStream(): KwsStream;
  isReady(stream: KwsStream): boolean;
  decode(stream: KwsStream): void;
  reset(stream: KwsStream): void;
  getResult(stream: KwsStream): { keyword?: string; timestamps?: number[] };
  free(): void;
}

interface SherpaModule {
  createKws(config: unknown): Kws;
}

export interface WakeWordListenerOptions {
  /** The folder holding the KWS model's ONNX files and tokens.txt. */
  modelDirectory: string;
  keywords: string;
  microphone: MicrophoneCapture;
  onWake(): void;
  onError(message: string): void;
  logger: { warn(message: string): void };
}

/** The model files, with the quantized weights when the release ships them. */
export function resolveWakeWordModels(
  directory: string
): { encoder: string; decoder: string; joiner: string; tokens: string } | undefined {
  let files: string[];
  try {
    files = readdirSync(directory);
  } catch {
    return undefined;
  }
  const pick = (prefix: string) => {
    const matching = files.filter(
      (file) => file.startsWith(prefix) && file.endsWith(".onnx")
    );
    return matching.find((file) => file.includes(".int8.")) ?? matching[0];
  };
  const encoder = pick("encoder");
  const decoder = pick("decoder");
  const joiner = pick("joiner");
  if (!encoder || !decoder || !joiner || !files.includes("tokens.txt"))
    return undefined;
  return {
    decoder: join(directory, decoder),
    encoder: join(directory, encoder),
    joiner: join(directory, joiner),
    tokens: join(directory, "tokens.txt"),
  };
}

/**
 * Listens for the pet's wake word with the offline sherpa-onnx keyword
 * spotter and the same microphone helper the rest of Main records with. The
 * spotter starts no network request and keeps no audio after a frame is
 * decoded; the capture stops while a conversation runs.
 */
export class WakeWordListener {
  #kws: Kws | undefined;
  #stream: KwsStream | undefined;
  #capture: MicrophoneSession | undefined;
  #captureWork = Promise.resolve();
  #captureRequested = false;
  #generation = 0;
  #lastWakeAt = 0;

  constructor(private readonly options: WakeWordListenerOptions) {}

  get running(): boolean {
    return this.#capture !== undefined;
  }

  start(): Promise<void> {
    if (this.#captureRequested) return this.#captureWork;
    this.#captureRequested = true;
    const generation = ++this.#generation;
    this.#captureWork = this.#captureWork.then(() => this.#start(generation));
    return this.#captureWork;
  }

  async #start(generation: number): Promise<void> {
    if (generation !== this.#generation) return;
    try {
      const models = resolveWakeWordModels(this.options.modelDirectory);
      if (!models) {
        this.options.onError(
          "The offline wake word model is not installed in this build."
        );
        this.#captureRequested = false;
        return;
      }
      const kws = this.#kws ?? this.#createKws(models);
      this.#kws = kws;
      this.#stream ??= kws.createStream();
      const stream = this.#stream;
      kws.reset(stream);
      this.#capture = await this.options.microphone.start({
        lowLatency: true,
        sampleRate: 16_000,
        onError: (error) => {
          if (generation !== this.#generation) return;
          this.options.onError(error.message.slice(0, 300));
          void this.stop();
        },
        onFrames: (frames) => {
          if (generation === this.#generation) this.#heard(stream, frames);
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.options.logger.warn(
        `The wake word spotter did not start: ${message}${
          error instanceof Error && error.stack
            ? `
${error.stack.slice(0, 1_200)}`
            : ""
        }`
      );
      this.options.onError(message.slice(0, 300));
      if (generation === this.#generation) this.#captureRequested = false;
    }
  }

  pause(): Promise<void> {
    this.#captureRequested = false;
    this.#generation += 1;
    this.#captureWork = this.#captureWork.then(() => this.#pause());
    return this.#captureWork;
  }

  async #pause(): Promise<void> {
    const capture = this.#capture;
    this.#capture = undefined;
    if (capture) await capture.stop().catch(() => undefined);
  }

  stop(): Promise<void> {
    this.#captureWork = this.pause().then(() => this.#free());
    return this.#captureWork;
  }

  #free(): void {
    try {
      this.#stream?.free();
    } catch {
      // The stream may already be gone.
    }
    this.#stream = undefined;
    try {
      this.#kws?.free();
    } catch {
      // The spotter may already be gone.
    }
    this.#kws = undefined;
  }

  #createKws(models: {
    decoder: string;
    encoder: string;
    joiner: string;
    tokens: string;
  }): Kws {
    // Main is bundled to CommonJS: __filename is the built entry the
    // package resolves from.
    const require = createRequire(__filename);
    const sherpa = require("sherpa-onnx") as SherpaModule;
    return sherpa.createKws({
      featConfig: { featureDim: 80, samplingRate: 16_000 },
      keywords: this.options.keywords,
      keywordsScore: 1,
      keywordsThreshold: 0.25,
      maxActivePaths: 4,
      modelConfig: {
        bpeVocab: "",
        debug: 0,
        modelType: "",
        modelingUnit: "cjkchar",
        numThreads: 1,
        provider: "cpu",
        tokens: models.tokens,
        transducer: {
          decoder: models.decoder,
          encoder: models.encoder,
          joiner: models.joiner,
        },
      },
      numTrailingBlanks: 1,
    });
  }

  #heard(stream: KwsStream, frames: Float32Array): void {
    const kws = this.#kws;
    if (!kws) return;
    try {
      stream.acceptWaveform(16_000, frames);
      while (kws.isReady(stream)) kws.decode(stream);
      const result = kws.getResult(stream);
      if (!result.keyword) return;
      const now = Date.now();
      if (now - this.#lastWakeAt < wakeCooldownMs) return;
      this.#lastWakeAt = now;
      kws.reset(stream);
      this.options.onWake();
    } catch (error) {
      this.options.logger.warn(
        `The wake word spotter failed: ${error instanceof Error ? error.message : String(error)}`
      );
      void this.stop();
    }
  }
}
