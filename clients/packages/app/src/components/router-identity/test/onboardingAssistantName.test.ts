import { describe, expect, it } from "vitest";
import { onboardingAssistantName } from "../onboardingAssistantName";

describe("onboardingAssistantName", () => {
  it("calls an unnamed assistant Tilde, never by its Router role", () => {
    expect(onboardingAssistantName(undefined)).toBe("Tilde");
    expect(onboardingAssistantName("  ")).toBe("Tilde");
    expect(onboardingAssistantName("Default workspace Router")).toBe("Tilde");
    expect(onboardingAssistantName("Comma")).toBe("Tilde");
  });

  it("uses the name the user gave, as written", () => {
    expect(onboardingAssistantName(" Atlas ")).toBe("Atlas");
    expect(onboardingAssistantName("小逗")).toBe("小逗");
  });
});
