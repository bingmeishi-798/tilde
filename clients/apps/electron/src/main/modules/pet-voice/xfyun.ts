import { createHmac } from "node:crypto";
import { petPronunciations } from "@tilde/core/pet-pronunciations";
import { WebSocket } from "ws";
import type { AsrEvent, AsrSessionLike, XfyunSpeechConfig } from "./provider";

/**
 * iFlytek's open platform: the WebSocket interfaces sign each connection with
 * an APIKey/APISecret pair (HMAC-SHA256 over host, date and request line) and
 * name the APPID in every request. The IAT socket understands 16 kHz PCM and
 * reports partial words until the client sends its end frame; the TTS socket
 * answers Base64 MP3 chunks for one piece of text.
 */

const IAT_HOST = "iat-api.xfyun.cn";
const IAT_PATH = "/v2/iat";
const TTS_HOST = "tts-api.xfyun.cn";
const TTS_PATH = "/v2/tts";
const TTS_TIMEOUT_MS = 30_000;
const TTS_AUDIO_FORMAT = "audio/L16;rate=24000";

export function xfyunAuthUrl({
  apiKey,
  apiSecret,
  date = new Date(),
  host,
  path,
}: {
  apiKey: string;
  apiSecret: string;
  date?: Date;
  host: string;
  path: string;
}): string {
  const stamp = date.toUTCString();
  const origin = `host: ${host}\ndate: ${stamp}\nGET ${path} HTTP/1.1`;
  const signature = createHmac("sha256", apiSecret).update(origin).digest("base64");
  const authorization = Buffer.from(
    `api_key="${apiKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`
  ).toString("base64");
  return `wss://${host}${path}?authorization=${encodeURIComponent(
    authorization
  )}&date=${encodeURIComponent(stamp)}&host=${host}`;
}

interface IatResponse {
  code?: number;
  data?: {
    result?: {
      ls?: boolean;
      pgs?: string;
      rg?: [number, number];
      sn?: number;
      ws?: { cw?: { w?: string }[] }[];
    };
    status?: number;
  };
  message?: string;
}

/** The words a result adds, and where a correction replaces earlier segments. */
export function iatResultText(
  segments: string[],
  result: NonNullable<IatResponse["data"]>["result"]
): string[] {
  if (!result) return segments;
  const text = (result.ws ?? [])
    .flatMap((word) => word.cw ?? [])
    .map((word) => word.w ?? "")
    .join("");
  const sn = result.sn ?? 0;
  const next = [...segments];
  if (result.pgs === "rpl" && result.rg) {
    next.splice(result.rg[0], result.rg[1] - result.rg[0] + 1);
    next[result.rg[0]] = text;
  } else if (text !== "") {
    next[sn] = text;
  }
  return next;
}

export class XfyunAsrSession implements AsrSessionLike {
  #socket: WebSocket | undefined;
  #opened = false;
  #firstSent = false;
  #finishing = false;
  #closed = false;
  #segments: string[] = [];
  #settled = false;

  constructor(
    private readonly config: XfyunSpeechConfig,
    private readonly onEvent: (event: AsrEvent) => void
  ) {}

