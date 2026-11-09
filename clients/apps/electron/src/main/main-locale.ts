import {
  initializeTildeI18n,
  type TildeLocale,
  type TildeLocalePreference,
} from "@tilde/i18n";

/**
 * Main's language. The app language is an account setting that the renderer
 * stores in client settings; a device that has not stored one yet (first run,
 * before sign-in) follows the operating system.
 */
export function initializeElectronMainI18n({
  appLocale,
  localePreference,
  preferredSystemLanguages,
}: {
  appLocale: string;
  localePreference?: TildeLocalePreference | undefined;
  preferredSystemLanguages: readonly string[];
}): TildeLocale {
  return initializeTildeI18n(
    localePreference && localePreference !== "system"
      ? [localePreference]
      : [appLocale, ...preferredSystemLanguages]
  );
}

/** A constructor's language: a fixed value, or Main's current one at each use. */
export type MainLocaleSource = TildeLocale | (() => TildeLocale);

export function readMainLocale(source: MainLocaleSource): TildeLocale {
  return typeof source === "function" ? source() : source;
}
