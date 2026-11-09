import { expect, it } from "vitest";
import { voiceReply } from "../localVoiceReply";
import type { ChatMessage } from "@tilde/chat-contract";

const message = (
  messageId: string,
  role: string,
  more: Partial<ChatMessage> = {}
): ChatMessage => ({
  messageId,
  role,
  source: "server",
  delivery: "sent",
  text: messageId,
  attachments: [],
  refs: [],
  ...more,
});

it("reads the final answer of the dictated message and ignores history and another user's turn", () => {
  const mine = message("mine", "user", { clientRequestId: "voice-1" });
  const old = message("old", "assistant");
  const other = message("other", "user");
  expect(
    voiceReply([old, mine, other, message("unrelated", "assistant")], "voice-1")
  ).toBeUndefined();
  expect(
    voiceReply(
      [old, mine, other, message("linked", "assistant", { replyToMessageId: "mine" })],
      "voice-1"
    )
  ).toBe("linked");
  expect(voiceReply([old, mine, message("answer", "assistant")], "voice-1")).toBe(
    "answer"
  );
});
