export const supportedLocales = ["en", "zh-CN"] as const;
export type TildeLocale = (typeof supportedLocales)[number];
export type TildeLocalePreference = TildeLocale | "system";

export const baseLocale: TildeLocale = "en";
export const legacyTildeLocaleStorageKey = "tilde.locale";

export function resolveLocale(languages: readonly string[]): TildeLocale {
  for (const language of languages) {
    const normalized = language.trim().toLowerCase().replaceAll("_", "-");
    if (
      normalized === "zh-cn" ||
      normalized.startsWith("zh-cn-") ||
      normalized === "zh-sg" ||
      normalized.startsWith("zh-sg-") ||
      normalized === "zh-hans" ||
      normalized.startsWith("zh-hans-")
    ) {
      return "zh-CN";
    }
    if (normalized === "zh" || normalized.startsWith("zh-")) {
      continue;
    }
    if (normalized === "en" || normalized.startsWith("en-")) {
      return "en";
    }
  }
  return baseLocale;
}

export function detectLocale(): TildeLocale {
  if (typeof navigator === "undefined") {
    return baseLocale;
  }
  return resolveLocale(
    [...(navigator.languages ?? []), navigator.language].filter(Boolean)
  );
}

export function resolveLocalePreference(
  preference: TildeLocalePreference
): TildeLocale {
  return preference === "system" ? detectLocale() : preference;
}

export function readLegacyTildeLocalePreference(): TildeLocalePreference {
  try {
    const stored = globalThis.localStorage?.getItem(legacyTildeLocaleStorageKey);
    return supportedLocales.includes(stored as TildeLocale)
      ? (stored as TildeLocale)
      : "system";
  } catch {
    return "system";
  }
}

export function setDocumentLocale(locale: TildeLocale) {
  if (typeof document === "undefined") return;
  // Writing the same value still invalidates every :lang() style on the page.
  if (document.documentElement.lang !== locale) {
    document.documentElement.lang = locale;
  }
}
