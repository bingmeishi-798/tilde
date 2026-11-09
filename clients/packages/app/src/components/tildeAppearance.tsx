import {
  tildeClientAppearancePreferencesSchema,
  defaultTildeClientAppearancePreferences,
  getNativeBridge,
} from "@tilde/native-bridge";
import {
  tildeReducedMotionAttribute,
  tildeThemeChromaGainMax,
  tildeThemeLightnessNeutral,
  clampTildeThemeLightness,
  fontFamily as fontFamilyTokens,
  grayDarkMode,
  grayLightMode,
  hexToOklch,
  oklchChromaGainFromSample,
} from "@tilde/ui/tokens";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { TildeUiThemeProvider, type TildeUiThemeName } from "./tildeUiTheme";
import { useTildeClientSettings } from "./tildeClientSettings";

export type TildeThemePreference =
  | "default"
  | "light"
  | "dark"
  | "twilight"
  | "ink"
  | "signal-light"
  | "signal-dark"
  | "custom";
export type TildeFontSizePreference = "small" | "default" | "large";
export type TildeCustomSchemePreference = "system" | "light" | "dark";

/** Tilde brand blue that seeds the Signal theme pair. */
export const tildeSignalHex = "#0C55FF";
export const tildeSignalHueDeg = hexToOklch(tildeSignalHex).h;

const legacyThemeAliases = {
  system: "default",
  paper: "default",
  "pure-light": "default",
  "magic-blue": "dark",
  "classic-dark": "dark",
  twilight: "dark",
  ink: "dark",
} as const;

export const tildeFontSizeScale = {
  small: 0.9,
  default: 1,
  large: 1.1,
} as const satisfies Record<TildeFontSizePreference, number>;

/**
 * How much of the macOS window material shows through the window color, as a
 * percentage on the page root. The Appearance slider previews a drag by
 * writing it before the setting commits.
 */
export const tildeWindowTransparencyProperty = "--tilde-window-transparency";

/** A chosen family leads Tilde's own stack, which still covers glyphs it lacks. */
export const tildeFontFamilyStack = (family: string) =>
  `"${family.replace(/["\\]/g, "\\$&")}", ${fontFamilyTokens.sans}`;

export type TildeThemeSeed = { hueDeg: number; chroma: number; lightness: number };

const neutralLightRef = grayLightMode[500] ?? grayLightMode[900];
const neutralDarkRef = grayDarkMode[500] ?? grayDarkMode[900];
const neutralLightOklch = hexToOklch(neutralLightRef);
const neutralDarkOklch = hexToOklch(neutralDarkRef);

const safeHue = (seed: { h: number; c: number }) =>
  seed.c < 1e-7 ? tildeSignalHueDeg : seed.h;

const lightSeed: TildeThemeSeed = {
  hueDeg: safeHue(neutralLightOklch),
  chroma: oklchChromaGainFromSample(neutralLightOklch.c, neutralLightOklch.l),
  lightness: tildeThemeLightnessNeutral,
};
const darkSeed: TildeThemeSeed = {
  hueDeg: safeHue(neutralDarkOklch),
  chroma: oklchChromaGainFromSample(neutralDarkOklch.c, neutralDarkOklch.l),
  lightness: tildeThemeLightnessNeutral,
};
const grayChromaGain = Math.max(lightSeed.chroma, darkSeed.chroma);

const twilightSeed: TildeThemeSeed = {
  hueDeg: 264,
  chroma: grayChromaGain * 4.5,
  lightness: tildeThemeLightnessNeutral,
};

const signalLightSeed: TildeThemeSeed = {
  hueDeg: tildeSignalHueDeg,
  chroma: grayChromaGain * 3.5,
  lightness: tildeThemeLightnessNeutral,
};

const signalDarkSeed: TildeThemeSeed = {
  hueDeg: tildeSignalHueDeg,
  chroma: grayChromaGain * 6,
  lightness: tildeThemeLightnessNeutral,
};

export interface TildeAppearancePreferences {
  fontFamily: string | null;
  fontSize: TildeFontSizePreference;
  pointerCursors: boolean;
  reducedMotion: boolean;
  theme: TildeThemePreference;
  customHue: number;
  customChroma: number;
  customLightness: number;
  customScheme: TildeCustomSchemePreference;
  windowTranslucency: boolean;
  windowTransparency: number;
}

export const defaultTildeAppearancePreferences: TildeAppearancePreferences = {
  ...defaultTildeClientAppearancePreferences,
};

const canonicalThemePreferences: readonly TildeThemePreference[] = [
  "default",
  "light",
  "dark",
  "signal-light",
  "signal-dark",
  "custom",
];

