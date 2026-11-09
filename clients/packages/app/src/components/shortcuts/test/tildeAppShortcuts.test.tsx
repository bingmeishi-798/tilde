import { act, renderHook } from "@testing-library/react";
import {
  chordKeybinding,
  sequenceKeybinding,
} from "@tilde/ui/components/settings-shortcut";
import { afterEach, describe, expect, it } from "vitest";
import {
  createDefaultAppShortcutBindings,
  type AppShortcutPlatform,
} from "../appShortcutRegistry";
import { TildeAppShortcutsProvider, useTildeAppShortcuts } from "../tildeAppShortcuts";
import {
  TildeWebClientSettingsProvider,
  tildeClientSettingsStorageKey,
} from "../../tildeClientSettings";
import { legacyTildeAppShortcutsStorageKey } from "../../readLegacyTildeClientSettings";

const wrapperFor = (platform: AppShortcutPlatform) =>
  function PlatformShortcutsProvider({ children }: { children: React.ReactNode }) {
    return (
      <TildeWebClientSettingsProvider>
        <TildeAppShortcutsProvider platform={platform}>
          {children}
        </TildeAppShortcutsProvider>
      </TildeWebClientSettingsProvider>
    );
  };

const readStoredOverrides = () =>
  JSON.parse(localStorage.getItem(tildeClientSettingsStorageKey)!).appShortcutOverrides;

