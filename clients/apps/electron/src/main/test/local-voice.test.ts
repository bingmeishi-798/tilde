import { afterEach, expect, it, vi } from "vitest";
import type {
  MicrophoneCapture,
  MicrophoneSession,
  MicrophoneStartInput,
} from "../modules/audio-capture/microphone";
import { LocalVoiceProvider } from "../modules/local-voice";

vi.mock("../modules/session/native-session-admission", () => ({
  getCurrentNativeSessionAdmission: () => ({ credential: "credential" }),
}));

class Target {
  readonly listeners = new Map<string, ((event: unknown) => void)[]>();

  addEventListener(type: string, listener: (event: never) => void) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener as (event: unknown) => void);
    this.listeners.set(type, listeners);
  }

  emit(type: string, event: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

class FakeSocket extends Target {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  readyState = FakeSocket.CONNECTING;
  binaryType = "";
  readonly sent: (string | ArrayBuffer)[] = [];

  constructor(readonly url: string) {
    super();
    sockets.push(this);
  }

  send(data: string | ArrayBuffer) {
    this.sent.push(data);
  }

  close() {
    this.readyState = FakeSocket.CLOSED;
    this.emit("close", {});
  }

  open() {
    this.readyState = FakeSocket.OPEN;
    this.emit("open", {});
  }

  message(value: unknown) {
    this.emit("message", { data: JSON.stringify(value) });
  }
}

class FakeMicrophone implements MicrophoneCapture {
  input: MicrophoneStartInput | undefined;
  session: MicrophoneSession = { stop: vi.fn(async () => undefined) };

  available() {
    return true;
  }

  devices() {
    return Promise.reject(new Error("not used"));
  }

  start(input: MicrophoneStartInput) {
    this.input = input;
    return Promise.resolve(this.session);
  }

  frames(samples: Float32Array) {
    this.input?.onFrames(samples);
  }
}

const sockets: FakeSocket[] = [];
const session = {
  audience: "https://api.tilde.test",
  authorityInstanceId: "authority-1",
  generation: 1,
  sessionId: "session-1",
};

afterEach(() => {
  sockets.length = 0;
  vi.unstubAllGlobals();
});

it("streams a turn over live dictation and gives its words as they come", async () => {
  vi.stubGlobal("WebSocket", FakeSocket);
  const microphone = new FakeMicrophone();
  const partials: string[] = [];
  const transcribe = vi.fn(async () => "batch words");
  const provider = new LocalVoiceProvider({
    clock: { now: () => 0, setTimer: () => () => undefined },
    dictationTicket: async () => ({
      ticket: "ticket",
      url: "wss://api.tilde.test/v1/tilde/dictation",
    }),
    directory: "C:/scratch",
    encoder: { encode: vi.fn(async () => "encoded") },
    isCurrent: () => true,
    microphone,
    onPartial: (text) => partials.push(text),
    transcribe,
  });

  const turn = provider.listen({ session });
  await vi.waitFor(() => expect(microphone.input).toBeDefined());
  await vi.waitFor(() => expect(sockets).toHaveLength(1));
  const socket = sockets[0]!;
  expect(socket.url).toBe("wss://api.tilde.test/v1/tilde/dictation?ticket=ticket");
  socket.open();
  await vi.waitFor(() =>
    expect(socket.listeners.get("open")?.length ?? 0).toBeGreaterThan(0)
  );

  microphone.frames(new Float32Array(2_048).fill(0.1));
  socket.message({ segment: 0, text: "你好", type: "partial" });
  expect(partials.at(-1)).toBe("你好");
  for (let frame = 0; frame < 7; frame++) microphone.frames(new Float32Array(2_048));

  expect(socket.sent).toContainEqual(expect.any(ArrayBuffer));
  expect(socket.sent).toContain(JSON.stringify({ type: "end" }));

  socket.message({ segment: 0, text: "你好。", type: "final" });
  socket.message({ type: "done" });

  await expect(turn).resolves.toEqual({ text: "你好。" });
  expect(partials.at(-1)).toBe("你好。");
  expect(transcribe).not.toHaveBeenCalled();
});
