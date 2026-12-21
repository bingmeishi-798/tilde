import type { ChatAssistantDraft } from "@tilde/chat-contract";
import {
  idleConversationChannelState,
  type ConversationChannelState,
} from "@tilde/core/chat";
import { act, renderHook } from "@tilde/test-utils/render";
import { uiClock } from "@tilde/ui/clock";
import { afterEach, expect, it, vi } from "vitest";
import { petResponseFor, usePetResponsePose } from "../usePetResponsePose";

afterEach(() => vi.useRealTimers());

it("thinks for 30 seconds, jogs through the streaming reply, and rests when it finishes", () => {
  vi.useFakeTimers();
  const waiting: ConversationChannelState = {
    ...idleConversationChannelState,
    awaitingReply: true,
    awaitingSince: uiClock.now(),
    connection: "live",
    status: "ready",
  };
  const hook = renderHook(
    (value: ConversationChannelState) =>
      usePetResponsePose(petResponseFor("router", value)),
    { initialProps: waiting }
  );
  expect(hook.result.current).toBe("thinking");
  act(() => vi.advanceTimersByTime(29_999));
  expect(hook.result.current).toBe("thinking");
  act(() => vi.advanceTimersByTime(1));
  expect(hook.result.current).toBe("jogging");

  const draft: ChatAssistantDraft = {
    conversationId: "router",
    draftId: "draft",
    responseKey: "response",
    sourceMessageIds: ["question"],
    status: "streaming",
    text: "Here is",
  };
  const streaming = { ...waiting, awaitingSince: undefined, assistantDraft: draft };
  hook.rerender(streaming);
  act(() => vi.advanceTimersByTime(60_000));
  expect(hook.result.current).toBe("jogging");

  hook.rerender({ ...streaming, assistantDraft: { ...draft, status: "completed" } });
  expect(hook.result.current).toBeNull();
  hook.rerender({ ...waiting, awaitingSince: uiClock.now() });
  expect(hook.result.current).toBe("thinking");
});

it("adopts the elapsed time of a turn that began before the pet opened", () => {
  vi.useFakeTimers();
  const { result } = renderHook(() =>
    usePetResponsePose({
      conversation: "router",
      phase: "working",
      startedAt: uiClock.now() - 31_000,
    })
  );
  expect(result.current).toBe("jogging");
});
