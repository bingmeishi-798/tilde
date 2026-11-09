/// <reference lib="webworker" />
// This tab's core worker: the tabs' workers elect one (a Web Lock) to run the Tilde client core; the others relay to
// it (packages/core, hosts/web.ts). The page names the worker `tilde-core:<API origin>`.
import { runWebCoreWorker } from "@tilde/core/web";

declare const TILDE_DEFINED_CORE_BUILD: number;

const name = (self as unknown as { name: string }).name;
runWebCoreWorker({
  apiBase: name.slice(name.indexOf(":") + 1),
  build: TILDE_DEFINED_CORE_BUILD,
  // iroh's browser build, which reaches stations (vite.config.ts `tildeMeshModule`).
  loadMesh: () => import("virtual:tilde-mesh").then((mesh) => mesh.load()),
});
