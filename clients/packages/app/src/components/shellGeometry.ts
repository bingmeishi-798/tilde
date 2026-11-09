import { LEFT_RAIL_WIDTH } from "@tilde/ui/components/left-rail";
import {
  RIGHT_SIDEBAR_DEFAULT_WIDTH,
  RIGHT_SIDEBAR_MAX_WIDTH,
  RIGHT_SIDEBAR_MIN_WIDTH,
} from "@tilde/ui/components/right-sidebar";

// The app sidebar is a fixed icon rail beside the content panel; the window
// bar above both spans the whole frame, so no shell width depends on sidebar
// state.
export const tildeSidebarRailWidth = LEFT_RAIL_WIDTH;
export const tildeChatSidebarDefaultWidth = RIGHT_SIDEBAR_DEFAULT_WIDTH;
export const tildeChatSidebarMinWidth = RIGHT_SIDEBAR_MIN_WIDTH;
export const tildeChatSidebarMaxWidth = RIGHT_SIDEBAR_MAX_WIDTH;
export const tildeDefaultPrimaryContentMinWidth = 240;
// Home keeps its chat column at least this wide; below that the rails are
// eaten by the drag (see .tilde-home-layout in styles.css) and the Chat Sidebar
// yields once the route would drop below chat-min plus the layout's two
// gutters.
export const tildeHomeChatMinWidth = 393;
export const tildeHomeLayoutGutter = 16;
export const tildeHomeContentMinWidth =
  tildeHomeChatMinWidth + tildeHomeLayoutGutter * 2;
// Home rails may shrink below their preferred width without squeezing chat.
export const tildeHomeRailMinWidth = 240;
export const tildeHomeGreetPreferredMinWidth = 300;
export const tildeHomeTasksPreferredWidth = 300;
export const tildeHomeGreetFoldWidth =
  tildeHomeContentMinWidth + tildeHomeRailMinWidth + tildeHomeLayoutGutter;
export const tildeHomeTasksFoldWidth =
  tildeHomeGreetFoldWidth + tildeHomeGreetPreferredMinWidth + tildeHomeLayoutGutter;

/**
 * The widest Greeting a drag or key step may reach: the chat column keeps its
 * 393px floor beside the Tasks track as it is at rest (styles.css,
 * `.tilde-home-layout`). With Tasks open that is its preferred width plus
 * gutter, unless Greeting already squeezes it, and then Greeting keeps its
 * current width. With Tasks shut only its shell clearance stays.
 *
 * Every input is a settled value, so a seam grabbed while a fold or the Chat
 * Sidebar is still moving gets the same bound as one grabbed after it.
 */
export function tildeHomeGreetMaxWidth({
  routeWidth,
  greetWidth,
  tasks,
}: {
  routeWidth: number;
  greetWidth: number;
  tasks: { shut: boolean; width: number; clearance: number };
}) {
  const spare = routeWidth - tildeHomeContentMinWidth - tildeHomeLayoutGutter;
  return Math.max(
    tildeHomeRailMinWidth,
    tasks.shut
      ? spare - tasks.clearance
      : Math.max(greetWidth, spare - tasks.width - tildeHomeLayoutGutter)
  );
}

export type TildeHomeRailName = "greet" | "tasks";

export interface TildeHomeRailFolds {
  greet: boolean;
  tasks: boolean;
}

export const tildeHomeRailFoldsOpen: TildeHomeRailFolds = {
  greet: false,
  tasks: false,
};

/**
 * A rail is out of the layout when the route cannot hold it (`folds`) or when
 * the reader shut it from its edge handle (`collapsed`). The layout combines
 * both causes before it assigns space. Both use the same fold transition.
 */
export function mergeHomeRailFolds(
  folds: TildeHomeRailFolds,
  collapsed: TildeHomeRailFolds
): TildeHomeRailFolds {
  if (!collapsed.greet && !collapsed.tasks) return folds;
  return {
    greet: folds.greet || collapsed.greet,
    tasks: folds.tasks || collapsed.tasks,
  };
}

/**
 * A rail folds exactly at the route width where it can no longer hold its
 * 240px content floor beside the chat column's, and comes back the moment it
 * fits again.
 *
 * No hysteresis: the threshold is a hard geometric constraint in both
 * directions, and holding a rail shut at a width it fits in is a worse lie
 * than the wobble a hand parked on the threshold could produce. Folding does
 * not change the route width either, so there is no feedback loop to damp —
 * only literal jitter, which the fold's own transition smooths.
 */
export function resolveHomeRailFolds({
  previous,
  routeWidth,
  greetWidth = tildeHomeGreetPreferredMinWidth,
  greetCollapsed = false,
}: {
  greetWidth?: number;
  greetCollapsed?: boolean;
  previous: TildeHomeRailFolds;
  routeWidth: number;
}): TildeHomeRailFolds {
  const greet = routeWidth < tildeHomeGreetFoldWidth;
  const tasks =
    routeWidth <
    tildeHomeGreetFoldWidth + (greetCollapsed ? 0 : greetWidth + tildeHomeLayoutGutter);
  if (greet === previous.greet && tasks === previous.tasks) return previous;
  return { greet, tasks };
}

/**
 * The Chat Sidebar may grow until the product route reaches its declared
 * minimum (e.g. Home's 393px chat column + gutters). Derived from the window
 * frame rather than the content box, minus the fixed app rail. An unmeasured
 * frame leaves the sidebar at its default maximum.
 */
export function chatSidebarMaxWidthForFrame({
  appSidebarFloor,
  frameWidth,
  primaryContentMinWidth,
}: {
  appSidebarFloor: number;
  frameWidth: number;
  primaryContentMinWidth: number;
}) {
  if (frameWidth <= 0) return undefined;
  return Math.max(
    tildeChatSidebarMinWidth,
    Math.floor(frameWidth - appSidebarFloor - primaryContentMinWidth)
  );
}

/**
 * Whether the frame holds the rail beside the route's minimum and, while the
 * Chat Sidebar is open, that sidebar's minimum as well. Below that the rail
 * yields its column, the way the wide sidebar used to auto-collapse in a
 * narrow window. An unmeasured frame keeps the rail.
 */
export function railFitsFrame({
  chatSidebarOpen,
  frameWidth,
  primaryContentMinWidth,
}: {
  chatSidebarOpen: boolean;
  frameWidth: number;
  primaryContentMinWidth: number;
}) {
  if (frameWidth <= 0) return true;
  const trailingMinWidth = chatSidebarOpen ? tildeChatSidebarMinWidth : 0;
  return (
    frameWidth >= tildeSidebarRailWidth + primaryContentMinWidth + trailingMinWidth
  );
}

export const tildeInboxConversationRailWidth = 320;
/** Drive's space rail; the file list keeps the default minimum beside it. */
export const tildeDriveSpaceRailWidth = 320;
