import { act, render, screen, waitFor } from "@tilde/test-utils/render";
import { getActiveTildeConfig } from "@tilde/config";
import { installNativeBridgeMock } from "@tilde/test-utils/native-bridge";
import { Toaster, toast } from "@tilde/ui/components/toast";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  openUsageBillingSettings,
  OUT_OF_CREDITS_TOAST_ID,
  showOutOfCreditsToast,
} from "../outOfCredits";

// Sonner's store outlives each render, so every case dismisses what it raised.
describe("showOutOfCreditsToast", () => {
  const previousHash = window.location.hash;

  afterEach(() => {
    window.location.hash = previousHash;
    vi.unstubAllGlobals();
    act(() => {
      toast.dismissAll();
    });
  });

  it("opens the website for credit management from the desktop", () => {
    const openExternal = vi.fn(async () => ({ ok: true as const }));
    installNativeBridgeMock({ platform: "electron", shell: { openExternal } });

    openUsageBillingSettings();

    const url = new URL(
      "/#/settings?category=usage-billing",
      getActiveTildeConfig().webBaseUrl
    );
    expect(openExternal).toHaveBeenCalledWith({ url: url.href });
  });

  it("names the empty balance and leaves for billing from its one action", async () => {
    const user = userEvent.setup();
    render(<Toaster />);
    act(() => {
      showOutOfCreditsToast("en");
      // A second refusal replaces the toast instead of stacking another.
      showOutOfCreditsToast("en");
    });

    const toastShell = await screen.findByTestId(OUT_OF_CREDITS_TOAST_ID);
    expect(screen.getAllByTestId(OUT_OF_CREDITS_TOAST_ID)).toHaveLength(1);
    expect(toastShell).toHaveTextContent("Out of Tilde credits");
    expect(toastShell).toHaveTextContent(
      "This request is paid with Tilde credits. Add credits or change plan, then retry."
    );

    // A toast action does not close its toast on its own; this one must, or
    // the refusal would still be showing over the billing page it opened.
    await user.click(screen.getByRole("button", { name: "Add credits" }));
    expect(window.location.hash).toBe("#/settings?category=usage-billing");
    await waitFor(() =>
      expect(screen.queryByTestId(OUT_OF_CREDITS_TOAST_ID)).not.toBeInTheDocument()
    );
  });
});
