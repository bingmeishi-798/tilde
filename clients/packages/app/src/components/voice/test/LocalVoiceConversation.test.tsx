import type { ChatMessage } from "@tilde/chat-contract";
import { idleConversationChannelState } from "@tilde/core/chat";
import { installNativeBridgeMock } from "@tilde/test-utils/native-bridge";
import { act, fireEvent, render, screen } from "@tilde/test-utils/render";
import { afterEach, expect, it, vi } from "vitest";
import { LocalVoiceConversation } from "../LocalVoiceConversation";

afterEach(() => vi.unstubAllGlobals());

const session = {
  audience: "https://tilde.test",
  authorityInstanceId: "authority-1",
  generation: 1,
  sessionId: "session-1",
};

it("sends two spoken turns without consuming the draft, then discards speech after ending", async () => {
  const first = Promise.withResolvers<{ text: string }>();
  const second = Promise.withResolvers<{ text: string }>();
  const third = Promise.withResolvers<{ text: string }>();
  const reading = Promise.withResolvers<void>();
  const listen = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(third.promise);
  const speak = vi.fn(() => reading.promise);
  const stop = vi.fn(async () => undefined);
  installNativeBridgeMock({
    localVoice: {
      status: async () => ({ available: true }),
      listen,
      onPartial: () => () => undefined,
      speak,
      stop,
    },
  });
  const send = vi.fn(
    async (_text: string, _opts?: { clientRequestId?: string }) => undefined
  );
  const view = render(
    <LocalVoiceConversation
      session={session}
      state={idleConversationChannelState}
      send={send}
    />
  );
  await act(async () => undefined);
  fireEvent.click(screen.getByRole("button", { name: "Voice conversation" }));
  await act(async () => first.resolve({ text: "First question" }));
  expect(send).toHaveBeenCalledWith("First question", {
    consumeDraft: false,
    clientRequestId: expect.any(String),
  });
  expect(listen).toHaveBeenCalledWith({ session });
  const showReplies = (count: number) => {
    const serverMessages = send.mock.calls
      .slice(0, count)
      .flatMap<ChatMessage>(([text, options], index) => [
        {
          role: "user",
          source: "server",
          delivery: "sent",
          messageId: `question-${index}`,
          clientRequestId: options!.clientRequestId!,
          text,
          attachments: [],
          refs: [],
        },
        {
          role: "assistant",
          source: "server",
          delivery: "sent",
          messageId: `answer-${index}`,
          replyToMessageId: `question-${index}`,
          text: `Answer ${index + 1}`,
          attachments: [],
          refs: [],
        },
      ]);
    view.rerender(
      <LocalVoiceConversation
        send={send}
        session={session}
        state={{ ...idleConversationChannelState, serverMessages }}
      />
    );
  };
  showReplies(1);
  expect(speak).toHaveBeenCalledWith({ text: "Answer 1" });
  expect(listen).toHaveBeenCalledOnce();
  await act(async () => reading.resolve());
  expect(listen).toHaveBeenCalledTimes(2);
  await act(async () => second.resolve({ text: "Second question" }));
  expect(send).toHaveBeenLastCalledWith("Second question", {
    consumeDraft: false,
    clientRequestId: expect.any(String),
  });
  await act(async () => showReplies(2));
  expect(speak).toHaveBeenLastCalledWith({ text: "Answer 2" });
  expect(listen).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByRole("button", { name: "End voice" }));
  await act(async () => third.resolve({ text: "Late text" }));
  expect(stop).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledTimes(2);
});

it("shows the words Main hears while the turn is still listening", async () => {
  const turn = Promise.withResolvers<{ text: string }>();
  let partial: ((event: { text: string }) => void) | undefined;
  installNativeBridgeMock({
    localVoice: {
      status: async () => ({ available: true }),
      listen: vi.fn(() => turn.promise),
      onPartial: (listener) => {
        partial = listener;
        return () => undefined;
      },
      speak: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
    },
  });
  render(
    <LocalVoiceConversation
      send={vi.fn()}
      session={session}
      state={idleConversationChannelState}
    />
  );
  await act(async () => undefined);
  fireEvent.click(screen.getByRole("button", { name: "Voice conversation" }));
  await act(async () => partial?.({ text: "你好" }));
  expect(screen.getByText("你好")).toBeInTheDocument();
  await act(async () => turn.resolve({ text: "你好" }));
});
