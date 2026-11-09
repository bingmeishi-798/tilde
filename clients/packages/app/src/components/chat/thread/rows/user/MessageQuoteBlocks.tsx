import { useTildeMessages } from "@tilde/i18n/react";
import {
  aiInputMessageQuote,
  aiInputQuoteExcerpt,
  aiInputQuoteHoverCard,
  aiInputQuotePreview,
  aiInputQuotePreviewText,
  aiInputQuotePreviewTitle,
} from "@tilde/ui/components/ai-input";
import { HoverCard } from "@tilde/ui/components/hover-card";

/**
 * Passages the sender quoted from the thread. Each one shows the passage's
 * opening lines like the composer's staged quote chip, the whole text in the
 * identical hover card, and the tile's label carries it for screen readers
 * and keyboard focus.
 */
export function MessageQuoteBlocks({
  messageId,
  quotes,
}: {
  messageId: string;
  quotes: readonly string[];
}) {
  const messagesApi = useTildeMessages();
  if (quotes.length === 0) return null;

  return (
    <>
      {quotes.map((quote, index) => (
        <div
          className="tilde-chat-message-quote"
          data-testid="chat-message-quote"
          // Two identical quotes in one message are legitimate, so the
          // position is part of the identity.
          key={`${messageId}:quote:${index}`}
        >
          <HoverCard
            className={aiInputQuoteHoverCard}
            content={
              <div className={aiInputQuotePreview}>
                <strong className={aiInputQuotePreviewTitle}>
                  {messagesApi.ui_ai_quoted_text()}
                </strong>
                <p className={aiInputQuotePreviewText}>{quote}</p>
              </div>
            }
            placement="top start"
          >
            <button
              aria-label={messagesApi.ui_ai_quoted_text_named({ text: quote })}
              className={aiInputMessageQuote}
              type="button"
            >
              <span aria-hidden className={aiInputQuoteExcerpt}>
                {quote}
              </span>
            </button>
          </HoverCard>
        </div>
      ))}
    </>
  );
}
