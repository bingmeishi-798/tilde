import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const tildeBrandIconPath = "brand/tilde/icon.png";
const tildeFaviconPath = "brand/tilde/favicon.png";

interface TildeBrandHtmlOptions {
  channel: string;
  productName: string;
}

// The in-app logo renders at most 64 CSS px, so 192 px covers a 3x display.
function tildeBrandIconFile(channel: string) {
  return fileURLToPath(
    new URL(`../assets/brand/tilde/${channel}.png`, import.meta.url)
  );
}

export function tildeBrandHtmlPlugin(options: TildeBrandHtmlOptions): Plugin {
  const assets = {
    [tildeBrandIconPath]: tildeBrandIconFile(options.channel),
    [tildeFaviconPath]: tildeBrandIconFile("favicon"),
  } as const;

  return {
    name: "tilde-brand-html",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!request.url) {
          next();
          return;
        }

        const { pathname } = new URL(request.url, "http://localhost");

        const assetPath = pathname.slice(1);
        if (assetPath !== tildeBrandIconPath && assetPath !== tildeFaviconPath) {
          next();
          return;
        }

        response.statusCode = 200;
        response.setHeader("Content-Type", "image/png");
        response.end(readFileSync(assets[assetPath]));
      });
    },
    buildStart() {
      for (const file of Object.values(assets)) this.addWatchFile(file);
    },
    generateBundle() {
      for (const [fileName, file] of Object.entries(assets)) {
        this.emitFile({ type: "asset", fileName, source: readFileSync(file) });
      }
    },
    transformIndexHtml(html) {
      return html.replaceAll("%TILDE_PRODUCT_NAME%", options.productName);
    },
  };
}
