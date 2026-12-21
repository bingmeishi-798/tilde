import { uiClock, type CancelUiTimer } from "@tilde/ui/clock";
import { useEffect, useRef, useState } from "react";
import sleeping from "./expressions/sleeping.png";

const imageWidth = 1280;
const imageHeight = 640;
const breathingPeriodMs = 4_400;

type BreathingArea = {
  center: [number, number];
  radius: [number, number];
  anchor: [number, number];
  stretch: [number, number];
};

// The bubble grows away from the nostril. The mouth opens mostly vertically.
// Coordinates are measured in the source illustration.
const breathingAreas: BreathingArea[] = [
  { center: [526, 369], radius: [74, 53], anchor: [587, 370], stretch: [0.36, 0.45] },
  { center: [647, 396], radius: [47, 42], anchor: [647, 395], stretch: [0.16, 0.62] },
];

function breathingPatch(context: CanvasRenderingContext2D, area: BreathingArea) {
  const [rx, ry] = area.radius;
  const left = area.center[0] - rx;
  const top = area.center[1] - ry;
  const [anchorX, anchorY] = [area.anchor[0] - left, area.anchor[1] - top];
  const source = context.getImageData(left, top, rx * 2, ry * 2);
  const frame = context.createImageData(source);
  frame.data.set(source.data);
  const dx = new Float32Array(source.width * source.height);
  const dy = new Float32Array(dx.length);
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      const i = y * source.width + x;
      const edge = Math.max(0, 1 - ((x - rx) / rx) ** 2 - ((y - ry) / ry) ** 2);
      // Fade to the original image smoothly at the perimeter of each patch.
      dx[i] = edge ** 2 * (x - anchorX) * area.stretch[0];
      dy[i] = edge ** 2 * (y - anchorY) * area.stretch[1];
    }
  }

  return (breath: number) => {
    const { width, height, data } = source;
    for (let i = 0; i < dx.length; i++) {
      if (dx[i] === 0 && dy[i] === 0) continue;
      const x = Math.max(0, Math.min(width - 1, (i % width) - breath * dx[i]!));
      const y = Math.max(
        0,
        Math.min(height - 1, Math.floor(i / width) - breath * dy[i]!)
      );
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const x1 = Math.min(x0 + 1, width - 1);
      const y1 = Math.min(y0 + 1, height - 1);
      const fx = x - x0;
      const fy = y - y0;
      for (let channel = 0; channel < 4; channel++) {
        const upper =
          data[(y0 * width + x0) * 4 + channel]! * (1 - fx) +
          data[(y0 * width + x1) * 4 + channel]! * fx;
        const lower =
          data[(y1 * width + x0) * 4 + channel]! * (1 - fx) +
          data[(y1 * width + x1) * 4 + channel]! * fx;
        frame.data[i * 4 + channel] = upper * (1 - fy) + lower * fy;
      }
    }
    context.putImageData(frame, left, top);
  };
}

export function PetSleepPicture() {
  const picture = useRef<HTMLImageElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [animated, setAnimated] = useState(false);

  useEffect(() => {
    const image = picture.current!;
    const surface = canvas.current!;
    const view = surface.ownerDocument.defaultView;
    const motion = view?.matchMedia?.("(prefers-reduced-motion: reduce)");
    let cancel: CancelUiTimer | undefined;
    const start = () => {
      cancel?.();
      if (motion?.matches || !image.naturalWidth) {
        setAnimated(false);
        return;
      }
      const context = surface.getContext("2d", { willReadFrequently: true });
      if (!context) return;
      context.clearRect(0, 0, imageWidth, imageHeight);
      context.drawImage(image, 0, 0, imageWidth, imageHeight);
      const patches = breathingAreas.map((area) => breathingPatch(context, area));
      setAnimated(true);
      const started = uiClock.monotonic();
      let previous = started;
      const frame = (time: number) => {
        if (time - previous >= 30) {
          previous = time;
          const breath = Math.sin((2 * Math.PI * (time - started)) / breathingPeriodMs);
          for (const draw of patches) draw(breath);
        }
        cancel = uiClock.frame(frame, view);
      };
      cancel = uiClock.frame(frame, view);
    };
    image.addEventListener("load", start);
    motion?.addEventListener("change", start);
    start();
    return () => {
      cancel?.();
      image.removeEventListener("load", start);
      motion?.removeEventListener("change", start);
    };
  }, []);

  return (
    <>
      <img
        alt=""
        className="pet-picture"
        draggable={false}
        ref={picture}
        src={sleeping}
        style={{ visibility: animated ? "hidden" : undefined }}
      />
      <canvas
        aria-hidden
        className="pet-sleep-picture"
        height={imageHeight}
        hidden={!animated}
        ref={canvas}
        width={imageWidth}
      />
    </>
  );
}
