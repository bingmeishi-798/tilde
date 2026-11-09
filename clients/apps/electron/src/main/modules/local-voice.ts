import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { SessionProductLease } from "@tilde/session-contract";
import { type MainClock, realMainClock } from "../clock";
import type { MicrophoneCapture, MicrophoneSession } from "./audio-capture/microphone";
import type { RecordingEncoder } from "./audio-capture/encoder";
import { frameLevel, WavSink } from "./audio-capture/wav";
import { joinSpoken } from "../../quick-chat-host/spoken";
import { getCurrentNativeSessionAdmission } from "./session/native-session-admission";
import { NativeOperationError } from "./ipc/operation-error";

const sampleRate = 16_000;
const idleMs = 15_000;
const maxTurnMs = 25_000;
/** Live dictation's pause that ends a turn, and its bounds, as Quick Chat's. */
const silenceSamples = sampleRate * 0.8;
const speechLevel = 0.014;
const liveOpenMs = 5_000;
const liveEndMs = 16_000;
const liveBacklogFrames = 64;

function sayWindows(text: string, signal: AbortSignal): Promise<void> {
  const executable = join(
    process.env.SystemRoot ?? "C:/Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe"
  );
  // User text goes through stdin, never into PowerShell source or command arguments.
  const script = [
    "$ErrorActionPreference='Stop'",
    "$text=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))",
    "$voice=New-Object -ComObject SAPI.SpVoice",
    "$language=if($text -match '[\u3400-\u9fff]'){'804'}else{'409'}",
    "$voices=$voice.GetVoices('Language='+$language)",
    "if($voices.Count -gt 0){$voice.Voice=$voices.Items(0)}",
    "$null=$voice.Speak($text,16)",
  ].join("; ");
  return new Promise((resolve, reject) => {
    const child = spawn(
      executable,
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        signal,
        stdio: ["pipe", "ignore", "ignore"],
        windowsHide: true,
      }
    );
    const cancel = realMainClock.setTimer(120_000, () => child.kill());
    child.stdin.on("error", () => undefined);
    child.once("error", (error) => {
      cancel();
      reject(error);
    });
    child.once("close", (code) => {
      cancel();
      if (code === 0) resolve();
      else reject(new Error("Speech playback stopped or failed."));
    });
    child.stdin.end(Buffer.from(text, "utf8").toString("base64"));
  });
}

export class LocalVoiceProvider {
  #active: AbortController | undefined;
  #settled: Promise<void> | undefined;
  constructor(
    private readonly options: {
      microphone?: MicrophoneCapture | undefined;
      encoder: RecordingEncoder;
      directory: string;
      clock: MainClock;
      transcribe: (audio: Uint8Array) => Promise<string>;
      isCurrent: (
        credential: ReturnType<typeof getCurrentNativeSessionAdmission>["credential"]
      ) => boolean;
      /** A ticket for live dictation (`quickChat.dictationTicket`), which the turn streams over. */
      dictationTicket?: (() => Promise<{ url: string; ticket: string }>) | undefined;
      /** The words heard so far in the running turn. */
      onPartial?: ((text: string) => void) | undefined;
    }
  ) {}

  status(_input?: void): { available: boolean } {
    return {
      available:
        process.platform === "win32" && this.options.microphone?.available() === true,
    };
  }

  async stop(_input?: void): Promise<void> {
    this.#active?.abort();
    await this.#settled;
  }

