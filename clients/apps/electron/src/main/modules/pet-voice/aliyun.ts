import { randomUUID } from "node:crypto";
import { petSpeechHomophones } from "@tilde/core/pet-pronunciations";
import { WebSocket, type ClientOptions } from "ws";
import type { AliyunSpeechConfig, AsrEvent, AsrSessionLike } from "./provider";

/**
 * Aliyun Bailian (DashScope): one API key opens both the Paraformer duplex
 * recognition socket and the CosyVoice synthesis endpoint. Recognition sends
 * raw PCM16 frames between `run-task` and `finish-task`; every sentence end is
 * accumulated and the turn's words are reported once the task finishes.
 */

const ENDPOINT = "wss://dashscope.aliyuncs.com/api-ws/v1/inference";
export const aliyunAsrModel = "paraformer-realtime-v2";
export const aliyunTtsModel = "cosyvoice-v2";
export const aliyunDefaultVoice = "longxiaochun_v2";
const TTS_TIMEOUT_MS = 30_000;

interface AliyunEvent {
  header?: {
    event?: string;
    error_code?: string;
    error_message?: string;
  };
  payload?: {
    output?: {
      sentence?: {
        heartbeat?: boolean;
        sentence_end?: boolean;
        text?: string;
      };
    };
  };
}

export class AliyunAsrSession implements AsrSessionLike {
  #socket: WebSocket | undefined;
  #taskId = "";
  #taskStarted = false;
  #finishing = false;
  #closed = false;
  #committed = "";
  #current = "";

  constructor(
    private readonly config: AliyunSpeechConfig,
    private readonly onEvent: (event: AsrEvent) => void
  ) {}

  start(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.#taskId = randomUUID();
      const socket = new WebSocket(ENDPOINT, {
        headers: { authorization: `Bearer ${this.config.apiKey}` },
      });
      this.#socket = socket;
      socket.on("unexpected-response", (_request, response) => {
        this.#closed = true;
        reject(
          new Error(
            `The speech service refused the ASR handshake (HTTP ${response.statusCode}).`
          )
        );
      });
      socket.on("error", (error) => {
        if (!this.#taskStarted) {
          this.#closed = true;
          reject(new Error(`ASR socket failed: ${error.message}`));
        } else if (!this.#closed) {
          this.onEvent({
            kind: "error",
            message: `ASR socket failed: ${error.message}`,
          });
        }
      });
      socket.on("open", () => {
        socket.send(
          JSON.stringify({
            header: {
              action: "run-task",
              streaming: "duplex",
              task_id: this.#taskId,
            },
            payload: {
              function: "recognition",
              input: {},
              model: aliyunAsrModel,
              parameters: {
                format: "pcm",
                heartbeat: true,
                sample_rate: 16_000,
              },
              task: "asr",
              task_group: "audio",
            },
          })
        );
      });
      socket.on("message", (data: Buffer, isBinary: boolean) => {
        if (isBinary) return;
        let event: AliyunEvent;
        try {
          event = JSON.parse(data.toString("utf8")) as AliyunEvent;
        } catch {
          return;
        }
        switch (event.header?.event) {
          case "task-started":
            if (this.#taskStarted) return;
            this.#taskStarted = true;
            resolve();
            return;
          case "result-generated": {
            const sentence = event.payload?.output?.sentence;
            if (!sentence || sentence.heartbeat === true) return;
            const text = (sentence.text ?? "").trim();
            if (text === "") return;
            if (sentence.sentence_end === true) {
              this.#committed = `${this.#committed}${text}`;
              this.#current = "";
            } else {
              this.#current = text;
            }
            const words = this.#committed + this.#current;
            if (words !== "")
              this.onEvent({ kind: "partial", text: words.slice(0, 4_000) });
            return;
          }
          case "task-failed":
            this.#closed = true;
            this.onEvent({
              kind: "error",
              message: `ASR ${event.header.error_code ?? "failed"}: ${(
                event.header.error_message ?? ""
              ).slice(0, 300)}`,
            });
            socket.close();
            return;
          case "task-finished": {
            this.#closed = true;
            this.onEvent({
              kind: "final",
              text: (this.#committed + this.#current).slice(0, 4_000),
            });
            socket.close();
            return;
          }
          default:
            return;
        }
      });
      socket.on("close", () => {
        if (!this.#taskStarted) {
          this.#closed = true;
          reject(new Error("The ASR socket closed before the task started."));
          return;
        }
        if (!this.#closed) {
          this.#closed = true;
          this.onEvent({
            kind: "error",
            message: "The ASR socket closed before the turn ended.",
          });
        }
      });
    });
  }

