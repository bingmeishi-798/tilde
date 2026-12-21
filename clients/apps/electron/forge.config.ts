import type { ForgeConfig } from "@electron-forge/shared-types";
import { MakerDeb } from "@electron-forge/maker-deb";
import { MakerRpm } from "@electron-forge/maker-rpm";
import { AutoUnpackNativesPlugin } from "@electron-forge/plugin-auto-unpack-natives";
import { FusesPlugin } from "@electron-forge/plugin-fuses";
import { VitePlugin } from "@electron-forge/plugin-vite";
import { FuseV1Options, FuseVersion } from "@electron/fuses";
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { notificationSoundPath } from "./scripts/dev-electron-bundle";
import { appLocalizationsHook } from "./scripts/app-localizations";
import { electronDownloadCache } from "./scripts/electron-download-cache";
import { chromiumLocalesHook, trimVelopackNatives } from "./scripts/package-trim";
import {
  petReactionModelDirectory,
  preparePetReactionModel,
} from "./scripts/pet-reaction-model";
import { getTildeReleaseConfig } from "./src/release-config";

const require = createRequire(import.meta.url);
const releaseConfig = getTildeReleaseConfig();
const electronCacheRoot =
  process.env.TILDE_ELECTRON_BUILD_CACHE || electronDownloadCache();
if (electronCacheRoot) {
  console.info(`Electron download cache: ${electronCacheRoot}`);
}
const forgeOutDir =
  process.env.TILDE_FORGE_OUT_DIR ?? resolve(import.meta.dirname, "out");
const packagedRuntimeDependencies = [
  "velopack",
  "@neon-rs/load",
  "sherpa-onnx",
  "onnxruntime-node",
  "onnxruntime-common",
];
/**
 * `@recappi/sdk` resolves its prebuilt binary from a per-triple sibling
 * package, so the packaged app needs both the loader and the one binary that
 * matches the target. Platforms the SDK does not publish for ship without it
 * and degrade to an unavailable capability at runtime.
 */
const recappiPlatformPackages: Record<string, string> = {
  "darwin/arm64": "@recappi/sdk-darwin-arm64",
  "darwin/x64": "@recappi/sdk-darwin-x64",
  "linux/x64": "@recappi/sdk-linux-x64-gnu",
  "win32/arm64": "@recappi/sdk-win32-arm64-msvc",
  "win32/ia32": "@recappi/sdk-win32-ia32-msvc",
  "win32/x64": "@recappi/sdk-win32-x64-msvc",
};

function audioCaptureRuntimeDependencies(platform: string, arch: string) {
  const platformPackage = recappiPlatformPackages[`${platform}/${arch}`];
  return platformPackage ? ["@recappi/sdk", platformPackage] : [];
}

/**
 * Locates an installed package's root directory. A package with an `exports`
 * map need not expose its own package.json, so the direct lookup is only the
 * fast path; otherwise the resolved entry point is walked up to the manifest
 * that actually names the package.
 */
function packageDirectory(dependency: string) {
  try {
    return dirname(require.resolve(`${dependency}/package.json`));
  } catch {
    let current = dirname(require.resolve(dependency));
    while (true) {
      const manifest = join(current, "package.json");
      if (
        existsSync(manifest) &&
        JSON.parse(readFileSync(manifest, "utf8")).name === dependency
      ) {
        return current;
      }
      const parent = dirname(current);
      if (parent === current) {
        throw new Error(`Could not locate the ${dependency} package root.`);
      }
      current = parent;
    }
  }
}
const channelIconBasePath = resolve(
  import.meta.dirname,
  "build",
  "icons",
  releaseConfig.flavor,
  "icon"
);
const channelIconPngPath = `${channelIconBasePath}.png`;
const statusTrayIconPaths = [
  resolve(import.meta.dirname, "build/icons/tray/TildeTemplate.png"),
  resolve(import.meta.dirname, "build/icons/tray/TildeTemplate@2x.png"),
  resolve(import.meta.dirname, "build/icons/tray/TildeTray.png"),
];

function toError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error));
}

const config: ForgeConfig = {
  outDir: forgeOutDir,
  hooks: { prePackage: preparePetReactionModel },
  packagerConfig: {
    ...(electronCacheRoot ? { download: { cacheRoot: electronCacheRoot } } : {}),
    name: releaseConfig.productName,
    executableName: releaseConfig.executableName,
    ...(process.env.TILDE_ELECTRON_ZIP_DIR
      ? { electronZipDir: process.env.TILDE_ELECTRON_ZIP_DIR }
      : {}),
    // Window, tray and file icons. macOS .icns assets are not part of this
    // checkout: it builds for Windows and Linux only.
    icon: channelIconBasePath,
    protocols: [
      {
        name: releaseConfig.productName,
        schemes: [releaseConfig.urlScheme],
      },
    ],
    asar: {
      unpack:
        "{dist/native/**,node_modules/velopack/lib/native/**,node_modules/@recappi/**}",
      unpackDir: "node_modules/onnxruntime-node/bin",
    },
    extraResource: [
      "dist/native",
      "resources/pet",
      petReactionModelDirectory,
      channelIconPngPath,
      notificationSoundPath,
      ...statusTrayIconPaths,
    ],
    afterCopyExtraResources: [
      chromiumLocalesHook(releaseConfig.productName),
      appLocalizationsHook(releaseConfig.productName),
    ],
    afterCopy: [
      (buildPath, _electronVersion, platform, arch, callback) => {
        try {
          const nodeModulesDir = join(buildPath, "node_modules");
          mkdirSync(nodeModulesDir, { recursive: true });

          for (const dependency of [
            ...packagedRuntimeDependencies,
            ...audioCaptureRuntimeDependencies(platform, arch),
          ]) {
            const source = packageDirectory(dependency);
            const destination = join(nodeModulesDir, ...dependency.split("/"));

            cpSync(source, destination, {
              dereference: true,
              ...(dependency === "onnxruntime-node"
                ? {
                    filter: (path: string) => {
                      const [binary, version, os, architecture] = relative(
                        source,
                        path
                      ).split(sep);
                      return (
                        binary !== "bin" ||
                        !version ||
                        ((!os || os === platform) &&
                          (!architecture || architecture === arch))
                      );
                    },
                  }
                : {}),
              force: true,
              recursive: true,
            });
            if (dependency === "velopack") {
              trimVelopackNatives(destination, platform, arch);
            }
          }

          callback();
        } catch (error) {
          callback(toError(error));
        }
      },
    ],
  },
  rebuildConfig: {},
  makers: [new MakerRpm({}), new MakerDeb({})],
  plugins: [
    new AutoUnpackNativesPlugin({}),
    new VitePlugin({
      build: [
        {
          entry: "src/main.ts",
          config: "vite.main.config.ts",
          target: "main",
        },
        {
          entry: "src/preload.ts",
          config: "vite.preload.config.ts",
          target: "main",
        },
        {
          entry: "src/browser-page-preload.ts",
          config: "vite.preload.config.ts",
          target: "main",
        },
        {
          entry: "src/core.ts",
          config: "vite.core.config.ts",
          target: "main",
        },
        {
          entry: "src/main/pet-reaction-worker.ts",
          config: "vite.main.config.ts",
          target: "main",
        },
      ],
      renderer: [
        {
          name: "main_window",
          config: "vite.renderer.config.ts",
        },
      ],
    }),
    // Harden the packaged app by flipping Electron fuses at package time.
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
      // Packaged renderer is served from the privileged assets:// scheme, not file://.
      [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
    }),
  ],
};

export default config;
