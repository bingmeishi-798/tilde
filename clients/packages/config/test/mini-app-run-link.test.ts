import { describe, expect, it } from "vitest";
import { getTildeConfig, parseMiniAppRunLink } from "../src/index";

describe("App run addresses", () => {
  it.each([
    "http://127.0.0.1:8080",
    "http://127.0.0.1:8080",
    "http://localhost",
    getTildeConfig("dev").webBaseUrl,
    "https://preview.example.test",
  ])("preserves the workspace and App at %s", (origin) => {
    expect(
      parseMiniAppRunLink(`${origin}/?outer=1#/apps/other/app%20one/run/?version=2`, [
        "https://preview.example.test",
      ])
    ).toEqual({
      kind: "run",
      workspace_id: "other",
      app_id: "app one",
      route: "/apps/other/app%20one/run?version=2",
    });
  });
  it.each([
    "https://evil.test/#/apps/w/a/run",
    "http://127.0.0.1:8080.evil.test/#/apps/w/a/run",
    "https://user@app.localhost/#/apps/w/a/run",
    "http://127.0.0.1:8080/apps/w/a/run",
    "http://127.0.0.1:8080/other#/apps/w/a/run",
    "http://127.0.0.1:8080/#https://evil.test/apps/w/a/run",
    "http://127.0.0.1:8080/#/apps/w/a/window",
    "http://127.0.0.1:8080/#/apps/w/a/runner",
    "not a URL",
  ])("leaves ordinary URLs alone: %s", (url) => {
    expect(parseMiniAppRunLink(url)).toBeUndefined();
  });
  it.each([
    "/apps/w/run",
    "/apps/w//run",
    "/apps//a/run",
    "/apps/w/%ZZ/run",
    "/apps/w/a%2Fb/run",
  ])("reports an invalid App address: %s", (route) => {
    expect(parseMiniAppRunLink(`http://127.0.0.1:8080/#${route}`)).toEqual({
      kind: "invalid",
    });
  });
});
