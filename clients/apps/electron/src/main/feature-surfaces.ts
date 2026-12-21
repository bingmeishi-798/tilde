export type FeatureSurfaceKind = "window";

export interface FeatureSurfaceManifestEntry {
  id: string;
  kind: FeatureSurfaceKind;
  optionFactory:
    | "createSitePermissionMenuWindowOptions"
    | "createMeetingRecorderWindowOptions"
    | "createDesktopPetWindowOptions"
    | "createMainWindowOptions"
    | "createOnboardingWindowOptions"
    | "createRuntimeWorkbenchWindowOptions";
}

export const FEATURE_SURFACES = [
  {
    id: "site-permission-menu",
    kind: "window",
    optionFactory: "createSitePermissionMenuWindowOptions",
  },
  {
    id: "meeting-recorder-window",
    kind: "window",
    optionFactory: "createMeetingRecorderWindowOptions",
  },
  {
    id: "desktop-pet-window",
    kind: "window",
    optionFactory: "createDesktopPetWindowOptions",
  },
  {
    id: "main-window",
    kind: "window",
    optionFactory: "createMainWindowOptions",
  },
  {
    id: "onboarding-window",
    kind: "window",
    optionFactory: "createOnboardingWindowOptions",
  },
  {
    id: "runtime-workbench",
    kind: "window",
    optionFactory: "createRuntimeWorkbenchWindowOptions",
  },
] as const satisfies readonly FeatureSurfaceManifestEntry[];
