import { analyticsBuildDefines } from "../../vite/analytics-build";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import localGroupSelectors from "../../vite/tilde-tailwind";
import { tildeBrandHtmlPlugin } from "../../vite/tilde-brand-html";
import { tildeLogoAnimationMarkupPlugin } from "../../vite/tilde-logo-animation-markup";
import { tildeI18nVitePlugin } from "@tilde/i18n/vite";
import { getTildeReleaseConfig } from "./src/release-config";
import { layoutInspectorSourcePlugin } from "../../packages/layout-inspector/src/vite";

const releaseConfig = getTildeReleaseConfig();

export default defineConfig({
  root: resolve("src/renderer"),
  define: {
    ...analyticsBuildDefines(import.meta.dirname),
    TILDE_DEFINED_BUILD_FLAVOR: JSON.stringify(releaseConfig.flavor),
    // A self-hosted instance lives at an origin the release channels do not
    // name, so a personal build points at it through TILDE_API_BASE_URL.
    // "/" keeps the release default when the variable is unset.
    TILDE_DEFINED_API_BASE_URL: JSON.stringify(
      process.env.TILDE_API_BASE_URL?.trim() || "/"
    ),
    TILDE_DEFINED_POSTHOG_KEY: JSON.stringify(
      process.env.TILDE_POSTHOG_KEY?.trim() ?? ""
    ),
    TILDE_DEFINED_POSTHOG_HOST: JSON.stringify(
      process.env.TILDE_POSTHOG_HOST?.trim() ?? ""
    ),
  },
  resolve: {
    alias: {
      "@tilde/app/styles.css": resolve("../../packages/app/src/styles.css"),
      "@tilde/app": resolve("../../packages/app/src/index.tsx"),
      "@tilde/layout-inspector": resolve(
        "../../packages/layout-inspector/src/index.ts"
      ),
      "@tilde/chat-contract/dynamic-ui-cards": resolve(
        "../../packages/chat-contract/src/dynamic-ui/cardsEntry.ts"
      ),
      "@tilde/chat-contract/mini-app-runtime": resolve(
        "../../packages/chat-contract/src/mini-app/runtime.ts"
      ),
      "@tilde/chat-contract": resolve("../../packages/chat-contract/src/index.ts"),
      "@tilde/config": resolve("../../packages/config/src/index.ts"),
      "@tilde/core/contract": resolve("../../packages/core/src/contract.ts"),
      "@tilde/core/chat": resolve("../../packages/core/src/chat/public.ts"),
      "@tilde/core/markdown": resolve("../../packages/core/src/markdown/index.ts"),
      "@tilde/core/api-schemas": resolve(
        "../../packages/core/src/tilde/api-schemas.ts"
      ),
      "@tilde/core-client": resolve("../../packages/core-client/src/index.tsx"),
      "@tilde/i18n/react": resolve("../../packages/i18n/src/react.tsx"),
      "@tilde/i18n": resolve("../../packages/i18n/src/index.ts"),
      "@tilde/native-bridge": resolve("../../packages/native-bridge/src/index.ts"),
      "@tilde/session-contract": resolve(
        "../../packages/session-contract/src/index.ts"
      ),
      "@tilde/ui/styles.css": resolve("../../packages/ui/src/styles.css"),
      "@tilde/ui": resolve("../../packages/ui/src"),
    },
  },
  plugins: [
    layoutInspectorSourcePlugin({
      root: resolve(import.meta.dirname, "../../.."),
    }),
    tildeI18nVitePlugin(),
    tildeBrandHtmlPlugin({
      channel: releaseConfig.flavor,
      productName: releaseConfig.productName,
    }),
    tildeLogoAnimationMarkupPlugin(),
    react(),
    tailwindcss(),
    localGroupSelectors(),
  ],
  build: {
    outDir: resolve(".vite/renderer/main_window"),
    emptyOutDir: true,
    rolldownOptions: {
      tsconfig: resolve("tsconfig.renderer.json"),
    },
  },
  optimizeDeps: {
    include: ["react-aria-components", "tailwind-merge"],
    rolldownOptions: {},
  },
});
