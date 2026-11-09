import type { Meta, StoryObj } from "@storybook/react-vite";
import { TildeLogoAnimation } from "./TildeLogoAnimation";

const meta = {
  title: "Brand/Tilde Logo Animation",
  component: TildeLogoAnimation,
  args: {
    cutout: false,
    easing: "easeInOut",
    intervalSeconds: 1.4,
    nestedDelayPercent: 1,
    paused: false,
    progress: 0,
    size: 32,
    zoomSeconds: 2,
  },
  argTypes: {
    cutout: {
      control: "boolean",
    },
    easing: {
      control: "select",
      options: ["easeInOut", "easeOut", "linear"],
    },
    intervalSeconds: {
      control: { min: 0, max: 3, step: 0.1, type: "range" },
    },
    nestedDelayPercent: {
      control: { min: 0, max: 50, step: 1, type: "range" },
    },
    paused: {
      control: "boolean",
    },
    progress: {
      control: { min: 0, max: 1, step: 0.01, type: "range" },
    },
    size: {
      control: { min: 12, max: 560, step: 2, type: "range" },
    },
    zoomSeconds: {
      control: { min: 0.2, max: 8, step: 0.1, type: "range" },
    },
  },
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "The next Tilde wave grows from the curl and fills the view box as the scene zooms in.",
      },
    },
  },
} satisfies Meta<typeof TildeLogoAnimation>;

export default meta;
type Story = StoryObj<typeof meta>;

export const InfiniteLoop: Story = {};

export const ChatThinking: Story = {
  args: { size: 16 },
};

export const FrameInspector: Story = {
  args: {
    paused: true,
  },
};

/**
 * On a coloured surface the aperture is cut out of the mark, so the next
 * wave opens onto the surface instead of a disc of the page's colour.
 */
export const CutoutOnColor: Story = {
  args: { cutout: true, size: 96, style: { color: "inherit" } },
  decorators: [
    (Story) => (
      <div className="rounded-2xl bg-brand-solid p-4xl text-white">
        <Story />
      </div>
    ),
  ],
};
