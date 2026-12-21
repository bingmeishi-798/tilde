import { desktopPetPoseLimit, type DesktopPetPose } from "@tilde/native-bridge";

export type PetPoseIntent =
  | DesktopPetPose
  | "none"
  | "describe"
  | "refrain"
  | "ordered"
  | "any"
  | "series";

// Split the wording into ordered clauses. Only the semantic classifier chooses actions.
const clauseBoundary =
  /“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"]*"|(?<![\p{L}\p{N}])'[^']*'|`[^`]*`|(?<separator>[，,、；;。！!?？\n]+|紧接着|然后|接着|随后|最后|之后|而是|还有|变成|再(?!次|见|现|度)|和|并且|\b(?:and then|then|finally|after that|instead|followed by|and)\b)/giu;

const repertoire: DesktopPetPose[] = [
  "happy",
  "proud",
  "thinking",
  "surprised",
  "blinking",
  "angry",
  "idle",
  "sleeping",
];
const counts: Readonly<Record<string, number>> = {
  一: 1,
  两: 2,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  几: 3,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function countIn(text: string): number | undefined {
  if (/\btwice\b/i.test(text)) return 2;
  const match =
    /([一两二三四五六七八九十几]|[0-9]{1,2})\s*(?:次|遍|下|个|种)/u.exec(text) ??
    /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:times?|poses?|animations?)\b/i.exec(
      text
    );
  const count = match?.[1]?.toLowerCase();
  return count === undefined
    ? undefined
    : Math.max(1, Math.min(desktopPetPoseLimit, counts[count] ?? Number(count)));
}

function clausesOf(text: string): string[] {
  const clauses: string[] = [];
  let start = 0;
  for (const match of text.matchAll(clauseBoundary)) {
    if (!match.groups?.separator) continue;
    clauses.push(text.slice(start, match.index));
    start = match.index + match[0].length;
  }
  clauses.push(text.slice(start));
  return clauses
    .map((clause) =>
      clause
        .trim()
        .replace(/^先(?!生|前|后)|^first\s+/iu, "")
        .trim()
    )
    .filter(Boolean)
    .slice(0, desktopPetPoseLimit);
}

function isPose(intent: PetPoseIntent): intent is DesktopPetPose {
  return repertoire.some((pose) => pose === intent);
}

function posesFor(intent: PetPoseIntent, text: string): DesktopPetPose[] {
  const count = countIn(text);
  if (isPose(intent)) return Array.from({ length: count ?? 1 }, () => intent);
  if (intent !== "series" && intent !== "any") return [];
  const all =
    /都(?:来|摆|做|演|表演|展示)|全部|所有|全都|统统|每[个种]|\b(?:all|every)\b/iu.test(
      text
    );
  return repertoire.slice(
    0,
    all ? repertoire.length : (count ?? (intent === "series" ? 3 : 1))
  );
}

export async function planPetPoses(
  text: string,
  recognize: (parts: readonly string[]) => Promise<PetPoseIntent[]>
): Promise<DesktopPetPose[]> {
  const clauses = clausesOf(text);
  const [overall = "none", ...intents] = await recognize(
    clauses.length > 1 ? [text, ...clauses] : [text]
  );
  if (overall === "none" || overall === "describe" || overall === "refrain") return [];
  if (overall === "ordered" || intents.filter(isPose).length > 1) {
    return clauses
      .flatMap((clause, index) => posesFor(intents[index] ?? "none", clause))
      .slice(0, desktopPetPoseLimit);
  }
  if (overall === "any" && intents.includes("series")) return posesFor("series", text);
  return posesFor(overall, text);
}
