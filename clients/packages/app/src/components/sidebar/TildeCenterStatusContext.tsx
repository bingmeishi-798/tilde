import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import type { ChatMessage, ConversationChannelState } from "@tilde/core/chat";
import { useHomeConversationTarget } from "../chat/ChatProvider";
import { parseAttachmentsBlock } from "@tilde/core/chat";
import { useConversation } from "../chat/conversation/useConversation";
import { useWindowAttended } from "../useWindowAttended";

export type TildeCenterStatus =
  | { kind: "idle" }
  | { kind: "typing"; timestamp: number | undefined }
  | {
      kind: "complete";
      messageId: string;
      text: string;
      timestamp: number | undefined;
    };

const idleTildeCenterStatus: TildeCenterStatus = { kind: "idle" };

type TildeCenterStatusPublication = {
  owner: symbol | undefined;
  status: TildeCenterStatus;
  // Undefined until canonical history is ready; null means no Router reply yet.
  latestReplyId?: string | null;
};

const idleTildeCenterStatusPublication: TildeCenterStatusPublication = {
  owner: undefined,
  status: idleTildeCenterStatus,
};

const TildeCenterStatusContext = createContext<{
  publication: TildeCenterStatusPublication;
  setPublication: Dispatch<SetStateAction<TildeCenterStatusPublication>>;
} | null>(null);

export function TildeCenterStatusProvider({ children }: { children: ReactNode }) {
  const [publication, setPublication] = useState<TildeCenterStatusPublication>(
    idleTildeCenterStatusPublication
  );
  const value = useMemo(() => ({ publication, setPublication }), [publication]);

  return (
    <TildeCenterStatusContext.Provider value={value}>
      {children}
    </TildeCenterStatusContext.Provider>
  );
}

export function useTildeCenterStatus() {
  return (
    useContext(TildeCenterStatusContext)?.publication.status ?? idleTildeCenterStatus
  );
}

/** One view-local attention mark, fed by the already-retained Home conversation. */
export function useHomeTabUnread(homeVisible: boolean) {
  const publication =
    useContext(TildeCenterStatusContext)?.publication ??
    idleTildeCenterStatusPublication;
  const attended = useWindowAttended();
  const viewing = homeVisible && attended;
  const [observed, setObserved] = useState({
    owner: publication.owner,
    replyId: publication.latestReplyId,
    unread: false,
  });

  if (observed.owner !== publication.owner) {
    setObserved({
      owner: publication.owner,
      replyId: publication.latestReplyId,
      unread: false,
    });
    return false;
  }
  const replyId = publication.latestReplyId;
  if (replyId !== undefined && replyId !== observed.replyId) {
    // The first ready snapshot establishes history, including an empty history.
    // Later committed replies count even while another reply is streaming.
    const unread =
      !viewing &&
      (observed.unread || (observed.replyId !== undefined && replyId !== null));
    setObserved({ ...observed, replyId, unread });
    return unread;
  }
  if (viewing && observed.unread) {
    setObserved({ ...observed, unread: false });
    return false;
  }
  return observed.unread;
}

export function TildeCenterStatusOwner() {
  const target = useHomeConversationTarget();

  if (!target) return null;

  return (
    <RetainedTildeCenterConversationStatus
      key={`${target.groupId}:${target.conversationId}`}
      conversationId={target.conversationId}
      groupId={target.groupId}
      workspaceId={target.workspaceId}
    />
  );
}

function RetainedTildeCenterConversationStatus({
  conversationId,
  groupId,
  workspaceId,
}: {
  conversationId: string;
  groupId: string;
  workspaceId: string;
}) {
  const conversation = useConversation(workspaceId, groupId, conversationId);
  const owner = useRef(Symbol("tilde-center-status-owner")).current;
  const status = useMemo(
    () => deriveTildeCenterStatus(conversation.state),
    [conversation.state]
  );
  const ready = conversation.state.status === "ready";
  const serverMessages = conversation.state.serverMessages;
  const [replyMark, setReplyMark] = useState<RouterReplyMark | undefined>(undefined);
  let currentMark = replyMark;
  if (ready) {
    const nextMark = advanceRouterReplyMark(replyMark, serverMessages);
    if (nextMark !== replyMark) {
      setReplyMark(nextMark);
      currentMark = nextMark;
    }
  }
  const latestReplyId = ready ? currentMark?.published : undefined;

  usePublishTildeCenterStatus(owner, status, latestReplyId);
  return null;
}

