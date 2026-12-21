import { uiClock, type CancelUiTimer } from "@tilde/ui/clock";

const sampleRate = 16_000;

/** Plays one Base64 audio segment (MP3, WAV or whatever the provider returned). */
export async function playBase64Audio(base64: string): Promise<void> {
  const context = new AudioContext({ latencyHint: "interactive" });
  try {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const buffer = await context.decodeAudioData(bytes.buffer as ArrayBuffer);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    await new Promise<void>((resolve, reject) => {
      source.addEventListener("ended", () => resolve(), { once: true });
      try {
        source.start();
      } catch (error) {
        reject(error);
      }
    });
  } finally {
    await context.close().catch(() => undefined);
  }
}

/** Records one short test turn as 16 kHz mono PCM16. */
export async function recordPcm16(durationMs = 3_000): Promise<Uint8Array> {
  const context = new AudioContext({ latencyHint: "interactive", sampleRate });
  let stream: MediaStream | undefined;
  let capture: ScriptProcessorNode | undefined;
  let timer: CancelUiTimer | undefined;
  const chunks: Float32Array[] = [];
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        autoGainControl: true,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });
    await context.resume().catch(() => undefined);
    const input = context.createMediaStreamSource(stream);
    capture = context.createScriptProcessor(2048, 1, 1);
    capture.addEventListener("audioprocess", (event) => {
      chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
    });
    const silent = context.createGain();
    silent.gain.value = 0;
    input.connect(capture);
    capture.connect(silent);
    silent.connect(context.destination);
    await new Promise<void>((resolve) => {
      timer = uiClock.after(durationMs, () => resolve());
    });
  } finally {
    timer?.();
    capture?.disconnect();
    for (const track of stream?.getTracks() ?? []) track.stop();
    await context.close().catch(() => undefined);
  }
  const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const pcm = new Int16Array(length);
  let index = 0;
  for (const chunk of chunks) {
    for (const sample of chunk) {
      const clamped = Math.max(-1, Math.min(1, sample));
      pcm[index++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
  }
  const bytes = new Uint8Array(pcm.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < pcm.length; i++) view.setInt16(i * 2, pcm[i]!, true);
  return bytes;
}
