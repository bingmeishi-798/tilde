import { describe, expect, it } from "vitest";
import { onboardingKeycaps } from "../onboardingShortcutKeys";

const names = { tilde: "Tilde", space: "Space" };
const altTilde = {
  key: "tilde",
  modifiers: { alt: true, control: false, meta: false, shift: false },
} as const;

describe("onboardingKeycaps", () => {
  it("prints the modifiers as the machine's keyboard does", () => {
    expect(
      onboardingKeycaps(altTilde, names, "macos").map(({ glyph, name }) => [
        glyph,
        name,
      ])
    ).toEqual([
      ["⌥", "Option"],
      [undefined, "Tilde"],
    ]);
    expect(
      onboardingKeycaps(altTilde, names, "windows").map(({ glyph, name }) => [
        glyph,
        name,
      ])
    ).toEqual([
      [undefined, "Alt"],
      [undefined, "Tilde"],
    ]);
  });
});
