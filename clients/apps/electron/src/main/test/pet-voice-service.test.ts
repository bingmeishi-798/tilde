import { describe, expect, it, vi } from "vitest";
import { ManualMainClock } from "../test-clock";
import { PetVoiceService } from "../modules/pet-voice";
import type {
  AsrEvent,
  PetVoiceConfig,
  PetVoiceStore,
} from "../modules/pet-voice/provider";

const volcengine: PetVoiceConfig = {
  apiKey: "test-key",
  asrResourceId: "volc.seedasr.sauc.duration",
  provider: "volcengine",
  ttsResourceId: "seed-tts-2.0",
  voice: "zh_female_vv_uranus_bigtts",
};

const xfyun: PetVoiceConfig = {
  apiKey: "xfyun-key",
  apiSecret: "xfyun-secret",
  appId: "app-id",
  provider: "xfyun",
  voice: "xiaoyan",
};

function store(initial: PetVoiceStore) {
  let current = initial;
  return {
    clear: vi.fn(async (provider: PetVoiceConfig["provider"]) => {
      const providers = { ...current.providers };
      delete providers[provider];
      current = { ...current, providers };
      return current;
    }),
    load: vi.fn(async () => current),
    save: vi.fn(async (config: PetVoiceConfig) => {
      current = {
        providers: { ...current.providers, [config.provider]: config },
        selected: config.provider,
      };
      return current;
    }),
    select: vi.fn(async (provider: PetVoiceConfig["provider"]) => {
      current = { ...current, selected: provider };
      return current;
    }),
  };
}

function service(
  initial = store({ providers: { volcengine }, selected: "volcengine" })
) {
  let emit: ((event: AsrEvent) => void) | undefined;
  const sent: Uint8Array[] = [];
  const events = {
    asr: vi.fn(),
    tts: vi.fn(),
    wake: vi.fn(),
  };
  const synthesize = vi.fn(async () => "QUJD");
  const finish = vi.fn();
  const voice = new PetVoiceService({
    clock: new ManualMainClock(),
    credentials: initial,
    credentialsPath: "unused",
    createAsr: (_config, onEvent) => {
      emit = onEvent;
      return {
        close: vi.fn(),
        finish,
        send: (pcm: Uint8Array) => sent.push(pcm),
        start: async () => undefined,
      };
    },
    events,
    logger: { warn: vi.fn() },
    modelDirectory: "unused",
    synthesize,
  });
  return {
    emit: (event: AsrEvent) => emit?.(event),
    events,
    finish,
    sent,
    store: initial,
    synthesize,
    voice,
  };
}

