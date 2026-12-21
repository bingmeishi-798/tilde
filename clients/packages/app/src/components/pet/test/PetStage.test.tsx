import { act, fireEvent, render, screen } from "@tilde/test-utils/render";
import { expect, it, vi } from "vitest";
import { PetStage } from "../PetStage";
import angry from "../expressions/生气-战斗.png";
import proud from "../expressions/眨眼-得意.png";
import surprised from "../expressions/惊讶-张嘴.png";
import thinking from "../expressions/思考-托腮.png";
import type { PetMood } from "../mood";

function stage(mood: PetMood, caption = "", awake = true, builtIn = true) {
  return (
    <PetStage
      audioLevel={0}
      awake={awake}
      blinkImageDataUrl={null}
      caption={caption}
      happyImageDataUrl={builtIn ? "/happy.png" : null}
      imageDataUrl="/hands-on-hips.png"
      mood={mood}
      mouthImageDataUrl={null}
      name="小猪"
      onOpen={() => undefined}
      onToggle={() => undefined}
      size={220}
    />
  );
}

it("shows the named pose only during its matching interaction state", () => {
  const { rerender } = render(stage("idle"));
  for (const [mood, file] of [
    ["thinking", thinking],
    ["surprised", surprised],
    ["angry", angry],
    ["proud", proud],
    ["idle", "/hands-on-hips.png"],
  ] as const) {
    rerender(stage(mood));
    const image = screen.getByRole("button", { name: "小猪" }).querySelector("img");
    expect(image?.getAttribute("src")).toBe(file);
  }
});

it("keeps spoken text out of the floating pet while it talks", () => {
  render(stage("speaking", "你好，今天想聊什么？"));
  expect(screen.queryByText("你好，今天想聊什么？")).toBeNull();
  expect(screen.getByRole("button", { name: "小猪" })).toBeTruthy();
});

it("uses the built-in jogging frames and keeps a custom pet's own picture", () => {
  const { rerender } = render(stage("jogging"));
  const figure = screen.getByRole("button", { name: "小猪" });
  expect(figure.querySelector(".pet-jog-picture")).toBeTruthy();
  rerender(stage("jogging", "", true, false));
  expect(figure.querySelector("img")?.getAttribute("src")).toBe("/hands-on-hips.png");
});

it("uses the sleeping illustration in standby and wakes for interaction", () => {
  const { rerender } = render(stage("idle", "", false));
  const figure = screen.getByRole("button", { name: "小猪" });
  expect(figure.querySelector("img")?.getAttribute("src")).toContain("sleeping");
  rerender(stage("listening", "", false));
  expect(figure.querySelector("img")?.getAttribute("src")).toBe("/hands-on-hips.png");
  rerender(stage("idle", "", false, false));
  expect(figure.querySelector("img")?.getAttribute("src")).toBe("/hands-on-hips.png");
});

it("responds to mouse contact and stays awake between gestures until the mouse leaves", () => {
  vi.useFakeTimers();
  const random = vi.spyOn(Math, "random").mockReturnValue(0.9);
  try {
    render(stage("idle", "", false));
    const figure = screen.getByRole("button", { name: "小猪" });
    const mood = () => figure.closest(".pet-stage")?.getAttribute("data-mood");
    const gesture = () =>
      figure.closest(".pet-stage")?.getAttribute("data-idle-action");
    expect(mood()).toBe("sleeping");

    fireEvent.pointerEnter(figure, { buttons: 0, pointerType: "mouse" });
    expect(gesture()).toBe("hop");
    act(() => vi.advanceTimersByTime(700));
    expect(mood()).toBe("idle");
    expect(figure.querySelector("img")?.getAttribute("src")).toBe("/hands-on-hips.png");

    random.mockReturnValue(0);
    act(() => vi.advanceTimersByTime(5_900));
    expect(mood()).toBe("blinking");
    fireEvent.pointerLeave(figure, { pointerType: "mouse" });
    expect(mood()).toBe("sleeping");
    act(() => vi.advanceTimersByTime(10_000));
    expect(mood()).toBe("sleeping");
  } finally {
    random.mockRestore();
    vi.useRealTimers();
  }
});
