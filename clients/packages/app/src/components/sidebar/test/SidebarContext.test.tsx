import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TildeSidebarProvider, useTildeSidebar } from "../SidebarContext";

function RailProbe() {
  const { collapsed, toggleCollapsed } = useTildeSidebar();
  return (
    <button onClick={toggleCollapsed} type="button">
      {collapsed ? "collapsed" : "shown"}
    </button>
  );
}

const probe = () => screen.getByRole("button");

describe("TildeSidebarProvider", () => {
  it("hides the rail while the frame cannot hold it, and brings it back", () => {
    const { rerender } = render(
      <TildeSidebarProvider railFits={false}>
        <RailProbe />
      </TildeSidebarProvider>
    );
    expect(probe()).toHaveTextContent("collapsed");

    rerender(
      <TildeSidebarProvider railFits>
        <RailProbe />
      </TildeSidebarProvider>
    );
    expect(probe()).toHaveTextContent("shown");
  });

  it("keeps a rail the reader hid across a narrow spell", () => {
    const { rerender } = render(
      <TildeSidebarProvider railFits>
        <RailProbe />
      </TildeSidebarProvider>
    );
    act(() => probe().click());
    expect(probe()).toHaveTextContent("collapsed");

    rerender(
      <TildeSidebarProvider railFits={false}>
        <RailProbe />
      </TildeSidebarProvider>
    );
    rerender(
      <TildeSidebarProvider railFits>
        <RailProbe />
      </TildeSidebarProvider>
    );
    expect(probe()).toHaveTextContent("collapsed");
  });

  it("reads a toggle on a geometry-hidden rail as asking for the rail", () => {
    const { rerender } = render(
      <TildeSidebarProvider railFits={false}>
        <RailProbe />
      </TildeSidebarProvider>
    );
    // Hidden by geometry alone: the toggle records "shown", which geometry
    // still vetoes here...
    act(() => probe().click());
    expect(probe()).toHaveTextContent("collapsed");

    // ...and honours as soon as the frame can hold the rail again.
    rerender(
      <TildeSidebarProvider railFits>
        <RailProbe />
      </TildeSidebarProvider>
    );
    expect(probe()).toHaveTextContent("shown");
  });
});
