import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import { resolveElectronDisplayVersion } from "./src/app-version";
import { getTildeReleaseConfig } from "./src/release-config";

const releaseConfig = getTildeReleaseConfig();
const packageJson = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "package.json"), "utf8")
) as { version: string };
const displayVersion = resolveElectronDisplayVersion({
  flavor: releaseConfig.flavor,
  packageVersion: packageJson.version,
  releaseVersion: process.env.TILDE_PACK_VERSION,
});

export default defineConfig({
  define: {
    TILDE_DEFINED_BUILD_FLAVOR: JSON.stringify(releaseConfig.flavor),
    TILDE_DEFINED_DISPLAY_VERSION: JSON.stringify(displayVersion),
    TILDE_DEFINED_R2_PUBLIC_BASE_URL: JSON.stringify(
      process.env.TILDE_R2_PUBLIC_BASE_URL ??
        process.env.CLOUDFLARE_R2_PUBLIC_BASE_URL ??
        ""
    ),
    TILDE_DEFINED_UPDATE_URL: JSON.stringify(process.env.TILDE_UPDATE_URL ?? ""),
    TILDE_DEFINED_API_BASE_URL: JSON.stringify(releaseConfig.apiBaseUrl),
  },
  resolve: {
    alias: {
      "@tilde/config": resolve("../../packages/config/src/index.ts"),
      "@tilde/i18n": resolve("../../packages/i18n/src/index.ts"),
      "@tilde/session-contract": resolve(
        "../../packages/session-contract/src/index.ts"
      ),
    },
  },
  build: {
    rolldownOptions: {
      // Rolldown runs under the workspace Node version, which may not list a
      // newer Electron builtin yet. Keep SQLite as a runtime builtin so its
      // named export remains Electron's real DatabaseSync constructor.
      // @recappi/sdk is a NAPI addon: it must stay a runtime require so the
      // platform binary resolves from the packaged node_modules.
      external: [
        "@recappi/sdk",
        "electron",
        "node:sqlite",
        "onnxruntime-node",
        "sherpa-onnx",
        "velopack",
      ],
    },
  },
});
