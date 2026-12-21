import { useCall, useTopic } from "@tilde/core-client";
import type { ChatAssistantDraft, ChatMessage } from "@tilde/chat-contract";
import { getNativeBridge } from "@tilde/native-bridge";
import { useTildeMessages } from "@tilde/i18n/react";
import { useCallback, useMemo } from "react";
import type { WorkspaceChatValue } from "@tilde/core/contract";
import { voiceReply } from "../voice/localVoiceReply";
import { petResponseFor, type PetResponse } from "./usePetResponsePose";

export type PetChatTarget = {
  conversation: string;
  group: string;
  surface: string;
  workspace: string;
};

export type PetChat = {
  draft: ChatAssistantDraft | undefined;
  error: string | null;
  loading: boolean;
  messages: readonly ChatMessage[];
  ready: boolean;
  response: PetResponse | null;
  retry(): void;
  send(text: string, clientRequestId: string): Promise<void>;
  draftFor(clientRequestId: string): string | undefined;
  replyFor(clientRequestId: string): string | undefined;
};

/**
 * The pet's conversation is the account's own Tilde chat, read through the
 * core's `chatView` window lease: the same messages and streaming draft the
 * main window shows, without the main window having to be open.
 */
export function usePetChat(): PetChat {
  const m = useTildeMessages();
  const call = useCall();
  const surface = getNativeBridge().self.windowId;
  const workspace = useTopic({ topic: "workspaceChat" });
  const value = workspace.value as WorkspaceChatValue | undefined;
  const chat = value?.chat ?? null;
  const target = useMemo<PetChatTarget | null>(
    () =>
      chat
        ? {
            conversation: chat.conversationId,
            group: chat.groupId,
            surface,
            workspace: chat.workspaceId,
          }
        : null,
    [chat, surface]
  );
  const view = useTopic(
    target
      ? {
          conversation: target.conversation,
          group: target.group,
          surface: target.surface,
          topic: "chatView",
          workspace: target.workspace,
        }
      : null,
    { lingerMs: 0 }
  );
  const state = view.value?.state ?? null;
  const messages = state?.messages ?? [];
  const draft = state?.assistantDraft;
  const ready = target !== null && view.value?.lease != null;
  const response =
    target && state && view.error === null
      ? petResponseFor(target.conversation, state)
      : null;
  const error =
    view.error !== null ||
    (state?.status === "error" && state.connection !== "reconnecting")
      ? m.pet_chat_unavailable()
      : value?.status === "error"
        ? m.pet_chat_unavailable()
        : value?.status === "unauthorized"
          ? m.pet_sign_in()
          : state?.reply?.failed && !response
            ? m.pet_chat_router_failed()
            : null;
  const loading =
    !value || value.status === "loading" || value.status === "provisioning";

  const retry = useCallback(() => {
    void call("workspaceChat.retry", {}).catch(() => undefined);
    if (target) void call("chatView.refresh", target).catch(() => undefined);
  }, [call, target]);

  const send = useCallback(
    async (text: string, clientRequestId: string) => {
      if (!target) throw new Error("The pet's chat is not ready.");
      await call("chatView.send", {
        ...target,
        clientRequestId,
        consumeDraft: false,
        text,
      });
    },
    [call, target]
  );

  const replyFor = useCallback(
    (clientRequestId: string) =>
      state ? voiceReply(state.serverMessages, clientRequestId) : undefined,
    [state]
  );

  const draftFor = useCallback(
    (clientRequestId: string) => {
      const current = state?.assistantDraft;
      if (current?.status !== "streaming") return undefined;
      const question = state?.serverMessages.find(
        (message) => message.clientRequestId === clientRequestId
      );
      return question && current.sourceMessageIds.includes(question.messageId)
        ? current.text
        : undefined;
    },
    [state]
  );

  return {
    draft,
    draftFor,
    error,
    loading,
    messages,
    ready,
    response,
    retry,
    replyFor,
    send,
  };
}
