/* oxlint-disable jsx-a11y/prefer-tag-over-role -- the mark is one named graphic made of animated layers; an img cannot hold them. */
import { useId, useMemo } from "react";
import type { ComponentProps, CSSProperties } from "react";
import { loopEasing } from "../../tokens/motion";
import { tildeWavePath } from "../login/BrandMarks";

// The next wave grows from the curl. The scene zooms until that wave fills
// the same view box, so the last frame matches the first.
const nestedScale = 0.36;
const nestedCenter = { x: 14.3, y: 8.7 };
const nestedTransform = `translate(${nestedCenter.x} ${nestedCenter.y}) scale(${nestedScale}) translate(-10 -10)`;
const zoomedTransform = `translate(${((10 - nestedCenter.x / nestedScale) / 20) * 100}%, ${((10 - nestedCenter.y / nestedScale) / 20) * 100}%) scale(${1 / nestedScale})`;
const apertureRadius = 10 * Math.SQRT2;
const viewBox = "0 0 20 20";

const easingCurves = {
  easeInOut: "cubic-bezier(0.77, 0, 0.175, 1)",
  easeOut: "cubic-bezier(0.23, 1, 0.32, 1)",
  linear: "linear",
} as const;

type TildeLogoEasing = keyof typeof easingCurves;

/**
 * The cycle the stylesheet's shared keyframes play (tilde-logo-animation.css).
 * A mark on this cycle adds no keyframes of its own: inserting or removing an
 * @keyframes rule restyles every animated element in the document, and the
 * mark comes and goes with each reply.
 */
const sharedCycle = {
  easing: "easeInOut",
  intervalSeconds: 1.4,
  nestedDelayPercent: 1,
  zoomSeconds: 2,
} as const;

export type TildeLogoAnimationProps = Omit<ComponentProps<"span">, "children"> & {
  /**
   * Cuts the next wave's aperture out of the mark instead of painting it in
   * the page background (`--color-bg-primary`), so the mark reads on any
   * surface, a coloured or translucent one included. The growing hole is an
   * SVG mask, which the main thread animates: keep it to surfaces that show
   * for a moment, such as the window's first paint and the first-launch intro.
   */
  cutout?: boolean;
  easing?: TildeLogoEasing;
  /** Finite hold duration >= 0. Invalid numeric inputs throw RangeError. */
  intervalSeconds?: number;
  /** Finite percentage in [0, 100). */
  nestedDelayPercent?: number;
  paused?: boolean;
  /** Finite cycle position in [0, 1]. */
  progress?: number;
  /** The mark's width and height: pixels, or a CSS length. */
  size?: number | string;
  /** Finite zoom duration > 0; total cycle must also be finite. */
  zoomSeconds?: number;
};

/**
 * The recursive Tilde wave. The zoom and the next wave's growth are
 * transforms of HTML layers that hold static SVG, so the compositor plays the
 * loop: an animated SVG transform makes the main thread restyle, lay out and
 * paint the whole document at every display frame for as long as one mark is
 * mounted. The mark's boundary is the root's own rounded clip.
 */
