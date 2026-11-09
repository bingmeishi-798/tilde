export const TILDE_SURFACE_PAUSED_ATTRIBUTE = "data-tilde-surface-paused";
export const TILDE_SURFACE_PAUSED_SELECTOR = `[${TILDE_SURFACE_PAUSED_ATTRIBUTE}='true']`;

export function isTildeSurfacePaused(element: Element | null | undefined) {
  return Boolean(element?.closest(TILDE_SURFACE_PAUSED_SELECTOR));
}
