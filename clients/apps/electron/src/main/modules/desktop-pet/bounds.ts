export type PetBounds = {
  height: number;
  width: number;
  x: number;
  y: number;
};

export type PetAnchor = "bottom-left" | "bottom-right" | "top-left" | "top-right";
export type PetMargins = { bottom: number; left: number; right: number; top: number };

/** Room the renderer draws a speech bubble in, above the pet. */
export const petBubble = { height: 96, width: 80 } as const;
/** At least this much of the window stays on the display it is nearest. */
export const petMinVisible = 80;

export function petCollapsedBounds(size: number) {
  return { height: size + petBubble.height, width: size + petBubble.width };
}

/** The window after a resize against one of its corners. */
export function anchorPetBounds(
  current: PetBounds,
  anchor: PetAnchor,
  width: number,
  height: number
): PetBounds {
  const right = current.x + current.width;
  const bottom = current.y + current.height;
  return {
    height,
    width,
    x: anchor.endsWith("right") ? right - width : current.x,
    y: anchor.startsWith("bottom") ? bottom - height : current.y,
  };
}

/** Keeps the window's displayed part on its nearest display's work area. */
export function clampPetBounds(
  bounds: PetBounds,
  workArea: PetBounds,
  minVisible = petMinVisible
): PetBounds {
  return {
    height: bounds.height,
    width: bounds.width,
    x: Math.min(
      Math.max(bounds.x, workArea.x - bounds.width + minVisible),
      workArea.x + workArea.width - minVisible
    ),
    y: Math.min(
      Math.max(bounds.y, workArea.y - bounds.height + minVisible),
      workArea.y + workArea.height - minVisible
    ),
  };
}

/** Keeps a resized window wholly on the work area, so its panel is reachable. */
export function containPetBounds(bounds: PetBounds, workArea: PetBounds): PetBounds {
  const height = Math.min(bounds.height, workArea.height);
  const width = Math.min(bounds.width, workArea.width);
  return {
    height,
    width,
    x: Math.min(Math.max(bounds.x, workArea.x), workArea.x + workArea.width - width),
    y: Math.min(Math.max(bounds.y, workArea.y), workArea.y + workArea.height - height),
  };
}

/** An edge dragged out of the work area stops at the edge of that area. */
export function resizeAnchoredPetBounds(
  current: PetBounds,
  workArea: PetBounds,
  anchor: PetAnchor,
  width: number,
  height: number
): PetBounds {
  const base = containPetBounds(current, workArea);
  const widthLimit = anchor.endsWith("right")
    ? base.x + base.width - workArea.x
    : workArea.x + workArea.width - base.x;
  const heightLimit = anchor.startsWith("bottom")
    ? base.y + base.height - workArea.y
    : workArea.y + workArea.height - base.y;
  return anchorPetBounds(
    base,
    anchor,
    Math.min(width, widthLimit),
    Math.min(height, heightLimit)
  );
}

/** Snap near an edge only after release, so dragging across displays stays free. */
export function snapPetBounds(
  bounds: PetBounds,
  workArea: PetBounds,
  margins?: PetMargins
): PetBounds {
  if (margins) {
    const width = bounds.width - margins.left - margins.right;
    const height = bounds.height - margins.top - margins.bottom;
    if (
      width >= 40 &&
      height >= 40 &&
      width <= workArea.width &&
      height <= workArea.height
    ) {
      const figure = snapPetBounds(
        {
          height,
          width,
          x: bounds.x + margins.left,
          y: bounds.y + margins.top,
        },
        workArea
      );
      return { ...bounds, x: figure.x - margins.left, y: figure.y - margins.top };
    }
  }
  const contained = containPetBounds(bounds, workArea);
  const threshold = 24;
  const left = workArea.x;
  const top = workArea.y;
  const right = left + workArea.width - contained.width;
  const bottom = top + workArea.height - contained.height;
  return {
    ...contained,
    x:
      contained.x - left <= threshold
        ? left
        : right - contained.x <= threshold
          ? right
          : contained.x,
    y:
      contained.y - top <= threshold
        ? top
        : bottom - contained.y <= threshold
          ? bottom
          : contained.y,
  };
}