  send(pcm: Uint8Array): void {
    if (this.#closed || this.#finishing) return;
    if (this.#socket?.readyState !== WebSocket.OPEN) return;
    this.#socket.send(Buffer.from(pcm));
  }

  finish(): void {
    if (this.#finishing || this.#closed) return;
    this.#finishing = true;
    if (this.#socket?.readyState !== WebSocket.OPEN) return;
    this.#socket.send(
      JSON.stringify({
        header: {
          action: "finish-task",
          streaming: "duplex",
          task_id: this.#taskId,
        },
        payload: { input: {} },
      })
    );
  }

  close(): void {
    this.#closed = true;
    try {
      this.#socket?.close();
    } catch {
      // Already closed.
    }
  }
}

export async function synthesizeAliyun(
  config: AliyunSpeechConfig,
  text: string,
  signal: AbortSignal,
  connect = (url: string, options: ClientOptions) => new WebSocket(url, options)
): Promise<string> {
  signal.throwIfAborted();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(TTS_TIMEOUT_MS)]);
  return new Promise<string>((resolve, reject) => {
    const socket = connect(ENDPOINT, {
      headers: { authorization: `Bearer ${config.apiKey}` },
    });
    const taskId = randomUUID();
    const chunks: Buffer[] = [];
    let size = 0;
    let started = false;
    let settled = false;
    const send = (action: string, payload: object) =>
      socket.send(
        JSON.stringify({
          header: { action, streaming: "duplex", task_id: taskId },
          payload,
        })
      );
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      deadline.removeEventListener("abort", abort);
      socket.close();
      if (error) reject(error);
      else if (!size) reject(new Error("The speech service returned no audio."));
      else resolve(Buffer.concat(chunks, size).toString("base64"));
    };
    const abort = () =>
      finish(
        new Error(
          signal.aborted
            ? "TTS was cancelled."
            : "The speech service did not answer TTS in time."
        )
      );
    deadline.addEventListener("abort", abort, { once: true });
    socket.on("error", (error) =>
      finish(new Error(`TTS socket failed: ${error.message}`))
    );
    socket.on("unexpected-response", (_request, response) =>
      finish(new Error(`The speech service refused TTS (HTTP ${response.statusCode}).`))
    );
    socket.on("close", () =>
      finish(new Error("The speech service closed TTS before the task finished."))
    );
    socket.on("open", () =>
      send("run-task", {
        function: "SpeechSynthesizer",
        input: {},
        model: aliyunTtsModel,
        parameters: {
          format: "mp3",
          sample_rate: 22_050,
          text_type: "PlainText",
          voice: config.voice,
        },
        task: "tts",
        task_group: "audio",
      })
    );
    socket.on("message", (data: Buffer, binary: boolean) => {
      if (settled) return;
      if (binary) {
        size += data.byteLength;
        if (size > 6_000_000)
          finish(new Error("The speech service returned too much audio."));
        else chunks.push(data);
        return;
      }
      let event: AliyunEvent;
      try {
        event = JSON.parse(data.toString("utf8")) as AliyunEvent;
      } catch {
        finish(new Error("The speech service sent a malformed TTS event."));
        return;
      }
      switch (event?.header?.event) {
        case "task-started":
          if (started) return;
          started = true;
          send("continue-task", { input: { text: petSpeechHomophones(text) } });
          send("finish-task", { input: {} });
          return;
        case "task-failed":
          finish(
            new Error(
              `TTS ${event.header.error_code ?? "failed"}: ${event.header.error_message ?? ""}`.slice(
                0,
                300
              )
            )
          );
          return;
        case "task-finished":
          finish();
      }
    });
  });
}
