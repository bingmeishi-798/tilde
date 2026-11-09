import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { installNativeBridgeMock } from "@tilde/test-utils/native-bridge";
import { beforeEach, describe, expect, it } from "vitest";
import { TildeAuthContext, type TildeAuthContextValue } from "../../auth-context";
import { defaultTildeClientSettings } from "@tilde/native-bridge";
import { TildeWebClientSettingsProvider } from "../../tildeClientSettings";
import { holdOnboardingOpen } from "../onboardingPresence";
import { useOnboardingAhead } from "../useOnboardingAhead";

function signedIn(userId: string, completed: string[]) {
  const settings = {
    ...defaultTildeClientSettings,
    onboardingCompletedUserIds: completed,
  };
  const auth = { userId } as unknown as TildeAuthContextValue;
  return ({ children }: { children: ReactNode }) => (
    <TildeWebClientSettingsProvider initialSettings={settings}>
      <TildeAuthContext.Provider value={auth}>{children}</TildeAuthContext.Provider>
    </TildeWebClientSettingsProvider>
  );
}

describe("useOnboardingAhead", () => {
  beforeEach(() => {
    installNativeBridgeMock({ platform: "electron" });
  });

  it("holds an account that has not finished the onboarding, before it has opened", () => {
    const { result } = renderHook(useOnboardingAhead, {
      wrapper: signedIn("usr_new", ["usr_other"]),
    });
    expect(result.current).toBe(true);
  });

  it("lets an account that finished the onboarding through", () => {
    const { result } = renderHook(useOnboardingAhead, {
      wrapper: signedIn("usr_done", ["usr_done"]),
    });
    expect(result.current).toBe(false);
  });

  it("holds nothing back on the web, where the intro card leaves the product usable", () => {
    installNativeBridgeMock({ platform: "web" });
    const { result } = renderHook(useOnboardingAhead, {
      wrapper: signedIn("usr_new", []),
    });
    expect(result.current).toBe(false);
  });

  it("counts only an open onboarding outside a signed-in session", () => {
    const { result } = renderHook(useOnboardingAhead);
    expect(result.current).toBe(false);
    let release!: () => void;
    act(() => {
      release = holdOnboardingOpen();
    });
    expect(result.current).toBe(true);
    act(() => release());
    expect(result.current).toBe(false);
  });
});
