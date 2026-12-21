import classifier from "./pose-classifier.json";
import { loadPoseEncoder } from "./pose-encoder";
import { planPetPoses, type PetPoseIntent } from "./pose-intent";

export async function loadPoseModel(directory: string) {
  const embed = await loadPoseEncoder(directory);
  const classes = Object.entries(
    classifier satisfies Record<PetPoseIntent, number[]>
  ) as [PetPoseIntent, number[]][];
  return (text: string) =>
    planPetPoses(text, async (parts) => {
      const inputs = await embed(parts);
      return inputs.map((input) => {
        let best: PetPoseIntent = "none";
        let highest = -Infinity;
        for (const [label, weights] of classes) {
          const score = input.reduce(
            (sum, value, i) => sum + value * weights[i]!,
            weights[input.length]!
          );
          if (score <= highest) continue;
          highest = score;
          best = label;
        }
        return best;
      });
    });
}
