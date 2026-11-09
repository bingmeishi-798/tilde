import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  TildeClientSettingsI18nProvider,
  TildeWebClientSettingsProvider,
  PublicTaskShareApp,
  createPublicShareClient,
  defaultApiBaseUrl,
  readWebTildeClientSettings,
  shareTokenFromPath,
} from "@tilde/app/task-share";
import { initializeTildeI18n, resolveLocalePreference } from "@tilde/i18n";
import "@tilde/app/styles.css";

// A public share page holds no Tilde session. The link token is its only authority.
const root = document.getElementById("root");
if (!root) throw new Error("Root element was not found.");

const initialSettings = readWebTildeClientSettings();
initializeTildeI18n([resolveLocalePreference(initialSettings.localePreference)]);
const token = shareTokenFromPath(location.pathname) ?? "";
const client = createPublicShareClient(defaultApiBaseUrl(), token);

createRoot(root).render(
  <StrictMode>
    <TildeWebClientSettingsProvider initialSettings={initialSettings}>
      <TildeClientSettingsI18nProvider>
        <PublicTaskShareApp client={client} />
      </TildeClientSettingsI18nProvider>
    </TildeWebClientSettingsProvider>
  </StrictMode>
);
