import { useState, type ReactNode } from "react";
import {
  createSettingsRegistry,
  SettingsDialog,
  type SettingsCategoryDefinition,
} from "@tilde/ui/components/settings";
import { createScriptedCore } from "@tilde/test-utils/scripted-core";
import { AppSettingsRoute } from "../components/AppSettingsRoute";
import {
  TildeAuthContext,
  type TildeAuthContextValue,
} from "../components/auth-context";
import { TildeAppearanceProvider } from "../components/tildeAppearance";
import {
  TildeClientSettingsI18nProvider,
  TildeWebClientSettingsProvider,
} from "../components/tildeClientSettings";
import { RouterIdentityProvider } from "../components/router-identity/RouterIdentityProvider";
import { TildeAppShortcutsProvider } from "../components/shortcuts/tildeAppShortcuts";

/** A signed-in web session (Settings reads through the core, not this API). */
export function settingsAuth(): TildeAuthContextValue {
  const session = new AbortController();
  const sessionTransport = {
    applyHeaders: () => undefined,
    credentials: "include" as const,
    reportSessionRejection: () => undefined,
    signal: session.signal,
  };
  return {
    apiBaseUrl: "https://api.example",
    authenticated: true,
    productLease: {
      audience: "https://api.example",
      authorityInstanceId: "test-authority",
      generation: 1,
      sessionId: "session-1",
    },
    sessionSignal: session.signal,
    sessionTransport,
    signOut: () => undefined,
    userDisplayName: "Ada",
    userEmail: "ada@example.com",
  };
}

/** Settings as the web client mounts it, over `core` (by default a scripted core that answers nothing). */
export function WebSettings({
  auth = settingsAuth(),
  core: given,
}: {
  auth?: TildeAuthContextValue;
  core?: { wrap: (ui: ReactNode) => ReactNode };
}) {
  const [core] = useState<{ wrap: (ui: ReactNode) => ReactNode }>(
    () => given ?? createScriptedCore()
  );
  return core.wrap(
    <TildeWebClientSettingsProvider>
      <TildeClientSettingsI18nProvider>
        <TildeAuthContext.Provider value={auth}>
          <RouterIdentityProvider>
            <TildeAppearanceProvider>
              <TildeAppShortcutsProvider>
                <AppSettingsRoute />
              </TildeAppShortcutsProvider>
            </TildeAppearanceProvider>
          </RouterIdentityProvider>
        </TildeAuthContext.Provider>
      </TildeClientSettingsI18nProvider>
    </TildeWebClientSettingsProvider>
  );
}

/**
 * One category alone in the Settings dialog. A test of a category renders only
 * it: its queries then search that category's rows, not every category's, and
 * a change re-renders it, not all of Settings.
 */
export function SettingsCategory({
  category,
}: {
  category: SettingsCategoryDefinition;
}) {
  return (
    <SettingsDialog
      activeCategoryId={category.id}
      ariaLabel="Settings sections"
      closeLabel="Close settings"
      contentAriaLabel="Settings content"
      onClose={() => undefined}
      registry={createSettingsRegistry({
        groups: [{ id: "category", categories: [category] }],
      })}
      searchAriaLabel="Search settings"
      searchPlaceholder="Search"
    />
  );
}

export const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });
