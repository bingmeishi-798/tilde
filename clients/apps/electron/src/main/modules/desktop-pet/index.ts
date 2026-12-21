import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BrowserWindow, nativeImage, screen } from "electron";
import {
  defaultDesktopPetWakeWord,
  type DesktopPetPose,
  type DesktopPetState,
} from "@tilde/native-bridge";
import { configureManagedWindow } from "../../managed-window";
import {
  anchorPetBounds,
  clampPetBounds,
  containPetBounds,
  petCollapsedBounds,
  resizeAnchoredPetBounds,
  snapPetBounds,
  type PetAnchor,
  type PetMargins,
} from "./bounds";
import { createDesktopPetWindowOptions } from "../../window-options";
import type { WebContentsRegistry } from "../ipc";
import type { NativeSurfaceService } from "../surfaces";
import { PetReactionService } from "./reaction";
import { DesktopPetShortcut } from "./shortcut";

export type DesktopPetBounds = {
  height: number;
  width: number;
  x: number;
  y: number;
};

export type DesktopPetSettings = {
  enabled: boolean;
  name: string;
  size: number;
  wakeWord: string;
};

/** The client settings the pet reads and writes, as the preferences service takes them. */
export interface DesktopPetPreferences {
  state():
    | {
        clientSettings?:
          | {
              desktopPetEnabled?: boolean | undefined;
              desktopPetName?: string | undefined;
              desktopPetSize?: number | undefined;
              desktopPetWakeWord?: string | undefined;
            }
          | undefined;
      }
    | Promise<{
        clientSettings?:
          | {
              desktopPetEnabled?: boolean | undefined;
              desktopPetName?: string | undefined;
              desktopPetSize?: number | undefined;
              desktopPetWakeWord?: string | undefined;
            }
          | undefined;
      }>;
  update(patch: {
    clientSettings: {
      desktopPetEnabled?: boolean;
      desktopPetName?: string;
      desktopPetSize?: number;
    };
  }): Promise<unknown>;
}

export interface DesktopPetWindowOptions {
  dataDirectory: string;
  /** The picture shipped with the app, used until the reader picks their own. */
  defaultImagePath: string;
  emitChanged(state: DesktopPetState): void;
  emitPoseSequence(poses: DesktopPetPose[]): void;
  logger: { error(message: string): void; warn(message: string): void };
  onClosed(): void;
  preloadPath: string;
  reactionModelDirectory: string;
  preferences: DesktopPetPreferences;
  registry: WebContentsRegistry;
  secure(window: BrowserWindow): void;
  shortcutHostPath?: string | undefined;
  surfaces: NativeSurfaceService;
  url: string;
}

const defaultName = "小猪";
const defaultSize = 220;

/**
 * The transparent window the desktop pet lives in. Main owns its position and
 * picture; the renderer draws the pet and asks for the moves, resizes and
 * pointer pass-through its own layout needs. The window stays while the pet is
 * enabled and a user closes it, and comes back when it is enabled again.
 */
export class DesktopPetWindowService {
  #window: BrowserWindow | undefined;
  #opening: Promise<BrowserWindow | undefined> | undefined;
  #enabled = false;
  #name = defaultName;
  #size = defaultSize;
  #wakeWord = defaultDesktopPetWakeWord;
  #bounds: DesktopPetBounds | undefined;
  #collapsedBounds: DesktopPetBounds | undefined;
  #imageVersion: string | null = null;
  #interactive = true;
  #pinned = true;
  #closing = false;
  #saveTimer: ReturnType<typeof setTimeout> | undefined;
  #boundsWrite = Promise.resolve();
  #lastMoveEmit = 0;
  #moveEmitTimer: ReturnType<typeof setTimeout> | undefined;
  #poseVersion = 0;
  readonly #reactions: PetReactionService;
  readonly #shortcut: DesktopPetShortcut | undefined;

