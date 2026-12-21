import { createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { WebSocket } from "ws";
import { synthesizeAliyun } from "../modules/pet-voice/aliyun";
import { parsePetVoiceStore } from "../modules/pet-voice/credentials";
import { iatResultText, xfyunAuthUrl } from "../modules/pet-voice/xfyun";

it("synthesizes an Aliyun reply over a CosyVoice task and joins its binary audio", async () => {
  const commands: unknown[] = [];
  const socket = new EventEmitter();
  const connection = Object.assign(socket, {
    close() {},
    send(data: string) {
      const command = JSON.parse(data);
      commands.push(command);
      if (command.header.action === "run-task") {
        socket.emit(
          "message",
          Buffer.from(
            JSON.stringify({
              header: { event: "task-started", task_id: command.header.task_id },
            })
          ),
          false
        );
      }
      if (command.header.action === "finish-task") {
        socket.emit("message", Buffer.from("AB"), true);
        socket.emit("message", Buffer.from("CD"), true);
        socket.emit(
          "message",
          Buffer.from(
            JSON.stringify({
              header: { event: "task-finished", task_id: command.header.task_id },
            })
          ),
          false
        );
      }
    },
  });
  vi.stubGlobal("fetch", () => Promise.reject(new Error("Unexpected HTTP synthesis")));
  try {
    const result = await synthesizeAliyun(
      { apiKey: "test-key", provider: "aliyun", voice: "longxiaochun_v2" },
      "你好。",
      new AbortController().signal,
      (url, options) => {
        expect(url).toBe("wss://dashscope.aliyuncs.com/api-ws/v1/inference");
        expect(options.headers?.authorization).toBe("Bearer test-key");
        queueMicrotask(() => socket.emit("open"));
        return connection as unknown as WebSocket;
      }
    );
    expect(atob(result)).toBe("ABCD");
    expect(commands).toMatchObject([
      {
        header: { action: "run-task", streaming: "duplex" },
        payload: { function: "SpeechSynthesizer", model: "cosyvoice-v2" },
      },
      { header: { action: "continue-task" }, payload: { input: { text: "你好。" } } },
      { header: { action: "finish-task" } },
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("speech credentials across providers", () => {
  it("reads the single-provider file earlier builds wrote", () => {
    expect(
      parsePetVoiceStore({
        apiKey: "legacy-key",
        asrResourceId: "volc.seedasr.sauc.duration",
        ttsResourceId: "seed-tts-2.0",
        voice: "zh_female_vv_uranus_bigtts",
      })
    ).toEqual({
      providers: {
        volcengine: {
          apiKey: "legacy-key",
          asrResourceId: "volc.seedasr.sauc.duration",
          provider: "volcengine",
          ttsResourceId: "seed-tts-2.0",
          voice: "zh_female_vv_uranus_bigtts",
        },
      },
      selected: "volcengine",
    });
  });

  it("keeps every provider's key and the selection", () => {
    const store = parsePetVoiceStore({
      providers: {
        aliyun: { apiKey: "dash-key", provider: "aliyun", voice: "longxiaochun_v2" },
        xfyun: {
          apiKey: "xfyun-key",
          apiSecret: "xfyun-secret",
          appId: "app",
          provider: "xfyun",
          voice: "xiaoyan",
        },
      },
      selected: "xfyun",
    });
    expect(store.selected).toBe("xfyun");
    expect(Object.keys(store.providers).toSorted()).toEqual(["aliyun", "xfyun"]);
  });

  it("falls back to an empty store for unreadable values", () => {
    expect(parsePetVoiceStore({ selected: "xfyun" })).toEqual({
      providers: {},
      selected: "volcengine",
    });
  });
});

describe("Xunfei WebSocket signing", () => {
  it("signs host, date and the request line with the APISecret", () => {
    const date = new Date("2026-01-01T00:00:00Z");
    const url = new URL(
      xfyunAuthUrl({
        apiKey: "api-key",
        apiSecret: "api-secret",
        date,
        host: "iat-api.xfyun.cn",
        path: "/v2/iat",
      })
    );
    const authorization = Buffer.from(
      decodeURIComponent(url.searchParams.get("authorization") ?? ""),
      "base64"
    ).toString("utf8");
    const signature = createHmac("sha256", "api-secret")
      .update(
        `host: iat-api.xfyun.cn\ndate: ${date.toUTCString()}\nGET /v2/iat HTTP/1.1`
      )
      .digest("base64");
    expect(authorization).toContain(`signature="${signature}"`);
    expect(authorization).toContain('api_key="api-key"');
    expect(url.searchParams.get("date")).toBe(date.toUTCString());
    expect(url.searchParams.get("host")).toBe("iat-api.xfyun.cn");
  });
});

describe("Xunfei dynamic correction", () => {
  it("appends new words and replaces corrected ranges", () => {
    let segments: string[] = [];
    segments = iatResultText(segments, {
      sn: 0,
      ws: [{ cw: [{ w: "今天" }] }],
    });
    segments = iatResultText(segments, {
      pgs: "apd",
      sn: 1,
      ws: [{ cw: [{ w: "天气" }] }],
    });
    expect(segments.join("")).toBe("今天天气");
    segments = iatResultText(segments, {
      pgs: "rpl",
      rg: [1, 1],
      sn: 1,
      ws: [{ cw: [{ w: "天气不错" }] }],
    });
    expect(segments.join("")).toBe("今天天气不错");
  });
});
