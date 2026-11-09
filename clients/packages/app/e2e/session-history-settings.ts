import type { BrowserContext } from "@playwright/test";
import { defaultTildeClientSettings } from "@tilde/native-bridge";

/** Session scenarios explicitly opt in; reloads preserve later user changes. */
export async function enableSessionHistory(context: BrowserContext) {
  await context.addInitScript(
    (settings) => {
      if (localStorage.getItem("tilde.client-settings") === null)
        localStorage.setItem("tilde.client-settings", JSON.stringify(settings));
    },
    { ...defaultTildeClientSettings, sessionHistoryEnabled: true }
  );
}