describe("tildeAppShortcuts", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("persists customized bindings and rejects conflicts", () => {
    const { result } = renderHook(() => useTildeAppShortcuts(), {
      wrapper: wrapperFor("macos"),
    });

    act(() => {
      expect(
        result.current.setBinding("go-inbox", sequenceKeybinding("KeyG", "KeyX"))
      ).toBe(true);
    });

    expect(result.current.bindings["go-inbox"]).toEqual(
      sequenceKeybinding("KeyG", "KeyX")
    );
    expect(result.current.isDefault).toBe(false);

    act(() => {
      expect(
        result.current.setBinding("go-plugins", sequenceKeybinding("KeyG", "KeyX"))
      ).toBe(false);
    });
    expect(result.current.bindings["go-plugins"]).toEqual(
      createDefaultAppShortcutBindings("macos")["go-plugins"]
    );

    act(() => {
      result.current.resetAll();
    });
    expect(result.current.isDefault).toBe(true);
    expect(readStoredOverrides()).toEqual({});
    expect(result.current.bindings["go-settings"]).toEqual(
      chordKeybinding("Tilde", { meta: true })
    );
  });

  it("clears one binding without restoring its default and reloads the null", () => {
    const first = renderHook(() => useTildeAppShortcuts(), {
      wrapper: wrapperFor("macos"),
    });

    act(() => {
      expect(first.result.current.setBinding("go-inbox", null)).toBe(true);
    });

    expect(first.result.current.bindings["go-inbox"]).toBeNull();
    expect(first.result.current.isDefault).toBe(false);
    expect(readStoredOverrides()).toEqual({ "go-inbox": null });

    first.unmount();
    const second = renderHook(() => useTildeAppShortcuts(), {
      wrapper: wrapperFor("macos"),
    });
    expect(second.result.current.bindings["go-inbox"]).toBeNull();
  });

  it("rejects a sequence-prefix conflict in both editing directions", () => {
    const { result } = renderHook(() => useTildeAppShortcuts(), {
      wrapper: wrapperFor("macos"),
    });

    act(() => {
      expect(
        result.current.setBinding(
          "go-inbox",
          sequenceKeybinding("KeyG", "KeyC", "KeyI")
        )
      ).toBe(false);
    });

    act(() => {
      expect(
        result.current.setBinding(
          "go-tilde-assistant",
          sequenceKeybinding("KeyG", "KeyX", "KeyI")
        )
      ).toBe(true);
      expect(
        result.current.setBinding("go-inbox", sequenceKeybinding("KeyG", "KeyX"))
      ).toBe(false);
    });
  });

  it("uses Command defaults on macOS and Control defaults elsewhere", () => {
    const mac = renderHook(() => useTildeAppShortcuts(), {
      wrapper: wrapperFor("macos"),
    });
    expect(mac.result.current.bindings["go-settings"]).toEqual(
      chordKeybinding("Tilde", { meta: true })
    );
    expect(mac.result.current.bindings["go-search"]).toEqual(
      chordKeybinding("KeyK", { meta: true })
    );
    expect(mac.result.current.bindings["go-tasks"]).toEqual(
      sequenceKeybinding("KeyG", "KeyT")
    );
    mac.unmount();

    const windows = renderHook(() => useTildeAppShortcuts(), {
      wrapper: wrapperFor("windows"),
    });
    expect(windows.result.current.bindings["go-settings"]).toEqual(
      chordKeybinding("Tilde", { control: true })
    );
    expect(windows.result.current.bindings["go-search"]).toEqual(
      chordKeybinding("KeyK", { control: true })
    );
    expect(windows.result.current.bindings["go-tasks"]).toEqual(
      sequenceKeybinding("KeyG", "KeyT")
    );
  });

  it("migrates legacy hard-coded Mac defaults while preserving custom values", () => {
    localStorage.setItem(
      legacyTildeAppShortcutsStorageKey,
      JSON.stringify({
        "go-settings": chordKeybinding("Tilde", { meta: true }),
        "go-inbox": sequenceKeybinding("KeyG", "KeyX"),
      })
    );

    const { result } = renderHook(() => useTildeAppShortcuts(), {
      wrapper: wrapperFor("linux"),
    });

    expect(result.current.bindings["go-settings"]).toEqual(
      chordKeybinding("Tilde", { control: true })
    );
    expect(result.current.bindings["go-inbox"]).toEqual(
      sequenceKeybinding("KeyG", "KeyX")
    );
    expect(readStoredOverrides()).toEqual({
      "go-inbox": sequenceKeybinding("KeyG", "KeyX"),
    });
  });

  it("sanitizes legacy sequence-prefix conflicts during migration", () => {
    localStorage.setItem(
      legacyTildeAppShortcutsStorageKey,
      JSON.stringify({
        "go-tilde-assistant": sequenceKeybinding("KeyG", "KeyC"),
        "go-inbox": sequenceKeybinding("KeyG", "KeyC", "KeyI"),
      })
    );

    const { result } = renderHook(() => useTildeAppShortcuts(), {
      wrapper: wrapperFor("macos"),
    });

    expect(result.current.bindings["go-tilde-assistant"]).toBeNull();
    expect(result.current.bindings["go-inbox"]).toEqual(
      sequenceKeybinding("KeyG", "KeyC", "KeyI")
    );
    expect(readStoredOverrides()).toEqual({
      "go-tilde-assistant": null,
      "go-inbox": sequenceKeybinding("KeyG", "KeyC", "KeyI"),
    });
  });

  it("preserves a legacy custom chord over a newly translated default", () => {
    localStorage.setItem(
      legacyTildeAppShortcutsStorageKey,
      JSON.stringify({
        "go-settings": chordKeybinding("KeyB", { control: true }),
        "toggle-left-sidebar": chordKeybinding("KeyB", { meta: true }),
      })
    );

    const { result } = renderHook(() => useTildeAppShortcuts(), {
      wrapper: wrapperFor("linux"),
    });

    expect(result.current.bindings["go-settings"]).toEqual(
      chordKeybinding("KeyB", { control: true })
    );
    expect(result.current.bindings["toggle-left-sidebar"]).toBeNull();
    expect(readStoredOverrides()).toEqual({
      "go-settings": chordKeybinding("KeyB", { control: true }),
      "toggle-left-sidebar": null,
    });
  });
});
