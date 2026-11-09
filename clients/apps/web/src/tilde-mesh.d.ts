// The core worker's iroh (vite.config.ts `tildeMeshModule`): its browser build, loaded.
declare module "virtual:tilde-mesh" {
  import type { WebMesh } from "@tilde/core/web";

  export function load(): Promise<WebMesh>;
}
