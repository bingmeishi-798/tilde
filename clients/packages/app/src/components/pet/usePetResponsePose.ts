import type { ConversationChannelState } from "@tilde/core/chat";
import { uiClock } from "@tilde/ui/clock";
import { useLayoutEffect, useRef, useState } from "react";

export type PetResponsePhase =
  | "thinking"
  | "working"
  | "replying"
  | "reconnecting"
  | "delayed";
export type PetResponse = {
  conversation: string;
  phase: PetResponsePhase;
  startedAt: number | undefined;
};

export function petResponseFor(
  conversation: string,
  state: Pick<
    ConversationChannelState,
    | "assistantDraft"
    | "awaitingReply"
    | "awaitingSince"
    | "awaitingTimedOut"
    | "connection"
    | "reply"
    | "status"
  >
): PetResponse | null {
  const draftStatus = state.assistantDraft?.status;
  const reconnecting = state.connection === "reconnecting";
  if (
    draftStatus === "completed" ||
    (state.status === "error" && !reconnecting) ||
    (!state.awaitingReply && draftStatus !== "streaming")
  )
    return null;
  return {
    conversation,
    phase: reconnecting
      ? "reconnecting"
      : draftStatus === "streaming"
        ? "replying"
        : state.reply?.working
          ? "working"
          : state.awaitingTimedOut
            ? "delayed"
            : "thinking",
    startedAt: state.awaitingSince,
  };
}

const jogAfterMs = 30_000;

export function usePetResponsePose(response: PetResponse | null) {
  const conversation = response?.conversation;
  const startedAt = response?.startedAt;
  const observed = useRef<{ conversation: string; startedAt: number } | undefined>(
    undefined
  );
  const [jogging, setJogging] = useState(false);
  useLayoutEffect(() => {
    if (!conversation) {
      observed.current = undefined;
      setJogging(false);
      return;
    }
    const now = uiClock.now();
    const previous = observed.current;
    // The first streamed text may release the local send wait. Keep the start
    // time across that handoff and across reconnects for the same response.
    const start = Math.min(
      startedAt ?? now,
      previous?.conversation === conversation ? previous.startedAt : now
    );
    observed.current = { conversation, startedAt: start };
    const remaining = jogAfterMs - (now - start);
    setJogging(remaining <= 0);
    if (remaining > 0) return uiClock.after(remaining, () => setJogging(true));
  }, [conversation, startedAt]);
  return conversation ? (jogging ? "jogging" : "thinking") : null;
}
