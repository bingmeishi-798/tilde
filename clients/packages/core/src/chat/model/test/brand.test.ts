import { describe, expect, it } from "vitest";
import { tildeBrandDeep, tildeBrandText, tildeBrandTitle } from "../brand";

describe("legacy brand display", () => {
  it("names a conversation titled with the former brand Tilde", () => {
    expect(tildeBrandTitle("Comma")).toBe("Tilde");
    expect(tildeBrandTitle(" comma ")).toBe("Tilde");
    expect(tildeBrandTitle("Comma notes")).toBe("Comma notes");
  });

  it("fixes brand strings inside markdown trees", () => {
    expect(
      tildeBrandDeep([{ type: "text", text: "and Comma credits do not cover it" }])
    ).toEqual([{ type: "text", text: "and Tilde credits do not cover it" }]);
  });

  it("fixes old runtime copy without touching ordinary prose", () => {
    expect(tildeBrandText("Comma credits do not cover it.")).toBe(
      "Tilde credits do not cover it."
    );
    expect(tildeBrandText("Comma · hello")).toBe("Tilde · hello");
    expect(tildeBrandText("a comma, and Comma-separated values")).toBe(
      "a comma, and Comma-separated values"
    );
  });
});
