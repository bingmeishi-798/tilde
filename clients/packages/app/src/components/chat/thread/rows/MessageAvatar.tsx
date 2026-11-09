import { useTildeMessages } from "@tilde/i18n/react";
import { SparklesIcon } from "@tilde/ui/components/icons";
import { cx } from "@tilde/ui/components/utils";
import { useContext } from "react";
import { TildeProductMark } from "../../../TildeProductMark";
import { UserAvatar } from "../../../UserAvatar";
import type { ChatMessage } from "@tilde/core/chat";
import { WorkerModelMark } from "../activity/WorkerModelMark";
import { ThreadUserAvatarContext, ThreadWorkerVendorContext } from "../threadContexts";

export function MessageAvatar({
  actorRole,
  createdBy,
  system = false,
  user = false,
  preview = false,
  unavailable = false,
}: {
  actorRole?: ChatMessage["actorRole"];
  createdBy?: string | undefined;
  /** Tilde's own runtime wrote it, so it wears the Router's Tilde mark. */
  system?: boolean;
  user?: boolean;
  preview?: boolean;
  unavailable?: boolean;
}) {
  const messagesApi = useTildeMessages();
  const profile = useContext(ThreadUserAvatarContext);
  // The Router's user_chat log calls its user "current"; Tasks store the ID.
  const userProfile =
    profile &&
    (!createdBy ||
      createdBy === profile.userId ||
      (createdBy === "current" && profile.currentUserAlias))
      ? profile
      : undefined;
  const workerVendor = useContext(ThreadWorkerVendorContext);
  const tildeMark = actorRole === "router" || system;
  const className = cx(
    "tilde-chat-assistant-source-avatar",
    tildeMark && "tilde-chat-assistant-router-mark",
    user && "tilde-chat-user-source-avatar",
    preview && "tilde-chat-reply-preview-avatar"
  );
  // A runtime message is Tilde's even when it carries a Worker role.
  if (actorRole === "worker" && !system && !unavailable)
    return <WorkerModelMark className={className} vendor={workerVendor} />;
  return (
    <span aria-hidden className={className} data-unavailable={unavailable || undefined}>
      {unavailable ? null : user ? (
        <UserAvatar
          key={userProfile?.avatarUrl}
          {...(userProfile?.avatarUrl ? { avatarUrl: userProfile.avatarUrl } : {})}
          displayName={
            userProfile ? userProfile.displayName : messagesApi.chat_reply_user()
          }
          email={userProfile?.email ?? ""}
          size="xs"
        />
      ) : tildeMark ? (
        <TildeProductMark viewBox="1.5 1.5 17 17" />
      ) : (
        <SparklesIcon />
      )}
    </span>
  );
}
