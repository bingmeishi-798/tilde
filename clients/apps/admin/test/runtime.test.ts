import { describe, expect, it, vi } from "vitest";
import { resolveAdminApiBaseUrl } from "../src/runtime";
import { createAdminViteConfig, resolveAdminBuildConfiguration } from "../vite.config";
import worker from "../wrangler.worker";

describe("Tilde Admin runtime boundary", () => {
  it("has no Vite API proxy", () => {
    const config = createAdminViteConfig({ TILDE_BUILD_FLAVOR: "dev" });

    expect(config.define).toMatchObject({
      TILDE_DEFINED_API_BASE_URL: JSON.stringify("http://127.0.0.1:4200"),
    });
    expect("server" in config).toBe(false);
    expect("preview" in config).toBe(false);
  });

  it("binds each Admin build channel to its authoritative API origin", () => {
    expect(() => resolveAdminBuildConfiguration({})).toThrow(
      "Missing TILDE_BUILD_FLAVOR"
    );
    const channels = [
      ["dev", "http://127.0.0.1:4200"],
      ["staging", "http://localhost:8081"],
      ["prod", "http://127.0.0.1:8081"],
    ] as const;

    for (const [flavor, apiBaseUrl] of channels) {
      const config = createAdminViteConfig({ TILDE_BUILD_FLAVOR: flavor });
      expect(config.define).toMatchObject({
        TILDE_DEFINED_API_BASE_URL: JSON.stringify(apiBaseUrl),
        TILDE_DEFINED_BUILD_FLAVOR: JSON.stringify(flavor),
      });
    }

    expect(
      createAdminViteConfig({
        TILDE_API_BASE_URL: "http://127.0.0.1:65535",
        TILDE_BUILD_FLAVOR: "dev",
      }).define.TILDE_DEFINED_API_BASE_URL
    ).toBe(JSON.stringify("http://127.0.0.1:65535"));

    for (const flavor of ["staging", "prod"] as const) {
      expect(() =>
        createAdminViteConfig({
          TILDE_API_BASE_URL: "https://unexpected.example",
          TILDE_BUILD_FLAVOR: flavor,
        })
      ).toThrow("TILDE_API_BASE_URL is only supported for dev Admin builds");
    }

    expect(
      createAdminViteConfig({
        TILDE_API_BASE_URL: "   ",
        TILDE_BUILD_FLAVOR: "prod",
      }).define.TILDE_DEFINED_API_BASE_URL
    ).toBe(JSON.stringify("http://127.0.0.1:8081"));
  });

  it("permits an operator-selected API only in an explicit selfhost production build", () => {
    expect(
      createAdminViteConfig({
        TILDE_BUILD_FLAVOR: "prod",
        TILDE_SELFHOST_BUILD: "true",
        TILDE_API_BASE_URL: "https://api.instance.example",
      }).define.TILDE_DEFINED_API_BASE_URL
    ).toBe(JSON.stringify("https://api.instance.example"));
  });

  it("requires a build-injected API origin", () => {
    expect(resolveAdminApiBaseUrl("http://127.0.0.1:4200")).toBe(
      "http://127.0.0.1:4200"
    );
    expect(() => resolveAdminApiBaseUrl(undefined)).toThrow(
      "was not injected by the build"
    );
  });

  it("rejects same-origin /v1 requests instead of proxying credentials", async () => {
    const assetsFetch = vi.fn(async () => new Response("asset"));
    const env = { ASSETS: { fetch: assetsFetch } };

    const apiResponse = await worker.fetch(
      new Request("http://127.0.0.1:8082/v1/tilde/admin/users"),
      env
    );
    const assetResponse = await worker.fetch(
      new Request("http://127.0.0.1:8082/"),
      env
    );

    expect(apiResponse.status).toBe(404);
    await expect(apiResponse.json()).resolves.toEqual({
      error: "direct_api_origin_required",
    });
    expect(await assetResponse.text()).toBe("asset");
    expect(assetsFetch).toHaveBeenCalledOnce();
  });
});
