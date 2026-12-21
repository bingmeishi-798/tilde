import { cutsPetPronunciation } from "@tilde/core/pet-pronunciations";

/**
 * Send speakable clauses from the live draft, even if the reply has no full
 * stop yet. Keep the raw, unfinished tail so successive drafts can append to it.
 */
export function speechSegments(
  text: string,
  final: boolean
): { rest: string; segments: string[] } {
  const segments: string[] = [];
  let start = 0;
  let han = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "`") {
      const fence = text.startsWith("```", i) ? "```" : "`";
      const end = text.indexOf(fence, i + fence.length);
      if (end < 0) break;
      i = end + fence.length - 1;
      continue;
    }
    const length = i - start + 1;
    const chinese = /\p{Script=Han}/u.test(char);
    if (chinese) han++;
    const sentenceEnd =
      /[。！？!?；;\n]/u.test(char) || (char === "." && /\s/u.test(text[i + 1] ?? ""));
    const clauseEnd =
      (han >= 6 && /[，、：]/u.test(char)) ||
      (length >= 25 && /[,:]/u.test(char) && /\s/u.test(text[i + 1] ?? ""));
    if (
      sentenceEnd ||
      clauseEnd ||
      (han >= 28 && chinese && !cutsPetPronunciation(text, start, i + 1)) ||
      (length >= 105 && /\s/u.test(char))
    ) {
      segments.push(text.slice(start, i + 1));
      start = i + 1;
      han = 0;
    }
  }
  let rest = text.slice(start);
  if (final) {
    if (rest.trim()) segments.push(rest);
    rest = "";
  }
  return { rest, segments };
}
