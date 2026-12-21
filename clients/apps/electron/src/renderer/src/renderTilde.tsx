import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  TildeApp,
  TildeAppearanceProvider,
  MeetingRecorderWindowApp,
  OnboardingWindowApp,
  SitePermissionMenuApp,
  DesktopPetWindowApp,
  BrowserInspectionComposer,
  TildeClientSettingsI18nProvider,
  TildeElectronClientSettingsProvider,
  TildeReducedMotionRootSync,
  TildeSessionHostProvider,
  createCoreSessionHostController,
  readLegacyTildeClientSettings,
  setToastsEnabled,
  startTildeAnalytics,
  reportTildeClientError,
  TildeAnalyticsLifecycle,
} from "@tilde/app";
import { CoreClient, CoreProvider, electronCoreOpener } from "@tilde/core-client";
import { initializeTildeI18n, resolveLocalePreference } from "@tilde/i18n";
import { defaultTildeClientSettings, getNativeBridge } from "@tilde/native-bridge";
import "@tilde/app/styles.css";
import { dismissMainWindowBoot } from "./mainWindowBoot";
import { MainWindowBootDismissal } from "./MainWindowBootDismissal";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Root element was not found.");
}

const rendererRole = getNativeBridge().self.role;
const isBrowserInspectionComposer = location.hash.startsWith(
  "#/browser-inspection-composer"
);
if (isBrowserInspectionComposer) {
  document.documentElement.dataset.tildeWindowRole = "browser-inspection-composer";
  document.body.dataset.tildeWindowRole = "browser-inspection-composer";
}
const isSitePermissionMenu = rendererRole === "site-permission-menu";
if (isSitePermissionMenu) {
  document.documentElement.dataset.tildeWindowRole = "site-permission-menu";
  document.body.dataset.tildeWindowRole = "site-permission-menu";
}
const isMeetingRecorderWindow = rendererRole === "meeting-recorder-window";
if (isMeetingRecorderWindow) {
  document.documentElement.dataset.tildeWindowRole = "meeting-recorder";
  document.body.dataset.tildeWindowRole = "meeting-recorder";
}
const isOnboardingWindow = rendererRole === "onboarding-window";
if (isOnboardingWindow) {
  // The onboarding window covers the whole display: its page stays transparent
  // from the first paint, and the experience draws the veil over the desktop.
  document.documentElement.dataset.tildeWindowRole = "onboarding";
  document.body.dataset.tildeWindowRole = "onboarding";
}
const isDesktopPetWindow = rendererRole === "desktop-pet-window";
if (isDesktopPetWindow) {
  // The pet window is transparent from its first paint: only the pet and its
  // bubble or chat panel are visible.
  document.documentElement.dataset.tildeWindowRole = "desktop-pet";
  document.body.dataset.tildeWindowRole = "desktop-pet";
}
const windowMaterial = getNativeBridge().windowMaterial;
if (rendererRole === "main-window" && windowMaterial) {
  // Main drew this window over a system material (window-options.ts): the
  // page leaves its root clear and the shell tints it.
  document.documentElement.dataset.tildeWindowMaterial = windowMaterial;
}
const RendererApp = isBrowserInspectionComposer
  ? BrowserInspectionComposer
  : isOnboardingWindow
    ? OnboardingWindowApp
    : isDesktopPetWindow
      ? DesktopPetWindowApp
      : TildeApp;
// Only TildeApp and OnboardingWindowApp mount a <Toaster />, so only they have a
// toast surface; the onboarding window needs one for plugin authorization
// failures. Say so explicitly rather than leaving it to whether a stack happens
// to be mounted: sonner's store is module-global and its dismiss timers live in
// <Toaster />, so a toast raised from a shared chat component here would be
// retained forever in these long-lived accessory windows.
setToastsEnabled(
  !isSitePermissionMenu &&
    !isMeetingRecorderWindow &&
    !isBrowserInspectionComposer &&
    !isDesktopPetWindow
);

async function renderTilde() {
  const bridge = getNativeBridge();
  const initialPreferences = await bridge.appPreferences.state
    .get()
    .catch(() => undefined);
  const migrationSettings =
    rendererRole === "main-window" && !initialPreferences?.clientSettings
      ? readLegacyTildeClientSettings()
      : undefined;
  const initialClientSettings =
    initialPreferences?.clientSettings ??
    migrationSettings ??
    defaultTildeClientSettings;
  const locale = resolveLocalePreference(initialClientSettings.localePreference);
  initializeTildeI18n([locale]);
  if (isMeetingRecorderWindow || isSitePermissionMenu) {
    createRoot(root!).render(
      <StrictMode>
        <TildeElectronClientSettingsProvider initialPreferences={initialPreferences}>
          <TildeClientSettingsI18nProvider>
            <TildeReducedMotionRootSync>
              {isSitePermissionMenu ? (
                <TildeAppearanceProvider syncNativeAppearance={false}>
                  <SitePermissionMenuApp />
                </TildeAppearanceProvider>
              ) : (
                // The recorder shows the client core's meeting recorder: a channel of its own, no session calls.
                <CoreProvider
                  client={
                    new CoreClient(
                      electronCoreOpener(() => bridge.core.open()),
                      {
                        onFault: (error) => reportTildeClientError(error, "core_fault"),
                      }
                    )
                  }
                >
                  <MeetingRecorderWindowApp />
                </CoreProvider>
              )}
            </TildeReducedMotionRootSync>
          </TildeClientSettingsI18nProvider>
        </TildeElectronClientSettingsProvider>
      </StrictMode>
    );
    return;
  }
  // The client core, in its utility process: Main hands this window a channel. It runs the session; Main keeps the
  // bearer and adds it to this window's product requests (its `/v1` proxy).
  const core = new CoreClient(
    electronCoreOpener(() => bridge.core.open()),
    { onFault: (error) => reportTildeClientError(error, "core_fault") }
  );
  // The window's channel to the core: what E2E drives.
  (globalThis as { tildeCore?: CoreClient }).tildeCore = core;
  const sessionController = createCoreSessionHostController({
    apiBaseUrl: "assets://.",
    core,
    host: "electron",
    locale,
  });
  if (rendererRole === "main-window") {
    const stopAnalytics = startTildeAnalytics({
      runtime: "electron",
      lifecycle: sessionController.lifecycle,
      desktopLaunch: bridge.native
        .info()
        .then((info) => info.desktopLaunch)
        .catch(() => undefined),
    });
    import.meta.hot?.dispose(stopAnalytics);
  }
  createRoot(root!, {
    onUncaughtError: (error) => {
      console.error(error);
      reportTildeClientError(error, "react_uncaught");
      dismissMainWindowBoot();
    },
  }).render(
    <StrictMode>
      <TildeElectronClientSettingsProvider
        initialPreferences={initialPreferences}
        migrationSettings={migrationSettings}
      >
        <TildeClientSettingsI18nProvider>
          <TildeSessionHostProvider controller={sessionController}>
            {rendererRole === "main-window" ? <MainWindowBootDismissal /> : null}
            <CoreProvider client={core}>
              <TildeAnalyticsLifecycle>
                <RendererApp />
              </TildeAnalyticsLifecycle>
            </CoreProvider>
          </TildeSessionHostProvider>
        </TildeClientSettingsI18nProvider>
      </TildeElectronClientSettingsProvider>
    </StrictMode>
  );
}

void renderTilde();
