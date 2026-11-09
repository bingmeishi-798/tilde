import { describe, expect, it } from "vitest";
import { miniAppLinkRoute } from "../mini-app-link";

const token = "a".repeat(43);

describe("Mini App link", () => {
  it("opens the link route only for this app's scheme and a well-formed token", () => {
    expect(
      miniAppLinkRoute(`tilde-staging://apps/link/${token}`, "tilde-staging")
    ).toBe(`/apps/link/${token}`);
    for (const url of [
      `tilde://apps/link/${token}`,
      `https://apps/link/${token}`,
      `tilde-staging://apps/link/${token}/extra`,
      `tilde-staging://apps/link/${token}?next=/settings`,
      "tilde-staging://apps/link/short",
      `tilde-staging://user@apps/link/${token}`,
      `tilde-staging://tasks/link/${token}`,
      "not a url",
    ]) {
      expect(miniAppLinkRoute(url, "tilde-staging")).toBeUndefined();
    }
  });
});

it("dispatches web App addresses to Main instead of an external browser", async () => {
  const { dispatchMiniAppRunLink } = await import("../mini-app-link");
  const routes: string[] = [];
  let unavailable = 0;
  const dispatch = (url: string) =>
    dispatchMiniAppRunLink(
      url,
      [],
      (route) => routes.push(route),
      () => unavailable++
    );
  expect(dispatch("http://127.0.0.1:8080/#/apps/other/app/run")).toBe(true);
  expect(routes).toEqual(["/apps/other/app/run"]);
  expect(dispatch("http://127.0.0.1:8080/#/apps/other/run")).toBe(true);
  expect(unavailable).toBe(1);
  expect(dispatch("https://example.com/#/apps/other/app/run")).toBe(false);
});