  async listen(_input: { session: SessionProductLease }): Promise<{ text: string }> {
    const microphone = this.options.microphone;
    if (!microphone || !this.status().available)
      throw new NativeOperationError("Microphone unavailable.");
    const { credential } = getCurrentNativeSessionAdmission();
    return this.#run(async (signal) => {
      const live = await this.#live(signal, credential);
      if (live !== undefined) return { text: live };
      return { text: await this.#batch(signal, credential) };
    });
  }

  speak({ text }: { text: string }): Promise<void> {
    if (!this.status().available)
      return Promise.reject(new NativeOperationError("Speech unavailable."));
    return this.#run((signal) => sayWindows(text, signal));
  }

  /**
   * The turn over the server's live dictation socket: words come back as they are said, and the pause ends the turn.
   * Undefined when the ticket or the socket is unavailable, so the caller records and transcribes the turn instead.
   */
  async #live(
    signal: AbortSignal,
    credential: ReturnType<typeof getCurrentNativeSessionAdmission>["credential"]
  ): Promise<string | undefined> {
    const { clock, dictationTicket, isCurrent, microphone, onPartial } = this.options;
    if (!microphone || !dictationTicket) return undefined;
    if (signal.aborted || !isCurrent(credential)) return "";

    const ticket = await dictationTicket().catch(() => undefined);
    if (!ticket?.url || !ticket.ticket) return undefined;
    if (signal.aborted || !isCurrent(credential)) return "";

    let socket: WebSocket;
    try {
      socket = new WebSocket(
        `${ticket.url}?ticket=${encodeURIComponent(ticket.ticket)}`
      );
    } catch {
      return undefined;
    }
    socket.binaryType = "arraybuffer";

    const finals = new Map<number, string>();
    let latest = "";
    let words = "";
    let socketOpen = false;
    let ended = false;
    let sending = true;
    let done = false;
    let capture: MicrophoneSession | undefined;
    let openTimer: (() => void) | undefined;
    let endTimer: (() => void) | undefined;
    let settle!: (text: string) => void;
    let fail!: (error: unknown) => void;
    const finished = new Promise<string>((resolve, reject) => {
      settle = resolve;
      fail = reject;
    });
    void finished.catch(() => undefined);
    const backlog: ArrayBuffer[] = [];

    const heardWords = () => {
      if (finals.size === 0) return latest.trim();
      return [...finals.entries()]
        .toSorted(([left], [right]) => left - right)
        .reduce((text, [, segment]) => joinSpoken(text, segment.trim()), "");
    };
    const show = () => {
      words = heardWords();
      onPartial?.(words);
    };
    const clearEndTimer = () => {
      endTimer?.();
      endTimer = undefined;
    };
    const finish = (text: string) => {
      if (done) return;
      done = true;
      clearEndTimer();
      settle(text.trim());
    };
    const stop = (error?: unknown) => {
      if (done) return;
      done = true;
      clearEndTimer();
      if (error === undefined) settle(words);
      else fail(error);
    };
    const end = () => {
      if (ended) return;
      ended = true;
      sending = false;
      void capture?.stop().catch(() => undefined);
      if (socketOpen) socket.send(JSON.stringify({ type: "end" }));
      endTimer = clock.setTimer(liveEndMs, () => finish(heardWords()));
    };

    openTimer = clock.setTimer(liveOpenMs, () =>
      stop(new Error("Live dictation did not open."))
    );

    socket.addEventListener("open", () => {
      if (done) {
        socket.close();
        return;
      }
      socketOpen = true;
      openTimer?.();
      openTimer = undefined;
      for (const frame of backlog.splice(0)) socket.send(frame);
      if (ended) socket.send(JSON.stringify({ type: "end" }));
    });
    socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      let value: { type?: unknown; segment?: unknown; text?: unknown };
      try {
        value = JSON.parse(event.data) as typeof value;
      } catch {
        return;
      }
      if (
        (value.type === "partial" || value.type === "final") &&
        typeof value.text === "string"
      ) {
        const segment =
          typeof value.segment === "number" && Number.isFinite(value.segment)
            ? value.segment
            : 0;
        latest = value.text;
        if (value.type === "final") finals.set(segment, value.text);
        show();
        return;
      }
      if (value.type === "done") {
        finish(heardWords());
        socket.close();
      }
    });
    socket.addEventListener("error", () => stop(new Error("Live dictation failed.")));
    socket.addEventListener("close", () => {
      if (done) return;
      if (ended) finish(heardWords());
      else stop(new Error("Live dictation closed."));
    });

    const abort = () => {
      stop(new DOMException("cancelled", "AbortError"));
      socket.close();
    };
    signal.addEventListener("abort", abort, { once: true });

    let spoke = false;
    let quiet = 0;
    let heard = 0;
    try {
      capture = await microphone.start({
        sampleRate,
        onError: (error) => stop(error),
        onFrames: (frames) => {
          if (!sending || done || signal.aborted) return;
          heard += frames.length;
          if (frameLevel(frames) >= speechLevel) {
            spoke = true;
            quiet = 0;
          } else if (spoke) {
            quiet += frames.length;
          }
          const frame = pcm16(frames).buffer as ArrayBuffer;
          if (socketOpen) socket.send(frame);
          else if (backlog.length < liveBacklogFrames) backlog.push(frame);

          if (spoke && quiet >= silenceSamples) end();
          else if (!spoke && heard >= sampleRate * (idleMs / 1_000)) {
            end();
            finish("");
          } else if (heard >= sampleRate * (maxTurnMs / 1_000)) end();
        },
      });
    } catch (error) {
      stop(error);
    }

    try {
      const text = await finished;
      return signal.aborted || !isCurrent(credential) ? "" : text.slice(0, 8000);
    } catch (error) {
      if (words.trim()) return words.slice(0, 8000);
      if (error instanceof DOMException && error.name === "AbortError") return "";
      return undefined;
    } finally {
      openTimer?.();
      clearEndTimer();
      signal.removeEventListener("abort", abort);
      await capture?.stop().catch(() => undefined);
      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      )
        socket.close();
    }
  }

  /** Records the whole turn and transcribes it once, for a deployment or a moment without live dictation. */
  async #batch(
    signal: AbortSignal,
    credential: ReturnType<typeof getCurrentNativeSessionAdmission>["credential"]
  ): Promise<string> {
    const { directory, clock, encoder, transcribe, isCurrent, microphone } =
      this.options;
    if (!microphone) return "";
    await mkdir(directory, { recursive: true });
    const scratch = await mkdtemp(join(directory, "voice-turn-"));
    try {
      const path = join(scratch, "turn.wav");
      const sink = await WavSink.open({ channels: 1, path, sampleRate });
      let seal!: () => void;
      let fail!: (error: unknown) => void;
      const sealed = new Promise<void>((resolve, reject) => {
        seal = resolve;
        fail = reject;
      });
      void sealed.catch(() => undefined);
      let voiced = 0;
      let written = 0;
      let quiet = 0;
      let writing = true;
      const finish = () => {
        writing = false;
        seal();
      };
      let cancel = clock.setTimer(idleMs, finish);
      const abort = finish;
      signal.addEventListener("abort", abort, { once: true });
      try {
        if (signal.aborted || !isCurrent(credential)) return "";
        const capture = await microphone.start({
          sampleRate,
          onError: (error) => {
            writing = false;
            fail(error);
          },
          onFrames: (frames) => {
            if (!writing || signal.aborted) return;
            if (frameLevel(frames) >= 0.016) {
              if (!voiced) {
                cancel();
                cancel = clock.setTimer(maxTurnMs, finish);
              }
              voiced += frames.length;
              quiet = 0;
            } else if (voiced) {
              quiet += frames.length;
            }
            if (voiced) {
              const chunk = frames.subarray(
                0,
                (sampleRate * maxTurnMs) / 1000 - written
              );
              sink.write(chunk);
              written += chunk.length;
            }
            if (quiet >= sampleRate * 0.8 || written >= (sampleRate * maxTurnMs) / 1000)
              finish();
          },
        });
        try {
          if (!signal.aborted) await sealed;
        } finally {
          writing = false;
          await capture.stop();
        }
      } finally {
        cancel();
        signal.removeEventListener("abort", abort);
        await sink.finalize();
      }
      if (signal.aborted || voiced < sampleRate * 0.18 || !isCurrent(credential))
        return "";
      const encoded = await encoder.encode(path);
      if (signal.aborted || !isCurrent(credential)) return "";
      const text = await transcribe(await readFile(encoded));
      return signal.aborted || !isCurrent(credential) ? "" : text.trim().slice(0, 8000);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  async #run<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.#active)
      throw new NativeOperationError("A voice operation is still running.");
    const active = new AbortController();
    let settle!: () => void;
    this.#active = active;
    this.#settled = new Promise<void>((resolve) => {
      settle = resolve;
    });
    try {
      return await work(active.signal);
    } catch (error) {
      if (error instanceof NativeOperationError) throw error;
      throw new NativeOperationError(
        "The local voice operation failed.",
        "OPERATION_FAILED",
        { cause: error }
      );
    } finally {
      this.#active = undefined;
      this.#settled = undefined;
      settle();
    }
  }
}

/** Float samples as 16 kHz mono s16le. */
function pcm16(frames: Float32Array): Int16Array {
  const pcm = new Int16Array(frames.length);
  for (let index = 0; index < frames.length; index++) {
    const sample = Math.max(-1, Math.min(1, frames[index]!));
    pcm[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return pcm;
}
