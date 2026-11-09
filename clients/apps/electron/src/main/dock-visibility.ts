export interface TildeDockLike {
  hide(): void;
  isVisible(): boolean;
  show(): Promise<void>;
}

export async function applyTildeDockVisibility({
  dock,
  visible,
}: {
  dock: TildeDockLike;
  visible: boolean;
}) {
  if (!visible) {
    dock.hide();
    return;
  }

  // Electron's `dock.show()` is not idempotent: while the app is active it
  // activates the Dock, re-registers the process as a foreground application
  // and activates Tilde again. Leave an already visible tile alone.
  if (dock.isVisible()) return;

  await dock.show();
  // The bundle owns the icon, including system appearance changes. Setting a
  // raster image here would replace the Icon Composer rendition.
}
