import userEvent from "@testing-library/user-event";
import { tildeThemeLightnessMax, tildeThemeLightnessMin } from "@tilde/ui/tokens";
import {
  defaultTildeClientSettings,
  type TildeClientSettings,
} from "@tilde/native-bridge";
import { installNativeBridgeMock } from "@tilde/test-utils/native-bridge";
import { act, render, screen, waitFor } from "@tilde/test-utils/render";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TildeAppearanceProvider,
  TildeReducedMotionRootSync,
  tildeSignalHueDeg,
  defaultTildeAppearancePreferences,
  resolveTildeThemeSeed,
  useTildeAppearance,
} from "../components/tildeAppearance";
import {
  TildeWebClientSettingsProvider,
  tildeClientSettingsStorageKey,
} from "../components/tildeClientSettings";
import {
  legacyTildeAppearanceStorageKey,
  readLegacyTildeClientSettings,
} from "../components/readLegacyTildeClientSettings";

let systemThemeListener: ((event: MediaQueryListEvent) => void) | undefined;
let systemReducedMotionListener: ((event: MediaQueryListEvent) => void) | undefined;
let nativeBridge: ReturnType<typeof installNativeBridgeMock>;

const AppearanceProbe = () => {
  const appearance = useTildeAppearance();
  return (
    <>
      <output aria-label="appearance">
        {appearance.theme}:{appearance.resolvedTheme}:{appearance.fontSize}:
        {String(appearance.pointerCursors)}:{String(appearance.reducedMotion)}
      </output>
      <button onClick={() => appearance.setTheme("dark")} type="button">
        Dark
      </button>
      <button onClick={() => appearance.setTheme("default")} type="button">
        Theme Default
      </button>
      <button onClick={() => appearance.setTheme("light")} type="button">
        Soft Light
      </button>
      <button onClick={() => appearance.setTheme("signal-dark")} type="button">
        Signal Dark
      </button>
      <button onClick={() => appearance.setTheme("custom")} type="button">
        Custom
      </button>
      <button onClick={() => appearance.setCustomHue(120)} type="button">
        Hue 120
      </button>
      <button onClick={() => appearance.setCustomChroma(0.08)} type="button">
        Chroma 0.08
      </button>
      <button onClick={() => appearance.setCustomLightness(0.6)} type="button">
        Lightness 0.6
      </button>
      <button onClick={() => appearance.setCustomScheme("dark")} type="button">
        Custom dark
      </button>
      <button onClick={() => appearance.setCustomScheme("light")} type="button">
        Custom light
      </button>
      <button onClick={() => appearance.setFontSize("large")} type="button">
        Large
      </button>
      <button onClick={() => appearance.setFontSize("default")} type="button">
        Default
      </button>
      <button onClick={() => appearance.setPointerCursors(true)} type="button">
        Pointer on
      </button>
      <button onClick={() => appearance.setPointerCursors(false)} type="button">
        Pointer off
      </button>
      <button onClick={() => appearance.setReducedMotion(true)} type="button">
        Motion reduced
      </button>
      <button onClick={() => appearance.setReducedMotion(false)} type="button">
        Motion restored
      </button>
      <button onClick={() => appearance.setWindowTranslucency(false)} type="button">
        Opaque window
      </button>
      <button onClick={() => appearance.setWindowTransparency(80)} type="button">
        Transparency 80
      </button>
    </>
  );
};

const renderWithClientSettings = (children: React.ReactNode) =>
  render(<TildeWebClientSettingsProvider>{children}</TildeWebClientSettingsProvider>);

const readStoredClientSettings = () =>
  JSON.parse(
    localStorage.getItem(tildeClientSettingsStorageKey)!
  ) as TildeClientSettings;

const writeClientSettings = (settings: TildeClientSettings) => {
  localStorage.setItem(tildeClientSettingsStorageKey, JSON.stringify(settings));
};

