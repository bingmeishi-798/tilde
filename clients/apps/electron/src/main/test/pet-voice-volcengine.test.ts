import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseAsrFrame, synthesizeVolcengine } from "../modules/pet-voice/volcengine";
import { resolveWakeWordModels } from "../modules/pet-voice/wake-word";

function serverFrame(
  json: unknown,
  { error = false, final = false, sequence = true } = {}
) {
  const payload = gzipSync(JSON.stringify(json));
  const header = Buffer.from([
    0x11,
    error ? 0xf0 : (0x09 << 4) | (sequence ? 0x01 : 0x00) | (final ? 0x02 : 0x00),
    0x11,
    0x00,
  ]);
  if (error) {
    const code = Buffer.alloc(4);
    code.writeUInt32BE(1013, 0);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(payload.length, 0);
    return Buffer.concat([header, code, length, payload]);
  }
  const sequenceBytes = Buffer.alloc(sequence ? 4 : 0);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(payload.length, 0);
  return Buffer.concat([header, sequenceBytes, size, payload]);
}

describe("Volcengine ASR frames", () => {
  it("uses the complete gzip transcript and waits for the turn's final frame", () => {
    const reply = {
      result: { text: "你好，小猪。", utterances: [{ definite: true, text: "你好" }] },
    };
    expect(parseAsrFrame(serverFrame(reply))).toEqual({
      kind: "partial",
      text: "你好，小猪。",
    });
    expect(parseAsrFrame(serverFrame(reply, { final: true }))).toEqual({
      kind: "final",
      text: "你好，小猪。",
    });
  });

  it("ignores a window with no speech and reports a service error", () => {
    expect(parseAsrFrame(serverFrame({ code: 1013 }))).toEqual({ kind: "ignored" });
    expect(parseAsrFrame(serverFrame({ code: 1013 }, { final: true }))).toEqual({
      kind: "final",
      text: "",
    });
    expect(parseAsrFrame(serverFrame({ code: 1013 }, { error: true }))).toEqual({
      kind: "error",
      message: 'ASR 1013: {"code":1013}',
    });
  });

  it("accepts frames without the sequence field", () => {
    expect(
      parseAsrFrame(
        serverFrame({ result: { text: "你好" } }, { final: true, sequence: false })
      )
    ).toEqual({ kind: "final", text: "你好" });
  });
});

describe("Volcengine TTS stream", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses the voice-replica resource and speaker ID for a custom voice", async () => {
    const fetch = vi.fn(
      async (_url: string, _request: RequestInit) =>
        new Response(JSON.stringify({ code: 0, data: "QUI=" }))
    );
    vi.stubGlobal("fetch", fetch);
    await synthesizeVolcengine(
      {
        apiKey: "key",
        asrResourceId: "asr",
        provider: "volcengine",
        ttsResourceId: "seed-icl-2.0",
        voice: "S_authorized",
      },
      "请在命令行里执行。",
      new AbortController().signal
    );
    const request = fetch.mock.calls[0]![1];
    const headers = new Headers(request.headers);
    expect(headers.get("X-Api-Resource-Id")).toBe("seed-icl-2.0");
    expect(headers.get("X-Api-Request-Id")).toMatch(/^[\da-f-]{36}$/u);
    const parameters = JSON.parse(String(request.body)).req_params;
    expect(parameters).toMatchObject({
      model: "seed-tts-2.0-standard",
      speaker: "S_authorized",
      text: "请在命令行里执行。",
    });
    expect(JSON.parse(parameters.additions)).toEqual({
      pronunciation_dict: { tone: ["命令行/(ming4)(ling4)(hang2)"] },
    });
  });

  it("returns playable Base64 from individually padded audio blocks", async () => {
    const blocks = [
      JSON.stringify({ code: 0, data: "QUI=" }),
      JSON.stringify({ code: 0, data: "Q0Q=" }),
      JSON.stringify({ code: 20_000_000, data: null }),
    ].join("\n");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(blocks, { status: 200 }))
    );
    const audio = await synthesizeVolcengine(
      {
        apiKey: "key",
        asrResourceId: "asr",
        provider: "volcengine",
        ttsResourceId: "tts",
        voice: "voice",
      },
      "你好。",
      new AbortController().signal
    );
    expect(atob(audio)).toBe("ABCD");
  });

  it("reports an envelope error even when HTTP is 200", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ header: { code: 45_000_001, message: "bad voice" } }),
            { status: 200 }
          )
      )
    );
    await expect(
      synthesizeVolcengine(
        {
          apiKey: "key",
          asrResourceId: "asr",
          provider: "volcengine",
          ttsResourceId: "tts",
          voice: "voice",
        },
        "你好。",
        new AbortController().signal
      )
    ).rejects.toThrow("bad voice");
  });

  it("lets the voice turn continue if a fragment has no readable text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ code: 45_002_001, message: "No readable text!" })
          )
      )
    );
    await expect(
      synthesizeVolcengine(
        {
          apiKey: "key",
          asrResourceId: "asr",
          provider: "volcengine",
          ttsResourceId: "tts",
          voice: "voice",
        },
        "👏！",
        new AbortController().signal
      )
    ).resolves.toBe("");
  });
});

describe("offline wake word model files", () => {
  it("prefers the quantized weights and requires the tokens", async () => {
    const directory = await mkdtemp(join(tmpdir(), "tilde-kws-"));
    try {
      for (const name of [
        "encoder.onnx",
        "encoder.int8.onnx",
        "decoder.onnx",
        "joiner.int8.onnx",
      ])
        await writeFile(join(directory, name), "");
      expect(resolveWakeWordModels(directory)).toBeUndefined();
      await writeFile(join(directory, "tokens.txt"), "");
      expect(resolveWakeWordModels(directory)).toMatchObject({
        decoder: join(directory, "decoder.onnx"),
        encoder: join(directory, "encoder.int8.onnx"),
        joiner: join(directory, "joiner.int8.onnx"),
        tokens: join(directory, "tokens.txt"),
      });
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});
