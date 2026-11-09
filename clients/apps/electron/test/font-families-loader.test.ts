import { describe, expect, it } from "vitest";
import {
  fontFamiliesCandidateBinaryPaths,
  loadFontFamiliesAddon,
} from "../native/macos/FontFamilies";

describe("font families native adapter", () => {
  it("uses only the shipped addon in packaged applications", () => {
    expect(
      fontFamiliesCandidateBinaryPaths({
        cwd: "/untrusted/check-out",
        environmentPath: "/untrusted/addon.node",
        isPackaged: true,
        resourcesPath: "/Applications/Tilde.app/Contents/Resources",
      })
    ).toEqual([
      "/Applications/Tilde.app/Contents/Resources/native/macos/tilde-font-families.node",
    ]);
  });

  it("reports no list off macOS instead of an empty one", async () => {
    const addon = loadFontFamiliesAddon({ platform: "linux" });
    expect(addon.loaded).toBe(false);
    await expect(addon.familyNames()).resolves.toBeNull();
  });
});
