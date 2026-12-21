import type {
  PetVoiceCredentialsInput,
  PetVoicePhase,
  PetVoiceProviderId,
  PetVoiceStatus,
} from "@tilde/native-bridge";
import { defaultDesktopPetWakeWord } from "@tilde/native-bridge";
import type { MicrophoneCapture } from "../audio-capture/microphone";
import { clockTimeoutSignal, realMainClock, type MainClock } from "../../clock";
import { PetVoiceCredentials, configuredProviderIds } from "./credentials";
import {
  defaultPetVoiceProvider,
  type AsrSessionLike,
  type PetVoiceConfig,
  type PetVoiceStore,
} from "./provider";
import { petVoiceProviders } from "./providers";
import {
  WakeWordListener,
  loadWakeWordKeywords,
  resolveWakeWordModels,
} from "./wake-word";
/** Speech after this much silence ends the turn and commits the words. */
const silenceSamples = 16_000 * 0.8;
const recognizedSilenceSamples = 16_000 * 0.56;
/** No speech for this long, or audio for this long, ends the turn too. */
const noSpeechSamples = 16_000 * 15;
const maxTurnSamples = 16_000 * 25;
const speechLevel = 0.012;
const recognizedSpeechLevel = 0.004;

export interface PetVoiceEvents {
  asr(event: {
    kind: "partial" | "final" | "error";
    message: string;
    text: string;
  }): void;
  tts(event: {
    audio: string;
    kind: "audio" | "done" | "error";
    message: string;
    requestId: string;
  }): void;
  wake(keyword: string): void;
}

interface PetVoiceCredentialsStore {
  clear(provider: PetVoiceProviderId): Promise<PetVoiceStore>;
  load(): Promise<PetVoiceStore>;
  save(config: PetVoiceConfig): Promise<PetVoiceStore>;
  select(provider: PetVoiceProviderId): Promise<PetVoiceStore>;
}

export interface PetVoiceServiceOptions {
  clock?: MainClock | undefined;
  credentials?: PetVoiceCredentialsStore | undefined;
  credentialsPath: string;
  events: PetVoiceEvents;
  logger: { warn(message: string): void };
  microphone?: MicrophoneCapture | undefined;
  modelDirectory: string;
  wakeWord?: string | undefined;
  saveWakeWord?(word: string): Promise<unknown>;
  /** Test seam: the provider's recognition turn. */
  createAsr?:
    | ((
        config: PetVoiceConfig,
        onEvent: (event: import("./provider").AsrEvent) => void
      ) => AsrSessionLike)
    | undefined;
  /** Test seam: one reply segment's synthesis. */
  synthesize?:
    | ((config: PetVoiceConfig, text: string, signal: AbortSignal) => Promise<string>)
    | undefined;
}

interface SpeechRequest {
  requestId: string;
  text: string;
}

/**
 * The pet's speech: the offline wake word, the selected provider's recognition
 * turn the pet window streams its microphone into, and the reply segments it
 * asks to hear. Main holds every provider's key and the provider socket; the
 * renderer holds the microphone, the chat and the speaker.
 */