  start(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(
        xfyunAuthUrl({
          apiKey: this.config.apiKey,
          apiSecret: this.config.apiSecret,
          host: IAT_HOST,
          path: IAT_PATH,
        })
      );
      this.#socket = socket;
      socket.on("unexpected-response", (_request, response) => {
        this.#settled = true;
        this.#closed = true;
        reject(
          new Error(
            `The speech service refused the ASR handshake (HTTP ${response.statusCode}).`
          )
        );
      });
      socket.on("error", (error) => {
        if (!this.#settled) {
          this.#settled = true;
          reject(new Error(`ASR socket failed: ${error.message}`));
        } else if (!this.#closed) {
          this.onEvent({
            kind: "error",
            message: `ASR socket failed: ${error.message}`,
          });
        }
      });
      socket.on("open", () => {
        this.#opened = true;
        this.#settled = true;
        resolve();
      });
      socket.on("message", (data: Buffer, isBinary: boolean) => {
        if (isBinary) return;
        let value: IatResponse;
        try {
          value = JSON.parse(data.toString("utf8")) as IatResponse;
        } catch {
          return;
        }
        if (value.code !== undefined && value.code !== 0) {
          this.onEvent({
            kind: "error",
            message: `ASR ${value.code}: ${(value.message ?? "").slice(0, 300)}`,
          });
          this.#closed = true;
          socket.close();
          return;
        }
        this.#segments = iatResultText(this.#segments, value.data?.result);
        const text = this.#segments.join("");
        if (value.data?.status === 2) {
          this.onEvent({ kind: "final", text: text.slice(0, 4_000) });
          this.#closed = true;
          socket.close();
          return;
        }
        if (text !== "") this.onEvent({ kind: "partial", text: text.slice(0, 4_000) });
      });
      socket.on("close", () => {
        this.#opened = false;
        if (!this.#settled) {
          this.#closed = true;
          reject(new Error("The ASR socket closed before its handshake."));
        }
      });
    });
  }

  send(pcm: Uint8Array): void {
    if (this.#closed || this.#finishing) return;
    this.#sendFrame(this.#firstSent ? 1 : 0, Buffer.from(pcm).toString("base64"));
  }

  finish(): void {
    if (this.#finishing || this.#closed) return;
    this.#finishing = true;
    if (!this.#firstSent) this.#sendFrame(0, "");
    this.#sendFrame(2, "");
  }

  close(): void {
    this.#closed = true;
    try {
      this.#socket?.close();
    } catch {
      // Already closed.
    }
  }

  #sendFrame(status: number, audio: string): void {
    if (!this.#opened || this.#socket?.readyState !== WebSocket.OPEN) return;
    this.#firstSent = true;
    this.#socket.send(
      JSON.stringify({
        common: { app_id: this.config.appId },
        business: {
          accent: "mandarin",
          domain: "iat",
          dwa: "wpgs",
          language: "zh_cn",
          vad_eos: 10_000,
        },
        data: {
          audio,
          encoding: "raw",
          format: "audio/L16;rate=16000",
          status,
        },
      })
    );
  }
}

interface TtsResponse {
  code?: number;
  data?: { audio?: string; status?: number };
  message?: string;
}

export function synthesizeXfyun(
  config: XfyunSpeechConfig,
  text: string,
  signal: AbortSignal
): Promise<string> {
  const markedText = petPronunciations.reduce(
    (spoken, { word, pinyin, homophones }) =>
      spoken.replaceAll(
        word,
        Array.from(word, (character, i) =>
          character === homophones[i] ? character : `${character}[=${pinyin[i]}]`
        ).join("")
      ),
    text
  );
  return new Promise<string>((resolve, reject) => {
    const socket = new WebSocket(
      xfyunAuthUrl({
        apiKey: config.apiKey,
        apiSecret: config.apiSecret,
        host: TTS_HOST,
        path: TTS_PATH,
      })
    );
    const chunks: Buffer[] = [];
    let settled = false;
    const timer = setTimeout(() => {
      fail(new Error("The speech service did not answer TTS in time."));
    }, TTS_TIMEOUT_MS);
    function fail(error: Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      thisSafeClose(socket);
      reject(error);
    }
    function abort() {
      fail(new Error("TTS was cancelled."));
    }
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      thisSafeClose(socket);
      resolve(Buffer.concat(chunks).toString("base64"));
    };
    if (signal.aborted) {
      fail(new Error("TTS was cancelled."));
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    socket.on("unexpected-response", (_request, response) => {
      fail(new Error(`The speech service refused TTS (HTTP ${response.statusCode}).`));
    });
    socket.on("error", (error) =>
      fail(new Error(`TTS socket failed: ${error.message}`))
    );
    socket.on("open", () => {
      socket.send(
        JSON.stringify({
          common: { app_id: config.appId },
          business: {
            aue: "lame",
            auf: TTS_AUDIO_FORMAT,
            pitch: 50,
            sfl: 1,
            speed: 50,
            tte: "UTF8",
            vcn: config.voice,
            volume: 50,
          },
          data: {
            status: 2,
            text: Buffer.from(markedText, "utf8").toString("base64"),
          },
        })
      );
    });
    socket.on("message", (data: Buffer, isBinary: boolean) => {
      if (isBinary) return;
      let value: TtsResponse;
      try {
        value = JSON.parse(data.toString("utf8")) as TtsResponse;
      } catch {
        fail(new Error("The speech service sent a malformed TTS block."));
        return;
      }
      if (value.code !== undefined && value.code !== 0) {
        fail(
          new Error(
            `The speech service refused TTS: ${value.code} ${(value.message ?? "").slice(0, 300)}`
          )
        );
        return;
      }
      if (value.data?.audio) chunks.push(Buffer.from(value.data.audio, "base64"));
      if (value.data?.status === 2) done();
    });
    socket.on("close", () => {
      if (!settled && chunks.length > 0) done();
      else if (!settled)
        fail(new Error("The speech service closed TTS without audio."));
    });
  });
}

function thisSafeClose(socket: WebSocket) {
  try {
    socket.close();
  } catch {
    // Already closed.
  }
}
