import { createContext, useContext } from "react";
import type { SessionProductLease } from "@tilde/session-contract";
import type { TildeApiSessionTransport } from "../session/controller";

export type TildeAuthContextValue = {
  apiBaseUrl: string;
  avatarRevision?: string;
  authenticated: boolean;
  /**
   * Present only for a guest Session: ends it so the next sign-in imports
   * the guest chat. Rejects with a displayable error.
   */
  beginGuestSignUp?: () => Promise<void>;
  /**
   * A guest Session has only its Router chat. Its placeholder email is never
   * shown; `userDisplayName` carries the localized guest name.
   */
  isGuest?: boolean;
  productLease: SessionProductLease;
  sessionSignal: AbortSignal;
  sessionTransport: TildeApiSessionTransport;
  signOut: () => void;
  userId?: string;
  userDisplayName?: string;
  userEmail: string;
};

export const TildeAuthContext = createContext<TildeAuthContextValue | undefined>(
  undefined
);

export function useTildeAuth() {
  const value = useContext(TildeAuthContext);
  if (!value) {
    throw new Error("useTildeAuth must be used inside TildeAuthGate.");
  }
  return value;
}

/** True inside a guest Session; false outside TildeAuthGate. */
export function useIsGuestSession() {
  return useContext(TildeAuthContext)?.isGuest === true;
}
