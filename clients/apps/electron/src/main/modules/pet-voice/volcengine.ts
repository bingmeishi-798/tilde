import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { petPronunciations, petSpeechHomophones } from "@tilde/core/pet-pronunciations";
import { WebSocket } from "ws";
import type { AsrEvent, AsrSessionLike, VolcengineSpeechConfig } from "./provider";

/**
 * Volcengine (Doubao) speech: one streaming ASR socket and one streaming TTS
 * request, both authenticated by the reader's console API key. The wire formats
 * follow the v3 service: ASR frames are a four-byte header, a big-endian size
 * and gzip JSON; TTS answers newline-delimited JSON blocks whose `data` fields
 * carry Base64 MP3.
 */

const ASR_ENDPOINT = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";
const TTS_ENDPOINT = "https://openspeech.bytedance.com/api/v3/tts/unidirectional";
const OK_CODE = 1000;
const NO_VOICE_CODE = 1013;
const TTS_COMPLETE_CODE = 20_000_000;
const ASR_OPEN_TIMEOUT_MS = 8_000;
const TTS_TIMEOUT_MS = 30_000;

const MSG_FULL_CLIENT = 0x01;
const MSG_AUDIO_CLIENT = 0x02;
const MSG_FULL_SERVER = 0x09;
const MSG_SERVER_ERROR = 0x0f;
const FLAG_SEQUENCE = 0x01;
const FLAG_FINAL = 0x02;

interface AsrPayload {
  code?: number;
  error?: string;
  result?: { text?: string };
}

function clientFrame(messageType: number, flags: number, payload: Buffer): Buffer {
  const compressed = gzipSync(payload);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(compressed.length, 0);
  return Buffer.concat([
    Buffer.from([
      0x11,
      (messageType << 4) | flags,
      (messageType === MSG_FULL_CLIENT ? 0x10 : 0x00) | 0x01,
      0x00,
    ]),
    size,
    compressed,
  ]);
}

type FrameOutcome =
  | { kind: "ignored" }
  | { kind: "error"; message: string }
  | { kind: "partial"; text: string }
  | { kind: "final"; text: string };

export function parseAsrFrame(data: Buffer): FrameOutcome {
  if (data.length < 8) return { kind: "error", message: "ASR frame is too short." };
  const messageType = data[1]! >> 4;
  const isError = messageType === MSG_SERVER_ERROR;
  if (!isError && messageType !== MSG_FULL_SERVER) return { kind: "ignored" };
  const flags = data[1]! & 0x0f;
  const final = (flags & FLAG_FINAL) !== 0;
  const headerSize = (data[0]! & 0x0f) * 4;
  const sizeAt = headerSize + (isError || (flags & FLAG_SEQUENCE) !== 0 ? 4 : 0);
  if (headerSize < 4 || data.length < sizeAt + 4)
    return { kind: "error", message: "ASR frame has no payload size." };
  const length = data.readUInt32BE(sizeAt);
  const body = data.subarray(sizeAt + 4);
  if (body.length !== length)
    return { kind: "error", message: "ASR frame has an invalid payload size." };
  const compression = data[2]! & 0x0f;
  let json: string;
  try {
    if (compression !== 0 && compression !== 1)
      throw new Error("Unsupported compression");
    json = (
      compression === 1 ? gunzipSync(body, { maxOutputLength: 1_000_000 }) : body
    ).toString("utf8");
  } catch {
    return { kind: "error", message: "ASR frame carried invalid compressed data." };
  }
  if (isError) {
    const code = data.readUInt32BE(headerSize);
    return { kind: "error", message: `ASR ${code}: ${json.slice(0, 300)}` };
  }
  let payload: AsrPayload;
  try {
    payload = JSON.parse(json) as AsrPayload;
    if (!payload || typeof payload !== "object") throw new Error("Invalid payload");
  } catch {
    return { kind: "error", message: "ASR frame carried malformed JSON." };
  }
  if (payload.code === NO_VOICE_CODE)
    return final ? { kind: "final", text: "" } : { kind: "ignored" };
  if (typeof payload.error === "string")
    return { kind: "error", message: `ASR: ${payload.error.slice(0, 300)}` };
  if (payload.code !== undefined && payload.code !== OK_CODE) {
    return {
      kind: "error",
      message:
        `ASR init failed: ${String(payload.code ?? "")} ${payload.error ?? ""}`.trim(),
    };
  }
  const text = typeof payload.result?.text === "string" ? payload.result.text : "";
  if (final) return { kind: "final", text };
  return text ? { kind: "partial", text } : { kind: "ignored" };
}

