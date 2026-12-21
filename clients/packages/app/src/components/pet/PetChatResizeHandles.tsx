import { useTildeMessages } from "@tilde/i18n/react";
import type { TildeNativeBridge } from "@tilde/native-bridge";
import { uiClock, type CancelUiTimer } from "@tilde/ui/clock";
import { useEffect, useRef, type PointerEvent } from "react";

const edges = ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const;
const keyboardDeltas: Readonly<Partial<Record<string, [number, number]>>> = {
  ArrowDown: [0, 16],
  ArrowLeft: [-16, 0],
  ArrowRight: [16, 0],
  ArrowUp: [0, -16],
};
type Edge = (typeof edges)[number];
type Size = { width: number; height: number };
export type PetPanelResize = Pick<
  Parameters<TildeNativeBridge["desktopPet"]["resize"]>[0],
  "anchor" | "width" | "height"
>;

function resizeFrom(edge: Edge, size: Size, dx: number, dy: number): PetPanelResize {
  const west = edge.includes("w");
  const north = edge.includes("n");
  const south = edge.includes("s");
  const horizontal = west || edge.includes("e");
  return {
    anchor: `${south ? "top" : "bottom"}-${west ? "right" : "left"}`,
    width: horizontal
      ? Math.min(1_600, Math.max(320, Math.round(size.width + (west ? -dx : dx))))
      : size.width,
    height:
      north || south
        ? Math.min(1_600, Math.max(360, Math.round(size.height + (north ? -dy : dy))))
        : size.height,
  };
}

export function PetChatResizeHandles({
  onResize,
}: {
  onResize(size: PetPanelResize): void;
}) {
  const m = useTildeMessages();
  const drag = useRef<
    (Size & { edge: Edge; pointer: number; x: number; y: number }) | null
  >(null);
  const frame = useRef<CancelUiTimer | undefined>(undefined);
  const pending = useRef<PetPanelResize | undefined>(undefined);
  useEffect(() => () => frame.current?.(), []);

  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (!start || event.pointerId !== start.pointer) return;
    pending.current = resizeFrom(
      start.edge,
      start,
      event.screenX - start.x,
      event.screenY - start.y
    );
    frame.current ??= uiClock.frame(() => {
      frame.current = undefined;
      if (pending.current) onResize(pending.current);
    });
  };

  const finish = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (!start || event.pointerId !== start.pointer) return;
    drag.current = null;
    frame.current?.();
    frame.current = undefined;
    pending.current = undefined;
    if (event.type === "pointerup") {
      onResize(
        resizeFrom(start.edge, start, event.screenX - start.x, event.screenY - start.y)
      );
    }
  };

  return edges.map((edge) => (
    <button
      key={edge}
      aria-hidden={edge !== "se" || undefined}
      aria-label={edge === "se" ? m.pet_chat_resize() : undefined}
      className="pet-resize-grip"
      data-edge={edge}
      tabIndex={edge === "se" ? 0 : -1}
      title={edge === "se" ? m.pet_chat_resize() : undefined}
      type="button"
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          edge,
          height: window.innerHeight,
          pointer: event.pointerId,
          width: window.innerWidth,
          x: event.screenX,
          y: event.screenY,
        };
      }}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onKeyDown={(event) => {
        const delta = keyboardDeltas[event.key];
        if (!delta || drag.current) return;
        event.preventDefault();
        onResize(
          resizeFrom(
            "se",
            { width: window.innerWidth, height: window.innerHeight },
            ...delta
          )
        );
      }}
    />
  ));
}
