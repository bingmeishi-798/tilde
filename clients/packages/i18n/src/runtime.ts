import { setLocale as setParaglideLocale } from "./paraglide/runtime.js";
import {
  detectLocale,
  resolveLocale,
  setDocumentLocale,
  type TildeLocale,
} from "./locale";

export type TildeI18nOptions = {
  /**
   * Whether Tilde's language is also the document's (<html lang>). A page that
   * embeds Tilde's UI in its own language passes false and keeps its own.
   */
  documentLanguage?: boolean;
};

export function initializeTildeI18n(
  languages?: readonly string[] | undefined,
  { documentLanguage = true }: TildeI18nOptions = {}
): TildeLocale {
  const locale = languages ? resolveLocale(languages) : detectLocale();
  setParaglideLocale(locale, { reload: false });
  if (documentLanguage) setDocumentLocale(locale);
  return locale;
}
