export type TildeChannel = "dev" | "staging" | "prod" | "personal";

export interface TildeConfig {
  channel: TildeChannel;
  productName: string;
  apiBaseUrl: string;
  webBaseUrl: string;
  /** The URL scheme the desktop app of this channel registers. */
  urlScheme: string;
}

export const tildeLogoUrl = "brand/tilde/icon.png";

declare const TILDE_DEFINED_BUILD_FLAVOR: string | undefined;

const tildeConfigs: Record<TildeChannel, TildeConfig> = {
  dev: {
    channel: "dev",
    productName: "Tilde Dev",
    apiBaseUrl: "http://127.0.0.1:4200",
    webBaseUrl: "http://127.0.0.1:5173",
    urlScheme: "tilde-dev",
  },
  staging: {
    channel: "staging",
    productName: "Tilde Staging",
    apiBaseUrl: "http://localhost:8081",
    webBaseUrl: "http://localhost:8080",
    urlScheme: "tilde-staging",
  },
  prod: {
    channel: "prod",
    productName: "Tilde",
    apiBaseUrl: "http://127.0.0.1:8081",
    webBaseUrl: "http://127.0.0.1:8080",
    urlScheme: "tilde",
  },
  /**
   * This checkout's own instance. It is a separate channel, not a flavor of
   * `prod`, so a personal build keeps its own identity (product name, install
   * directory, protocol scheme, user-data directory) beside a release build.
   */
  personal: {
    channel: "personal",
    productName: "Tilde Personal",
    apiBaseUrl: "http://127.0.0.1:8081",
    webBaseUrl: "http://127.0.0.1:8080",
    urlScheme: "tilde-personal",
  },
};

export function parseTildeChannel(channel: string | undefined): TildeChannel {
  if (
    channel === "prod" ||
    channel === "staging" ||
    channel === "personal" ||
    channel === "dev"
  ) {
    return channel;
  }

  return "dev";
}

export function parseTildeChannelStrict(
  channel: string | undefined,
  label = "TILDE_BUILD_FLAVOR"
): TildeChannel {
  if (!channel) {
    return "dev";
  }

  if (
    channel === "prod" ||
    channel === "staging" ||
    channel === "personal" ||
    channel === "dev"
  ) {
    return channel;
  }

  throw new Error(
    `Invalid ${label} "${channel}". Expected prod, staging, personal, or dev.`
  );
}

export function getTildeConfig(channel?: string): TildeConfig {
  return tildeConfigs[parseTildeChannel(channel)];
}

export function getActiveTildeConfig(): TildeConfig {
  return getTildeConfig(
    typeof TILDE_DEFINED_BUILD_FLAVOR === "undefined"
      ? undefined
      : TILDE_DEFINED_BUILD_FLAVOR
  );
}

export type MiniAppRunLink =
  | { kind: "run"; workspace_id: string; app_id: string; route: string }
  | { kind: "invalid" };

/** Hosted channels, loopback development, and explicitly configured renderer origins own App links. */
export function parseMiniAppRunLink(
  value: string,
  rendererOrigins: readonly string[] = []
): MiniAppRunLink | undefined {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      return undefined;
    const origins = [
      ...Object.values(tildeConfigs).map((config) => config.webBaseUrl),
      ...rendererOrigins,
    ];
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      !local &&
      !origins.some((origin) => {
        try {
          return new URL(origin).origin === url.origin;
        } catch {
          return false;
        }
      })
    )
      return undefined;
    if (url.pathname !== "/") return undefined;
    if (!url.hash.startsWith("#/apps/")) return undefined;
    const route = new URL(url.hash.slice(1), "https://route.invalid");
    if (!route.pathname.startsWith("/apps/") || !/\/run\/?$/.test(route.pathname))
      return undefined;
    const match = /^\/apps\/([^/]+)\/([^/]+)\/run\/?$/.exec(route.pathname);
    if (!match) return { kind: "invalid" };
    let workspace_id: string;
    let app_id: string;
    try {
      workspace_id = decodeURIComponent(match[1]!);
      app_id = decodeURIComponent(match[2]!);
    } catch {
      return { kind: "invalid" };
    }
    if (
      [workspace_id, app_id].some(
        (id) =>
          !id.trim() ||
          id.includes("/") ||
          id.includes("\\") ||
          [...id].some((character) => character.charCodeAt(0) < 32)
      )
    )
      return { kind: "invalid" };
    return {
      kind: "run",
      workspace_id,
      app_id,
      route: `/apps/${encodeURIComponent(workspace_id)}/${encodeURIComponent(app_id)}/run${route.search}`,
    };
  } catch {
    return undefined;
  }
}
