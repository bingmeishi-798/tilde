import type { ChatMessage } from "@tilde/chat-contract";

function isAnswer(entry: ChatMessage): boolean {
  return (
    entry.source === "server" &&
    entry.actorType !== "system" &&
    (entry.role === "assistant" || entry.actorRole === "router") &&
    (entry.notice?.preview || entry.text).trim() !== ""
  );
}

export function voiceReply(
  messages: readonly ChatMessage[],
  requestId: string
): string | undefined {
  const index = messages.findIndex(
    (entry) =>
      entry.source === "server" &&
      entry.role === "user" &&
      entry.clientRequestId === requestId
  );
  if (index < 0) return undefined;
  const question = messages[index]!;
  const following = messages.slice(index + 1);
  const explicit = following.filter(
    (entry) => entry.replyToMessageId === question.messageId && isAnswer(entry)
  );
  const nextUser = following.findIndex(
    (entry) => entry.role === "user" && entry.source === "server"
  );
  const candidates = explicit.length
    ? explicit
    : following
        .slice(0, nextUser < 0 ? undefined : nextUser)
        .filter((entry) => !entry.replyToMessageId && isAnswer(entry));
  if (!candidates.length) return undefined;
  return candidates.map((entry) => entry.text || entry.notice?.preview).join("\n");
}
