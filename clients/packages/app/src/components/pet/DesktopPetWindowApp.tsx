import {
  defaultDesktopPetWakeWord,
  getNativeBridge,
  type DesktopPetReaction,
  type DesktopPetState,
} from "@tilde/native-bridge";
import { uiClock, type CancelUiTimer } from "@tilde/ui/clock";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { PetChatPanel } from "./PetChatPanel";
import { PetStage } from "./PetStage";
import { plainSpeech } from "./plainSpeech";
import { usePetChat } from "./usePetChat";
import { requestPetPoses, usePetPoses } from "./usePetPoses";
import { usePetResponsePose } from "./usePetResponsePose";
import { usePetVoice } from "./usePetVoice";
import "./pet.css";

const bridge = () => getNativeBridge();
const expanded = { height: 680, width: 460 } as const;
type WindowResize = Parameters<ReturnType<typeof bridge>["desktopPet"]["resize"]>[0];

/** The corner the window grows from: its own side, so the pet stays near it. */
function anchorFor(bounds: { width: number; x: number } | undefined) {
  const view = window.screen;
  const center = (bounds?.x ?? window.screenX) + (bounds?.width ?? 0) / 2;
  const left = (view as Screen & { availLeft?: number }).availLeft ?? 0;
  const middle = left + view.availWidth / 2;
  return center < middle ? "bottom-left" : ("bottom-right" as const);
}

function collapsedSize(size: number) {
  return { height: size + 96, width: size + 80 };
}

