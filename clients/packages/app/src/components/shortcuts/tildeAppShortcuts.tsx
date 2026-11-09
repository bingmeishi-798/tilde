import {
  appKeybindingsConflict,
  detectAppKeybindingPlatform,
  sameAppKeybinding,
  type AppKeybinding,
} from "@tilde/ui/components/settings-shortcut";
import { getNativeBridge, type GlobalShortcutBinding } from "@tilde/native-bridge";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { useTildeClientSettings } from "../tildeClientSettings";
import {
  appShortcutIds,
  createDefaultAppShortcutBindings,
  type AppShortcutBindings,
  type AppShortcutId,
  type AppShortcutPlatform,
} from "./appShortcutRegistry";
import {
  appBindingConflictsWithGlobalShortcut,
  findAppShortcutConflictForGlobalShortcut,
} from "./globalShortcutConflict";
import {
  appShortcutBindingsToOverrides,
  resolveAppShortcutBindings,
} from "./appShortcutSettings";

type TildeAppShortcutsContextValue = {
  bindings: AppShortcutBindings;
  defaultBindings: AppShortcutBindings;
  isDefault: boolean;
  resetAll: () => void;
  setBinding: (id: AppShortcutId, binding: AppKeybinding | null) => boolean;
  conflictFor: (
    id: AppShortcutId,
    binding: AppKeybinding | null
  ) => AppShortcutId | undefined;
};

const TildeAppShortcutsContext = createContext<TildeAppShortcutsContextValue | null>(
  null
);

const findConflict = (
  bindings: AppShortcutBindings,
  id: AppShortcutId,
  binding: AppKeybinding | null
) =>
  appShortcutIds.find(
    (otherId) => otherId !== id && appKeybindingsConflict(bindings[otherId], binding)
  );

const disableGlobalShortcutConflict = (
  bindings: AppShortcutBindings,
  shortcut: GlobalShortcutBinding | undefined
) => {
  const conflict = shortcut
    ? findAppShortcutConflictForGlobalShortcut(bindings, shortcut)
    : undefined;
  const next = conflict ? { ...bindings, [conflict]: null } : bindings;
  return { bindings: next, changed: next !== bindings };
};

export function TildeAppShortcutsProvider({
  children,
  platform = detectAppKeybindingPlatform(),
}: {
  children: ReactNode;
  platform?: AppShortcutPlatform;
}) {
  const clientSettings = useTildeClientSettings();
  const openTildeShortcut =
    getNativeBridge().platform === "electron"
      ? clientSettings.settings.openTildeShortcut
      : undefined;
  const defaults = useMemo(
    () => createDefaultAppShortcutBindings(platform),
    [platform]
  );
  const bindings = useMemo(
    () =>
      resolveAppShortcutBindings(
        defaults,
        clientSettings.settings.appShortcutOverrides
      ),
    [clientSettings.settings.appShortcutOverrides, defaults]
  );
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;
  const effectiveBindings = useMemo(
    () => disableGlobalShortcutConflict(bindings, openTildeShortcut).bindings,
    [bindings, openTildeShortcut]
  );

  useEffect(() => {
    if (!openTildeShortcut) return;
    const reconciled = disableGlobalShortcutConflict(bindings, openTildeShortcut);
    if (!reconciled.changed) return;
    bindingsRef.current = reconciled.bindings;
    void clientSettings.update({
      appShortcutOverrides: appShortcutBindingsToOverrides(
        reconciled.bindings,
        defaults
      ),
    });
  }, [bindings, clientSettings, defaults, openTildeShortcut]);

  const conflictFor = useCallback(
    (id: AppShortcutId, binding: AppKeybinding | null) =>
      findConflict(effectiveBindings, id, binding),
    [effectiveBindings]
  );

  const setBinding = useCallback(
    (id: AppShortcutId, binding: AppKeybinding | null) => {
      const current = disableGlobalShortcutConflict(
        bindingsRef.current,
        openTildeShortcut
      ).bindings;
      if (
        findConflict(current, id, binding) ||
        (openTildeShortcut &&
          appBindingConflictsWithGlobalShortcut(binding, openTildeShortcut))
      ) {
        return false;
      }
      const next = { ...current, [id]: binding };
      bindingsRef.current = next;
      void clientSettings.update({
        appShortcutOverrides: appShortcutBindingsToOverrides(next, defaults),
      });
      return true;
    },
    [clientSettings, defaults, openTildeShortcut]
  );

  const resetAll = useCallback(() => {
    const reconciled = disableGlobalShortcutConflict(defaults, openTildeShortcut);
    bindingsRef.current = reconciled.bindings;
    void clientSettings.update({
      appShortcutOverrides: appShortcutBindingsToOverrides(
        reconciled.bindings,
        defaults
      ),
    });
  }, [clientSettings, defaults, openTildeShortcut]);

  const isDefault = useMemo(
    () =>
      appShortcutIds.every((id) =>
        sameAppKeybinding(effectiveBindings[id], defaults[id])
      ),
    [defaults, effectiveBindings]
  );

  const value = useMemo(
    () => ({
      bindings: effectiveBindings,
      defaultBindings: defaults,
      conflictFor,
      isDefault,
      resetAll,
      setBinding,
    }),
    [conflictFor, defaults, effectiveBindings, isDefault, resetAll, setBinding]
  );

  return (
    <TildeAppShortcutsContext.Provider value={value}>
      {children}
    </TildeAppShortcutsContext.Provider>
  );
}

export function useTildeAppShortcuts() {
  const context = useContext(TildeAppShortcutsContext);
  if (!context) {
    throw new Error(
      "useTildeAppShortcuts must be used within TildeAppShortcutsProvider"
    );
  }
  return context;
}

export function useAppShortcutBinding(id: AppShortcutId): AppKeybinding | null {
  return useTildeAppShortcuts().bindings[id];
}

// For decorative shortcut hints that should degrade gracefully when rendered
// outside the provider (for example in isolated component tests).
export function useOptionalAppShortcutBinding(id: AppShortcutId): AppKeybinding | null {
  return useContext(TildeAppShortcutsContext)?.bindings[id] ?? null;
}

export function useOptionalAppShortcutBindings(): AppShortcutBindings | null {
  return useContext(TildeAppShortcutsContext)?.bindings ?? null;
}
