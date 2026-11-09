import { useContext } from "react";
import { TildeAuthContext } from "../auth-context";
import { needsDesktopApp } from "../DesktopAppPrompt";
import {
  useTildeClientSettingsPending,
  useOptionalTildeClientSettings,
} from "../tildeClientSettings";
import { useOnboardingOpen } from "./onboardingPresence";

/**
 * Whether the first-launch onboarding is still ahead of this account, or
 * covers the product now. It is ahead until the account's completion is
 * recorded, finished or closed by hand, and while that record is still
 * loading. So a reader that must wait for the onboarding holds back from its
 * first render, before the onboarding window has even opened (the product
 * mounts first). Outside a signed-in session, a guest's included, only an
 * open onboarding counts. The web has no onboarding, only an intro card
 * that leaves the product usable, so nothing waits for it there.
 */
export function useOnboardingAhead(): boolean {
  const open = useOnboardingOpen();
  const auth = useContext(TildeAuthContext);
  const settings = useOptionalTildeClientSettings();
  const settingsPending = useTildeClientSettingsPending();
  if (open) return true;
  if (!auth?.userId || auth.isGuest || !settings || needsDesktopApp()) return false;
  return settingsPending || !settings.onboardingCompletedUserIds.includes(auth.userId);
}
