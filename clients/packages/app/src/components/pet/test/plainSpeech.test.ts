import { describe, expect, it } from "vitest";
import { plainSpeech } from "../plainSpeech";

describe("what the pet reads aloud", () => {
  it("drops code blocks, link targets and markdown marks", () => {
    expect(
      plainSpeech(
        "## 结论\n**可以**这样做：\n```ts\nconst a = 1\n```\n见 [文档](https://example.com/x) 或 https://example.com/y。"
      )
    ).toBe("结论 可以这样做： 见 文档 或 。");
  });

  it("keeps ordinary punctuation", () => {
    expect(plainSpeech("你好，小猪！")).toBe("你好，小猪！");
  });

  it("skips fragments the speech provider cannot read", () => {
    expect(plainSpeech("👏！……")).toBe("");
    expect(plainSpeech("2026 👏")).toBe("2026 👏");
  });
});
