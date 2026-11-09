import { isReducedMotionEnabled, subscribeToReducedMotion } from "@tilde/ui/tokens";
import { useSyncExternalStore } from "react";

const serverSnapshot = () => false;

/** The OS preference or Tilde's own reduced-motion setting, kept current. */
export function useReducedMotion() {
  return useSyncExternalStore(
    subscribeToReducedMotion,
    isReducedMotionEnabled,
    serverSnapshot
  );
}
