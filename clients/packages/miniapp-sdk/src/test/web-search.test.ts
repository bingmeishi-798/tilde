import { describe, expect, it } from "vitest";
import { createMockTilde } from "../mock";

describe("web search in local apps", () => {
  it("uses supplied results and checks the grant and query", async () => {
    const results = [
      { title: "Example", url: "https://example.test", text: "An excerpt" },
    ];
    const queries: string[] = [];
    const tilde = createMockTilde({
      capabilities: ["web.search"],
      grants: [],
      webSearch: (query) => {
        queries.push(query);
        return results;
      },
    });
    expect(tilde.supports("web.search")).toBe(true);
    await expect(tilde.web.search("Example")).rejects.toMatchObject({
      code: "not_granted",
    });
    tilde.mock.setGrants(["web.search"]);
    await expect(tilde.web.search(" ")).rejects.toMatchObject({ code: "invalid" });
    expect(await tilde.web.search(" Example ")).toEqual(results);
    expect(queries).toEqual(["Example"]);
    expect(await createMockTilde().web.search("Example")).toEqual([]);
    const guest = createMockTilde({
      viewer: { id: "guest", name: "Guest", avatarUrl: null, guest: true },
      grants: [],
    });
    await expect(guest.web.search("Example")).rejects.toMatchObject({
      code: "signup_required",
    });
  });
});
