import { describe, expect, it } from "vitest";
import { createSenderPolicy } from "../modules/ipc";

describe("createSenderPolicy", () => {
  it("allows the packaged assets origin", () => {
    const policy = createSenderPolicy({
      devOrigins: [],
      isDevelopment: false,
    });

    expect(
      policy.allow({
        caller: {
          origin: "assets://.",
          role: "main-window",
          webContentsId: 1,
          windowId: "win_main",
        },
        channel: "tilde:native:info",
        event: {},
      })
    ).toBe(true);
  });

  it("allows configured dev server origins only in development", () => {
    const devPolicy = createSenderPolicy({
      devOrigins: ["https://vite.tilde.test"],
      isDevelopment: true,
    });
    const prodPolicy = createSenderPolicy({
      devOrigins: ["https://vite.tilde.test"],
      isDevelopment: false,
    });
    const caller = {
      origin: "https://vite.tilde.test",
      role: "main-window" as const,
      webContentsId: 1,
      windowId: "win_main",
    };

    expect(devPolicy.allow({ caller, channel: "tilde:native:info", event: {} })).toBe(
      true
    );
    expect(prodPolicy.allow({ caller, channel: "tilde:native:info", event: {} })).toBe(
      false
    );
  });
});
