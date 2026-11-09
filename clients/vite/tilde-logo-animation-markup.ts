import { fileURLToPath } from "node:url";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport, type Plugin } from "vite";

const virtualModuleId = "virtual:tilde-logo-animation-markup";
const resolvedVirtualModuleId = `\0${virtualModuleId}`;
const componentFile = fileURLToPath(
  new URL(
    "../packages/ui/src/components/tilde-mascot/TildeLogoAnimation.tsx",
    import.meta.url
  )
);

type TildeLogoAnimationModule = {
  TildeLogoAnimation: ComponentType<{
    "aria-hidden": boolean;
    cutout: boolean;
    size: string;
    style: { color: string };
  }>;
};

// A first paint that runs before the application loads React shows the logo
// animation as markup. Render the real component at build time so that both
// stay one design. The cutout aperture shows whatever surface is behind it, and
// the mark fills the element that sizes it.
export function tildeLogoAnimationMarkupPlugin(): Plugin {
  return {
    name: "tilde-logo-animation-markup",
    resolveId(id) {
      return id === virtualModuleId ? resolvedVirtualModuleId : undefined;
    },
    async load(id) {
      if (id !== resolvedVirtualModuleId) return undefined;
      this.addWatchFile(componentFile);
      const { module } = await runnerImport<TildeLogoAnimationModule>(componentFile, {
        configFile: false,
        logLevel: "error",
      });
      const markup = renderToStaticMarkup(
        createElement(module.TildeLogoAnimation, {
          "aria-hidden": true,
          cutout: true,
          size: "100%",
          style: { color: "inherit" },
        })
      );
      return `export default ${JSON.stringify(markup)};`;
    },
  };
}
