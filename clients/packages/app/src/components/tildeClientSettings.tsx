import {
  tildeClientSettingsPatchSchema,
  tildeClientSettingsSchema,
  defaultTildeClientSettings,
  getNativeBridge,
  retiredTildeClientSettings,
  withoutRetiredTildeClientSettings,
  type AppPreferences,
  type TildeClientSettings,
  type TildeClientSettingsPatch,
} from "@tilde/native-bridge";
import { TildeI18nProvider } from "@tilde/i18n/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { readLegacyTildeClientSettings } from "./readLegacyTildeClientSettings";

export const tildeClientSettingsStorageKey = "tilde.client-settings";

interface TildeClientSettingsContextValue {
  settings: TildeClientSettings;
  update(
    patch: TildeClientSettingsPatch,
    options?: { throwOnError: boolean }
  ): Promise<void>;
}

const TildeClientSettingsContext =
  createContext<TildeClientSettingsContextValue | null>(null);

const TildeClientSettingsPendingContext = createContext<boolean>(false);

const mergeClientSettings = (
  current: TildeClientSettings,
  patch: TildeClientSettingsPatch
) =>
  tildeClientSettingsSchema.parse({
    ...current,
    ...patch,
    appearance: patch.appearance
      ? { ...current.appearance, ...patch.appearance }
      : current.appearance,
  });

/** Main compares its own copies the same way; both are schema-ordered JSON. */
const sameClientSettings = (left: TildeClientSettings, right: TildeClientSettings) =>
  left === right || JSON.stringify(left) === JSON.stringify(right);

export function readWebTildeClientSettings(): TildeClientSettings {
  try {
    const stored = globalThis.localStorage?.getItem(tildeClientSettingsStorageKey);
    if (stored) {
      const parsed = tildeClientSettingsSchema.safeParse(
        withoutRetiredTildeClientSettings(JSON.parse(stored))
      );
      if (parsed.success) return parsed.data;
    }
  } catch {
    // Fall through to the read-only legacy migration snapshot.
  }
  return readLegacyTildeClientSettings();
}

function storeWebTildeClientSettings(settings: TildeClientSettings) {
  try {
    globalThis.localStorage?.setItem(
      tildeClientSettingsStorageKey,
      JSON.stringify({
        ...tildeClientSettingsSchema.parse(settings),
        ...retiredTildeClientSettings,
      })
    );
  } catch {
    // Browser storage is best effort; the current tab keeps its in-memory state.
  }
}

export function TildeWebClientSettingsProvider({
  children,
  initialSettings,
}: {
  children: ReactNode;
  initialSettings?: TildeClientSettings | undefined;
}) {
  const [settings, setSettings] = useState<TildeClientSettings>(() =>
    tildeClientSettingsSchema.parse(initialSettings ?? readWebTildeClientSettings())
  );

  useEffect(() => storeWebTildeClientSettings(settings), [settings]);

  useEffect(() => {
    const acceptStoredSettings = (event: StorageEvent) => {
      if (event.key !== tildeClientSettingsStorageKey && event.key !== null) return;
      setSettings(readWebTildeClientSettings());
    };
    window.addEventListener("storage", acceptStoredSettings);
    return () => window.removeEventListener("storage", acceptStoredSettings);
  }, []);

  const update = useCallback(async (patch: TildeClientSettingsPatch) => {
    const parsedPatch = tildeClientSettingsPatchSchema.parse(patch);
    setSettings((current) => mergeClientSettings(current, parsedPatch));
  }, []);

  const value = useMemo(() => ({ settings, update }), [settings, update]);

  return (
    <TildeClientSettingsContext.Provider value={value}>
      <TildeClientSettingsPendingContext.Provider value={false}>
        {children}
      </TildeClientSettingsPendingContext.Provider>
    </TildeClientSettingsContext.Provider>
  );
}

