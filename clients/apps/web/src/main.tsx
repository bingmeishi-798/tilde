import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  TildeApp,
  TildeClientSettingsI18nProvider,
  TildeSessionHostProvider,
  TildeWebClientSettingsProvider,
  createCoreSessionHostController,
  defaultApiBaseUrl,
  readWebTildeClientSettings,
  startTildeAnalytics,
  reportTildeClientError,
  TildeAnalyticsLifecycle,
} from "@tilde/app";
import { CoreProvider } from "@tilde/core-client";
import { connectWebCore } from "./connect-core";
import { initializeTildeI18n, resolveLocalePreference } from "@tilde/i18n";
import { webNativeBridge } from "@tilde/native-bridge";
import "@tilde/app/styles.css";

const root = document.getElementById("root");
const initialSettings = readWebTildeClientSettings();
const locale = resolveLocalePreference(initialSettings.localePreference);
initializeTildeI18n([locale]);

if (!root) {
  throw new Error("Root element was not found.");
}

// Each tab is a window of its own: its chat leases and presentation are its own in the shared core.
const windowId = `web:${crypto.randomUUID()}`;
globalThis.tildeNative = {
  ...webNativeBridge,
  self: { role: "main-window", windowId },
};

const apiBaseUrl = defaultApiBaseUrl();
const { core, dispose: disposeCore } = connectWebCore(apiBaseUrl, {
  onFault: (error) => reportTildeClientError(error, "core_fault"),
});
// The tab's channel to the core: what E2E drives.
(globalThis as { tildeCore?: typeof core }).tildeCore = core;
// The session is the core's: the page shows it and asks the core to change it.
const sessionController = createCoreSessionHostController({ apiBaseUrl, core, locale });
const stopAnalytics = startTildeAnalytics({
  runtime: "web",
  lifecycle: sessionController.lifecycle,
});
import.meta.hot?.dispose(stopAnalytics);
import.meta.hot?.dispose(() => {
  sessionController.dispose?.();
  disposeCore();
});
createRoot(root, {
  onUncaughtError: (error) => {
    console.error(error);
    reportTildeClientError(error, "react_uncaught");
  },
}).render(
  <StrictMode>
    <TildeWebClientSettingsProvider initialSettings={initialSettings}>
      <TildeClientSettingsI18nProvider>
        <TildeSessionHostProvider controller={sessionController}>
          <CoreProvider client={core}>
            <TildeAnalyticsLifecycle>
              <TildeApp />
            </TildeAnalyticsLifecycle>
          </CoreProvider>
        </TildeSessionHostProvider>
      </TildeClientSettingsI18nProvider>
    </TildeWebClientSettingsProvider>
  </StrictMode>
);
