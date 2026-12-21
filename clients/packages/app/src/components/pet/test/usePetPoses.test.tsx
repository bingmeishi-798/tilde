import type { DesktopPetPose } from "@tilde/native-bridge";
import { createNativeBridgeMock } from "@tilde/test-utils/native-bridge";
import { act, renderHook } from "@tilde/test-utils/render";
import { afterEach, expect, it, vi } from "vitest";
import { usePetPoses } from "../usePetPoses";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function listenForPoses(paused = false) {
  let play!: (poses: DesktopPetPose[]) => void;
  vi.stubGlobal(
    "tildeNative",
    createNativeBridgeMock({
      desktopPet: {
        onPoseSequence: (listener) => {
          play = listener;
          return () => undefined;
        },
      },
    })
  );
  return {
    ...renderHook(usePetPoses, { initialProps: paused }),
    play: (poses: DesktopPetPose[]) => act(() => play(poses)),
  };
}

it("holds each received pose and visibly releases a blink before repeating it", () => {
  vi.useFakeTimers();
  const { result, play } = listenForPoses();
  play(["proud", "blinking", "blinking", "sleeping"]);
  expect(result.current).toBe("proud");
  act(() => vi.advanceTimersByTime(3_199));
  expect(result.current).toBe("proud");
  act(() => vi.advanceTimersByTime(1));
  expect(result.current).toBe("blinking");
  act(() => vi.advanceTimersByTime(500));
  expect(result.current).toBe("idle");
  act(() => vi.advanceTimersByTime(180));
  expect(result.current).toBe("blinking");
  act(() => vi.advanceTimersByTime(500));
  expect(result.current).toBe("sleeping");
  act(() => vi.advanceTimersByTime(3_200));
  expect(result.current).toBeNull();
});

it("saves a requested pose for after the Router completes its reply", () => {
  vi.useFakeTimers();
  const { result, play, rerender } = listenForPoses(true);
  play(["proud"]);
  act(() => vi.advanceTimersByTime(40_000));
  expect(result.current).toBeNull();
  rerender(false);
  expect(result.current).toBe("proud");
  act(() => vi.advanceTimersByTime(3_200));
  expect(result.current).toBeNull();
});

it("replaces unfinished playback when a new sequence arrives", () => {
  vi.useFakeTimers();
  const { result, play } = listenForPoses();
  play(["thinking", "sleeping"]);
  expect(result.current).toBe("thinking");
  act(() => vi.advanceTimersByTime(1_000));
  play(["happy"]);
  expect(result.current).toBe("happy");
  act(() => vi.advanceTimersByTime(2_200));
  expect(result.current).toBe("happy");
  act(() => vi.advanceTimersByTime(1_000));
  expect(result.current).toBeNull();
});
