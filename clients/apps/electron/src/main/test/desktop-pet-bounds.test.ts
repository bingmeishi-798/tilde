import { describe, expect, it } from "vitest";
import {
  anchorPetBounds,
  clampPetBounds,
  petCollapsedBounds,
  resizeAnchoredPetBounds,
  snapPetBounds,
} from "../modules/desktop-pet/bounds";

describe("desktop pet window bounds", () => {
  it("snaps a released pet to the nearest work-area edges", () => {
    const area = { height: 900, width: 1400, x: -1400, y: 32 };
    const bounds = { height: 316, width: 300, x: -309, y: 604 };
    expect(snapPetBounds(bounds, area)).toEqual({ ...bounds, x: -300, y: 616 });
    const middle = { ...bounds, x: -700, y: 300 };
    expect(snapPetBounds(middle, area)).toEqual(middle);
  });
  it("keeps a bubble-sized margin above the pet", () => {
    expect(petCollapsedBounds(220)).toEqual({ height: 316, width: 300 });
  });

  it("snaps the character rather than its transparent window to corners", () => {
    const area = { height: 900, width: 1400, x: -1400, y: 32 };
    const bounds = { height: 316, width: 300, x: -1477, y: -54 };
    const margins = { bottom: 0, left: 85, right: 85, top: 96 };
    expect(snapPetBounds(bounds, area, margins)).toEqual({
      ...bounds,
      x: -1485,
      y: -64,
    });
    expect(snapPetBounds({ ...bounds, x: -205, y: 610 }, area, margins)).toEqual({
      ...bounds,
      x: -215,
      y: 616,
    });
  });

  it("grows a chat panel from the bottom-right corner", () => {
    expect(
      anchorPetBounds(
        { height: 316, width: 300, x: 100, y: 100 },
        "bottom-right",
        460,
        680
      )
    ).toEqual({ height: 680, width: 460, x: -60, y: -264 });
  });

  it("keeps the opposite corner fixed when a resize reaches the work-area edge", () => {
    const area = { height: 900, width: 1400, x: -1400, y: 32 };
    const bounds = { height: 500, width: 460, x: -1000, y: 140 };
    const expanded = resizeAnchoredPetBounds(bounds, area, "bottom-right", 1_200, 800);
    expect(expanded).toEqual({ height: 608, width: 860, x: -1400, y: 32 });
    expect(resizeAnchoredPetBounds(expanded, area, "bottom-right", 460, 500)).toEqual(
      bounds
    );
    expect(resizeAnchoredPetBounds(bounds, area, "top-left", 720, 500)).toEqual({
      ...bounds,
      width: 720,
    });
  });

  it("keeps the dragged window reachable on a negative-origin display", () => {
    const area = { height: 1_080, width: 1_920, x: -1_920, y: 0 };
    expect(
      clampPetBounds({ height: 316, width: 300, x: -5_000, y: -5_000 }, area)
    ).toEqual({ height: 316, width: 300, x: -2_140, y: -236 });
    expect(
      clampPetBounds({ height: 316, width: 300, x: 5_000, y: 5_000 }, area)
    ).toEqual({ height: 316, width: 300, x: -80, y: 1_000 });
  });
});
