import { describe, expect, it } from "vitest";
import {
  billingSettingsRoute,
  billingSettingsRouteForReturn,
  findBillingReturnUrl,
  parseBillingReturnUrl,
} from "../billing-return";

describe("billing return deep links", () => {
  it("accepts only the exact channel scheme and billing return route", () => {
    expect(
      parseBillingReturnUrl("tilde-dev://billing/return?status=success", "tilde-dev")
    ).toEqual({
      status: "success",
      url: "tilde-dev://billing/return?status=success",
    });
    expect(
      parseBillingReturnUrl("tilde://billing/return?status=success", "tilde-dev")
    ).toBeUndefined();
    expect(
      parseBillingReturnUrl("tilde-dev://plugins/return?status=success", "tilde-dev")
    ).toBeUndefined();
    expect(
      parseBillingReturnUrl("tilde-dev://billing/return?status=unknown", "tilde-dev")
    ).toBeUndefined();
    expect(
      parseBillingReturnUrl("tilde-dev://billing/return?status=portal", "tilde-dev")
    ).toMatchObject({ status: "portal" });
    expect(
      parseBillingReturnUrl(
        "tilde-dev://billing/return?status=subscription",
        "tilde-dev"
      )
    ).toMatchObject({ status: "subscription" });
  });

  it("finds a billing return among second-instance arguments", () => {
    expect(
      findBillingReturnUrl(
        ["/Applications/Tilde Dev.app", "tilde-dev://billing/return?status=cancel"],
        "tilde-dev"
      )
    ).toMatchObject({ status: "cancel" });
    expect(billingSettingsRoute).toBe("/settings?category=usage-billing");
    expect(billingSettingsRouteForReturn("success")).toBe(
      "/settings?category=usage-billing&billing-return=success"
    );
  });
});
