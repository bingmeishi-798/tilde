import { app } from "electron";
import log from "electron-log/main";
import { getTildeReleaseConfig, type TildeReleaseConfig } from "../release-config";
import { resolveElectronE2eHooks, type ElectronE2eHooks } from "./e2e-hooks";
import {
  hasElectronUserDataOverride,
  installTildeElectronRuntimePaths,
  initializeTildeElectronLog,
  resolveTildeElectronRuntimePaths,
  type TildeElectronRuntimePaths,
} from "./runtime-paths";

export interface TildeElectronRuntime {
  e2eHooks: ElectronE2eHooks;
  paths: TildeElectronRuntimePaths;
  releaseConfig: TildeReleaseConfig;
}

let activeRuntime: TildeElectronRuntime | undefined;

export function bootstrapTildeElectronRuntime(): TildeElectronRuntime {
  if (activeRuntime) return activeRuntime;

  const releaseConfig = getTildeReleaseConfig();
  const e2eHooks = resolveElectronE2eHooks({
    isPackaged: app.isPackaged,
  });
  const commandLineUserDataPath =
    app.commandLine.hasSwitch("user-data-dir") ||
    hasElectronUserDataOverride(process.argv)
      ? app.getPath("userData")
      : undefined;
  const paths = resolveTildeElectronRuntimePaths({
    appData: app.getPath("appData"),
    releaseConfig,
    // A declared Electron profile is authoritative. The test-only temporary
    // directory exists solely as isolation for launches that omitted one.
    userDataOverride: commandLineUserDataPath ?? e2eHooks.fallbackUserDataPath,
  });

  installTildeElectronRuntimePaths(app, paths);
  app.setName(releaseConfig.productName);
  activeRuntime = Object.freeze({ e2eHooks, paths, releaseConfig });
  initializeTildeElectronLog(log, paths);
  return activeRuntime;
}
