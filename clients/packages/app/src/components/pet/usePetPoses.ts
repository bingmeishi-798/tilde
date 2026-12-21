import {
  getNativeBridge,
  type DesktopPetPose,
  type TildeNativeBridge,
} from "@tilde/native-bridge";
import { uiClock } from "@tilde/ui/clock";
import { useEffect, useState } from "react";

export function requestPetPoses(bridge: TildeNativeBridge, text: string): void {
  if (bridge.platform !== "electron") return;
  const prompt = text.trim().slice(0, 1_600);
  if (prompt) void bridge.desktopPet.pose({ text: prompt }).catch(() => undefined);
}

type PoseStep = { poses: DesktopPetPose[]; index: number; gap: boolean };

export function usePetPoses(paused = false): DesktopPetPose | null {
  const [step, setStep] = useState<PoseStep | null>(null);
  useEffect(() => {
    const pet = getNativeBridge().desktopPet;
    const offSequence = pet.onPoseSequence((poses) => {
      setStep(poses.length ? { poses, index: 0, gap: false } : null);
    });
    const offChanged = pet.onChanged(({ visible }) => {
      if (!visible) setStep(null);
    });
    return () => {
      offSequence();
      offChanged();
    };
  }, []);
  useEffect(() => {
    if (!step || paused) return;
    const { poses, index, gap } = step;
    const duration = gap ? 180 : poses[index] === "blinking" ? 500 : 3_200;
    return uiClock.after(duration, () => {
      setStep((current) => {
        if (current !== step) return current;
        if (index + 1 === poses.length) return null;
        if (!gap && poses[index + 1] === poses[index]) return { ...step, gap: true };
        return { poses, index: index + 1, gap: false };
      });
    });
  }, [paused, step]);
  return paused || !step ? null : step.gap ? "idle" : (step.poses[step.index] ?? null);
}
