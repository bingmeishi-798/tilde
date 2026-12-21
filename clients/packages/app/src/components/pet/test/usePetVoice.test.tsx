import type { PetVoiceStatus } from "@tilde/native-bridge";
import { createNativeBridgeMock } from "@tilde/test-utils/native-bridge";
import { act, renderHook, waitFor } from "@tilde/test-utils/render";
import { afterEach, expect, it, vi } from "vitest";
import type { PetChat } from "../usePetChat";
import { usePetVoice } from "../usePetVoice";

afterEach(() => vi.unstubAllGlobals());

const audioNode = () => ({ connect() {}, disconnect() {}, addEventListener() {} });

it("synthesizes a live clause before the Router commits its answer", async () => {
  const status: PetVoiceStatus = {
    available: true,
    configured: true,
    configuredProviders: ["volcengine"],
    error: null,
    phase: "listening",
    provider: "volcengine",
    wakeEnabled: false,
    wakeWord: "小猪小猪",
  };
  let recognize:
    | ((event: { kind: "final"; text: string; message: string }) => void)
    | undefined;
  const speak = vi.fn(async () => undefined);
  vi.stubGlobal(
    "tildeNative",
    createNativeBridgeMock({
      petVoice: {
        onAsr: (listener) => {
          recognize = listener;
          return () => undefined;
        },
        speak,
        startListening: async () => status,
        status: async () => status,
      },
    })
  );
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      destination = audioNode();
      async resume() {}
      async close() {}
      createMediaStreamSource = audioNode;
      createScriptProcessor = audioNode;
      createAnalyser = audioNode;
      createGain() {
        return { ...audioNode(), gain: { value: 0 } };
      }
    }
  );
  const send = vi.fn(async () => undefined);
  const replyFor = vi.fn(() => undefined);
  const chat: PetChat = {
    draft: undefined,
    error: null,
    loading: false,
    messages: [],
    ready: true,
    response: null,
    retry() {},
    send,
    draftFor: () => undefined,
    replyFor,
  };
  const voice = renderHook((draft: string | undefined) =>
    usePetVoice({ ...chat, draftFor: () => draft })
  );
  act(() => voice.result.current.start());
  await waitFor(() => expect(voice.result.current.phase).toBe("listening"));
  act(() => recognize?.({ kind: "final", message: "", text: "检查设置" }));
  expect(send).toHaveBeenCalledWith("检查设置", expect.any(String));
  voice.rerender("我先帮你检查桌宠设置，然后");
  expect(speak).toHaveBeenCalledExactlyOnceWith({
    requestId: expect.any(String),
    text: "我先帮你检查桌宠设置，",
  });
  voice.rerender("我先帮你检查桌宠设置，然后再看日志");
  expect(speak).toHaveBeenCalledTimes(1);
});
