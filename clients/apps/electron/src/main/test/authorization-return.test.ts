import { describe, expect, it } from "vitest";
import { isAuthorizationReturnUrl } from "../authorization-return";

describe("authorization return protocol", () => {
  it("returns only to the current app flavor and fixed route", () => {
    expect(
      isAuthorizationReturnUrl("tilde-dev://authorization/return", "tilde-dev")
    ).toBe(true);
    for (const url of [
      "tilde://authorization/return",
      "tilde-staging://authorization/return",
      "tilde-dev://authorization/return?code=secret",
      "tilde-dev://authorization/return#redirect",
      "tilde-dev://user@authorization/return",
      "https://authorization/return",
      "invalid",
    ])
      expect(isAuthorizationReturnUrl(url, "tilde-dev")).toBe(false);
  });
});
