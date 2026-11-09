import { fireEvent, render, screen } from "@tilde/test-utils/render";
import { browserInspectionComposerConsolePrefix } from "@tilde/native-bridge";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TildeWebClientSettingsProvider } from "../../tildeClientSettings";
import { BrowserInspectionComposer } from "../BrowserInspectionComposer";

const renderComposer = () =>
  render(
    <TildeWebClientSettingsProvider>
      <BrowserInspectionComposer />
    </TildeWebClientSettingsProvider>
  );

describe("BrowserInspectionComposer", () => {
  afterEach(() => {
    sessionStorage.clear();
    delete document.documentElement.dataset.tildeWindowRole;
    delete document.body.dataset.tildeWindowRole;
    vi.restoreAllMocks();
  });

  it("restores a draft after renderer reload and resets it for a new inspection", () => {
    sessionStorage.setItem(
      "tilde-browser-inspection-composer-draft",
      "Half-written prompt"
    );
    renderComposer();

    expect(screen.getByRole("textbox", { name: "AI prompt" })).toHaveTextContent(
      "Half-written prompt"
    );

    fireEvent(
      window,
      new CustomEvent("tilde-browser-inspection-composer-activate", {
        detail: { resetDraft: false },
      })
    );
    expect(screen.getByRole("textbox", { name: "AI prompt" })).toHaveTextContent(
      "Half-written prompt"
    );
    expect(screen.getByRole("textbox", { name: "AI prompt" })).toHaveFocus();

    fireEvent(
      window,
      new CustomEvent("tilde-browser-inspection-composer-activate", {
        detail: { resetDraft: true },
      })
    );
    expect(screen.getByRole("textbox", { name: "AI prompt" })).toHaveTextContent("");
    expect(
      sessionStorage.getItem("tilde-browser-inspection-composer-draft")
    ).toBeNull();
  });

  it("reuses the chat Composer without exposing attachments", () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const view = renderComposer();

    expect(view.container.querySelector(".tilde-chat-composer")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Add attachment" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(log).toHaveBeenCalledWith(
      `${browserInspectionComposerConsolePrefix}${JSON.stringify({ type: "cancel" })}`
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(log).toHaveBeenLastCalledWith(
      `${browserInspectionComposerConsolePrefix}${JSON.stringify({ type: "cancel" })}`
    );

    const prompt = screen.getByRole("textbox", { name: "AI prompt" });
    fireEvent.input(prompt, {
      target: { textContent: "Explain this element" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(log).toHaveBeenCalledWith(
      `${browserInspectionComposerConsolePrefix}${JSON.stringify({
        message: "Explain this element",
        type: "submit",
      })}`
    );
  });
});
