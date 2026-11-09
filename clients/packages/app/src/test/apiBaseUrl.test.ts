// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { defaultApiBaseUrl } from "../apiBaseUrl";

vi.mock("@tilde/config", () => ({
  getActiveTildeConfig: () => ({
    channel: "prod",
    apiBaseUrl: "http://127.0.0.1:8081",
  }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("honors an explicitly built production API address", () => {
  vi.stubGlobal("TILDE_DEFINED_API_BASE_URL", "https://tilde.example");
  localStorage.setItem("tilde.apiBaseUrl", "https://another-instance.example");
  expect(defaultApiBaseUrl()).toBe("https://tilde.example");
});