export function DesktopPetWindowApp() {
  const chat = usePetChat();
  const [name, setName] = useState("小猪");
  const [wakeWord, setWakeWord] = useState(defaultDesktopPetWakeWord);
  const [size, setSize] = useState(220);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [blinkImageDataUrl, setBlinkImageDataUrl] = useState<string | null>(null);
  const [happyImageDataUrl, setHappyImageDataUrl] = useState<string | null>(null);
  const [mouthImageDataUrl, setMouthImageDataUrl] = useState<string | null>(null);
  const [pinned, setPinned] = useState(true);
  const [imageVersion, setImageVersion] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [reaction, setReaction] = useState<DesktopPetReaction | null>(null);
  const [pendingReaction, setPendingReaction] = useState<DesktopPetReaction | null>(
    null
  );
  const responsePose = usePetResponsePose(chat.response);
  const responding = responsePose !== null;
  const requestedPose = usePetPoses(responding);

  const sendMessage = chat.send;
  const send = useCallback(
    (text: string, id: string) => {
      requestPetPoses(bridge(), text);
      return sendMessage(text, id);
    },
    [sendMessage]
  );
  const voice = usePetVoice({ ...chat, send });

  const interactiveRef = useRef<boolean | undefined>(undefined);
  const expandedAnchor = useRef<ReturnType<typeof anchorFor> | undefined>(undefined);
  const expandedSize = useRef<{ height: number; width: number }>(expanded);
  const resizeVersion = useRef(0);
  const boundsRef = useRef<
    { height: number; width: number; x: number; y: number } | undefined
  >(undefined);
  const dragRef = useRef<{
    bounds: { x: number; y: number };
    margins: { bottom: number; left: number; right: number; top: number } | undefined;
    moved: boolean;
    pointer: number;
    screenX: number;
    screenY: number;
  } | null>(null);
  const moveFrame = useRef<CancelUiTimer | undefined>(undefined);
  const pendingMove = useRef<{ x: number; y: number } | null>(null);
  const lastReply = useRef<string | null | undefined>(undefined);
  const reactionTimer = useRef<CancelUiTimer | undefined>(undefined);

  useEffect(() => {
    const apply = (state: DesktopPetState) => {
      setName(state.name);
      setWakeWord(state.wakeWord ?? defaultDesktopPetWakeWord);
      setSize(state.size);
      setPinned(state.pinned);
      setImageVersion(state.imageVersion);
      boundsRef.current = state.bounds ?? boundsRef.current;
    };
    const off = bridge().desktopPet.onChanged(apply);
    void bridge()
      .desktopPet.status()
      .then(apply)
      .catch(() => undefined);
    return () => {
      off();
      lastReply.current = undefined;
      moveFrame.current?.();
      reactionTimer.current?.();
    };
  }, []);

  useEffect(() => {
    let current = true;
    void bridge()
      .desktopPet.image()
      .then((image) => {
        if (!current) return;
        setImageDataUrl(image.dataUrl);
        setBlinkImageDataUrl(image.blinkDataUrl);
        setHappyImageDataUrl(image.happyDataUrl);
        setMouthImageDataUrl(image.mouthDataUrl);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [imageVersion]);

  const setInteractive = useCallback((interactive: boolean) => {
    if (interactiveRef.current === interactive) return;
    interactiveRef.current = interactive;
    void bridge()
      .desktopPet.setInteractive({ interactive })
      .catch(() => {
        interactiveRef.current = undefined;
      });
  }, []);

  useEffect(() => setInteractive(open), [open, setInteractive]);

  const resizeWindow = useCallback((input: WindowResize) => {
    const version = ++resizeVersion.current;
    void bridge()
      .desktopPet.resize(input)
      .then((state) => {
        if (version !== resizeVersion.current || !state.bounds) return;
        boundsRef.current = state.bounds;
        if (input.preserveAnchor) {
          expandedSize.current = {
            height: state.bounds.height,
            width: state.bounds.width,
          };
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const anchor = expandedAnchor.current ?? anchorFor(boundsRef.current);
    expandedAnchor.current = open ? anchor : undefined;
    const dimensions = open ? expandedSize.current : collapsedSize(size);
    resizeWindow({ ...dimensions, anchor, expanded: open });
  }, [open, resizeWindow, size]);

  useEffect(() => {
    if (!chat.ready) return;
    const index = chat.messages.findLastIndex(
      (message) =>
        message.source === "server" &&
        message.actorType !== "system" &&
        (message.actorRole === "router" ||
          (message.actorRole === undefined && message.role === "assistant")) &&
        message.text.trim() !== ""
    );
    const reply = chat.messages[index];
    const id = reply?.messageId ?? null;
    const previous = lastReply.current;
    lastReply.current = id;
    if (previous === undefined || previous === id || !reply) return;
    setPendingReaction(null);
    setReaction(null);
    reactionTimer.current?.();
    const question = chat.messages
      .slice(0, index)
      .findLast(
        (message) =>
          message.source === "server" &&
          message.role === "user" &&
          (!reply.replyToMessageId || reply.replyToMessageId === message.messageId)
      );
    const summarize = (text: string) => {
      const content = plainSpeech(text);
      return content.length > 1_600
        ? `${content.slice(0, 960)} … ${content.slice(-636)}`
        : content;
    };
    const turn = {
      question: summarize(question?.text ?? ""),
      reply: summarize(reply.text),
    };
    if (!turn.question || !turn.reply) return;
    void bridge()
      .desktopPet.reaction(turn)
      .then((next) => {
        if (lastReply.current === id) setPendingReaction(next);
      })
      .catch(() => undefined);
  }, [chat.messages, chat.ready]);

  useEffect(() => {
    if (
      !pendingReaction ||
      responding ||
      voice.phase === "thinking" ||
      voice.phase === "speaking"
    )
      return;
    setReaction(pendingReaction);
    setPendingReaction(null);
    reactionTimer.current?.();
    reactionTimer.current = uiClock.after(3_200, () => setReaction(null));
  }, [pendingReaction, responding, voice.phase]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const figure =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>(".pet-figure")
        : null;
    if (!figure) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const horizontalSpace = window.innerWidth - figure.offsetWidth;
    const left = Math.floor(horizontalSpace / 2);
    dragRef.current = {
      bounds: {
        x: window.screenX,
        y: window.screenY,
      },
      margins: open
        ? undefined
        : {
            bottom: 0,
            left,
            right: horizontalSpace - left,
            top: window.innerHeight - figure.offsetHeight,
          },
      moved: false,
      pointer: event.pointerId,
      screenX: event.screenX,
      screenY: event.screenY,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    const dx = event.screenX - drag.screenX;
    const dy = event.screenY - drag.screenY;
    if (!drag.moved && Math.hypot(dx, dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    pendingMove.current = {
      x: Math.round(drag.bounds.x + dx),
      y: Math.round(drag.bounds.y + dy),
    };
    if (moveFrame.current !== undefined) return;
    moveFrame.current = uiClock.frame(() => {
      moveFrame.current = undefined;
      const next = pendingMove.current;
      if (!next) return;
      void bridge()
        .desktopPet.move(next)
        .then((state) => {
          boundsRef.current = state.bounds ?? boundsRef.current;
        })
        .catch(() => undefined);
    });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    dragRef.current = null;
    if (moveFrame.current !== undefined) {
      moveFrame.current();
      moveFrame.current = undefined;
    }
    if (drag.moved) {
      void bridge()
        .desktopPet.move({
          x: Math.round(drag.bounds.x + event.screenX - drag.screenX),
          y: Math.round(drag.bounds.y + event.screenY - drag.screenY),
          margins: drag.margins,
          snap: event.type !== "pointercancel",
        })
        .then((state) => {
          boundsRef.current = state.bounds ?? boundsRef.current;
          if (expandedAnchor.current)
            expandedAnchor.current = anchorFor(boundsRef.current);
        })
        .catch(() => undefined);
    } else if (event.type !== "pointercancel") {
      setOpen((value) => !value);
    }
    pendingMove.current = null;
  };

  const caption = voice.error || chat.error || "";
  const petMood =
    responsePose ??
    requestedPose ??
    (voice.mood !== "idle"
      ? voice.mood === "listening"
        ? (reaction ?? voice.mood)
        : voice.mood
      : (reaction ?? "idle"));
  const responsePhase =
    responsePose === "jogging" && chat.response?.phase === "thinking"
      ? "working"
      : (chat.response?.phase ?? null);

  return (
    <div
      className="pet-window"
      data-open={open ? "true" : "false"}
      onPointerMove={(event) => {
        const hit =
          event.target instanceof Element && event.target.closest(".pet-hit") !== null;
        setInteractive(dragRef.current !== null || hit);
      }}
      onPointerLeave={() => {
        if (!dragRef.current) setInteractive(false);
      }}
    >
      {open ? (
        <PetChatPanel
          draft={chat.draft}
          error={chat.error}
          loading={chat.loading}
          messages={chat.messages}
          name={name}
          onClose={() => setOpen(false)}
          onResize={(next) =>
            resizeWindow({ ...next, expanded: true, preserveAnchor: true })
          }
          onSend={(text) => send(text, crypto.randomUUID())}
          onStartVoice={voice.start}
          onStopVoice={voice.stop}
          onTogglePin={() => {
            void bridge()
              .desktopPet.configure({ pinned: !pinned })
              .catch(() => undefined);
          }}
          pinned={pinned}
          responsePhase={responsePhase}
          voice={voice}
          wakeWord={wakeWord}
        />
      ) : null}
      <div
        className="pet-drag"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <PetStage
          awake={open || requestedPose !== null}
          audioLevel={voice.audioLevel}
          blinkImageDataUrl={blinkImageDataUrl}
          caption={open ? "" : caption}
          happyImageDataUrl={happyImageDataUrl}
          imageDataUrl={imageDataUrl}
          mouthImageDataUrl={mouthImageDataUrl}
          mood={petMood}
          name={name}
          onOpen={() => setOpen(true)}
          onToggle={() => setOpen((value) => !value)}
          performing={requestedPose !== null}
          size={open ? Math.min(size, 148) : size}
        />
      </div>
    </div>
  );
}
