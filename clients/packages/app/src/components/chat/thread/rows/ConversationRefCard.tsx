import { useTildeMessages } from "@tilde/i18n/react";
import {
  ChevronRightSmallIcon,
  FileIcon,
  ListChecksIcon,
} from "@tilde/ui/components/icons";
import { Link } from "@tanstack/react-router";
import type { ChatConversationRef } from "@tilde/core/chat";

export function ConversationRefCard({
  conversationRef,
  groupId,
  mode,
  onOpen,
  workspaceId,
}: {
  conversationRef: ChatConversationRef;
  groupId: string;
  mode: "link" | "static";
  onOpen?: ((conversationRef: ChatConversationRef) => void) | undefined;
  workspaceId: string;
}) {
  const messagesApi = useTildeMessages();
  const taskLike = conversationRef.kind === "agent_task";
  const Icon = taskLike ? ListChecksIcon : FileIcon;
  const label = taskLike
    ? messagesApi.chat_ref_task()
    : messagesApi.chat_ref_conversation();
  const title = conversationRef.title ?? messagesApi.chat_ref_fallback();
  const ariaLabel = messagesApi.chat_ref_aria({ title, type: label });

  const content = (
    <>
      <span className="tilde-chat-ref-card-icon" aria-hidden>
        <Icon className="size-4" />
      </span>
      <span className="tilde-chat-ref-card-copy">
        <span className="tilde-chat-ref-card-label">{label}</span>
        <span className="tilde-chat-ref-card-title">{title}</span>
      </span>
      <ChevronRightSmallIcon className="tilde-chat-ref-card-chevron size-4" />
    </>
  );

  if (mode === "static") {
    if (taskLike && onOpen) {
      return (
        <button
          aria-label={`${label}: ${title}`}
          className="tilde-chat-ref-card"
          data-testid={`chat-ref-card-${conversationRef.conversationId}`}
          onClick={() => onOpen(conversationRef)}
          type="button"
        >
          {content}
        </button>
      );
    }
    return (
      <div
        aria-label={ariaLabel}
        className="tilde-chat-ref-card"
        data-testid={`chat-ref-card-${conversationRef.conversationId}`}
      >
        {content}
      </div>
    );
  }

  if (taskLike && onOpen) {
    return (
      <button
        aria-label={`${label}: ${title}`}
        className="tilde-chat-ref-card"
        data-testid={`chat-ref-card-${conversationRef.conversationId}`}
        onClick={() => onOpen(conversationRef)}
        type="button"
      >
        {content}
      </button>
    );
  }

  return (
    <Link
      aria-label={ariaLabel}
      className="tilde-chat-ref-card"
      data-testid={`chat-ref-card-${conversationRef.conversationId}`}
      params={{
        conversationId: conversationRef.conversationId,
        groupId,
        workspaceId,
      }}
      to="/inbox/$workspaceId/$groupId/$conversationId"
    >
      {content}
    </Link>
  );
}
