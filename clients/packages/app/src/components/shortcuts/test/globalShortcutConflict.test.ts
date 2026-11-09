import { defaultOpenTildeShortcut } from "@tilde/native-bridge";
import {
  chordKeybinding,
  sequenceKeybinding,
} from "@tilde/ui/components/settings-shortcut";
import { describe, expect, it } from "vitest";
import {
  appBindingConflictsWithGlobalShortcut,
  findAppShortcutConflictForGlobalShortcut,
} from "../globalShortcutConflict";
import { createDefaultAppShortcutBindings } from "../appShortcutRegistry";

describe("globalShortcutConflict", () => {
  it("compares the Open Tilde accelerator with app chords", () => {
    expect(
      appBindingConflictsWithGlobalShortcut(
        chordKeybinding("Tilde", { alt: true }),
        defaultOpenTildeShortcut
      )
    ).toBe(true);
    expect(
      appBindingConflictsWithGlobalShortcut(
        chordKeybinding("Tilde", { meta: true }),
        defaultOpenTildeShortcut
      )
    ).toBe(false);
    expect(
      appBindingConflictsWithGlobalShortcut(
        sequenceKeybinding("KeyG", "Tilde"),
        defaultOpenTildeShortcut
      )
    ).toBe(false);
  });

  it("finds the app owner when Open Tilde is edited to an app chord", () => {
    const bindings = createDefaultAppShortcutBindings("macos");

    expect(
      findAppShortcutConflictForGlobalShortcut(bindings, {
        key: "b",
        modifiers: {
          alt: false,
          control: false,
          meta: true,
          shift: false,
        },
      })
    ).toBe("toggle-left-sidebar");
  });
});
