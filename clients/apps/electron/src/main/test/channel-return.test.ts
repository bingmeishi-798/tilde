import { describe, expect, it } from "vitest";
import { channelSettingsRoute, isChannelReturnUrl } from "../channel-return";

describe("channel return", () => {
  it("opens Channels for a Telegram or Linear return without trusting a claimed binding or crossing environments", () => {
    expect(
      isChannelReturnUrl(
        "tilde-staging://telegram/return?connected=true",
        "tilde-staging"
      )
    ).toBe(true);
    expect(
      isChannelReturnUrl(
        "tilde-staging://linear/return?workspace_id=wsp_selected",
        "tilde-staging"
      )
    ).toBe(true);
    expect(channelSettingsRoute).toBe("/settings?category=channels");
    for (const url of [
      "tilde://telegram/return",
      "https://linear/return",
      "tilde-staging://telegram/task",
      "tilde-staging://slack/return",
      "tilde-staging://user@linear/return",
      "not a url",
    ]) {
      expect(isChannelReturnUrl(url, "tilde-staging")).toBe(false);
    }
  });
});
