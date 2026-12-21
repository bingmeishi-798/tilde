import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { wakeWordKeywords } from "../modules/pet-voice/wake-word";

const vocabulary = readFileSync(
  new URL("../../../resources/pet/kws/zh-en-3m/tokens.txt", import.meta.url),
  "utf8"
);

describe("offline wake phrases", () => {
  it("transcribes the default and a different Mandarin phrase to the shipped model's tokens", () => {
    expect(wakeWordKeywords("小猪小猪", vocabulary)).toBe(
      "x iǎo zh ū x iǎo zh ū @小猪小猪\n"
    );
    expect(wakeWordKeywords("周望军", vocabulary)).toBe("zh ōu w àng j ūn @周望军\n");
  });

  it("rejects phrases outside the model's supported format", () => {
    expect(() => wakeWordKeywords("小猪\n@change", vocabulary)).toThrow();
    expect(() => wakeWordKeywords("🐷", vocabulary)).toThrow();
  });
});
