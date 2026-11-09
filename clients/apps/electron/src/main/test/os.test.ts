import { describe, expect, it } from "vitest";
import { toTildeOperatingSystem } from "../os";

describe("toTildeOperatingSystem", () => {
  it.each([
    ["darwin", "macos"],
    ["win32", "windows"],
    ["linux", "linux"],
    ["freebsd", "unknown"],
  ] as const)("maps %s to %s", (platform, expected) => {
    expect(toTildeOperatingSystem(platform)).toBe(expected);
  });
});