describe("TildeAppearanceProvider", () => {
  it("applies the saved theme in a read-only accessory without publishing native appearance", async () => {
    writeClientSettings({
      ...defaultTildeClientSettings,
      appearance: { ...defaultTildeClientSettings.appearance, theme: "dark" },
    });
    renderWithClientSettings(
      <TildeAppearanceProvider syncNativeAppearance={false}>
        <AppearanceProbe />
      </TildeAppearanceProvider>
    );
    await waitFor(() =>
      expect(document.documentElement).toHaveAttribute("data-theme", "Dark mode")
    );
    expect(nativeBridge.appearance.setResolvedTheme).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    localStorage.clear();
    nativeBridge = installNativeBridgeMock({ platform: "electron" });
    systemThemeListener = undefined;
    systemReducedMotionListener = undefined;
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(
          (event: string, listener: (event: MediaQueryListEvent) => void) => {
            if (event !== "change") return;
            if (query === "(prefers-reduced-motion: reduce)") {
              systemReducedMotionListener = listener;
            } else {
              systemThemeListener = listener;
            }
          }
        ),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );
  });

  afterEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.tildeFontSize;
    delete document.documentElement.dataset.tildePointerCursors;
    delete document.documentElement.dataset.tildeReducedMotion;
    vi.unstubAllGlobals();
    Reflect.deleteProperty(globalThis, "tildeNative");
  });

  it("reads the old appearance key only as a migration source", async () => {
    localStorage.setItem(
      legacyTildeAppearanceStorageKey,
      JSON.stringify({
        theme: "dark",
        fontSize: "large",
        pointerCursors: true,
        reducedMotion: true,
      })
    );

    expect(readLegacyTildeClientSettings().appearance).toEqual({
      theme: "dark",
      fontFamily: null,
      fontSize: "large",
      pointerCursors: true,
      reducedMotion: true,
      customHue: 263,
      customChroma: defaultTildeAppearancePreferences.customChroma,
      customLightness: defaultTildeAppearancePreferences.customLightness,
      customScheme: "system",
      windowTranslucency: true,
      windowTransparency: 50,
    });

    renderWithClientSettings(
      <TildeAppearanceProvider>
        <AppearanceProbe />
      </TildeAppearanceProvider>
    );
    await waitFor(() =>
      expect(readStoredClientSettings().appearance.theme).toBe("dark")
    );
    expect(localStorage.getItem(legacyTildeAppearanceStorageKey)).not.toBeNull();
  });

  it("applies, persists, and restores every appearance preference", async () => {
    const firstRender = renderWithClientSettings(
      <TildeAppearanceProvider>
        <AppearanceProbe />
      </TildeAppearanceProvider>
    );

    expect(screen.getByLabelText("appearance")).toHaveTextContent(
      "default:Light mode:default:false:false"
    );
    expect(document.documentElement).toHaveAttribute("data-theme", "Light mode");
    await waitFor(() =>
      expect(nativeBridge.appearance.setResolvedTheme).toHaveBeenLastCalledWith("light")
    );

    await userEvent.click(screen.getByRole("button", { name: "Dark" }));
    await userEvent.click(screen.getByRole("button", { name: "Large" }));
    await userEvent.click(screen.getByRole("button", { name: "Pointer on" }));
    await userEvent.click(screen.getByRole("button", { name: "Motion reduced" }));

    expect(screen.getByLabelText("appearance")).toHaveTextContent(
      "dark:Dark mode:large:true:true"
    );
    expect(document.documentElement.dataset.theme).toBe("Dark mode");
    expect(document.documentElement.dataset.tildeFontSize).toBe("large");
    expect(document.documentElement.dataset.tildePointerCursors).toBe("true");
    expect(document.documentElement.dataset.tildeReducedMotion).toBe("true");
    await waitFor(() =>
      expect(nativeBridge.appearance.setResolvedTheme).toHaveBeenLastCalledWith("dark")
    );

    firstRender.unmount();
    for (const attribute of [
      "data-theme",
      "data-tilde-theme",
      "data-tilde-font-size",
      "data-tilde-pointer-cursors",
      "data-tilde-reduced-motion",
    ]) {
      expect(document.documentElement).not.toHaveAttribute(attribute);
    }
    for (const property of ["--tilde-theme-h", "--tilde-theme-c", "--tilde-theme-l"]) {
      expect(document.documentElement.style.getPropertyValue(property)).toBe("");
    }
    renderWithClientSettings(
      <TildeAppearanceProvider>
        <AppearanceProbe />
      </TildeAppearanceProvider>
    );
    expect(screen.getByLabelText("appearance")).toHaveTextContent(
      "dark:Dark mode:large:true:true"
    );

    await userEvent.click(screen.getByRole("button", { name: "Theme Default" }));
    await userEvent.click(screen.getByRole("button", { name: "Default" }));
    await userEvent.click(screen.getByRole("button", { name: "Pointer off" }));
    await userEvent.click(screen.getByRole("button", { name: "Motion restored" }));

    await waitFor(() =>
      expect(readStoredClientSettings().appearance).toEqual(
        defaultTildeAppearancePreferences
      )
    );
  });

  it("applies and persists the window ground's translucency and transparency", async () => {
    const view = renderWithClientSettings(
      <TildeAppearanceProvider>
        <AppearanceProbe />
      </TildeAppearanceProvider>
    );
    const root = document.documentElement;
    expect(root.dataset.tildeWindowTranslucency).toBe("on");
    expect(root.style.getPropertyValue("--tilde-window-transparency")).toBe("50%");

    await userEvent.click(screen.getByRole("button", { name: "Transparency 80" }));
    await userEvent.click(screen.getByRole("button", { name: "Opaque window" }));

    expect(root.dataset.tildeWindowTranslucency).toBe("off");
    expect(root.style.getPropertyValue("--tilde-window-transparency")).toBe("80%");
    await waitFor(() =>
      expect(readStoredClientSettings().appearance).toMatchObject({
        windowTranslucency: false,
        windowTransparency: 80,
      })
    );

    view.unmount();
    expect(root).not.toHaveAttribute("data-tilde-window-translucency");
    expect(root.style.getPropertyValue("--tilde-window-transparency")).toBe("");
  });

  it("keeps Default on Light mode when the system color scheme changes", async () => {
    renderWithClientSettings(
      <TildeAppearanceProvider>
        <AppearanceProbe />
      </TildeAppearanceProvider>
    );
    expect(document.documentElement.dataset.theme).toBe("Light mode");
    expect(document.documentElement.dataset.tildeTheme).toBe("default");
    expect(document.documentElement.style.getPropertyValue("--tilde-theme-c")).toBe(
      "0"
    );

    act(() => {
      systemThemeListener?.({ matches: true } as MediaQueryListEvent);
    });

    expect(screen.getByLabelText("appearance")).toHaveTextContent(
      "default:Light mode:default:false:false"
    );
    expect(document.documentElement.dataset.theme).toBe("Light mode");
    await waitFor(() =>
      expect(nativeBridge.appearance.setResolvedTheme).toHaveBeenLastCalledWith("light")
    );
  });

  it("lets Custom follow the system color scheme until a scheme is forced", async () => {
    renderWithClientSettings(
      <TildeAppearanceProvider>
        <AppearanceProbe />
      </TildeAppearanceProvider>
    );

    await userEvent.click(screen.getByRole("button", { name: "Custom" }));
    expect(document.documentElement.dataset.tildeTheme).toBe("custom");
    expect(document.documentElement.dataset.theme).toBe("Light mode");

    act(() => {
      systemThemeListener?.({ matches: true } as MediaQueryListEvent);
    });

    expect(document.documentElement.dataset.theme).toBe("Dark mode");
    expect(document.documentElement.dataset.tildeTheme).toBe("custom");
    await waitFor(() =>
      expect(nativeBridge.appearance.setResolvedTheme).toHaveBeenLastCalledWith("dark")
    );
  });

  it("publishes the effective system motion preference without persisting it", () => {
    renderWithClientSettings(
      <TildeAppearanceProvider>
        <AppearanceProbe />
      </TildeAppearanceProvider>
    );

    expect(document.documentElement.dataset.tildeReducedMotion).toBe("false");

    act(() => {
      systemReducedMotionListener?.({ matches: true } as MediaQueryListEvent);
    });

    expect(document.documentElement.dataset.tildeReducedMotion).toBe("true");
    expect(screen.getByLabelText("appearance")).toHaveTextContent(
      "default:Light mode:default:false:false"
    );
    expect(readStoredClientSettings().appearance.reducedMotion).toBe(false);

    act(() => {
      systemReducedMotionListener?.({ matches: false } as MediaQueryListEvent);
    });
    expect(document.documentElement.dataset.tildeReducedMotion).toBe("false");
  });

  it("syncs only reduced motion for standalone renderers", () => {
    writeClientSettings({
      ...structuredClone(defaultTildeClientSettings),
      appearance: {
        ...defaultTildeAppearancePreferences,
        fontSize: "large",
        pointerCursors: true,
        reducedMotion: true,
        theme: "dark",
      },
    });

    renderWithClientSettings(
      <TildeReducedMotionRootSync>
        <div>Standalone renderer</div>
      </TildeReducedMotionRootSync>
    );

    expect(document.documentElement.dataset.tildeReducedMotion).toBe("true");
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(document.documentElement.dataset.tildeFontSize).toBeUndefined();
    expect(document.documentElement.dataset.tildePointerCursors).toBeUndefined();
    expect(nativeBridge.appearance.setResolvedTheme).not.toHaveBeenCalled();

    writeClientSettings({
      ...structuredClone(defaultTildeClientSettings),
      appearance: {
        ...defaultTildeAppearancePreferences,
        fontSize: "large",
        pointerCursors: true,
        reducedMotion: false,
        theme: "dark",
      },
    });
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: tildeClientSettingsStorageKey,
          newValue: localStorage.getItem(tildeClientSettingsStorageKey),
        })
      );
    });
    expect(document.documentElement.dataset.tildeReducedMotion).toBe("false");

    act(() => {
      systemReducedMotionListener?.({ matches: true } as MediaQueryListEvent);
    });
    expect(document.documentElement.dataset.tildeReducedMotion).toBe("true");
  });

  it("maps legacy theme ids and applies Signal Dark from Tilde blue", async () => {
    for (const theme of ["magic-blue", "twilight", "ink", "classic-dark"] as const) {
      localStorage.setItem(
        legacyTildeAppearanceStorageKey,
        JSON.stringify({
          theme,
          fontSize: "default",
          pointerCursors: false,
          reducedMotion: false,
        })
      );
      expect(readLegacyTildeClientSettings().appearance.theme).toBe("dark");
    }

    for (const theme of ["system", "paper", "pure-light"] as const) {
      localStorage.setItem(
        legacyTildeAppearanceStorageKey,
        JSON.stringify({
          theme,
          fontSize: "default",
          pointerCursors: false,
          reducedMotion: false,
        })
      );
      expect(readLegacyTildeClientSettings().appearance.theme).toBe("default");
    }

    localStorage.setItem(
      legacyTildeAppearanceStorageKey,
      JSON.stringify({
        ...defaultTildeAppearancePreferences,
        theme: "custom",
        customLightness: 1,
      })
    );
    expect(readLegacyTildeClientSettings().appearance.customLightness).toBe(
      tildeThemeLightnessMax
    );
    localStorage.setItem(
      legacyTildeAppearanceStorageKey,
      JSON.stringify({
        ...defaultTildeAppearancePreferences,
        theme: "custom",
        customLightness: 0,
      })
    );
    expect(readLegacyTildeClientSettings().appearance.customLightness).toBe(
      tildeThemeLightnessMin
    );

    renderWithClientSettings(
      <TildeAppearanceProvider>
        <AppearanceProbe />
      </TildeAppearanceProvider>
    );

    await userEvent.click(screen.getByRole("button", { name: "Signal Dark" }));

    expect(screen.getByLabelText("appearance")).toHaveTextContent(
      "signal-dark:Dark mode:default:false:false"
    );
    expect(document.documentElement.dataset.theme).toBe("Dark mode");
    expect(document.documentElement.dataset.tildeTheme).toBe("signal-dark");
    expect(
      Number.parseFloat(
        document.documentElement.style.getPropertyValue("--tilde-theme-h")
      )
    ).toBeCloseTo(tildeSignalHueDeg, 0);
    expect(
      Number.parseFloat(
        document.documentElement.style.getPropertyValue("--tilde-theme-c")
      )
    ).toBeGreaterThan(0.06);
    await waitFor(() =>
      expect(nativeBridge.appearance.setResolvedTheme).toHaveBeenLastCalledWith("dark")
    );
  });

  it("keeps Default achromatic, tints Soft Light, and persists Custom hue, chroma, and lightness", async () => {
    expect(resolveTildeThemeSeed("default", "Light mode", 120, 0.08).chroma).toBe(0);
    expect(
      resolveTildeThemeSeed("light", "Light mode", 120, 0.08).chroma
    ).toBeGreaterThan(0);
    expect(resolveTildeThemeSeed("custom", "Light mode", 120, 0.08)).toEqual({
      hueDeg: 120,
      chroma: 0.08,
      lightness: defaultTildeAppearancePreferences.customLightness,
    });

    renderWithClientSettings(
      <TildeAppearanceProvider>
        <AppearanceProbe />
      </TildeAppearanceProvider>
    );

    await userEvent.click(screen.getByRole("button", { name: "Soft Light" }));
    expect(document.documentElement.dataset.theme).toBe("Light mode");
    expect(document.documentElement.dataset.tildeTheme).toBe("light");
    expect(
      Number.parseFloat(
        document.documentElement.style.getPropertyValue("--tilde-theme-c")
      )
    ).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole("button", { name: "Theme Default" }));
    expect(document.documentElement.dataset.theme).toBe("Light mode");
    expect(document.documentElement.dataset.tildeTheme).toBe("default");
    expect(document.documentElement.style.getPropertyValue("--tilde-theme-c")).toBe(
      "0"
    );

    await userEvent.click(screen.getByRole("button", { name: "Custom" }));
    await userEvent.click(screen.getByRole("button", { name: "Hue 120" }));
    await userEvent.click(screen.getByRole("button", { name: "Chroma 0.08" }));
    await userEvent.click(screen.getByRole("button", { name: "Lightness 0.6" }));
    expect(document.documentElement.dataset.tildeTheme).toBe("custom");
    expect(document.documentElement.style.getPropertyValue("--tilde-theme-h")).toBe(
      "120deg"
    );
    expect(document.documentElement.style.getPropertyValue("--tilde-theme-c")).toBe(
      "0.08"
    );
    expect(document.documentElement.style.getPropertyValue("--tilde-theme-l")).toBe(
      "0.6"
    );
    expect(readStoredClientSettings().appearance).toEqual({
      theme: "custom",
      customHue: 120,
      customChroma: 0.08,
      customLightness: 0.6,
      customScheme: "system",
      fontFamily: null,
      fontSize: "default",
      pointerCursors: false,
      reducedMotion: false,
      windowTranslucency: true,
      windowTransparency: 50,
    });
  });

  it("lets Custom force light or dark without leaving the custom seed", async () => {
    renderWithClientSettings(
      <TildeAppearanceProvider>
        <AppearanceProbe />
      </TildeAppearanceProvider>
    );

    await userEvent.click(screen.getByRole("button", { name: "Custom" }));
    expect(document.documentElement.dataset.theme).toBe("Light mode");

    await userEvent.click(screen.getByRole("button", { name: "Custom dark" }));
    expect(document.documentElement.dataset.theme).toBe("Dark mode");
    expect(document.documentElement.dataset.tildeTheme).toBe("custom");
    await waitFor(() =>
      expect(nativeBridge.appearance.setResolvedTheme).toHaveBeenLastCalledWith("dark")
    );

    await userEvent.click(screen.getByRole("button", { name: "Custom light" }));
    expect(document.documentElement.dataset.theme).toBe("Light mode");
    expect(document.documentElement.dataset.tildeTheme).toBe("custom");
    expect(readStoredClientSettings().appearance).toMatchObject({
      theme: "custom",
      customScheme: "light",
    });
  });
});
