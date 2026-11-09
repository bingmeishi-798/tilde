import { useTildeMessages } from "@tilde/i18n/react";
import type { ConversationErrorKind } from "@tilde/core/chat";

export function ChatBanner({
  errorKind,
}: {
  errorKind?: ConversationErrorKind | undefined;
}) {
  const messages = useTildeMessages();

  if (errorKind === "unauthorized") {
    return (
      <div className="tilde-chat-terminal-state">{messages.chat_unauthorized()}</div>
    );
  }

  if (errorKind === "not-found" || errorKind === "forbidden") {
    return (
      <div className="tilde-chat-terminal-state">{messages.chat_cannot_open()}</div>
    );
  }

  return null;
}