const isThemePreference = (value: unknown): value is TildeThemePreference =>
  typeof value === "string" &&
  canonicalThemePreferences.some((preference) => preference === value);

const canonicalizeThemePreference = (value: unknown): TildeThemePreference => {
  if (typeof value === "string" && value in legacyThemeAliases) {
    return legacyThemeAliases[value as keyof typeof legacyThemeAliases];
  }
  return isThemePreference(value) ? value : defaultTildeAppearancePreferences.theme;
};

const systemThemeName = (): TildeUiThemeName =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "Dark mode"
    : "Light mode";

const systemReducedMotionEnabled = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function useSystemReducedMotion() {
  const [systemReducedMotion, setSystemReducedMotion] = useState(
    systemReducedMotionEnabled
  );

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;

    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateSystemReducedMotion = (event: MediaQueryListEvent) => {
      setSystemReducedMotion(event.matches);
    };
    query.addEventListener("change", updateSystemReducedMotion);
    return () => query.removeEventListener("change", updateSystemReducedMotion);
  }, []);

  return systemReducedMotion;
}

const lightThemePreferences = new Set<TildeThemePreference>([
  "default",
  "light",
  "signal-light",
]);
const darkThemePreferences = new Set<TildeThemePreference>([
  "dark",
  "twilight",
  "ink",
  "signal-dark",
]);

const resolveThemeName = (
  preference: TildeThemePreference,
  systemTheme: TildeUiThemeName,
  customScheme: TildeCustomSchemePreference = "system"
): TildeUiThemeName => {
  if (lightThemePreferences.has(preference)) return "Light mode";
  if (darkThemePreferences.has(preference)) return "Dark mode";
  if (preference === "custom") {
    if (customScheme === "light") return "Light mode";
    if (customScheme === "dark") return "Dark mode";
  }
  return systemTheme;
};

export const resolveTildeThemeSeed = (
  preference: TildeThemePreference,
  systemTheme: TildeUiThemeName,
  customHue: number,
  customChroma: number = defaultTildeAppearancePreferences.customChroma,
  customLightness: number = defaultTildeAppearancePreferences.customLightness
): TildeThemeSeed => {
  const schemeSeed = systemTheme === "Dark mode" ? darkSeed : lightSeed;

  if (preference === "default") return { ...lightSeed, chroma: 0 };
  if (preference === "ink") return { ...darkSeed, chroma: 0 };
  if (preference === "twilight") return twilightSeed;
  if (preference === "signal-light") return signalLightSeed;
  if (preference === "signal-dark") return signalDarkSeed;
  if (preference === "light") return lightSeed;
  if (preference === "dark") return darkSeed;
  if (preference === "custom") {
    return { hueDeg: customHue, chroma: customChroma, lightness: customLightness };
  }
  return schemeSeed;
};

interface TildeAppearanceContextValue extends TildeAppearancePreferences {
  resolvedTheme: TildeUiThemeName;
  systemTheme: TildeUiThemeName;
  setFontFamily: (fontFamily: string | null) => void;
  setFontSize: (fontSize: TildeFontSizePreference) => void;
  setPointerCursors: (pointerCursors: boolean) => void;
  setReducedMotion: (reducedMotion: boolean) => void;
  setTheme: (theme: TildeThemePreference) => void;
  setCustomHue: (customHue: number) => void;
  setCustomChroma: (customChroma: number) => void;
  setCustomLightness: (customLightness: number) => void;
  /** Resolves once the settings owner has accepted (or rejected) the color. */
  setCustomColor: (
    customHue: number,
    customChroma: number,
    customLightness?: number
  ) => Promise<void>;
  setCustomScheme: (customScheme: TildeCustomSchemePreference) => void;
  setWindowTranslucency: (windowTranslucency: boolean) => void;
  setWindowTransparency: (windowTransparency: number) => void;
}

const TildeAppearanceContext = createContext<TildeAppearanceContextValue | null>(null);