describe("pet voice service", () => {
  it("commits recognized soft speech quickly without cutting off a short pause", async () => {
    const { emit, finish, voice } = service();
    await voice.initialize();
    await voice.startListening();
    const quietVoice = new Uint8Array(3200);
    const view = new DataView(quietVoice.buffer);
    for (let i = 0; i < 1600; i++) view.setInt16(i * 2, i % 2 ? 200 : -200, true);
    voice.audio({ pcm: quietVoice });
    emit({ kind: "partial", text: "你好，小猪" });
    for (let i = 0; i < 4; i++) voice.audio({ pcm: new Uint8Array(3200) });
    expect(finish).not.toHaveBeenCalled();
    voice.audio({ pcm: quietVoice });
    for (let i = 0; i < 6; i++) voice.audio({ pcm: new Uint8Array(3200) });
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("streams the microphone into one recognition turn and reports its words", async () => {
    const { emit, events, sent, voice } = service();
    await voice.initialize();
    expect(voice.status().configured).toBe(true);
    await voice.startListening();
    expect(voice.status().phase).toBe("listening");
    voice.audio({ pcm: new Uint8Array([1, 2]) });
    expect(sent).toHaveLength(1);
    emit({ kind: "partial", text: "小" });
    emit({ kind: "final", text: "小猪" });
    expect(events.asr).toHaveBeenNthCalledWith(1, {
      kind: "partial",
      message: "",
      text: "小",
    });
    expect(events.asr).toHaveBeenNthCalledWith(2, {
      kind: "final",
      message: "",
      text: "小猪",
    });
    expect(voice.status().phase).toBe("thinking");
    voice.endListening();
  });

  it("speaks each reply segment as Base64 audio and then done", async () => {
    const { events, synthesize, voice } = service();
    await voice.initialize();
    await voice.speak({ requestId: "r1", text: "你好。" });
    expect(synthesize).toHaveBeenCalledWith(volcengine, "你好。", expect.anything());
    expect(events.tts).toHaveBeenNthCalledWith(1, {
      audio: "QUJD",
      kind: "audio",
      message: "",
      requestId: "r1",
    });
    expect(events.tts).toHaveBeenNthCalledWith(2, {
      audio: "",
      kind: "done",
      message: "",
      requestId: "r1",
    });
  });

  it("stops forwarding audio and discards late results when the reader ends voice", async () => {
    const { emit, events, sent, voice } = service();
    await voice.initialize();
    await voice.startListening();
    await voice.endListening();
    voice.audio({ pcm: new Uint8Array([1, 2]) });
    emit({ kind: "final", text: "late" });
    expect(sent).toHaveLength(0);
    expect(events.asr).not.toHaveBeenCalled();
    expect(voice.status().phase).toBe("off");
  });

  it("keeps each provider's key and uses the one the reader selects", async () => {
    const credentials = store({
      providers: { volcengine, xfyun },
      selected: "volcengine",
    });
    const { synthesize, voice } = service(credentials);
    await voice.initialize();
    expect(voice.status().configuredProviders).toEqual(["volcengine", "xfyun"]);
    expect(voice.status().provider).toBe("volcengine");
    await voice.setProvider({ provider: "xfyun" });
    expect(voice.status().provider).toBe("xfyun");
    expect(voice.status().configured).toBe(true);
    await voice.speak({ requestId: "r2", text: "换厂商。" });
    expect(synthesize).toHaveBeenCalledWith(xfyun, "换厂商。", expect.anything());
  });

  it("keeps other keys when one provider is cleared", async () => {
    const credentials = store({
      providers: { volcengine, xfyun },
      selected: "xfyun",
    });
    const { voice } = service(credentials);
    await voice.initialize();
    await voice.clearCredentials();
    expect(voice.status().configured).toBe(false);
    expect(voice.status().configuredProviders).toEqual(["volcengine"]);
    expect(voice.status().provider).toBe("xfyun");
  });

  it("synthesizes one sample for the settings self-test", async () => {
    const { synthesize, voice } = service();
    await voice.initialize();
    await expect(voice.testSynthesis({ text: "你好。" })).resolves.toEqual({
      audio: "QUJD",
      error: "",
    });
    expect(synthesize).toHaveBeenCalledWith(volcengine, "你好。", expect.anything());
  });

  it("recognizes one short settings recording", async () => {
    const events = { asr: vi.fn(), tts: vi.fn(), wake: vi.fn() };
    let emit: ((event: AsrEvent) => void) | undefined;
    const voice = new PetVoiceService({
      clock: new ManualMainClock(),
      credentials: store({ providers: { volcengine }, selected: "volcengine" }),
      credentialsPath: "unused",
      createAsr: (_config, onEvent) => {
        emit = onEvent;
        return {
          close: vi.fn(),
          finish: () => emit?.({ kind: "final", text: "你好小猪" }),
          send: vi.fn(),
          start: async () => undefined,
        };
      },
      events,
      logger: { warn: vi.fn() },
      modelDirectory: "unused",
    });
    await voice.initialize();
    await expect(
      voice.testRecognition({ pcm: new Uint8Array(6_400) })
    ).resolves.toEqual({ error: "", text: "你好小猪" });
  });

  it("reports a refused synthesis and stops asking", async () => {
    const { events } = service();
    const failing = new PetVoiceService({
      clock: new ManualMainClock(),
      credentials: store({ providers: { volcengine }, selected: "volcengine" }),
      credentialsPath: "unused",
      events,
      logger: { warn: vi.fn() },
      modelDirectory: "unused",
      synthesize: async () => {
        throw new Error("quota");
      },
    });
    await failing.initialize();
    await failing.speak({ requestId: "r3", text: "你好。" });
    expect(events.tts).toHaveBeenCalledWith({
      audio: "",
      kind: "error",
      message: "quota",
      requestId: "r3",
    });
  });
});
