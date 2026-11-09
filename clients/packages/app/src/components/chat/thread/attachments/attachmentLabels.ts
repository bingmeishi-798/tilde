import { formatNumber, type TildeLocale } from "@tilde/i18n";
import type { useTildeMessages } from "@tilde/i18n/react";
import type { ChatAttachment } from "@tilde/core/chat";

export function attachmentLabel(
  attachment: ChatAttachment,
  messagesApi: ReturnType<typeof useTildeMessages>
) {
  return (
    attachment.fileName ??
    attachment.title ??
    (attachment.blockType === "image"
      ? messagesApi.chat_attachment_image()
      : messagesApi.chat_attachment_file())
  );
}

export function formatAttachmentSize(size: number | undefined, locale: TildeLocale) {
  if (size === undefined || !Number.isFinite(size) || size < 0) {
    return undefined;
  }

  if (size < 1024) {
    return `${formatNumber(size, locale, { maximumFractionDigits: 0 })} B`;
  }

  if (size < 1024 * 1024) {
    return `${formatNumber(size / 1024, locale, { maximumFractionDigits: 0 })} KB`;
  }

  return `${formatNumber(size / (1024 * 1024), locale, {
    maximumFractionDigits: 1,
  })} MB`;
}