export function TildeAppearanceProvider({
  children,
  colorScheme,
  syncNativeAppearance = true,
}: {
  children: ReactNode;
  /** A host-owned scheme, such as Telegram's, shown without changing the stored theme. */
  colorScheme?: "light" | "dark" | undefined;
  /** Read-only accessory renderers apply appearance locally without changing native windows. */
  syncNativeAppearance?: boolean;
}) {
  const clientSettings = useTildeClientSettings();
  const preferences = clientSettings.settings.appearance;
  const [systemTheme, setSystemTheme] = useState(systemThemeName);
  const systemReducedMotion = useSystemReducedMotion();
  const themePreference: TildeThemePreference = colorScheme
    ? colorScheme === "dark"
      ? "dark"
      : "default"
    : preferences.theme;
  const resolvedTheme = resolveThemeName(
    themePreference,
    systemTheme,
    preferences.customScheme
  );
  const resolvedTildeThemeSeed = resolveTildeThemeSeed(
    themePreference,
    systemTheme,
    preferences.customHue,
    preferences.customChroma,
    preferences.customLightness
  );
  const reducedMotionEnabled = preferences.reducedMotion || systemReducedMotion;

  const updatePreferences = useCallback(
    (update: (current: TildeAppearancePreferences) => TildeAppearancePreferences) =>
      clientSettings.update({
        appearance: tildeClientAppearancePreferencesSchema.parse(update(preferences)),
      }),
    [clientSettings, preferences]
  );

  const setTheme = useCallback(
    (theme: TildeThemePreference) => {
      updatePreferences((current) => ({
        ...current,
        theme: canonicalizeThemePreference(theme),
      }));
    },
    [updatePreferences]
  );
  const setCustomHue = useCallback(
    (customHue: number) => {
      const clamped = Math.min(360, Math.max(0, customHue));
      updatePreferences((current) => ({ ...current, customHue: clamped }));
    },
    [updatePreferences]
  );
  const setCustomChroma = useCallback(
    (customChroma: number) => {
      const clamped = Math.min(tildeThemeChromaGainMax, Math.max(0, customChroma));
      updatePreferences((current) => ({ ...current, customChroma: clamped }));
    },
    [updatePreferences]
  );
  const setCustomLightness = useCallback(
    (customLightness: number) => {
      const clamped = clampTildeThemeLightness(customLightness);
      updatePreferences((current) => ({ ...current, customLightness: clamped }));
    },
    [updatePreferences]
  );
  const setCustomColor = useCallback(
    (customHue: number, customChroma: number, customLightness?: number) => {
      const hue = Math.min(360, Math.max(0, customHue));
      const chroma = Math.min(tildeThemeChromaGainMax, Math.max(0, customChroma));
      const lightness =
        customLightness === undefined
          ? undefined
          : clampTildeThemeLightness(customLightness);
      return updatePreferences((current) => ({
        ...current,
        customHue: hue,
        customChroma: chroma,
        ...(lightness === undefined ? {} : { customLightness: lightness }),
      }));
    },
    [updatePreferences]
  );
  const setCustomScheme = useCallback(
    (customScheme: TildeCustomSchemePreference) => {
      updatePreferences((current) => ({ ...current, customScheme }));
    },
    [updatePreferences]
  );
  const setFontFamily = useCallback(
    (fontFamily: string | null) => {
      updatePreferences((current) => ({ ...current, fontFamily }));
    },
    [updatePreferences]
  );
  const setFontSize = useCallback(
    (fontSize: TildeFontSizePreference) => {
      updatePreferences((current) => ({ ...current, fontSize }));
    },
    [updatePreferences]
  );
  const setPointerCursors = useCallback(
    (pointerCursors: boolean) => {
      updatePreferences((current) => ({ ...current, pointerCursors }));
    },
    [updatePreferences]
  );
  const setReducedMotion = useCallback(
    (reducedMotion: boolean) => {
      updatePreferences((current) => ({ ...current, reducedMotion }));
    },
    [updatePreferences]
  );
  const setWindowTranslucency = useCallback(
    (windowTranslucency: boolean) => {
      updatePreferences((current) => ({ ...current, windowTranslucency }));
    },
    [updatePreferences]
  );
  const setWindowTransparency = useCallback(
    (windowTransparency: number) => {
      const clamped = Math.round(Math.min(100, Math.max(0, windowTransparency)));
      updatePreferences((current) => ({ ...current, windowTransparency: clamped }));
    },
    [updatePreferences]
  );

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--tilde-theme-h", `${resolvedTildeThemeSeed.hueDeg}deg`);
    root.style.setProperty("--tilde-theme-c", `${resolvedTildeThemeSeed.chroma}`);
    root.style.setProperty("--tilde-theme-l", `${resolvedTildeThemeSeed.lightness}`);
  }, [
    resolvedTildeThemeSeed.chroma,
    resolvedTildeThemeSeed.hueDeg,
    resolvedTildeThemeSeed.lightness,
  ]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (root.dataset.theme !== resolvedTheme) {
      root.dataset.theme = resolvedTheme;
    }
    if (root.dataset.tildeTheme !== themePreference) {
      root.dataset.tildeTheme = themePreference;
    }
  }, [themePreference, resolvedTheme]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (root.dataset.tildeFontSize !== preferences.fontSize) {
      root.dataset.tildeFontSize = preferences.fontSize;
    }
  }, [preferences.fontSize]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (preferences.fontFamily === null) {
      delete root.dataset.tildeFontFamily;
      root.style.removeProperty("--font-sans");
    } else {
      root.dataset.tildeFontFamily = preferences.fontFamily;
      root.style.setProperty(
        "--font-sans",
        tildeFontFamilyStack(preferences.fontFamily)
      );
    }
  }, [preferences.fontFamily]);

  // Only a window drawn over the native material reads these (styles.css).
  useLayoutEffect(() => {
    const root = document.documentElement;
    const value = preferences.windowTranslucency ? "on" : "off";
    if (root.dataset.tildeWindowTranslucency !== value) {
      root.dataset.tildeWindowTranslucency = value;
    }
    root.style.setProperty(
      tildeWindowTransparencyProperty,
      `${preferences.windowTransparency}%`
    );
  }, [preferences.windowTranslucency, preferences.windowTransparency]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const value = String(preferences.pointerCursors);
    if (root.dataset.tildePointerCursors !== value) {
      root.dataset.tildePointerCursors = value;
    }
  }, [preferences.pointerCursors]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const value = String(reducedMotionEnabled);
    if (root.getAttribute(tildeReducedMotionAttribute) !== value) {
      root.setAttribute(tildeReducedMotionAttribute, value);
    }
  }, [reducedMotionEnabled]);

  // Keep root styles in place during live edits; clear them only on unmount.
  useLayoutEffect(() => {
    const root = document.documentElement;
    return () => {
      delete root.dataset.theme;
      delete root.dataset.tildeTheme;
      delete root.dataset.tildeFontFamily;
      delete root.dataset.tildeFontSize;
      delete root.dataset.tildePointerCursors;
      delete root.dataset.tildeWindowTranslucency;
      root.style.removeProperty(tildeWindowTransparencyProperty);
      root.style.removeProperty("--font-sans");
      root.style.removeProperty("--tilde-theme-h");
      root.style.removeProperty("--tilde-theme-c");
      root.style.removeProperty("--tilde-theme-l");
      root.removeAttribute(tildeReducedMotionAttribute);
    };
  }, []);

  useEffect(() => {
    if (!syncNativeAppearance) return;
    void getNativeBridge()
      .appearance.setResolvedTheme(resolvedTheme === "Dark mode" ? "dark" : "light")
      .catch(() => undefined);
  }, [resolvedTheme, syncNativeAppearance]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;

    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const updateSystemTheme = (event: MediaQueryListEvent) => {
      setSystemTheme(event.matches ? "Dark mode" : "Light mode");
    };
    query.addEventListener("change", updateSystemTheme);
    return () => query.removeEventListener("change", updateSystemTheme);
  }, []);

  const value = useMemo<TildeAppearanceContextValue>(
    () => ({
      ...preferences,
      resolvedTheme,
      systemTheme,
      setFontFamily,
      setFontSize,
      setPointerCursors,
      setReducedMotion,
      setTheme,
      setCustomHue,
      setCustomChroma,
      setCustomLightness,
      setCustomColor,
      setCustomScheme,
      setWindowTranslucency,
      setWindowTransparency,
    }),
    [
      preferences,
      resolvedTheme,
      systemTheme,
      setFontFamily,
      setFontSize,
      setPointerCursors,
      setReducedMotion,
      setTheme,
      setCustomHue,
      setCustomChroma,
      setCustomLightness,
      setCustomColor,
      setCustomScheme,
      setWindowTranslucency,
      setWindowTransparency,
    ]
  );

  return (
    <TildeAppearanceContext.Provider value={value}>
      <TildeUiThemeProvider theme={resolvedTheme}>{children}</TildeUiThemeProvider>
    </TildeAppearanceContext.Provider>
  );
}

/**
 * Publishes only the effective reduced-motion state for standalone renderers
 * that do not own app-wide theme, font, pointer, or native appearance state.
 */
export function TildeReducedMotionRootSync({ children }: { children: ReactNode }) {
  const clientSettings = useTildeClientSettings();
  const systemReducedMotion = useSystemReducedMotion();
  const reducedMotion = clientSettings.settings.appearance.reducedMotion;

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute(
      tildeReducedMotionAttribute,
      String(reducedMotion || systemReducedMotion)
    );
    return () => root.removeAttribute(tildeReducedMotionAttribute);
  }, [reducedMotion, systemReducedMotion]);

  return <>{children}</>;
}

export function useTildeAppearance(): TildeAppearanceContextValue {
  const value = useContext(TildeAppearanceContext);
  if (!value) {
    throw new Error("useTildeAppearance must be used within TildeAppearanceProvider.");
  }
  return value;
}
