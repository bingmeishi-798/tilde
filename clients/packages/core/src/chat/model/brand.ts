/**
 * Legacy brand text the old service stored in durable titles and notices. A
 * display maps only the exact product token, never user prose that happens to
 * contain the word "comma".
 */
export function tildeBrandTitle(title: string): string {
  return /^comma$/iu.test(title.trim()) ? "Tilde" : title;
}

/** Old runtime notices and history summaries that prefix the former brand. */
export function tildeBrandText(text: string): string {
  return text
    .replace(/\bComma credits\b/g, "Tilde credits")
    .replace(/^Comma(\s*·\s*)/u, "Tilde$1");
}

/** String leaves of a server-provided markdown tree or notice, brand-corrected. */
export function tildeBrandDeep<T>(value: T): T {
  if (typeof value === "string") return tildeBrandText(value) as T;
  if (Array.isArray(value)) return value.map((item) => tildeBrandDeep(item)) as T;
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        tildeBrandDeep(item),
      ])
    ) as T;
  return value;
}