export class PetVoiceService {
  readonly #credentials: PetVoiceCredentialsStore;
  #store: PetVoiceStore = {
    providers: {},
    selected: defaultPetVoiceProvider,
  };
  #wake: WakeWordListener | undefined;
  #wakeEnabled = false;
  #wakeWord: string;
  #asr: AsrSessionLike | undefined;
  #asrGeneration = 0;
  #engaged = false;
  #phase: PetVoicePhase = "off";
  #error: string | null = null;
  #speechQueue: SpeechRequest[] = [];
  #speechPump: symbol | undefined;
  #speechAbort: AbortController | undefined;
  #ending = false;
  readonly #clock: MainClock;
  #spoke = false;
  #recognizedSpeech = false;
  #quiet = 0;
  #heard = 0;

  constructor(private readonly options: PetVoiceServiceOptions) {
    this.#clock = options.clock ?? realMainClock;
    this.#wakeWord = options.wakeWord ?? defaultDesktopPetWakeWord;
    this.#credentials =
      options.credentials ?? new PetVoiceCredentials(options.credentialsPath);
  }

  async initialize(): Promise<void> {
    this.#store = await this.#credentials.load();
    this.#phase = this.#config() ? "dormant" : "off";
  }

  status(): PetVoiceStatus {
    return {
      available: this.options.microphone?.available() === true && this.#modelPresent(),
      configured: this.#config() !== null,
      configuredProviders: configuredProviderIds(this.#store),
      error: this.#error,
      phase: this.#phase,
      provider: this.#store.selected,
      wakeEnabled: this.#wakeEnabled,
      wakeWord: this.#wakeWord,
    };
  }

  async setWakeEnabled(input: { enabled: boolean }): Promise<PetVoiceStatus> {
    const enabled = input.enabled;
    this.#wakeEnabled = enabled;
    if (!enabled) {
      const wake = this.#wake;
      this.#wake = undefined;
      await wake?.stop();
      if (this.#phase === "dormant" || this.#phase === "off")
        this.#phase = this.#config() ? "dormant" : "off";
      return this.status();
    }
    if (!this.options.microphone?.available()) {
      this.#error = "The microphone helper is unavailable.";
      return this.status();
    }
    if (!this.#modelPresent()) {
      this.#error = "The offline wake word model is not installed in this build.";
      return this.status();
    }
    if (this.#engaged) return this.status();
    let keywords: string;
    try {
      keywords = loadWakeWordKeywords(this.options.modelDirectory, this.#wakeWord);
    } catch (error) {
      this.#error = errorText(error).slice(0, 300);
      return this.status();
    }
    const word = this.#wakeWord;
    this.#wake ??= new WakeWordListener({
      keywords,
      logger: this.options.logger,
      microphone: this.options.microphone,
      modelDirectory: this.options.modelDirectory,
      onError: (message) => {
        this.#error = message.slice(0, 300);
      },
      onWake: () => {
        this.#error = null;
        this.options.events.wake(word);
      },
    });
    const wake = this.#wake;
    await wake.start();
    if (this.#wake !== wake || this.#engaged) return this.status();
    if (wake.running) this.#error = null;
    if (this.#phase !== "listening") this.#phase = "dormant";
    return this.status();
  }

  async setWakeWord({ word }: { word: string }): Promise<PetVoiceStatus> {
    if (word === this.#wakeWord) return this.status();
    loadWakeWordKeywords(this.options.modelDirectory, word);
    await this.options.saveWakeWord?.(word);
    this.#wakeWord = word;
    const wake = this.#wake;
    this.#wake = undefined;
    await wake?.stop();
    return this.setWakeEnabled({ enabled: this.#wakeEnabled });
  }

  async setProvider(input: { provider: PetVoiceProviderId }): Promise<PetVoiceStatus> {
    this.#store = await this.#credentials.select(input.provider);
    this.#error = null;
    if (this.#phase === "off" || this.#phase === "dormant")
      this.#phase = this.#config() ? "dormant" : "off";
    return this.status();
  }

  async setCredentials(input: PetVoiceCredentialsInput): Promise<PetVoiceStatus> {
    this.#store = await this.#credentials.save(input as PetVoiceConfig);
    this.#error = null;
    if (this.#phase === "off") this.#phase = "dormant";
    return this.status();
  }

  async clearCredentials(): Promise<PetVoiceStatus> {
    this.#store = await this.#credentials.clear(this.#store.selected);
    this.#error = null;
    if (!this.#config()) this.#phase = "off";
    return this.status();
  }

  async testSynthesis(input: {
    text: string;
  }): Promise<{ audio: string; error: string }> {
    const config = this.#config();
    if (!config)
      return {
        audio: "",
        error: "Set the selected speech provider's API key in Settings first.",
      };
    try {
      const audio = await this.#synthesize(
        config,
        input.text,
        clockTimeoutSignal(this.#clock, 20_000)
      );
      return { audio, error: "" };
    } catch (error) {
      return { audio: "", error: errorText(error) };
    }
  }

  async testRecognition(input: {
    pcm: Uint8Array;
  }): Promise<{ error: string; text: string }> {
    const config = this.#config();
    if (!config)
      return {
        error: "Set the selected speech provider's API key in Settings first.",
        text: "",
      };
    try {
      return await this.#recognizeTest(config, input.pcm);
    } catch (error) {
      return { error: errorText(error), text: "" };
    }
  }

  #recognizeTest(
    config: PetVoiceConfig,
    pcm: Uint8Array
  ): Promise<{ error: string; text: string }> {
    return new Promise<{ error: string; text: string }>((resolve, reject) => {
      let session: AsrSessionLike | undefined;
      let settled = false;
      let cancelTimer: (() => void) | undefined;
      const finish = (error: Error | undefined, text: string) => {
        if (settled) return;
        settled = true;
        cancelTimer?.();
        session?.close();
        if (error) reject(error);
        else resolve({ error: "", text: text.slice(0, 4_000) });
      };
      cancelTimer = this.#clock.setTimer(20_000, () => {
        if (settled) return;
        settled = true;
        session?.close();
        reject(new Error("The speech service did not return words in time."));
      });
      const onEvent = (event: import("./provider").AsrEvent) => {
        if (event.kind === "final") finish(undefined, event.text);
        else if (event.kind === "error") finish(new Error(event.message), "");
      };
      session = this.options.createAsr
        ? this.options.createAsr(config, onEvent)
        : petVoiceProviders[config.provider].createAsr(config, onEvent);
      void session
        .start()
        .then(() => {
          if (settled) return;
          for (let offset = 0; offset < pcm.length; offset += 3_200)
            session?.send(pcm.subarray(offset, offset + 3_200));
          session?.finish();
        })
        .catch((error: unknown) =>
          finish(new Error(error instanceof Error ? error.message : String(error)), "")
        );
    });
  }

  async startListening(): Promise<PetVoiceStatus> {
    const config = this.#config();
    if (!config) {
      this.#error = "Set the selected speech provider's API key in Settings first.";
      return this.status();
    }
    this.#engaged = true;
    this.#closeAsr();
    const generation = this.#asrGeneration;
    const pauseWake = this.#wake?.pause();
    this.#ending = false;
    this.#spoke = false;
    this.#recognizedSpeech = false;
    this.#quiet = 0;
    this.#heard = 0;
    const onEvent = (event: import("./provider").AsrEvent) => {
      if (generation === this.#asrGeneration) this.#asrEvent(event);
    };
    const session = this.options.createAsr
      ? this.options.createAsr(config, onEvent)
      : petVoiceProviders[config.provider].createAsr(config, onEvent);
    this.#asr = session;
    this.#phase = "listening";
    this.#error = null;
    try {
      await Promise.all([pauseWake, session.start()]);
    } catch (error) {
      if (generation !== this.#asrGeneration) return this.status();
      this.#error = (error instanceof Error ? error.message : String(error)).slice(
        0,
        300
      );
      this.#closeAsr();
      this.options.events.asr({ kind: "error", message: this.#error, text: "" });
      this.#phase = this.#wakeEnabled ? "dormant" : "off";
    }
    return this.status();
  }

  audio(input: { pcm: Uint8Array }): void {
    this.#asr?.send(input.pcm);
    this.#trackTurn(input.pcm);
  }

  async endListening(): Promise<void> {
    this.#engaged = false;
    this.#closeAsr();
    this.cancelSpeech();
    this.#phase = this.#wakeEnabled ? "dormant" : "off";
    if (this.#wakeEnabled) await this.setWakeEnabled({ enabled: true });
  }

  #closeAsr(): void {
    this.#asrGeneration += 1;
    const session = this.#asr;
    this.#asr = undefined;
    session?.close();
  }

  #finishTurn(): void {
    if (this.#ending) return;
    this.#ending = true;
    this.#asr?.finish();
    if (this.#phase === "listening") this.#phase = "thinking";
  }

  async speak(request: SpeechRequest): Promise<void> {
    if (!this.#config()) {
      this.options.events.tts({
        audio: "",
        kind: "error",
        message: "Set the selected speech provider's API key in Settings first.",
        requestId: request.requestId,
      });
      return;
    }
    this.#speechQueue.push(request);
    await this.#pumpSpeech();
  }

  cancelSpeech(): void {
    this.#speechQueue.length = 0;
    this.#speechAbort?.abort();
    this.#speechAbort = undefined;
    this.#speechPump = undefined;
    if (this.#phase === "speaking") this.#phase = this.#wakeEnabled ? "dormant" : "off";
  }

  async stop(): Promise<void> {
    this.#engaged = false;
    this.#wakeEnabled = false;
    this.cancelSpeech();
    this.#closeAsr();
    const wake = this.#wake;
    this.#wake = undefined;
    await wake?.stop();
  }

  #config(): PetVoiceConfig | null {
    return this.#store.providers[this.#store.selected] ?? null;
  }

  #asrEvent(event: import("./provider").AsrEvent): void {
    if (event.kind === "error") {
      this.#closeAsr();
      this.#error = event.message.slice(0, 300);
      this.options.events.asr({ kind: "error", message: this.#error, text: "" });
      if (this.#phase === "listening") this.#phase = "thinking";
      return;
    }
    if (event.kind === "final") {
      this.#closeAsr();
      this.#phase = "thinking";
    } else if (/[\p{L}\p{N}]/u.test(event.text)) {
      this.#recognizedSpeech = true;
      this.#spoke = true;
    }
    this.options.events.asr({
      kind: event.kind,
      message: "",
      text: event.text.slice(0, 4_000),
    });
  }

  /**
   * Main commits a turn on the same silence the renderer uses for its bubble:
   * the words are final at a natural pause even when the provider only finalizes
   * when the client stops sending audio.
   */
  #trackTurn(pcm: Uint8Array): void {
    if (this.#phase !== "listening" || this.#ending) return;
    const samples = pcm.byteLength >> 1;
    if (samples === 0) return;
    const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    let energy = 0;
    for (let index = 0; index < samples; index++) {
      const sample = view.getInt16(index * 2, true) / 0x8000;
      energy += sample * sample;
    }
    const level = Math.sqrt(energy / samples);
    this.#heard += samples;
    if (level >= (this.#recognizedSpeech ? recognizedSpeechLevel : speechLevel)) {
      this.#spoke = true;
      this.#quiet = 0;
    } else if (this.#spoke) {
      this.#quiet += samples;
    }
    const endAfter = this.#recognizedSpeech ? recognizedSilenceSamples : silenceSamples;
    if (this.#spoke && this.#quiet >= endAfter) this.#finishTurn();
    else if (!this.#spoke && this.#heard >= noSpeechSamples) this.#finishTurn();
    else if (this.#heard >= maxTurnSamples) this.#finishTurn();
  }

  async #pumpSpeech(): Promise<void> {
    if (this.#speechPump) return;
    const pump = Symbol();
    this.#speechPump = pump;
    this.#phase = "speaking";
    try {
      while (this.#speechPump === pump && this.#speechQueue.length > 0) {
        const request = this.#speechQueue.shift()!;
        const config = this.#config();
        if (!config) continue;
        const abort = new AbortController();
        this.#speechAbort = abort;
        try {
          const audio = await this.#synthesize(config, request.text, abort.signal);
          if (abort.signal.aborted) continue;
          if (audio)
            this.options.events.tts({
              audio,
              kind: "audio",
              message: "",
              requestId: request.requestId,
            });
          this.options.events.tts({
            audio: "",
            kind: "done",
            message: "",
            requestId: request.requestId,
          });
        } catch (error) {
          if (abort.signal.aborted) continue;
          const message = (
            error instanceof Error ? error.message : String(error)
          ).slice(0, 300);
          this.#error = message;
          this.options.events.tts({
            audio: "",
            kind: "error",
            message,
            requestId: request.requestId,
          });
        } finally {
          if (this.#speechAbort === abort) this.#speechAbort = undefined;
        }
      }
    } finally {
      if (this.#speechPump === pump) {
        this.#speechPump = undefined;
        if (this.#phase === "speaking")
          this.#phase = this.#wakeEnabled ? "dormant" : "off";
      }
    }
  }

  #synthesize(
    config: PetVoiceConfig,
    text: string,
    signal: AbortSignal
  ): Promise<string> {
    return this.options.synthesize
      ? this.options.synthesize(config, text, signal)
      : petVoiceProviders[config.provider].synthesize(config, text, signal);
  }

  #modelPresent(): boolean {
    return resolveWakeWordModels(this.options.modelDirectory) !== undefined;
  }
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}
