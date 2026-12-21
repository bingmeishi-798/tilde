import { expect, it } from "vitest";
import { planPetPoses, type PetPoseIntent } from "../modules/desktop-pet/pose-intent";

function recognize(intents: Record<string, PetPoseIntent>) {
  return async (parts: readonly string[]) =>
    parts.map((text) => intents[text] ?? "none");
}

it("performs named poses in utterance order and repeats a requested pose", async () => {
  const text = "先叉个腰，再眨两下眼，最后假装睡着";
  await expect(
    planPetPoses(
      text,
      recognize({
        [text]: "ordered",
        叉个腰: "idle",
        眨两下眼: "blinking",
        假装睡着: "sleeping",
      })
    )
  ).resolves.toEqual(["idle", "blinking", "blinking", "sleeping"]);
});

it("shows several distinct poses for a request to demonstrate the pet's repertoire", async () => {
  const text = "让我一口气看看你拿手的四个动作";
  const poses = await planPetPoses(text, recognize({ [text]: "series" }));
  expect(poses).toHaveLength(4);
  expect(new Set(poses).size).toBe(4);
});

it("does not treat quoted examples as commands", async () => {
  const text = "他说“先眨眼，再叉腰”，这句话怎么翻译？";
  await expect(
    planPetPoses(
      text,
      recognize({ [text]: "describe", 眨眼: "blinking", 叉腰: "idle" })
    )
  ).resolves.toEqual([]);
});
