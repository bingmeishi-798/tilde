import { useEffect, useState, type CSSProperties } from "react";
import { uiClock, type CancelUiTimer } from "@tilde/ui/clock";
import { useTildeMessages } from "@tilde/i18n/react";
import { PetSleepPicture } from "./PetSleepPicture";
import type { PetMood } from "./mood";
import surprised from "./expressions/惊讶-张嘴.png";
import angry from "./expressions/生气-战斗.png";
import thinking from "./expressions/思考-托腮.png";
import proud from "./expressions/眨眼-得意.png";

const blinkEveryMs = { max: 6_200, min: 2_800 } as const;
const sleepAfterMs = 45_000;
const hoverActions = ["blinking", "sway", "hop"] as const;
const expressions: Partial<Record<PetMood, string>> = {
  angry,
  proud,
  surprised,
  thinking,
};

export function PetStage({
  audioLevel,
  awake,
  blinkImageDataUrl,
  caption,
  happyImageDataUrl,
  imageDataUrl,
  mouthImageDataUrl,
  mood,
  name,
  onOpen,
  onToggle,
  performing = false,
  size,
}: {
  audioLevel: number;
  awake: boolean;
  blinkImageDataUrl: string | null;
  caption: string;
  happyImageDataUrl: string | null;
  imageDataUrl: string | null;
  mouthImageDataUrl: string | null;
  mood: PetMood;
  name: string;
  onOpen(): void;
  onToggle(): void;
  performing?: boolean;
  size: number;
}) {
  const m = useTildeMessages();
  const [action, setAction] = useState<(typeof hoverActions)[number] | null>(null);
  const [hovered, setHovered] = useState(false);
  const [sleeping, setSleeping] = useState(false);
  const builtIn = happyImageDataUrl !== null;
  const standby = builtIn && !awake;
  const interacting = awake || hovered;
  const resting = !interacting && (builtIn || sleeping);

  useEffect(() => {
    setSleeping(false);
    if (builtIn || interacting || mood !== "idle") return;
    return uiClock.after(sleepAfterMs, () => setSleeping(true));
  }, [builtIn, interacting, mood]);

  useEffect(() => {
    setAction(null);
    if (mood !== "idle" || performing || resting) return;
    let timer: CancelUiTimer;
    const schedule = () => {
      const wait =
        blinkEveryMs.min + Math.random() * (blinkEveryMs.max - blinkEveryMs.min);
      timer = uiClock.after(wait, gesture);
    };
    const gesture = () => {
      const next = hovered
        ? hoverActions[Math.floor(Math.random() * hoverActions.length)]!
        : Math.random() < 0.8
          ? "blinking"
          : "sway";
      setAction(next);
      timer = uiClock.after(next === "blinking" ? 180 : 700, () => {
        setAction(null);
        schedule();
      });
    };
    if (hovered) gesture();
    else schedule();
    return () => timer();
  }, [hovered, mood, performing, resting]);

  const stageMood =
    mood !== "idle"
      ? mood
      : resting
        ? "sleeping"
        : !performing && action === "blinking"
          ? "blinking"
          : "idle";
  const sleepingPicture = builtIn && stageMood === "sleeping";
  const joggingPicture = builtIn && stageMood === "jogging";
  const closedEyes =
    !sleepingPicture && (stageMood === "blinking" || stageMood === "sleeping");
  const expression = happyImageDataUrl ? expressions[stageMood] : undefined;
  const picture =
    expression ??
    (mood === "happy" && happyImageDataUrl
      ? happyImageDataUrl
      : closedEyes && blinkImageDataUrl
        ? blinkImageDataUrl
        : imageDataUrl);

  return (
    <div
      className="pet-stage"
      data-idle-action={stageMood === "idle" && !performing ? action : undefined}
      data-mood={stageMood}
      style={
        {
          "--pet-size": `${size}px`,
          "--pet-voice-level": String(Math.min(1, Math.max(0, audioLevel))),
        } as CSSProperties
      }
    >
      {caption && mood !== "speaking" ? (
        <button
          aria-label={m.pet_chat_read_reply()}
          className="pet-bubble pet-hit"
          onClick={onOpen}
          type="button"
        >
          <span>{caption}</span>
          <small>{m.pet_chat_read_reply()}</small>
        </button>
      ) : null}
      <button
        aria-label={name}
        className="pet-figure pet-hit"
        data-built-in={builtIn}
        data-jog-picture={joggingPicture || undefined}
        data-sleep-picture={sleepingPicture || undefined}
        data-standby={standby && mood === "idle" ? true : undefined}
        data-expression={expression ? stageMood : undefined}
        data-blink-frame={closedEyes && blinkImageDataUrl ? "true" : "false"}
        data-blinking={closedEyes ? "true" : "false"}
        onClick={(event) => {
          if (event.detail === 0) onToggle();
        }}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse" && event.buttons === 0) setHovered(true);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setHovered(false);
        }}
        type="button"
      >
        <span aria-hidden className="pet-visual">
          {joggingPicture ? (
            <span className="pet-jog-picture" />
          ) : sleepingPicture ? (
            <PetSleepPicture />
          ) : picture ? (
            <img alt="" className="pet-picture" draggable={false} src={picture} />
          ) : null}
          {mood === "thinking" ? (
            <span className="pet-thought">
              <i />
              <i />
              <i />
            </span>
          ) : null}
          {mood === "happy" || mood === "proud" ? (
            <span className="pet-sparkles">
              <i>♥</i>
              <i>✦</i>
              <i>♥</i>
              <i>✦</i>
              <i>♥</i>
            </span>
          ) : null}
          {stageMood === "sleeping" && !sleepingPicture ? (
            <span className="pet-sleep">Zz</span>
          ) : null}
          {mouthImageDataUrl && !sleepingPicture && !joggingPicture ? (
            <img
              alt=""
              className="pet-picture pet-mouth"
              draggable={false}
              src={mouthImageDataUrl}
            />
          ) : null}
        </span>
      </button>
      {mood === "listening" ? (
        <span aria-hidden className="pet-listening-ring" />
      ) : null}
    </div>
  );
}