export function TildeElectronClientSettingsProvider({
  children,
  initialPreferences,
  migrationSettings,
}: {
  children: ReactNode;
  initialPreferences?: AppPreferences | undefined;
  migrationSettings?: TildeClientSettings | undefined;
}) {
  const bridge = getNativeBridge();
  const parsedMigrationSettings = useMemo(
    () =>
      migrationSettings
        ? tildeClientSettingsSchema.parse(migrationSettings)
        : undefined,
    [migrationSettings]
  );
  const initialSettings =
    initialPreferences?.clientSettings ??
    parsedMigrationSettings ??
    structuredClone(defaultTildeClientSettings);
  const [settings, setSettings] = useState<TildeClientSettings>(initialSettings);
  const [pendingCount, setPendingCount] = useState(0);
  const highWaterRevisionRef = useRef(initialPreferences?.revision ?? 0);
  const ownerHasSettingsRef = useRef(initialPreferences?.clientSettings !== undefined);
  const migrationStartedRef = useRef(false);

  // Command ACKs, replay, and live events may reorder, so a renderer accepts only monotonic owner
  // snapshots. Only Main publishes this state.
  const acceptPreferences = useCallback((snapshot: AppPreferences) => {
    if (snapshot.revision < highWaterRevisionRef.current) return;
    highWaterRevisionRef.current = snapshot.revision;
    const next = snapshot.clientSettings;
    if (!next) return;
    ownerHasSettingsRef.current = true;
    // Every preference change, such as the Notch switch, arrives as a whole new
    // snapshot. Unchanged settings keep their identity, so the chat, sidebar
    // and appearance consumers in every window do not render for it.
    setSettings((current) => (sameClientSettings(current, next) ? current : next));
  }, []);

  useEffect(
    () => bridge.appPreferences.state.subscribe(acceptPreferences),
    [acceptPreferences, bridge]
  );

  useEffect(() => {
    if (
      !parsedMigrationSettings ||
      ownerHasSettingsRef.current ||
      migrationStartedRef.current
    ) {
      return;
    }
    migrationStartedRef.current = true;
    setPendingCount((count) => count + 1);
    void bridge.appPreferences
      .initializeClientSettings(parsedMigrationSettings)
      .then(acceptPreferences)
      .catch(() => bridge.appPreferences.state.get().then(acceptPreferences))
      .catch(() => undefined)
      .finally(() => setPendingCount((count) => Math.max(0, count - 1)));
  }, [acceptPreferences, bridge, parsedMigrationSettings]);

  const update = useCallback(
    async (patch: TildeClientSettingsPatch, options?: { throwOnError: boolean }) => {
      const parsedPatch = tildeClientSettingsPatchSchema.parse(patch);
      setPendingCount((count) => count + 1);
      try {
        acceptPreferences(
          await bridge.appPreferences.update({ clientSettings: parsedPatch })
        );
      } catch (error) {
        try {
          acceptPreferences(await bridge.appPreferences.state.get());
        } catch {
          // Keep the last owner snapshot if native recovery is also unavailable.
        }
        if (options?.throwOnError) throw error;
      } finally {
        setPendingCount((count) => Math.max(0, count - 1));
      }
    },
    [acceptPreferences, bridge]
  );

  const value = useMemo(() => ({ settings, update }), [settings, update]);

  const pending = pendingCount > 0;

  return (
    <TildeClientSettingsContext.Provider value={value}>
      <TildeClientSettingsPendingContext.Provider value={pending}>
        {children}
      </TildeClientSettingsPendingContext.Provider>
    </TildeClientSettingsContext.Provider>
  );
}

export function TildeClientSettingsI18nProvider({ children }: { children: ReactNode }) {
  const { settings, update } = useTildeClientSettings();
  return (
    <TildeI18nProvider
      localePreference={settings.localePreference}
      onLocalePreferenceChange={(localePreference) => update({ localePreference })}
    >
      {children}
    </TildeI18nProvider>
  );
}

export function useTildeClientSettings() {
  const value = useContext(TildeClientSettingsContext);
  if (!value) {
    throw new Error(
      "useTildeClientSettings must be used within a Tilde client-settings owner."
    );
  }
  return value;
}

/** The settings where an owner provides them; undefined in an isolated render. */
export function useOptionalTildeClientSettings() {
  return useContext(TildeClientSettingsContext)?.settings;
}

export function useTildeClientSettingsPending() {
  return useContext(TildeClientSettingsPendingContext);
}
