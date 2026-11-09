import {
  getTildeConfig,
  parseTildeChannelStrict,
  type TildeChannel,
} from "@tilde/config";

export type TildeBuildFlavor = TildeChannel;
export type TildeReleaseChannel = "prod" | "staging" | "personal";

declare const TILDE_DEFINED_BUILD_FLAVOR: string | undefined;
declare const TILDE_DEFINED_R2_PUBLIC_BASE_URL: string | undefined;
declare const TILDE_DEFINED_UPDATE_URL: string | undefined;
declare const TILDE_DEFINED_API_BASE_URL: string | undefined;

export interface TildeReleaseConfig {
  flavor: TildeBuildFlavor;
  runtimeNamespace: string;
  releaseChannel?: TildeReleaseChannel;
  packageName: string;
  productName: string;
  executableName: string;
  packId: string;
  appBundleId: string;
  appUserModelId: string;
  urlScheme: string;
  apiBaseUrl: string;
  r2Path?: string;
  updateUrl?: string;
}

export type TildePackableReleaseConfig = TildeReleaseConfig & {
  releaseChannel: TildeReleaseChannel;
  r2Path: string;
};

const configs: Record<TildeBuildFlavor, Omit<TildeReleaseConfig, "updateUrl">> = {
  prod: {
    flavor: "prod",
    runtimeNamespace: "@tilde",
    releaseChannel: "prod",
    packageName: "tilde",
    productName: "Tilde",
    executableName: "tilde",
    packId: "local.tilde.desktop",
    appBundleId: "local.tilde.desktop",
    appUserModelId: "local.tilde.desktop",
    urlScheme: getTildeConfig("prod").urlScheme,
    apiBaseUrl: getTildeConfig("prod").apiBaseUrl,
    r2Path: "tilde/electron/prod",
  },
  staging: {
    flavor: "staging",
    runtimeNamespace: "@tilde-staging",
    releaseChannel: "staging",
    packageName: "tilde-staging",
    productName: "Tilde Staging",
    executableName: "tilde-staging",
    packId: "local.tilde.desktop.staging",
    appBundleId: "local.tilde.desktop.staging",
    appUserModelId: "local.tilde.desktop.staging",
    urlScheme: getTildeConfig("staging").urlScheme,
    apiBaseUrl: getTildeConfig("staging").apiBaseUrl,
    r2Path: "tilde/electron/staging",
  },
  dev: {
    flavor: "dev",
    runtimeNamespace: "@tilde-dev",
    packageName: "tilde-dev",
    productName: "Tilde Dev",
    executableName: "tilde-dev",
    packId: "local.tilde.desktop.dev",
    appBundleId: "local.tilde.desktop.dev",
    appUserModelId: "local.tilde.desktop.dev",
    urlScheme: getTildeConfig("dev").urlScheme,
    apiBaseUrl: getTildeConfig("dev").apiBaseUrl,
  },
  /**
   * This checkout's own build. Every identity below differs from `prod` on
   * purpose: a personal install must not replace, upgrade, or share state with
   * the released Tilde app on the same machine.
   */
  personal: {
    flavor: "personal",
    runtimeNamespace: "@tilde-personal",
    releaseChannel: "personal",
    packageName: "tilde-personal",
    productName: "Tilde Personal",
    executableName: "tilde-personal",
    packId: "local.tilde.personal",
    appBundleId: "local.tilde.personal",
    appUserModelId: "local.tilde.personal",
    urlScheme: getTildeConfig("personal").urlScheme,
    apiBaseUrl: getTildeConfig("personal").apiBaseUrl,
    r2Path: "tilde/electron/personal",
  },
};

function readDefinedValue(name: string) {
  switch (name) {
    case "TILDE_BUILD_FLAVOR":
      return typeof TILDE_DEFINED_BUILD_FLAVOR === "undefined"
        ? undefined
        : TILDE_DEFINED_BUILD_FLAVOR;
    case "TILDE_R2_PUBLIC_BASE_URL":
      return typeof TILDE_DEFINED_R2_PUBLIC_BASE_URL === "undefined"
        ? undefined
        : TILDE_DEFINED_R2_PUBLIC_BASE_URL;
    case "TILDE_UPDATE_URL":
      return typeof TILDE_DEFINED_UPDATE_URL === "undefined"
        ? undefined
        : TILDE_DEFINED_UPDATE_URL;
    case "TILDE_API_BASE_URL":
      return typeof TILDE_DEFINED_API_BASE_URL === "undefined"
        ? undefined
        : TILDE_DEFINED_API_BASE_URL;
    default:
      return undefined;
  }
}

function readEnv(name: string) {
  return readDefinedValue(name)?.trim() || process.env[name]?.trim();
}

function joinUrl(baseUrl: string, path: string) {
  return `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

function assertPackableReleaseConfig(
  config: TildeReleaseConfig
): asserts config is TildePackableReleaseConfig {
  if (!config.releaseChannel || !config.r2Path) {
    throw new Error(
      "Velopack releases are only enabled for TILDE_BUILD_FLAVOR=prod or staging."
    );
  }
}

/**
 * Windows' Velopack feed is a folder of its own under the flavor's: its channel files (releases.<channel>.json, …)
 * have the same names as macOS', which they would otherwise replace.
 */
function platformR2Path(
  r2Path: string | undefined,
  platform: string = process.platform
) {
  return platform === "win32" && r2Path ? `${r2Path}/win32` : r2Path;
}

export function getTildeReleaseConfig(
  flavor = parseTildeChannelStrict(readEnv("TILDE_BUILD_FLAVOR"))
): TildeReleaseConfig {
  const base = configs[flavor];
  const r2Path = platformR2Path(base.r2Path);
  const apiBaseUrl = readEnv("TILDE_API_BASE_URL") || base.apiBaseUrl;
  const explicitUpdateUrl = readEnv("TILDE_UPDATE_URL");
  const r2BaseUrl =
    readEnv("TILDE_R2_PUBLIC_BASE_URL") || readEnv("CLOUDFLARE_R2_PUBLIC_BASE_URL");
  const updateUrl =
    explicitUpdateUrl || (r2Path && r2BaseUrl ? joinUrl(r2BaseUrl, r2Path) : undefined);

  const config: TildeReleaseConfig = {
    ...base,
    apiBaseUrl,
  };
  if (r2Path) config.r2Path = r2Path;

  if (updateUrl) {
    config.updateUrl = updateUrl;
  }

  return config;
}

export function getPackableReleaseConfig(): TildePackableReleaseConfig {
  const config = getTildeReleaseConfig();

  assertPackableReleaseConfig(config);

  return config;
}

export function getPublishedAssetUrl(path: string): string {
  const baseUrl =
    readEnv("TILDE_R2_PUBLIC_BASE_URL") || readEnv("CLOUDFLARE_R2_PUBLIC_BASE_URL");
  return baseUrl ? joinUrl(baseUrl, path) : "";
}
