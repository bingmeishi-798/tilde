import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getTildeReleaseConfig } from "../../release-config";
import {
  hasElectronUserDataOverride,
  installTildeElectronRuntimePaths,
  initializeTildeElectronLog,
  resolveTildeElectronRuntimePaths,
} from "../runtime-paths";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe("Tilde Electron runtime paths", () => {
  it.each([
    [["electron", "main.js", "--user-data-dir=/tmp/tilde"], true],
    [["electron", "main.js", "--user-data-dir", "/tmp/tilde"], true],
    [["electron", "main.js", "--user-data-dir="], false],
    [["electron", "main.js", "--user-data-dir", "--lang=en-US"], false],
    [["electron", "main.js"], false],
  ] as const)("detects an explicit Electron userData argument", (argv, expected) => {
    expect(hasElectronUserDataOverride(argv)).toBe(expected);
  });

  it.each([
    ["prod", "@tilde"],
    ["staging", "@tilde-staging"],
    ["dev", "@tilde-dev"],
  ] as const)("resolves %s from its release runtime namespace", (flavor, namespace) => {
    const paths = resolveTildeElectronRuntimePaths({
      appData: "/Users/test/Library/Application Support",
      releaseConfig: getTildeReleaseConfig(flavor),
    });

    const userData = join("/Users/test/Library/Application Support", namespace);
    expect(paths).toEqual({
      logs: join(userData, "logs"),
      runtimeNamespace: namespace,
      sessionData: userData,
      userData,
    });
  });

  it("lets the E2E userData pointer replace every path without changing the release namespace", () => {
    const paths = resolveTildeElectronRuntimePaths({
      appData: "/ignored",
      releaseConfig: getTildeReleaseConfig("staging"),
      userDataOverride: "/tmp/tilde-e2e",
    });

    expect(paths).toEqual({
      logs: "/tmp/tilde-e2e/logs",
      runtimeNamespace: "@tilde-staging",
      sessionData: "/tmp/tilde-e2e",
      userData: "/tmp/tilde-e2e",
    });
  });

  it("binds Electron user data, session data, and logs from one resolved root", () => {
    const root = mkdtempSync(join(tmpdir(), "tilde-runtime-paths-"));
    temporaryDirectories.push(root);
    const paths = resolveTildeElectronRuntimePaths({
      appData: root,
      releaseConfig: getTildeReleaseConfig("dev"),
    });
    const setPath = vi.fn();
    const setAppLogsPath = vi.fn();

    installTildeElectronRuntimePaths({ setAppLogsPath, setPath }, paths);

    expect(setPath.mock.calls).toEqual([
      ["userData", join(root, "@tilde-dev")],
      ["sessionData", join(root, "@tilde-dev")],
    ]);
    expect(setAppLogsPath).toHaveBeenCalledWith(join(root, "@tilde-dev", "logs"));
  });

  it("binds electron-log to the same runtime root before initialization", () => {
    const initialize = vi.fn();
    const log = {
      initialize,
      transports: { file: { resolvePathFn: () => "/legacy/main.log" } },
    };
    const paths = resolveTildeElectronRuntimePaths({
      appData: "/Users/test/Library/Application Support",
      releaseConfig: getTildeReleaseConfig("staging"),
    });

    initializeTildeElectronLog(log, paths);

    expect(log.transports.file.resolvePathFn()).toBe(
      "/Users/test/Library/Application Support/@tilde-staging/logs/main.log"
    );
    expect(initialize).toHaveBeenCalledOnce();
  });
});
