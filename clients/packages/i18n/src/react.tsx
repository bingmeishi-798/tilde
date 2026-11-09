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
import * as messages from "#messages";
import {
  baseLocale,
  resolveLocalePreference,
  type TildeLocale,
  type TildeLocalePreference,
} from "./locale";
import { initializeTildeI18n } from "./runtime";

type TildeI18nContextValue = {
  locale: TildeLocale;
  localePreference: TildeLocalePreference;
  setLocalePreference: (preference: TildeLocalePreference) => void;
};

const TildeI18nContext = createContext<TildeI18nContextValue>({
  locale: baseLocale,
  localePreference: "system",
  setLocalePreference: () => undefined,
});

export function TildeI18nProvider({
  children,
  documentLanguage = true,
  locale: requestedLocale,
  localePreference: controlledLocalePreference,
  onLocalePreferenceChange,
}: {
  children: ReactNode;
  /** False when the page around Tilde's UI owns <html lang> (see TildeI18nOptions). */
  documentLanguage?: boolean;
  locale?: TildeLocale;
  localePreference?: TildeLocalePreference;
  onLocalePreferenceChange?: (
    preference: TildeLocalePreference
  ) => Promise<void> | void;
}) {
  const initialize = useCallback(
    (preference: TildeLocalePreference) =>
      initializeTildeI18n([resolveLocalePreference(preference)], { documentLanguage }),
    [documentLanguage]
  );
  const [localLocalePreference, setLocalLocalePreference] =
    useState<TildeLocalePreference>(
      () => requestedLocale ?? controlledLocalePreference ?? "system"
    );
  const localePreference =
    requestedLocale ?? controlledLocalePreference ?? localLocalePreference;
  const [activeLocale, setActiveLocale] = useState(() => initialize(localePreference));

  useLayoutEffect(() => {
    const nextLocale = initialize(localePreference);
    setActiveLocale((currentLocale) =>
      currentLocale === nextLocale ? currentLocale : nextLocale
    );
  }, [initialize, localePreference]);

  const setLocalePreference = useCallback(
    (preference: TildeLocalePreference) => {
      if (requestedLocale) {
        return;
      }
      if (controlledLocalePreference !== undefined) {
        void onLocalePreferenceChange?.(preference);
        return;
      }
      setLocalLocalePreference(preference);
      setActiveLocale(initialize(preference));
    },
    [controlledLocalePreference, initialize, onLocalePreferenceChange, requestedLocale]
  );

  useEffect(() => {
    if (
      requestedLocale ||
      localePreference !== "system" ||
      typeof window === "undefined"
    ) {
      return;
    }
    const handleLanguageChange = () => {
      setActiveLocale(initialize("system"));
    };
    window.addEventListener("languagechange", handleLanguageChange);
    return () => window.removeEventListener("languagechange", handleLanguageChange);
  }, [initialize, localePreference, requestedLocale]);

  const value = useMemo(
    () => ({
      locale: activeLocale,
      localePreference,
      setLocalePreference,
    }),
    [activeLocale, localePreference, setLocalePreference]
  );

  return (
    <TildeI18nContext.Provider value={value}>{children}</TildeI18nContext.Provider>
  );
}

export function useTildeI18n() {
  return useContext(TildeI18nContext);
}

export function useTildeLocale() {
  return useTildeI18n().locale;
}

export function useTildeMessages(): typeof messages {
  useTildeLocale();
  return messages;
}
