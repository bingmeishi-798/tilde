import { useTildeMessages } from "@tilde/i18n/react";
import { getNativeBridge } from "@tilde/native-bridge";
import type { SessionProductLease } from "@tilde/session-contract";
import { uiClock } from "@tilde/ui/clock";
import { Button } from "@tilde/ui/components/Button";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ConversationViewActions } from "../chat/conversation/ConversationView";
import type { ConversationViewState } from "../chat/composer/conversationDraft";
import { voiceReply } from "./localVoiceReply";

type Phase = "idle" | "listening" | "waiting" | "speaking" | "paused" | "stopping";

export function LocalVoiceConversation({
  state,
  send,
  session,
}: {
  state: ConversationViewState;
  send: ConversationViewActions["send"];
  session: SessionProductLease | undefined;
}) {
  const bridge = getNativeBridge().localVoice;
  const messages = useTildeMessages();
  const [available, setAvailable] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [feedback, setFeedback] = useState("");
  const [streamed, setStreamed] = useState("");
  const [question, setQuestion] = useState<{ id: string; generation: number }>();
  const generation = useRef(0);
  const active = useRef(false);
  const reading = useRef<string | undefined>(undefined);

  useEffect(() => {
    let mounted = true;
    void bridge.status().then(
      (status) => {
        if (mounted) setAvailable(status.available);
      },
      () => undefined
    );
    const dispose = () => {
      mounted = false;
      generation.current++;
      if (active.current) void bridge.stop().catch(() => undefined);
    };
    return dispose;
  }, [bridge]);

  // The turn's words as Main hears them; the command answers with the final words at the pause.
  useEffect(() => bridge.onPartial(({ text }) => setStreamed(text)), [bridge]);

  const pause = useCallback((reason: string) => {
    generation.current++;
    active.current = false;
    setQuestion(undefined);
    setStreamed("");
    setFeedback(reason);
    setPhase("paused");
  }, []);

  const listen = useCallback(
    async (epoch: number) => {
      setQuestion(undefined);
      setStreamed("");
      setFeedback("");
      setPhase("listening");
      if (!session) {
        pause(messages.local_voice_error());
        return;
      }
      try {
        const { text } = await bridge.listen({ session });
        if (epoch !== generation.current) return;
        setStreamed("");
        if (!text.trim()) {
          pause(messages.local_voice_silence());
          return;
        }
        const id = crypto.randomUUID();
        setQuestion({ id, generation: epoch });
        setPhase("waiting");
        await send(text, { consumeDraft: false, clientRequestId: id });
      } catch {
        if (epoch === generation.current) pause(messages.local_voice_error());
      }
    },
    [bridge, messages, pause, send, session]
  );

  useEffect(() => {
    if (phase !== "waiting" || !question) return;
    return uiClock.after(90_000, () => pause(messages.local_voice_reply_timeout()));
  }, [messages, pause, phase, question]);

  useEffect(() => {
    if (
      phase !== "waiting" ||
      !question ||
      question.generation !== generation.current ||
      reading.current === question.id
    )
      return;
    if (state.reply?.failed || state.reply?.timedOut) {
      pause(messages.local_voice_reply_timeout());
      return;
    }
    if (state.reply?.coming || state.reply?.streaming) return;
    const answer = voiceReply(state.serverMessages, question.id);
    if (!answer) return;
    reading.current = question.id;
    setPhase("speaking");
    void bridge.speak({ text: answer.slice(0, 8000) }).then(
      () => {
        if (question.generation === generation.current)
          void listen(question.generation);
      },
      () => {
        if (question.generation === generation.current)
          pause(messages.local_voice_error());
      }
    );
  }, [
    bridge,
    listen,
    messages,
    pause,
    phase,
    question,
    state.reply,
    state.serverMessages,
  ]);

  async function stop(next: "paused" | "idle") {
    const epoch = ++generation.current;
    setQuestion(undefined);
    setStreamed("");
    setPhase("stopping");
    setFeedback("");
    try {
      await bridge.stop();
    } finally {
      if (epoch === generation.current) {
        active.current = false;
        setPhase(next);
      }
    }
  }

  if (!available || !session) return null;
  const isActive = phase === "listening" || phase === "waiting" || phase === "speaking";
  const status = {
    idle: "",
    listening: messages.local_voice_listening(),
    waiting: messages.local_voice_waiting(),
    speaking: messages.local_voice_speaking(),
    paused: messages.local_voice_paused(),
    stopping: messages.local_voice_stopping(),
  }[phase];
  return (
    <div className="flex flex-wrap items-center gap-xs">
      {phase === "idle" || phase === "paused" ? (
        <Button
          hierarchy="secondary-gray"
          isDisabled={state.reply?.coming === true || state.reply?.streaming === true}
          onPress={() => {
            if (active.current) return;
            active.current = true;
            setFeedback("");
            void listen(++generation.current);
          }}
          size="sm"
        >
          {phase === "idle"
            ? messages.local_voice_start()
            : messages.local_voice_resume()}
        </Button>
      ) : null}
      {isActive && (
        <Button
          hierarchy="secondary-gray"
          size="sm"
          onPress={() => void stop("paused").catch(() => undefined)}
        >
          {messages.local_voice_pause()}
        </Button>
      )}
      {(isActive || phase === "paused") && (
        <Button
          hierarchy="secondary-gray"
          size="sm"
          onPress={() => void stop("idle").catch(() => undefined)}
        >
          {messages.local_voice_end()}
        </Button>
      )}
      {status && (
        <output className="text-sm text-secondary">
          {feedback || streamed || status}
        </output>
      )}
    </div>
  );
}
