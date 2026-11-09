import { describe, expect, it } from "vitest";
import {
  tildeChatSidebarMinWidth,
  tildeHomeContentMinWidth,
  tildeHomeGreetFoldWidth,
  tildeHomeGreetMaxWidth,
  tildeHomeTasksFoldWidth,
  tildeSidebarRailWidth,
  railFitsFrame,
  resolveHomeRailFolds,
} from "../components/shellGeometry";

describe("resolveHomeRailFolds", () => {
  const open = { greet: false, tasks: false };

  it("folds a rail exactly where its 240px content floor no longer fits", () => {
    expect(resolveHomeRailFolds({ previous: open, routeWidth: 1300 })).toEqual(open);
    expect(
      resolveHomeRailFolds({ previous: open, routeWidth: tildeHomeTasksFoldWidth })
    ).toEqual(open);
    expect(resolveHomeRailFolds({ previous: open, routeWidth: 900 })).toEqual({
      greet: false,
      tasks: true,
    });
    expect(
      resolveHomeRailFolds({ previous: open, routeWidth: tildeHomeGreetFoldWidth - 1 })
    ).toEqual({ greet: true, tasks: true });
  });

  it("re-opens a folded rail the moment the route fits it again", () => {
    const folded = { greet: true, tasks: true };
    expect(
      resolveHomeRailFolds({ previous: folded, routeWidth: tildeHomeGreetFoldWidth })
    ).toEqual({ greet: false, tasks: true });
    expect(
      resolveHomeRailFolds({ previous: folded, routeWidth: tildeHomeTasksFoldWidth })
    ).toEqual(open);
  });

  it("reserves the resized Greeting width and releases it when manually collapsed", () => {
    expect(
      resolveHomeRailFolds({ previous: open, routeWidth: 1150, greetWidth: 500 })
    ).toEqual({ greet: false, tasks: true });
    expect(
      resolveHomeRailFolds({
        previous: open,
        routeWidth: 900,
        greetWidth: 500,
        greetCollapsed: true,
      })
    ).toEqual(open);
  });

  it("keeps the same object when nothing changed", () => {
    const previous = { greet: true, tasks: true };
    expect(resolveHomeRailFolds({ previous, routeWidth: 500 })).toBe(previous);
  });
});

const homeHoldsRail = (frameWidth: number, chatSidebarOpen: boolean) =>
  railFitsFrame({
    chatSidebarOpen,
    frameWidth,
    primaryContentMinWidth: tildeHomeContentMinWidth,
  });

describe("railFitsFrame", () => {
  const homeFit = tildeSidebarRailWidth + tildeHomeContentMinWidth;

  it("keeps the rail until the frame is narrower than rail plus route minimum", () => {
    expect(homeHoldsRail(homeFit, false)).toBe(true);
    expect(homeHoldsRail(homeFit - 1, false)).toBe(false);
  });

  it("counts an open Chat Sidebar at its minimum width", () => {
    expect(homeHoldsRail(homeFit + tildeChatSidebarMinWidth, true)).toBe(true);
    expect(homeHoldsRail(homeFit + tildeChatSidebarMinWidth - 1, true)).toBe(false);
  });

  it("keeps the rail while the frame is unmeasured", () => {
    expect(homeHoldsRail(0, true)).toBe(true);
  });
});

describe("tildeHomeGreetMaxWidth", () => {
  const tasks = { shut: false, width: 300, clearance: 0 };

  it("keeps the chat floor beside open Tasks at its preferred width", () => {
    expect(tildeHomeGreetMaxWidth({ routeWidth: 1440, greetWidth: 300, tasks })).toBe(
      1440 - 441 - 316
    );
  });

  it("stops at the current width once Greeting already squeezes Tasks", () => {
    expect(tildeHomeGreetMaxWidth({ routeWidth: 961, greetWidth: 260, tasks })).toBe(
      260
    );
  });

  it("gives Greeting the route beside shut Tasks, minus its clearance", () => {
    expect(
      tildeHomeGreetMaxWidth({
        routeWidth: 961,
        greetWidth: 300,
        tasks: { ...tasks, shut: true },
      })
    ).toBe(520);
    expect(
      tildeHomeGreetMaxWidth({
        routeWidth: 961,
        greetWidth: 300,
        tasks: { ...tasks, shut: true, clearance: 12 },
      })
    ).toBe(508);
  });
});
