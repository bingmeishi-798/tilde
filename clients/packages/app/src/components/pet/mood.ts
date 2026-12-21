import type { DesktopPetReaction } from "@tilde/native-bridge";

export type PetMood =
  | "idle"
  | "blinking"
  | "listening"
  | "thinking"
  | "jogging"
  | "speaking"
  | "sleeping"
  | DesktopPetReaction;