/**
 * One recognition turn over the v3 socket. `start` resolves after the service
 * acknowledged the config; `send` may be called for 16 kHz PCM16 frames;
 * `finish` sends the final empty frame and the service answers the last turn's
 * result before closing. Events are delivered through `onEvent`.
 */
export class VolcengineAsrSession implements AsrSessionLike {
  #socket: WebSocket | undefined;
  #finishing = false;
  #closed = false;
  #settled = false;
  #resolveOpen: (() => void) | undefined;
  #rejectOpen: ((error: Error) => void) | undefined;

  constructor(
    private readonly config: VolcengineSpeechConfig,
    private readonly onEvent: (event: AsrEvent) => void
  ) {}

  start(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.#resolveOpen = resolve;
      this.#rejectOpen = reject;
      const requestId = randomUUID();
      const socket = new WebSocket(ASR_ENDPOINT, {
        headers: {
          "X-Api-Key": this.config.apiKey,
          "X-Api-Resource-Id": this.config.asrResourceId,
          "X-Api-Request-Id": requestId,
          "X-Api-Sequence": "-1",
          "X-Api-Connect-Id": randomUUID(),
        },
      });
      this.#socket = socket;
      const timer = setTimeout(() => {
        this.#fail(new Error("The speech service did not answer the ASR handshake."));
        socket.close();
      }, ASR_OPEN_TIMEOUT_MS);
      const clear = () => {
        clearTimeout(timer);
      };
      socket.on("unexpected-response", (_request, response) => {
        clear();
        this.#fail(
          new Error(
            `The speech service refused the ASR handshake (HTTP ${response.statusCode}).`
          )
        );
      });
      socket.on("error", (error) => {
        clear();
        this.#fail(new Error(`ASR socket failed: ${error.message}`));
      });
      socket.on("open", () => {
        socket.send(
          clientFrame(
            MSG_FULL_CLIENT,
            0x00,
            Buffer.from(
              JSON.stringify({
                user: { uid: "tilde-desktop-pet" },
                request: {
                  model_name: "bigmodel",
                },
                audio: {
                  bits: 16,
                  channel: 1,
                  format: "pcm",
                  rate: 16_000,
                },
              })
            )
          )
        );
      });
      socket.on("message", (data: Buffer, isBinary: boolean) => {
        if (!isBinary) return;
        const outcome = parseAsrFrame(Buffer.from(data));
        if (!this.#settled) {
          if (outcome.kind === "error") {
            clear();
            this.#fail(new Error(outcome.message));
            socket.close();
            return;
          }
          this.#settled = true;
          clear();
          this.#resolveOpen?.();
          return;
        }
        if (outcome.kind === "partial" || outcome.kind === "final")
          this.onEvent(outcome);
        else if (outcome.kind === "error") {
          this.onEvent({ kind: "error", message: outcome.message });
        }
      });
      socket.on("close", () => {
        clear();
        if (!this.#settled) {
          this.#fail(new Error("The ASR socket closed before its handshake."));
          return;
        }
        // A socket closed after finish() delivered the last result: that is
        // the turn ending, not a failure. One dropped while listening is.
        if (!this.#finishing && !this.#closed) {
          this.#closed = true;
          this.onEvent({ kind: "error", message: "The ASR socket closed." });
        }
      });
    });
  }

  send(pcm: Uint8Array): void {
    if (this.#closed || this.#finishing) return;
    if (this.#socket?.readyState !== WebSocket.OPEN) return;
    this.#socket.send(clientFrame(MSG_AUDIO_CLIENT, 0x00, Buffer.from(pcm)));
  }

  finish(): void {
    if (this.#finishing || this.#closed) return;
    this.#finishing = true;
    if (this.#socket?.readyState === WebSocket.OPEN)
      this.#socket.send(clientFrame(MSG_AUDIO_CLIENT, 0x02, Buffer.alloc(0)));
  }

  close(): void {
    this.#closed = true;
    try {
      this.#socket?.close();
    } catch {
      // Already closed.
    }
  }

  #fail(error: Error): void {
    if (this.#settled) {
      this.onEvent({ kind: "error", message: error.message.slice(0, 300) });
      return;
    }
    this.#settled = true;
    this.#rejectOpen?.(error);
  }
}

interface TtsBlock {
  code?: number;
  message?: string;
  data?: string | null;
  header?: { code?: number; message?: string };
}

/** One reply segment as Base64 MP3. A failed request is a thrown error. */
export async function synthesizeVolcengine(
  config: VolcengineSpeechConfig,
  text: string,
  signal: AbortSignal
): Promise<string> {
  const dictionarySupported = ["seed-tts-2.0", "seed-icl-2.0"].includes(
    config.ttsResourceId
  );
  const tone = dictionarySupported
    ? petPronunciations
        .filter(({ word }) => text.includes(word))
        .map(({ word, pinyin }) => `${word}/(${pinyin.join(")(")})`)
    : [];
  const response = await fetch(TTS_ENDPOINT, {
    method: "POST",
    headers: {
      "X-Api-Key": config.apiKey,
      "X-Api-Resource-Id": config.ttsResourceId,
      "X-Api-Request-Id": randomUUID(),
      "content-type": "application/json",
    },
    body: JSON.stringify({
      user: { uid: "tilde-desktop-pet" },
      req_params: {
        text: dictionarySupported ? text : petSpeechHomophones(text),
        ...(tone.length
          ? { additions: JSON.stringify({ pronunciation_dict: { tone } }) }
          : {}),
        speaker: config.voice,
        ...(config.ttsResourceId === "seed-icl-2.0"
          ? { model: "seed-tts-2.0-standard" }
          : {}),
        audio_params: { format: "mp3", sample_rate: 24_000, speech_rate: 0 },
      },
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(TTS_TIMEOUT_MS)]),
  });
  if (!response.ok) {
    const body = (await response.text().catch(() => "")).slice(0, 200);
    throw new Error(
      `The speech service refused TTS (HTTP ${response.status}): ${body}`
    );
  }
  const parts: Buffer[] = [];
  for (const line of (await response.text()).split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    let block: TtsBlock;
    try {
      block = JSON.parse(trimmed) as TtsBlock;
    } catch {
      throw new Error("The speech service sent a malformed TTS block.");
    }
    // The service skips fragments it cannot pronounce, for example emoji-only tails.
    if (block.code === 45002001 || block.header?.code === 45002001)
      return Buffer.concat(parts).toString("base64");
    if (block.header !== undefined)
      throw new Error(
        `The speech service refused TTS: ${block.header.message ?? String(block.header.code ?? "")}`.slice(
          0,
          300
        )
      );
    if (block.code === 0) {
      if (typeof block.data === "string" && block.data !== "")
        parts.push(Buffer.from(block.data, "base64"));
      continue;
    }
    if (block.code === TTS_COMPLETE_CODE) break;
    throw new Error(
      `The speech service refused TTS: ${String(block.code ?? "")} ${block.message ?? ""}`.slice(
        0,
        300
      )
    );
  }
  if (parts.length === 0) throw new Error("The speech service returned no audio.");
  return Buffer.concat(parts).toString("base64");
}