/**
 * The Router reply the Home badge counts from. `published` only moves forward
 * to a reply committed after the last one seen, so a deleted or retracted
 * latest reply never reads as a new one; `seen` is the latest reply in the
 * current history, the anchor the next reply is ordered against.
 */
export type RouterReplyMark = { published: string | null; seen: string | null };

export function advanceRouterReplyMark(
  mark: RouterReplyMark | undefined,
  serverMessages: readonly ChatMessage[]
): RouterReplyMark {
  const latestIndex = serverMessages.findLastIndex(isRouterReply);
  const latest = latestIndex === -1 ? null : serverMessages[latestIndex]!.messageId;
  if (!mark) return { published: latest, seen: latest };
  if (latest === mark.seen) return mark;
  const seenIndex =
    mark.seen === null
      ? -1
      : serverMessages.findIndex((message) => message.messageId === mark.seen);
  const after =
    latest !== null &&
    (mark.seen === null || (seenIndex !== -1 && seenIndex < latestIndex));
  return after ? { published: latest, seen: latest } : { ...mark, seen: latest };
}

function isRouterReply(message: ChatMessage) {
  return (
    message.role === "assistant" &&
    !message.platformSource &&
    (message.actorRole === undefined || message.actorRole === "router") &&
    (message.text.trim() !== "" ||
      message.attachments.length > 0 ||
      (message.parts?.some(
        (part) => part.kind !== "markdown" || part.text.trim() !== ""
      ) ??
        false))
  );
}

export function usePublishTildeCenterStatus(
  owner: symbol,
  status: TildeCenterStatus,
  latestReplyId?: string | null
) {
  const context = useContext(TildeCenterStatusContext);
  const setPublication = context?.setPublication;

  useLayoutEffect(() => {
    setPublication?.((current) => {
      if (
        current.owner === owner &&
        current.latestReplyId === latestReplyId &&
        tildeCenterStatusesEqual(current.status, status)
      ) {
        return current;
      }
      return {
        owner,
        status,
        ...(latestReplyId !== undefined ? { latestReplyId } : {}),
      };
    });
  }, [owner, setPublication, status, latestReplyId]);

  useLayoutEffect(
    () => () => {
      setPublication?.((current) =>
        current.owner === owner ? idleTildeCenterStatusPublication : current
      );
    },
    [owner, setPublication]
  );
}

function tildeCenterStatusesEqual(left: TildeCenterStatus, right: TildeCenterStatus) {
  if (left.kind !== right.kind) return false;
  if (left.kind === "idle" && right.kind === "idle") return true;
  if (left.kind === "typing" && right.kind === "typing") {
    return left.timestamp === right.timestamp;
  }
  if (left.kind === "complete" && right.kind === "complete") {
    return (
      left.messageId === right.messageId &&
      left.text === right.text &&
      left.timestamp === right.timestamp
    );
  }
  return false;
}

export function deriveTildeCenterStatus(
  state: Pick<
    ConversationChannelState,
    "awaitingSince" | "messages" | "pending" | "reply"
  >
): TildeCenterStatus {
  const activePending = state.pending.findLast(
    (pending) => pending.status !== "failed"
  );

  if (state.reply?.coming) {
    return {
      kind: "typing",
      timestamp: state.awaitingSince ?? activePending?.createdAt,
    };
  }

  for (let index = state.messages.length - 1; index >= 0; index -= 1) {
    const message = state.messages[index];
    if (message?.role !== "assistant") continue;

    const text = parseAttachmentsBlock(message.text).body.trim();
    if (!text) continue;

    return {
      kind: "complete",
      messageId: message.messageId,
      text,
      timestamp: message.createdAt,
    };
  }

  return idleTildeCenterStatus;
}