  constructor(private readonly options: DesktopPetWindowOptions) {
    this.#reactions = new PetReactionService(
      options.reactionModelDirectory,
      (message) => options.logger.warn(message)
    );
    if (options.shortcutHostPath) {
      this.#shortcut = new DesktopPetShortcut(
        options.shortcutHostPath,
        () => this.toggleVisibility(),
        (message) => options.logger.warn(message)
      );
    }
  }

  async initialize(): Promise<void> {
    await this.#loadBounds();
    await this.applyPreferences();
  }

  /** The reader changed a pet setting in Settings: follow it without writing it back. */
  async applyPreferences(): Promise<void> {
    const settings = await this.#settings();
    this.#name = settings.name;
    this.#size = settings.size;
    this.#wakeWord = settings.wakeWord;
    this.#enabled = settings.enabled;
    if (this.#enabled) await this.#ensureWindow();
    else this.#destroyWindow();
    this.#emit();
  }

  status(): DesktopPetState {
    return this.#state();
  }

  reaction(turn: { question: string; reply: string }) {
    return this.#reactions.classify(turn);
  }

  async pose({ text }: { text: string }): Promise<DesktopPetPose[]> {
    const window = this.#window;
    if (!this.#enabled || !window || window.isDestroyed() || !window.isVisible())
      return [];
    const version = ++this.#poseVersion;
    const poses = await this.#reactions.pose(text);
    if (
      version !== this.#poseVersion ||
      !this.#enabled ||
      this.#window !== window ||
      window.isDestroyed() ||
      !window.isVisible()
    )
      return [];
    if (poses.length > 0) this.options.emitPoseSequence(poses);
    return poses;
  }

  async setEnabled(input: { enabled: boolean }): Promise<DesktopPetState> {
    const enabled = input.enabled;
    if (this.#enabled !== enabled) {
      this.#enabled = enabled;
      await this.options.preferences.update({
        clientSettings: { desktopPetEnabled: enabled },
      });
    }
    if (enabled) await this.#ensureWindow();
    else this.#destroyWindow();
    this.#emit();
    return this.#state();
  }

  async configure(patch: {
    name?: string;
    pinned?: boolean;
    size?: number;
  }): Promise<DesktopPetState> {
    const settings: { desktopPetName?: string; desktopPetSize?: number } = {};
    if (patch.name !== undefined && patch.name !== this.#name) {
      this.#name = patch.name;
      settings.desktopPetName = patch.name;
    }
    if (patch.size !== undefined && patch.size !== this.#size) {
      this.#size = patch.size;
      settings.desktopPetSize = patch.size;
    }
    if (Object.keys(settings).length > 0)
      await this.options.preferences.update({ clientSettings: settings });
    if (patch.pinned !== undefined && patch.pinned !== this.#pinned) {
      this.#pinned = patch.pinned;
      this.#applyPin();
      this.#scheduleSaveBounds();
    }
    this.#emit();
    return this.#state();
  }

  move(position: {
    margins?: PetMargins;
    snap?: boolean;
    x: number;
    y: number;
  }): DesktopPetState {
    const window = this.#window;
    if (window && !window.isDestroyed()) {
      const bounds = window.getBounds();
      this.#collapsedBounds = undefined;
      const next = { ...bounds, x: position.x, y: position.y };
      const area = screen.getDisplayNearestPoint(
        screen.getCursorScreenPoint()
      ).workArea;
      window.setBounds(
        position.snap
          ? snapPetBounds(next, area, position.margins)
          : clampPetBounds(next, area),
        false
      );
      this.#bounds = window.getBounds();
      this.#scheduleSaveBounds();
    }
    this.#emitMove();
    return this.#state();
  }

  resize(input: {
    anchor: PetAnchor;
    expanded?: boolean;
    height: number;
    preserveAnchor?: boolean;
    width: number;
  }): DesktopPetState {
    const window = this.#window;
    if (window && !window.isDestroyed()) {
      const current = window.getBounds();
      const restored = input.expanded === false ? this.#collapsedBounds : undefined;
      if (!input.preserveAnchor) {
        if (input.expanded) this.#collapsedBounds ??= current;
        else this.#collapsedBounds = undefined;
      }
      const display = screen.getDisplayMatching(current);
      const { anchor, height, width } = input;
      const next =
        restored?.width === width && restored.height === height
          ? this.#clamp(restored)
          : input.preserveAnchor
            ? resizeAnchoredPetBounds(current, display.workArea, anchor, width, height)
            : containPetBounds(
                anchorPetBounds(current, anchor, width, height),
                display.workArea
              );
      if (
        next.width === current.width &&
        next.height === current.height &&
        next.x === current.x &&
        next.y === current.y
      )
        return this.#state();
      window.setBounds(next, false);
      this.#bounds = window.getBounds();
      this.#scheduleSaveBounds();
    }
    this.#emit();
    return this.#state();
  }

  setInteractive(input: { interactive: boolean }): DesktopPetState {
    const interactive = input.interactive;
    if (interactive === this.#interactive) return this.#state();
    this.#interactive = interactive;
    const window = this.#window;
    if (window && !window.isDestroyed() && process.platform !== "linux")
      window.setIgnoreMouseEvents(!interactive, { forward: true });
    return this.#state();
  }

  focus(): DesktopPetState {
    const window = this.#window;
    if (window && !window.isDestroyed()) {
      window.show();
      window.focus();
    }
    return this.#state();
  }

  toggleVisibility(): void {
    const window = this.#window;
    if (!window || window.isDestroyed()) return;
    if (window.isVisible()) {
      this.#poseVersion += 1;
      window.hide();
    } else window.showInactive();
    this.#emit();
  }

  async setImage(input: {
    bytes: Uint8Array;
    fileName: string;
  }): Promise<DesktopPetState> {
    const image = nativeImage.createFromBuffer(Buffer.from(input.bytes));
    if (image.isEmpty()) throw new Error("The picture could not be read as an image.");
    const largest = Math.max(image.getSize().width, image.getSize().height);
    const bounded =
      largest > 1_024
        ? image.resize(
            image.getSize().width >= image.getSize().height
              ? { width: 1_024, quality: "best" }
              : { height: 1_024, quality: "best" }
          )
        : image;
    const png = bounded.toPNG();
    if (png.byteLength === 0) throw new Error("The picture could not be encoded.");
    const directory = join(this.options.dataDirectory, "desktop-pet");
    await mkdir(directory, { recursive: true });
    const path = join(directory, "pet.png");
    const temporary = `${path}.tmp`;
    await writeFile(temporary, png, { mode: 0o600 });
    await rename(temporary, path);
    this.#imageVersion = createHash("sha256").update(png).digest("hex").slice(0, 16);
    this.#emit();
    return this.#state();
  }

  async image(): Promise<{
    blinkDataUrl: string | null;
    dataUrl: string | null;
    happyDataUrl: string | null;
    mouthDataUrl: string | null;
    version: string | null;
  }> {
    const custom = join(this.options.dataDirectory, "desktop-pet", "pet.png");
    const rest = this.options.defaultImagePath.replace(/\.png$/i, "-rest.png");
    for (const path of [custom, rest, this.options.defaultImagePath]) {
      try {
        const bytes = await readFile(path);
        const version =
          path === custom && this.#imageVersion
            ? this.#imageVersion
            : createHash("sha256").update(bytes).digest("hex").slice(0, 16);
        if (path === custom) this.#imageVersion = version;
        const [blinkDataUrl, happyDataUrl, mouthDataUrl] = await Promise.all([
          path === custom
            ? null
            : this.#readFrame(path.replace(/\.png$/i, "-blink.png")),
          path === rest ? this.#readFrame(this.options.defaultImagePath) : null,
          path === rest ? this.#readFrame(path.replace(/\.png$/i, "-mouth.png")) : null,
        ]);
        return {
          blinkDataUrl,
          dataUrl: `data:image/png;base64,${bytes.toString("base64")}`,
          happyDataUrl,
          mouthDataUrl,
          version,
        };
      } catch {
        // Try the next picture; with neither, the renderer draws its fallback.
      }
    }
    return {
      blinkDataUrl: null,
      dataUrl: null,
      happyDataUrl: null,
      mouthDataUrl: null,
      version: null,
    };
  }

  async #readFrame(path: string): Promise<string | null> {
    try {
      const bytes = await readFile(path);
      return `data:image/png;base64,${bytes.toString("base64")}`;
    } catch {
      return null;
    }
  }

  /** The app is closing: take the window away without changing what the user chose. */
  close(): void {
    this.#closing = true;
    if (this.#moveEmitTimer) clearTimeout(this.#moveEmitTimer);
    this.#flushBounds();
    this.#destroyWindow();
  }

  async #ensureWindow(): Promise<BrowserWindow | undefined> {
    if (this.#closing) return undefined;
    if (this.#opening) return this.#opening;
    const existing = this.#window;
    if (existing && !existing.isDestroyed()) return existing;
    const opening = this.#openWindow();
    this.#opening = opening;
    try {
      return await opening;
    } finally {
      if (this.#opening === opening) this.#opening = undefined;
    }
  }

  async #openWindow(): Promise<BrowserWindow | undefined> {
    const bounds = this.#bounds ?? this.#defaultBounds();
    const window = new BrowserWindow(
      createDesktopPetWindowOptions({
        bounds,
        preloadPath: this.options.preloadPath,
        windowId: "desktop-pet",
        windowRole: "desktop-pet-window",
      })
    );
    this.#window = window;
    this.#applyPin();
    if (process.platform !== "linux")
      window.setIgnoreMouseEvents(!this.#interactive, { forward: true });
    window.on("closed", () => {
      if (this.#window === window) {
        this.#window = undefined;
        if (!this.#closing) this.#emit();
      }
      if (!this.#closing && !this.#window) this.options.onClosed();
    });
    window.webContents.on("render-process-gone", () => {
      if (!this.#closing && this.#window === window) this.options.onClosed();
    });
    try {
      await configureManagedWindow({
        browserWindow: window,
        failureLabel: "desktop pet",
        id: "desktop-pet",
        installWindowSecurity: () => this.options.secure(window),
        loadUrl: this.options.url,
        logger: this.options.logger,
        role: "desktop-pet-window",
        route: "/desktop-pet",
        showOnReady: false,
        surfaces: this.options.surfaces,
        webContentsRegistry: this.options.registry,
      });
      if (window.isDestroyed()) return undefined;
      window.showInactive();
      this.#shortcut?.start();
    } catch (error) {
      this.options.logger.error(
        `The desktop pet window did not open: ${error instanceof Error ? error.message : String(error)}`
      );
      if (!window.isDestroyed()) window.destroy();
      if (this.#window === window) this.#window = undefined;
      return undefined;
    }
    return window;
  }

  #destroyWindow(): void {
    this.#shortcut?.stop();
    this.#reactions.close();
    const window = this.#window;
    this.#window = undefined;
    this.#opening = undefined;
    this.#collapsedBounds = undefined;
    if (window && !window.isDestroyed()) window.destroy();
  }

  #applyPin(): void {
    const window = this.#window;
    if (!window || window.isDestroyed()) return;
    window.setAlwaysOnTop(this.#pinned, "floating");
    window.setVisibleOnAllWorkspaces(this.#pinned, {
      skipTransformProcessType: true,
      visibleOnFullScreen: this.#pinned,
    });
  }

  #state(): DesktopPetState {
    const window = this.#window;
    const live = window && !window.isDestroyed();
    return {
      bounds: live ? window.getBounds() : (this.#bounds ?? null),
      enabled: this.#enabled,
      imageVersion: this.#imageVersion,
      name: this.#name,
      pinned: this.#pinned,
      size: this.#size,
      visible: live ? window.isVisible() : false,
      wakeWord: this.#wakeWord,
    };
  }

  #emit(): void {
    this.options.emitChanged(this.#state());
  }

  /** A drag emits at most this often; the renderer reads the window itself for the frames between. */
  #emitMove(): void {
    const now = Date.now();
    if (now - this.#lastMoveEmit >= 120) {
      this.#lastMoveEmit = now;
      this.#emit();
      return;
    }
    if (this.#moveEmitTimer) return;
    this.#moveEmitTimer = setTimeout(() => {
      this.#moveEmitTimer = undefined;
      this.#lastMoveEmit = Date.now();
      this.#emit();
    }, 120);
  }

  async #settings(): Promise<DesktopPetSettings> {
    const preferences = await this.options.preferences.state();
    const settings = preferences.clientSettings;
    return {
      enabled: settings?.desktopPetEnabled === true,
      name: settings?.desktopPetName ?? defaultName,
      size: settings?.desktopPetSize ?? defaultSize,
      wakeWord: settings?.desktopPetWakeWord ?? defaultDesktopPetWakeWord,
    };
  }

  #defaultBounds(): DesktopPetBounds {
    const workArea = screen.getPrimaryDisplay().workArea;
    const size = petCollapsedBounds(this.#size);
    return {
      ...size,
      x: workArea.x + workArea.width - size.width - 24,
      y: workArea.y + workArea.height - size.height - 24,
    };
  }

  #clamp(bounds: DesktopPetBounds): DesktopPetBounds {
    const display = screen.getDisplayMatching(bounds);
    return clampPetBounds(bounds, display.workArea);
  }

  async #loadBounds(): Promise<void> {
    try {
      const raw = await readFile(this.#boundsPath(), "utf8");
      const parsed = JSON.parse(raw) as Partial<DesktopPetBounds & { pinned: boolean }>;
      if (typeof parsed.pinned === "boolean") this.#pinned = parsed.pinned;
      if (
        typeof parsed.x === "number" &&
        typeof parsed.y === "number" &&
        typeof parsed.width === "number" &&
        typeof parsed.height === "number"
      ) {
        this.#bounds = this.#clamp({
          height: Math.round(parsed.height),
          width: Math.round(parsed.width),
          x: Math.round(parsed.x),
          y: Math.round(parsed.y),
        });
      }
    } catch {
      // No saved position (first run) or an unreadable file: the default stands.
    }
  }

  #boundsPath(): string {
    return join(this.options.dataDirectory, "desktop-pet", "bounds.json");
  }

  #scheduleSaveBounds(): void {
    if (this.#saveTimer) clearTimeout(this.#saveTimer);
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = undefined;
      this.#flushBounds();
    }, 400);
  }

  #flushBounds(): void {
    if (this.#saveTimer) clearTimeout(this.#saveTimer);
    this.#saveTimer = undefined;
    const window = this.#window;
    if (window && !window.isDestroyed()) this.#bounds = window.getBounds();
    const bounds = this.#collapsedBounds ?? this.#bounds;
    if (!bounds) return;
    const path = this.#boundsPath();
    const directory = join(this.options.dataDirectory, "desktop-pet");
    const snapshot = JSON.stringify({ ...bounds, pinned: this.#pinned });
    this.#boundsWrite = this.#boundsWrite
      .then(() => mkdir(directory, { recursive: true }))
      .then(() => writeFile(`${path}.tmp`, snapshot, { mode: 0o600 }))
      .then(() => rename(`${path}.tmp`, path))
      .catch(() => rm(`${path}.tmp`, { force: true }).catch(() => undefined));
  }
}
