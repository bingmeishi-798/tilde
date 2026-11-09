import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { defaultAppPreferences } from "@tilde/native-bridge";
import { describe, expect, it, vi } from "vitest";
import {
  activateElectronE2eStatusTraySettings,
  applyElectronE2eStartHooks,
  activateElectronE2eStatusTrayOpenMainAfterRelease,
  awaitElectronE2eMainReadyRelease,
  decorateElectronE2eAppPreferencesProvider,
  resolveElectronE2eHooks,
} from "../e2e-hooks";

describe("Electron e2e hooks", () => {
  it("gives a reset the next test's start hooks in place of the last ones and keeps the launch's", () => {
    const hooks = resolveElectronE2eHooks({
      createUserDataPath: () => "/tmp/e2e",
      env: {
        TILDE_API_BASE_URL: "https://api.e2e.test",
        TILDE_ELECTRON_E2E_SYNCHRONICITY_MODE: "fake",
        NODE_ENV: "test",
      },
      isPackaged: false,
    });

    applyElectronE2eStartHooks(hooks, { TILDE_ELECTRON_E2E_TEST_CLOCK: "1" });

    expect(hooks).toMatchObject({
      apiBaseUrl: "https://api.e2e.test",
      testClock: true,
    });
    expect(hooks.synchronicityMode).toBeUndefined();
    expect(() =>
      applyElectronE2eStartHooks(hooks, {
        TILDE_ELECTRON_E2E_DEV_RENDERER_URL: "https://renderer.e2e.test",
      } as never)
    ).toThrow("TILDE_ELECTRON_E2E_DEV_RENDERER_URL is read at launch");
  });

  it("stays disabled outside Playwright test launches", () => {
    expect(
      resolveElectronE2eHooks({
        env: {
          TILDE_API_BASE_URL: "https://api.tilde.test",
          TILDE_ELECTRON_E2E_ACTIVATE_STATUS_TRAY_SETTINGS: "1",
          TILDE_ELECTRON_E2E_DOCK_UPDATE_BLOCKED_MARKER_FILE_PATH:
            "/tmp/evil-dock-blocked",
          TILDE_ELECTRON_E2E_DOCK_UPDATE_RELEASE_FILE_PATH: "/tmp/evil-dock-release",
          TILDE_ELECTRON_E2E_DEV_RENDERER_URL: "https://evil-dev.example",
          TILDE_ELECTRON_E2E_GOOGLE_ID_TOKEN: "provider-id-token",
          TILDE_ELECTRON_E2E_LAUNCH_AT_LOGIN_DISABLED_MARKER_FILE_PATH:
            "/tmp/evil-login-disabled",
          TILDE_ELECTRON_E2E_LAUNCH_AT_LOGIN_STATUS: "requires-approval",
          TILDE_ELECTRON_E2E_MAIN_READY_BLOCKED_MARKER_FILE_PATH:
            "/tmp/evil-main-ready-blocked",
          TILDE_ELECTRON_E2E_MAIN_READY_RELEASE_FILE_PATH:
            "/tmp/evil-main-ready-release",
          TILDE_ELECTRON_E2E_OPERATING_SYSTEM: "macos",
          TILDE_ELECTRON_E2E_MENU_BAR_HIDDEN_MARKER_FILE_PATH: "/tmp/evil-menu-hidden",
          TILDE_ELECTRON_E2E_STATUS_TRAY_OPEN_MAIN_BLOCKED_MARKER_FILE_PATH:
            "/tmp/evil-tray-open-blocked",
          TILDE_ELECTRON_E2E_STATUS_TRAY_OPEN_MAIN_RELEASE_FILE_PATH:
            "/tmp/evil-tray-open-release",
          TILDE_ELECTRON_RENDERER_URL: "https://evil.example",
          TILDE_ELECTRON_E2E_CONNECTOR_MODE: "static",
          NODE_ENV: "development",
        },
        isPackaged: false,
      })
    ).toEqual({});
    expect(
      resolveElectronE2eHooks({
        env: {
          TILDE_API_BASE_URL: "https://api.tilde.test",
          TILDE_ELECTRON_E2E_ACTIVATE_STATUS_TRAY_SETTINGS: "1",
          TILDE_ELECTRON_E2E_DOCK_UPDATE_BLOCKED_MARKER_FILE_PATH:
            "/tmp/evil-dock-blocked",
          TILDE_ELECTRON_E2E_DOCK_UPDATE_RELEASE_FILE_PATH: "/tmp/evil-dock-release",
          TILDE_ELECTRON_E2E_DEV_RENDERER_URL: "https://evil-dev.example",
          TILDE_ELECTRON_E2E_GOOGLE_ID_TOKEN: "provider-id-token",
          TILDE_ELECTRON_E2E_LAUNCH_AT_LOGIN_DISABLED_MARKER_FILE_PATH:
            "/tmp/evil-login-disabled",
          TILDE_ELECTRON_E2E_LAUNCH_AT_LOGIN_STATUS: "requires-approval",
          TILDE_ELECTRON_E2E_MAIN_READY_BLOCKED_MARKER_FILE_PATH:
            "/tmp/evil-main-ready-blocked",
          TILDE_ELECTRON_E2E_MAIN_READY_RELEASE_FILE_PATH:
            "/tmp/evil-main-ready-release",
          TILDE_ELECTRON_E2E_OPERATING_SYSTEM: "macos",
          TILDE_ELECTRON_E2E_MENU_BAR_HIDDEN_MARKER_FILE_PATH: "/tmp/evil-menu-hidden",
          TILDE_ELECTRON_E2E_STATUS_TRAY_OPEN_MAIN_BLOCKED_MARKER_FILE_PATH:
            "/tmp/evil-tray-open-blocked",
          TILDE_ELECTRON_E2E_STATUS_TRAY_OPEN_MAIN_RELEASE_FILE_PATH:
            "/tmp/evil-tray-open-release",
          TILDE_ELECTRON_RENDERER_URL: "https://evil.example",
          TILDE_ELECTRON_E2E_CONNECTOR_MODE: "static",
          NODE_ENV: "test",
        },
        isPackaged: true,
      })
    ).toEqual({});
  });

  it("resolves renderer and app-preference lifecycle hooks only in e2e", () => {
    expect(
      resolveElectronE2eHooks({
        createUserDataPath: () => "/tmp/tilde-e2e-user-data",
        env: {
          TILDE_ELECTRON_E2E_APP_PREFERENCES_DRAIN_STARTED_MARKER_FILE_PATH:
            " /tmp/tilde-preferences-drain ",
          TILDE_ELECTRON_E2E_APP_PREFERENCES_STATE_BLOCKED_MARKER_FILE_PATH:
            " /tmp/tilde-preferences-state-blocked ",
          TILDE_ELECTRON_E2E_APP_PREFERENCES_STATE_RELEASE_FILE_PATH:
            " /tmp/tilde-preferences-state-release ",
          TILDE_ELECTRON_E2E_APP_PREFERENCES_UPDATE_ACK_BLOCKED_MARKER_FILE_PATH:
            " /tmp/tilde-preferences-ack-blocked ",
          TILDE_ELECTRON_E2E_APP_PREFERENCES_UPDATE_ACK_RELEASE_FILE_PATH:
            " /tmp/tilde-preferences-ack-release ",
          TILDE_ELECTRON_E2E_DEV_RENDERER_URL: " https://vite.tilde.test/e2e ",
          TILDE_ELECTRON_RENDERER_URL: " https://app.tilde.test/e2e ",
          NODE_ENV: "test",
        },
        isPackaged: false,
      })
    ).toEqual({
      appPreferencesDrainStartedMarkerFilePath: "/tmp/tilde-preferences-drain",
      appPreferencesStateBlockedMarkerFilePath: "/tmp/tilde-preferences-state-blocked",
      appPreferencesStateReleaseFilePath: "/tmp/tilde-preferences-state-release",
      appPreferencesUpdateAckBlockedMarkerFilePath:
        "/tmp/tilde-preferences-ack-blocked",
      appPreferencesUpdateAckReleaseFilePath: "/tmp/tilde-preferences-ack-release",
      devRendererUrl: "https://vite.tilde.test/e2e",
      rendererUrl: "https://app.tilde.test/e2e",
      fallbackUserDataPath: "/tmp/tilde-e2e-user-data",
    });
  });

  it("rejects incomplete app-preference response gates", () => {
    expect(() =>
      resolveElectronE2eHooks({
        env: {
          TILDE_ELECTRON_E2E_APP_PREFERENCES_STATE_BLOCKED_MARKER_FILE_PATH:
            "/tmp/tilde-preferences-state-blocked",
          NODE_ENV: "test",
        },
        isPackaged: false,
      })
    ).toThrow(
      "The app-preferences state response e2e gate requires both blocked-marker and release file paths."
    );
  });

  it("keeps explicitly backgrounded unpackaged and packaged test windows inactive", () => {
    const env = {
      TILDE_ELECTRON_E2E_BACKGROUND_WINDOWS: "1",
      NODE_ENV: "test",
    } as const;

    expect(
      resolveElectronE2eHooks({
        createUserDataPath: () => "/tmp/tilde-background-e2e",
        env,
        isPackaged: false,
      })
    ).toEqual({
      backgroundWindows: true,
    });
    expect(resolveElectronE2eHooks({ env, isPackaged: true })).toEqual({
      backgroundWindows: true,
    });
  });

  it("resolves the explicit Main readiness gate and tray Settings activation hook", () => {
    expect(
      resolveElectronE2eHooks({
        createUserDataPath: () => "/tmp/tilde-e2e-user-data",
        env: {
          TILDE_ELECTRON_E2E_ACTIVATE_STATUS_TRAY_SETTINGS: "1",
          TILDE_ELECTRON_E2E_MAIN_READY_BLOCKED_MARKER_FILE_PATH:
            " /tmp/tilde-main-ready-blocked ",
          TILDE_ELECTRON_E2E_MAIN_READY_RELEASE_FILE_PATH:
            " /tmp/tilde-main-ready-release ",
          NODE_ENV: "test",
        },
        isPackaged: false,
      })
    ).toEqual({
      activateStatusTraySettings: true,
      mainReadyBlockedMarkerFilePath: "/tmp/tilde-main-ready-blocked",
      mainReadyReleaseFilePath: "/tmp/tilde-main-ready-release",
      fallbackUserDataPath: "/tmp/tilde-e2e-user-data",
    });
  });

  it("resolves the explicit tray Open Tilde gate", () => {
    expect(
      resolveElectronE2eHooks({
        createUserDataPath: () => "/tmp/tilde-e2e-user-data",
        env: {
          TILDE_ELECTRON_E2E_STATUS_TRAY_OPEN_MAIN_BLOCKED_MARKER_FILE_PATH:
            " /tmp/tilde-tray-open-blocked ",
          TILDE_ELECTRON_E2E_STATUS_TRAY_OPEN_MAIN_RELEASE_FILE_PATH:
            " /tmp/tilde-tray-open-release ",
          NODE_ENV: "test",
        },
        isPackaged: false,
      })
    ).toEqual({
      statusTrayOpenMainBlockedMarkerFilePath: "/tmp/tilde-tray-open-blocked",
      statusTrayOpenMainReleaseFilePath: "/tmp/tilde-tray-open-release",
      fallbackUserDataPath: "/tmp/tilde-e2e-user-data",
    });
  });

  it("rejects an incomplete tray Open Tilde gate", () => {
    expect(() =>
      resolveElectronE2eHooks({
        env: {
          TILDE_ELECTRON_E2E_STATUS_TRAY_OPEN_MAIN_RELEASE_FILE_PATH:
            "/tmp/tilde-tray-open-release",
          NODE_ENV: "test",
        },
        isPackaged: false,
      })
    ).toThrow(
      "The status tray Open Tilde e2e gate requires both blocked-marker and release file paths."
    );
  });

  it("resolves explicit OS and login-item read-back fixtures", () => {
    expect(
      resolveElectronE2eHooks({
        createUserDataPath: () => "/tmp/tilde-e2e-user-data",
        env: {
          TILDE_ELECTRON_E2E_DOCK_UPDATE_BLOCKED_MARKER_FILE_PATH:
            " /tmp/tilde-dock-blocked ",
          TILDE_ELECTRON_E2E_DOCK_UPDATE_RELEASE_FILE_PATH: " /tmp/tilde-dock-release ",
          TILDE_ELECTRON_E2E_LAUNCH_AT_LOGIN_DISABLED_MARKER_FILE_PATH:
            " /tmp/tilde-login-disabled ",
          TILDE_ELECTRON_E2E_LAUNCH_AT_LOGIN_APPROVED_MARKER_FILE_PATH:
            " /tmp/tilde-login-approved ",
          TILDE_ELECTRON_E2E_LAUNCH_AT_LOGIN_REGISTERED_MARKER_FILE_PATH:
            " /tmp/tilde-login-registered ",
          TILDE_ELECTRON_E2E_LAUNCH_AT_LOGIN_STATUS: "requires-approval",
          TILDE_ELECTRON_E2E_MENU_BAR_HIDDEN_MARKER_FILE_PATH:
            " /tmp/tilde-menu-hidden ",
          TILDE_ELECTRON_E2E_OPERATING_SYSTEM: "macos",
          TILDE_ELECTRON_E2E_SYSTEM_NOTIFICATIONS_STATUS: " denied ",
          NODE_ENV: "test",
        },
        isPackaged: false,
      })
    ).toEqual({
      dockUpdateBlockedMarkerFilePath: "/tmp/tilde-dock-blocked",
      dockUpdateReleaseFilePath: "/tmp/tilde-dock-release",
      launchAtLoginDisabledMarkerFilePath: "/tmp/tilde-login-disabled",
      launchAtLoginApprovedMarkerFilePath: "/tmp/tilde-login-approved",
      launchAtLoginRegisteredMarkerFilePath: "/tmp/tilde-login-registered",
      launchAtLoginStatus: "requires-approval",
      menuBarHiddenMarkerFilePath: "/tmp/tilde-menu-hidden",
      operatingSystem: "macos",
      systemNotificationsStatus: "denied",
      fallbackUserDataPath: "/tmp/tilde-e2e-user-data",
    });
  });

  it("blocks Main readiness until the e2e releases its file gate", async () => {
    const directory = await mkdtemp(join(tmpdir(), "tilde-main-ready-gate-test-"));
    const blockedMarkerFilePath = join(directory, "blocked");
    const releaseFilePath = join(directory, "release");
    let released = false;
    let waiting: Promise<void> | undefined;

    try {
      waiting = awaitElectronE2eMainReadyRelease({
        mainReadyBlockedMarkerFilePath: blockedMarkerFilePath,
        mainReadyReleaseFilePath: releaseFilePath,
      }).then(() => {
        released = true;
      });

      await waitForFile(blockedMarkerFilePath);
      expect(released).toBe(false);

      await writeFile(releaseFilePath, "release\n", "utf8");
      await waiting;
      expect(released).toBe(true);
    } finally {
      await writeFile(releaseFilePath, "release\n", "utf8").catch(() => {});
      await waiting?.catch(() => {});
      await rm(directory, { force: true, recursive: true });
    }
  });

  it("delays only the first app-preference acknowledgement", async () => {
    const directory = await mkdtemp(join(tmpdir(), "tilde-preferences-ack-gate-test-"));
    const blockedMarkerFilePath = join(directory, "blocked");
    const releaseFilePath = join(directory, "release");
    const snapshots = [
      { ...defaultAppPreferences, revision: 1, showInDock: false },
      {
        ...defaultAppPreferences,
        revision: 2,
        showInDock: false,
        showInMenuBar: false,
      },
    ];
    let updateIndex = 0;
    const provider = {
      close: vi.fn(async () => {}),
      initializeClientSettings: vi.fn(async () => defaultAppPreferences),
      openLoginItemsSettings: vi.fn(async () => ({ opened: false })),
      openNotificationSettings: vi.fn(async () => ({ opened: false })),
      requestNotificationAuthorization: vi.fn(async () => "available" as const),
      state: vi.fn(() => defaultAppPreferences),
      update: vi.fn(async () => snapshots[updateIndex++]!),
    };
    const decorated = decorateElectronE2eAppPreferencesProvider(
      {
        appPreferencesUpdateAckBlockedMarkerFilePath: blockedMarkerFilePath,
        appPreferencesUpdateAckReleaseFilePath: releaseFilePath,
      },
      provider
    );
    let firstSettled = false;
    let firstUpdate: Promise<unknown> | undefined;

    try {
      firstUpdate = Promise.resolve(decorated.update({ showInDock: false })).then(
        (snapshot) => {
          firstSettled = true;
          return snapshot;
        }
      );
      await waitForFile(blockedMarkerFilePath);

      await expect(decorated.update({ showInMenuBar: false })).resolves.toMatchObject({
        revision: 2,
        showInMenuBar: false,
      });
      expect(firstSettled).toBe(false);

      await writeFile(releaseFilePath, "release\n", "utf8");
      await expect(firstUpdate).resolves.toMatchObject({
        revision: 1,
        showInDock: false,
      });
    } finally {
      await writeFile(releaseFilePath, "release\n", "utf8").catch(() => {});
      await firstUpdate?.catch(() => {});
      await rm(directory, { force: true, recursive: true });
    }
  });

  it("activates tray Settings only when the unpackaged e2e hook requests it", () => {
    const activate = vi.fn();

    activateElectronE2eStatusTraySettings({}, activate);
    expect(activate).not.toHaveBeenCalled();

    activateElectronE2eStatusTraySettings(
      { activateStatusTraySettings: true },
      activate
    );
    expect(activate).toHaveBeenCalledOnce();
  });

  it("activates tray Open Tilde only after the e2e releases its gate", async () => {
    const directory = await mkdtemp(join(tmpdir(), "tilde-tray-open-gate-test-"));
    const blockedMarkerFilePath = join(directory, "blocked");
    const releaseFilePath = join(directory, "release");
    const activate = vi.fn();
    let waiting: Promise<void> | undefined;

    try {
      waiting = activateElectronE2eStatusTrayOpenMainAfterRelease(
        {
          statusTrayOpenMainBlockedMarkerFilePath: blockedMarkerFilePath,
          statusTrayOpenMainReleaseFilePath: releaseFilePath,
        },
        activate
      );
      await waitForFile(blockedMarkerFilePath);
      expect(activate).not.toHaveBeenCalled();

      await writeFile(releaseFilePath, "open\n", "utf8");
      await waiting;
      expect(activate).toHaveBeenCalledOnce();
    } finally {
      await writeFile(releaseFilePath, "open\n", "utf8").catch(() => {});
      await waiting?.catch(() => {});
      await rm(directory, { force: true, recursive: true });
    }
  });

  it.each(
    [
      {
        name: "can isolate the secure session file from the Chromium profile",
        env: {
          TILDE_ELECTRON_E2E_SECURE_SESSION_FILE_PATH:
            " /tmp/tilde-session-fixture/secure-session.bin ",
        },
        expected: {
          secureSessionFilePath: "/tmp/tilde-session-fixture/secure-session.bin",
        },
      },
      {
        name: "keeps API base URL override separate from startup Session setup",
        env: { TILDE_API_BASE_URL: " https://api.tilde.test " },
        expected: { apiBaseUrl: "https://api.tilde.test" },
      },
      {
        name: "resolves a Main-only Google credential for unpackaged e2e launches",
        env: { TILDE_ELECTRON_E2E_GOOGLE_ID_TOKEN: " provider-id-token " },
        expected: { googleIdToken: "provider-id-token" },
      },
    ].map((row) => [row.name, row] as [string, typeof row])
  )("%s", (_name, { env, expected }) => {
    expect(
      resolveElectronE2eHooks({
        createUserDataPath: () => "/tmp/tilde-e2e-user-data",
        env: { ...env, NODE_ENV: "test" },
        isPackaged: false,
      })
    ).toEqual({ ...expected, fallbackUserDataPath: "/tmp/tilde-e2e-user-data" });
  });

  it.each(["real", "static"] as const)(
    "resolves the explicit %s Connector mode independently of Session setup",
    (connectorMode) => {
      expect(
        resolveElectronE2eHooks({
          createUserDataPath: () => "/tmp/tilde-e2e-user-data",
          env: {
            TILDE_ELECTRON_E2E_CONNECTOR_MODE: connectorMode,
            NODE_ENV: "test",
          },
          isPackaged: false,
        })
      ).toEqual({
        connectorMode,
        fallbackUserDataPath: "/tmp/tilde-e2e-user-data",
      });
    }
  );
});

/**
 * Resolves once the hook has written `filePath` (the test's own timeout bounds
 * a hook that never does). It checks as often as the gate under test checks
 * its release file: a directory watch can miss a file created while the watch
 * is still starting.
 */
async function waitForFile(filePath: string) {
  while (!existsSync(filePath)) await delay(10);
}
