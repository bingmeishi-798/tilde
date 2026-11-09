import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import localGroupSelectors from "../../vite/tilde-tailwind";
import { getTildeConfig, parseTildeChannelStrict } from "@tilde/config";
import { defineConfig } from "vite";
import { tildeBrandHtmlPlugin } from "../../vite/tilde-brand-html";

export function resolveAdminBuildConfiguration(environment: {
  TILDE_API_BASE_URL?: string;
  TILDE_BUILD_FLAVOR?: string;
  TILDE_SELFHOST_BUILD?: string;
}) {
  const tildeBuildFlavor = normalizeTildeBuildFlavorStrict(
    environment.TILDE_BUILD_FLAVOR
  );
  const tildeConfig = getTildeConfig(tildeBuildFlavor);
  const explicitApiBaseUrl = environment.TILDE_API_BASE_URL?.trim();

  if (
    explicitApiBaseUrl &&
    tildeBuildFlavor !== "dev" &&
    environment.TILDE_SELFHOST_BUILD !== "true"
  ) {
    throw new Error(
      "TILDE_API_BASE_URL is only supported for dev Admin builds. Staging and production use their channel-owned API origins."
    );
  }

  return {
    apiBaseUrl: explicitApiBaseUrl || tildeConfig.apiBaseUrl,
    tildeBuildFlavor,
    tildeConfig,
  };
}

function normalizeTildeBuildFlavorStrict(value: string | undefined) {
  if (!value) {
    throw new Error(
      "Missing TILDE_BUILD_FLAVOR. Use an Admin build or deploy script that selects dev, staging, or prod."
    );
  }

  return parseTildeChannelStrict(value);
}

export function createAdminViteConfig(environment: {
  TILDE_API_BASE_URL?: string;
  TILDE_BUILD_FLAVOR?: string;
  TILDE_SELFHOST_BUILD?: string;
}) {
  const { apiBaseUrl, tildeBuildFlavor, tildeConfig } =
    resolveAdminBuildConfiguration(environment);

  return {
    define: {
      TILDE_DEFINED_BUILD_FLAVOR: JSON.stringify(tildeBuildFlavor),
      TILDE_DEFINED_API_BASE_URL: JSON.stringify(apiBaseUrl),
    },
    resolve: {
      alias: {
        "@tilde/config": resolve("../../packages/config/src/index.ts"),
        "@tilde/ui/styles.css": resolve("../../packages/ui/src/styles.css"),
        "@tilde/ui": resolve("../../packages/ui/src"),
      },
    },
    plugins: [
      tildeBrandHtmlPlugin({
        channel: tildeBuildFlavor,
        productName: `${tildeConfig.productName} Admin`,
      }),
      react(),
      tailwindcss(),
      localGroupSelectors(),
    ],
    build: {
      rolldownOptions: {
        tsconfig: resolve("tsconfig.app.json"),
      },
    },
    optimizeDeps: {
      rolldownOptions: {},
    },
  };
}

export default defineConfig(() => createAdminViteConfig(process.env));
