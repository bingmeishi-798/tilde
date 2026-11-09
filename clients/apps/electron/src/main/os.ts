import { platform } from "node:process";
import type { TildeOperatingSystem } from "@tilde/native-bridge";

export function toTildeOperatingSystem(
  value: NodeJS.Platform | string
): TildeOperatingSystem {
  switch (value) {
    case "darwin":
      return "macos";
    case "win32":
      return "windows";
    case "linux":
      return "linux";
    default:
      return "unknown";
  }
}

export function getOperatingSystem(): TildeOperatingSystem {
  return toTildeOperatingSystem(platform);
}

export function isMacOS(value: NodeJS.Platform | string = platform) {
  return value === "darwin";
}