export const TildeLogoAnimation = ({
  cutout = false,
  easing = "easeInOut",
  intervalSeconds = 1.4,
  nestedDelayPercent = 1,
  paused = false,
  progress = 0,
  size = 32,
  zoomSeconds = 2,
  className,
  style,
  ...spanProps
}: TildeLogoAnimationProps) => {
  const animationId = useId().replaceAll(":", "");
  const cycleSeconds = zoomSeconds + intervalSeconds;
  if (
    !Number.isFinite(zoomSeconds) ||
    zoomSeconds <= 0 ||
    !Number.isFinite(intervalSeconds) ||
    intervalSeconds < 0 ||
    !Number.isFinite(cycleSeconds) ||
    !Number.isFinite(progress) ||
    progress < 0 ||
    progress > 1 ||
    !Number.isFinite(nestedDelayPercent) ||
    nestedDelayPercent < 0 ||
    nestedDelayPercent >= 100
  ) {
    throw new RangeError(
      "TildeLogoAnimation requires zoomSeconds > 0, intervalSeconds >= 0, progress in [0, 1], nestedDelayPercent in [0, 100), and finite timing values."
    );
  }
  const motionEnd = (zoomSeconds / cycleSeconds) * 100;
  const nestedStart = motionEnd * (nestedDelayPercent / 100);
  const ownCycle =
    easing !== sharedCycle.easing ||
    zoomSeconds !== sharedCycle.zoomSeconds ||
    intervalSeconds !== sharedCycle.intervalSeconds ||
    nestedDelayPercent !== sharedCycle.nestedDelayPercent;
  // Each eased segment moves at most 60 times a second, as the shared keyframes
  // do. Only a cycle of its own needs the staircases, and they are long: a mark
  // that renders with each streamed chunk must not rebuild them.
  const ownCurves = useMemo(() => {
    if (!ownCycle) return undefined;
    const curve = easingCurves[easing] ?? easingCurves.easeInOut;
    return {
      nested: loopEasing(
        curve,
        ((motionEnd - nestedStart) / 100) * cycleSeconds * 1000
      ),
      zoom: loopEasing(curve, zoomSeconds * 1000),
    };
  }, [cycleSeconds, easing, motionEnd, nestedStart, ownCycle, zoomSeconds]);
  const zoomAnimation = `tilde-logo-zoom-${animationId}`;
  const nestedAnimation = `tilde-logo-nested-${animationId}`;
  const apertureId = `tilde-logo-aperture-${animationId}`;
  const apertureMask = cutout ? `url(#${apertureId})` : undefined;

  return (
    <span
      aria-label="Animated Tilde logo"
      role="img"
      {...spanProps}
      className={["tilde-logo-animation", className].filter(Boolean).join(" ")}
      data-slot="tilde-logo-animation"
      data-paused={paused}
      style={
        {
          "--tilde-logo-zoom-target": zoomedTransform,
          "--tilde-logo-curl": `${nestedCenter.x * 5}% ${nestedCenter.y * 5}%`,
          "--tilde-logo-size": typeof size === "number" ? `${size}px` : size,
          "--tilde-logo-cycle": `${cycleSeconds}s`,
          "--tilde-logo-delay": `${-progress * cycleSeconds}s`,
          ...(ownCycle
            ? {
                "--tilde-logo-nested-animation": nestedAnimation,
                "--tilde-logo-zoom-animation": zoomAnimation,
              }
            : {}),
          ...style,
        } as CSSProperties
      }
    >
      {ownCurves ? (
        <style>{`
      @keyframes ${zoomAnimation} {
        0% {
          animation-timing-function: ${ownCurves.zoom};
          transform: translate(0, 0) scale(1);
        }
        ${motionEnd}% {
          transform: var(--tilde-logo-zoom-target);
        }
        100% {
          transform: var(--tilde-logo-zoom-target);
        }
      }

      @keyframes ${nestedAnimation} {
        0% {
          transform: scale(0);
        }
        ${nestedStart}% {
          animation-timing-function: ${ownCurves.nested};
          transform: scale(0);
        }
        ${motionEnd}% {
          transform: scale(1);
        }
        100% {
          transform: scale(1);
        }
      }
    `}</style>
      ) : null}
      <span className="tilde-logo-animation__scene">
        <span className="tilde-logo-animation__outer">
          <svg aria-hidden="true" viewBox={viewBox} xmlns="http://www.w3.org/2000/svg">
            {cutout ? (
              <defs>
                {/* The aperture grows with the next wave, as a hole in the mark. */}
                <mask
                  height="20"
                  id={apertureId}
                  maskUnits="userSpaceOnUse"
                  width="20"
                  x="0"
                  y="0"
                >
                  <rect fill="white" height="20" width="20" />
                  <g className="tilde-logo-animation__aperture">
                    <g transform={nestedTransform}>
                      <circle cx="10" cy="10" r={apertureRadius} fill="black" />
                    </g>
                  </g>
                </mask>
              </defs>
            ) : null}
            <path d={tildeWavePath} mask={apertureMask} />
          </svg>
        </span>
        <span className="tilde-logo-animation__nested-tilde">
          <svg aria-hidden="true" viewBox={viewBox} xmlns="http://www.w3.org/2000/svg">
            <g transform={nestedTransform}>
              {cutout ? null : (
                <circle
                  className="tilde-logo-animation__nested-aperture"
                  cx="10"
                  cy="10"
                  r={apertureRadius}
                />
              )}
              <path d={tildeWavePath} />
            </g>
          </svg>
        </span>
      </span>
    </span>
  );
};
