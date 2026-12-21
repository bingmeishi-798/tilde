/**
 * A reply's words as speech should hear them: without code blocks, markdown
 * marks, link targets or URLs, which a reader would otherwise spell out.
 */
export function plainSpeech(text: string): string {
  const spoken = text
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/[^\s。，！？；：、）】》]+/gi, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return hasSpokenWords(spoken) ? spoken : "";
}

export function hasSpokenWords(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}
