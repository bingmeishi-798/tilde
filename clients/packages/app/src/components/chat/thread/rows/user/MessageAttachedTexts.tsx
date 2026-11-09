import type { AttachedText } from "@tilde/core/chat";
import { useTildeMessages } from "@tilde/i18n/react";
import {
  aiInputQuoteHoverCard,
  aiInputQuotePreview,
  aiInputQuotePreviewText,
  aiInputQuotePreviewTitle,
} from "@tilde/ui/components/ai-input";
import { HoverCard } from "@tilde/ui/components/hover-card";
import { FileTextIcon } from "@tilde/ui/components/icons";
import { resolveProviderBrandLogo } from "@tilde/ui/components/provider-brand-logos";
import { chatSnippetTitle } from "../../../composer/draftSnippets";

/**
 * Text the sender attached as a block, such as a Routine item. Each one is a
 * one-line pill with the mark of the app it came from and its first line; the
 * whole text shows on hover the way a quote's does.
 */
export function MessageAttachedTexts({
  messageId,
  texts,
}: {
  messageId: string;
  texts: readonly AttachedText[];
}) {
  const messagesApi = useTildeMessages();
  if (texts.length === 0) return null;

  return (
    <div className="tilde-chat-block-extras" data-placement="leading">
      {texts.map((attached, index) => {
        const title = chatSnippetTitle(attached.text);
        const BrandLogo = resolveProviderBrandLogo(attached.source);
        return (
          <HoverCard
            className={aiInputQuoteHoverCard}
            content={
              <div className={aiInputQuotePreview}>
                <strong className={aiInputQuotePreviewTitle}>
                  {attached.source ?? messagesApi.chat_attached_text()}
                </strong>
                <p className={aiInputQuotePreviewText}>{attached.text}</p>
              </div>
            }
            // Two identical texts in one message are legitimate, so the
            // position is part of the identity.
            key={`${messageId}:text:${index}`}
            placement="top start"
          >
            <button
              aria-label={title}
              className="tilde-chat-attached-text"
              data-no-press-feedback
              data-testid={`chat-attached-text-${messageId}-${index}`}
              type="button"
            >
              <span aria-hidden className="tilde-chat-attached-text-icon">
                {BrandLogo ? <BrandLogo /> : <FileTextIcon />}
              </span>
              <span className="tilde-chat-attached-text-title">{title}</span>
            </button>
          </HoverCard>
        );
      })}
    </div>
  );
}
