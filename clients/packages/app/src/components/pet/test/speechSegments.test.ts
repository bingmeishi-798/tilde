import { describe, expect, it } from "vitest";
import { speechSegments } from "../speechSegments";

describe("pet reply speech segments", () => {
  it("speaks English sentences before the stream completes and keeps decimals together", () => {
    expect(speechSegments("It costs 2.5 yuan. The next", false)).toEqual({
      rest: " The next",
      segments: ["It costs 2.5 yuan."],
    });
  });
  it("speaks each finished sentence and keeps the tail", () => {
    expect(speechSegments("你好。今天天气不错！还在想", false)).toEqual({
      rest: "还在想",
      segments: ["你好。", "今天天气不错！"],
    });
  });

  it("sends the first complete clause while the assistant is still writing", () => {
    expect(speechSegments("我先帮你检查桌宠设置，然后再看日志", false)).toEqual({
      rest: "然后再看日志",
      segments: ["我先帮你检查桌宠设置，"],
    });
  });

  it("starts a long unpunctuated draft and keeps digits together", () => {
    const head = "这是一段比较长而且还在生成中的中文说明用来确保桌宠可以提早开口";
    const draft = `${head}2026年剩下的内容`;
    const { segments, rest } = speechSegments(draft, false);
    expect(segments.length).toBeGreaterThan(0);
    expect(segments.join("") + rest).toBe(draft);
    expect(rest).toContain("2026");
  });

  it("keeps a corrected pronunciation together across draft updates", () => {
    const prefix = "接下来我们可以在这里输入这个例子并且查看它运行时的输出";
    const interrupted = `${prefix}命`;
    expect(speechSegments(interrupted, false)).toEqual({
      rest: interrupted,
      segments: [],
    });
    expect(speechSegments(`${interrupted}令行里面显示的结果`, false)).toEqual({
      rest: "里面显示的结果",
      segments: [`${prefix}命令行`],
    });
  });

  it("waits for fenced code instead of reading it across draft chunks", () => {
    expect(speechSegments("```js\nconsole.log('hello');\n", false)).toEqual({
      rest: "```js\nconsole.log('hello');\n",
      segments: [],
    });
  });

  it("speaks the tail once the reply is final", () => {
    expect(speechSegments("还在想", true)).toEqual({
      rest: "",
      segments: ["还在想"],
    });
  });

  it("does not synthesize an empty remainder", () => {
    expect(speechSegments("你好。", true)).toEqual({
      rest: "",
      segments: ["你好。"],
    });
  });
});
