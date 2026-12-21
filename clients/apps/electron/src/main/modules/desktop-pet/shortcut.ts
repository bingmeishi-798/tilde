import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";

/** The helper observes the space gesture only while the desktop pet is enabled. */
export class DesktopPetShortcut {
  #child: ChildProcessWithoutNullStreams | undefined;

  constructor(
    private readonly path: string,
    private readonly toggle: () => void,
    private readonly warn: (message: string) => void
  ) {}

  start(): void {
    if (this.#child) return;
    const child = spawn(this.path, ["--desktop-pet-shortcut"], { windowsHide: true });
    this.#child = child;
    child.stderr.resume();
    child.stdin.on("error", () => undefined);
    child.once("error", (error) => {
      if (this.#child === child) this.warn(`Desktop pet shortcut: ${error.message}`);
    });
    child.once("close", (code) => {
      if (this.#child !== child) return;
      this.#child = undefined;
      if (code !== 0) this.warn(`Desktop pet shortcut exited (${code}).`);
    });
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (this.#child === child && line === "toggle") this.toggle();
    });
  }

  stop(): void {
    const child = this.#child;
    this.#child = undefined;
    child?.stdin.end();
  }
}
