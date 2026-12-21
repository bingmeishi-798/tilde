import { Button } from "@tilde/ui/components/Button";
import { PinIcon, WindowCloseIcon } from "@tilde/ui/components/icons";
import { ScrollArea } from "@tilde/ui/components/scroll-area";
import { MarkdownStream } from "@tilde/ui/components/markdown-stream";
import { useTildeMessages } from "@tilde/i18n/react";
import type { ChatAssistantDraft, ChatMessage } from "@tilde/chat-contract";
import { defaultDesktopPetWakeWord } from "@tilde/native-bridge";
import { useLayoutEffect, useRef, useState } from "react";
import { PetChatResizeHandles, type PetPanelResize } from "./PetChatResizeHandles";
import type { PetResponsePhase } from "./usePetResponsePose";
import type { PetVoiceState } from "./usePetVoice";

function messageText(message: ChatMessage): string {
  return (message.text || message.notice?.preview || "").trim();
}

export function PetChatPanel({
  draft,
  error,
  loading,
  messages,
  name,
  onClose,
  onResize,
  onSend,
  onStartVoice,
  onStopVoice,
  onTogglePin,
  pinned = true,
  responsePhase = null,
  voice,
  wakeWord = defaultDesktopPetWakeWord,
}: {
  draft: ChatAssistantDraft | undefined;
  error: string | null;
  loading: boolean;
  messages: readonly ChatMessage[];
  name: string;
  onClose(): void;
  onResize?(size: PetPanelResize): void;
  onSend(text: string): void | Promise<void>;
  onStartVoice(): void;
  onStopVoice(): void;
  onTogglePin?(): void;
  pinned?: boolean;
  responsePhase?: PetResponsePhase | null;
  voice: PetVoiceState;
  wakeWord?: string;
}) {
  const m = useTildeMessages();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const followReply = useRef(true);
  const visible = messages.filter((message) => messageText(message) !== "").slice(-24);
  const followLatest = () => {
    const list = listRef.current;
    if (list && followReply.current) list.scrollTop = list.scrollHeight;
  };
  useLayoutEffect(followLatest, [messages, draft]);
  const voiceBusy =
    voice.phase === "connecting" ||
    voice.phase === "listening" ||
    voice.phase === "thinking" ||
    voice.phase === "speaking";
  const voiceLabel =
    voice.phase === "connecting"
      ? m.pet_voice_connecting()
      : voice.phase === "listening"
        ? m.pet_voice_listening()
        : voice.phase === "thinking"
          ? m.pet_voice_thinking()
          : voice.phase === "speaking"
            ? m.pet_voice_speaking()
            : m.pet_voice_hint({ word: wakeWord });
  const responseLabel = responsePhase
    ? {
        thinking: m.pet_chat_router_thinking,
        working: m.pet_chat_router_working,
        replying: m.pet_chat_router_replying,
        reconnecting: m.pet_chat_router_reconnecting,
        delayed: m.pet_chat_router_delayed,
      }[responsePhase]()
    : sending
      ? m.pet_chat_sending()
      : null;
  const send = async () => {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await onSend(value);
      setText((current) => (current === text ? "" : current));
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : m.pet_message_failed());
    } finally {
      setSending(false);
    }
  };
  const chatError = sendError ?? error ?? voice.error;
  return (
    <section className="pet-panel pet-hit" aria-label={name}>
      <header className="pet-panel-head">
        <div className="pet-panel-heading">
          <h1 className="pet-panel-name">{name}</h1>
          <output
            className="pet-panel-voice"
            data-phase={responseLabel === null ? voice.phase : undefined}
            data-router-phase={responsePhase ?? undefined}
          >
            {responseLabel ?? voiceLabel}
          </output>
        </div>
        {onTogglePin ? (
          <Button
            aria-label={m.pet_chat_pin()}
            aria-pressed={pinned}
            hierarchy={pinned ? "secondary-gray" : "tertiary-gray"}
            iconLeading={<PinIcon />}
            iconOnly
            size="sm"
            onPress={onTogglePin}
          />
        ) : null}
        <Button
          aria-label={m.pet_chat_close()}
          hierarchy="tertiary-gray"
          iconLeading={<WindowCloseIcon />}
          iconOnly
          size="sm"
          onPress={onClose}
        />
      </header>
      <ScrollArea
        className="pet-panel-scroll"
        edgeEffect="none"
        ref={listRef}
        scrollbarVisibility="hover"
        onContentResize={followLatest}
        onViewportResize={() => followLatest}
        onScroll={({ currentTarget }) => {
          followReply.current =
            currentTarget.scrollHeight -
              currentTarget.clientHeight -
              currentTarget.scrollTop <=
            24;
        }}
      >
        <div className="pet-panel-list">
          {loading && visible.length === 0 ? (
            <p className="pet-panel-note">{m.pet_chat_connecting()}</p>
          ) : null}
          {!loading && visible.length === 0 ? (
            <p className="pet-panel-note">{m.pet_chat_empty()}</p>
          ) : null}
          {visible.map((message) => {
            const mine = message.role === "user";
            return (
              <div
                className={mine ? "pet-panel-msg pet-panel-msg-user" : "pet-panel-msg"}
                key={message.messageId}
              >
                {mine ? (
                  messageText(message)
                ) : (
                  <MarkdownStream
                    animation="none"
                    content={messageText(message)}
                    final
                    showCursor={false}
                    streamId={message.messageId}
                  />
                )}
              </div>
            );
          })}
          {draft && draft.text.trim() !== "" ? (
            <div className="pet-panel-msg">
              <MarkdownStream
                animation="none"
                content={draft.text}
                final={draft.status === "completed"}
                showCursor={draft.status === "streaming"}
                smoothStreaming={false}
                streamId={draft.draftId}
              />
            </div>
          ) : null}
        </div>
      </ScrollArea>
      {voice.transcript && <p className="pet-panel-note">{voice.transcript}</p>}
      {chatError && <output className="pet-panel-error">{chatError}</output>}
      <div className="pet-panel-compose">
        <textarea
          aria-label={m.pet_chat_placeholder()}
          className="pet-panel-input"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void send();
            }
          }}
          placeholder={m.pet_chat_placeholder()}
          rows={1}
          value={text}
        />
        <Button
          hierarchy="primary"
          isDisabled={sending}
          size="sm"
          onPress={() => void send()}
        >
          {m.pet_chat_send()}
        </Button>
        {voiceBusy ? (
          <Button hierarchy="secondary-gray" size="sm" onPress={onStopVoice}>
            {m.pet_voice_stop()}
          </Button>
        ) : (
          <Button hierarchy="secondary-gray" size="sm" onPress={onStartVoice}>
            {m.pet_voice_start()}
          </Button>
        )}
      </div>
      {onResize && <PetChatResizeHandles onResize={onResize} />}
    </section>
  );
}
