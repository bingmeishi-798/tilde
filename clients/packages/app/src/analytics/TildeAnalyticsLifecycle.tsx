import { useEffect, type ReactNode } from "react";
import { markTildeClientReady } from "./client";

/** A committed product root plus session resolution is the client-ready boundary. */
export function TildeAnalyticsLifecycle({ children }: { children: ReactNode }) {
  useEffect(markTildeClientReady, []);
  return children;
}
