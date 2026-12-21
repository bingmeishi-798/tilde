import { getNativeBridge } from "@tilde/native-bridge";
import { useTildeMessages } from "@tilde/i18n/react";
import { uiClock, type CancelUiTimer } from "@tilde/ui/clock";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PetMood } from "./mood";
import type { PetChat } from "./usePetChat";
import { hasSpokenWords, plainSpeech } from "./plainSpeech";
import { speechSegments } from "./speechSegments";

type VoicePhase =
  | "off"
  | "dormant"
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking";

const sampleRate = 16_000;
/** 100 ms of 16 kHz audio goes to Main in one call. */
const batchSamples = 1_600;
/** The pet ends a conversation after this long without speech. */
const idleEndMs = 20_000;
const replyTimeoutMs = 90_000;
/** Speaking over the pet for this long interrupts its reply. */
const bargeInMs = 280;
const bargeInLevel = 0.045;
const quietBargeInMs = 190;
const quietBargeInLevel = 0.02;

const bridge = () => getNativeBridge();

/**
 * The pet window's microphone and speaker. The microphone stays open for a
 * whole conversation, so the reader can interrupt; the provider socket and the
 * API key stay in Main.
 */
class PetAudioSession {
  #context: AudioContext | undefined;
  #stream: MediaStream | undefined;
  #capture: ScriptProcessorNode | undefined;
  #pending = new Int16Array(batchSamples);
  #pendingLength = 0;
  #sending = false;
  #sources = new Set<AudioBufferSourceNode>();
  #pendingPlays = 0;
  #playbackGeneration = 0;
  #nextPlaybackTime = 0;
  #playbackQueue = Promise.resolve();
  #analyser: AnalyserNode | undefined;
  #levelFrame: CancelUiTimer | undefined;
  #speakingOver = 0;
  #bufferedAudio: Float32Array[] = [];
  #buffering = false;
  #busy = false;

  constructor(
    private readonly callbacks: {
      canInterrupt(): boolean;
      onBargeIn(): void;
      onBusy(busy: boolean): void;
      onLevel(level: number): void;
      onPlaybackError(): void;
    }
  ) {}

  async start(): Promise<void> {
    if (this.#context) return;
    const context = new AudioContext({
      latencyHint: "interactive",
      sampleRate,
    });
    this.#context = context;
    await context.resume().catch(() => undefined);
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        autoGainControl: true,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });
    if (this.#context !== context) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    this.#stream = stream;
    const input = context.createMediaStreamSource(stream);
    const capture = context.createScriptProcessor(1024, 1, 1);
    capture.addEventListener("audioprocess", (event) => this.#captured(event));
    const silent = context.createGain();
    silent.gain.value = 0;
    input.connect(capture);
    capture.connect(silent);
    silent.connect(context.destination);
    this.#capture = capture;
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyser.connect(context.destination);
    this.#analyser = analyser;
  }

  setSending(sending: boolean): void {
    this.#sending = sending;
    this.#pendingLength = 0;
    if (sending) {
      this.#buffering = false;
      for (const samples of this.#bufferedAudio) this.#send(samples);
      this.#bufferedAudio.length = 0;
    }
  }

  bufferWhileConnecting(): void {
    this.#buffering = true;
  }

  play(base64: string): void {
    const context = this.#context;
    if (!context) return;
    const generation = this.#playbackGeneration;
    this.#pendingPlays += 1;
    this.#notifyBusy();
    this.#playbackQueue = this.#playbackQueue
      .then(async () => {
        if (generation !== this.#playbackGeneration) return;
        try {
          const bytes = Uint8Array.from(atob(base64), (character) =>
            character.charCodeAt(0)
          );
          const buffer = await context.decodeAudioData(bytes.buffer as ArrayBuffer);
          if (generation !== this.#playbackGeneration) return;
          const source = context.createBufferSource();
          source.buffer = buffer;
          source.connect(this.#analyser ?? context.destination);
          source.addEventListener("ended", () => {
            if (!this.#sources.delete(source)) return;
            this.#notifyBusy();
            if (this.#sources.size === 0) this.callbacks.onLevel(0);
          });
          const start = Math.max(context.currentTime, this.#nextPlaybackTime);
          source.start(start);
          this.#sources.add(source);
          this.#nextPlaybackTime = start + buffer.duration;
          if (this.#levelFrame === undefined) this.#measure();
        } catch {
          if (generation === this.#playbackGeneration) this.callbacks.onPlaybackError();
        } finally {
          if (generation === this.#playbackGeneration) {
            this.#pendingPlays -= 1;
            this.#notifyBusy();
          }
        }
      })
      .catch(() => undefined);
  }

  stopPlayback(): void {
    this.#playbackGeneration += 1;
    this.#playbackQueue = Promise.resolve();
    this.#nextPlaybackTime = 0;
    for (const source of this.#sources) {
      try {
        source.stop();
      } catch {
        // Already ended.
      }
    }
    this.#sources.clear();
    this.#pendingPlays = 0;
    this.#notifyBusy();
    this.callbacks.onLevel(0);
  }

  stop(): void {
    this.stopPlayback();
    this.#capture?.disconnect();
    this.#capture = undefined;
    for (const track of this.#stream?.getTracks() ?? []) track.stop();
    this.#stream = undefined;
    this.#levelFrame?.();
    this.#levelFrame = undefined;
    void this.#context?.close();
    this.#context = undefined;
  }

  #notifyBusy(): void {
    const busy = this.#sources.size > 0 || this.#pendingPlays > 0;
    if (busy === this.#busy) return;
    this.#busy = busy;
    this.callbacks.onBusy(busy);
  }

  #captured(event: AudioProcessingEvent): void {
    const context = this.#context;
    if (!context) return;
    const samples = event.inputBuffer.getChannelData(0);
    if (this.#buffering) {
      if (this.#bufferedAudio.length * samples.length < 2 * context.sampleRate)
        this.#bufferedAudio.push(samples.slice());
      return;
    }
    if (!this.#sending && this.callbacks.canInterrupt()) {
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      const level = Math.sqrt(sum / samples.length);
      if (level >= (this.#busy ? bargeInLevel : quietBargeInLevel)) {
        this.#speakingOver += 1;
        this.#bufferedAudio.push(samples.slice());
      } else {
        this.#speakingOver = 0;
        this.#bufferedAudio.length = 0;
      }
      const framesNeeded = Math.ceil(
        ((this.#busy ? bargeInMs : quietBargeInMs) / 1_000) *
          (context.sampleRate / samples.length)
      );
      if (this.#speakingOver >= framesNeeded) {
        this.#speakingOver = 0;
        this.#buffering = true;
        this.callbacks.onBargeIn();
      }
      return;
    }
    if (!this.#sending) return;
    this.#send(samples);
  }

  #send(samples: Float32Array): void {
    for (const sample of samples) {
      const clamped = Math.max(-1, Math.min(1, sample));
      this.#pending[this.#pendingLength++] =
        clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      if (this.#pendingLength === batchSamples) {
        const frame = new Uint8Array(batchSamples * 2);
        const view = new DataView(frame.buffer);
        for (let index = 0; index < batchSamples; index++)
          view.setInt16(index * 2, this.#pending[index]!, true);
        this.#pendingLength = 0;
        void bridge()
          .petVoice.audio({ pcm: frame })
          .catch(() => undefined);
      }
    }
  }

  #measure(): void {
    const analyser = this.#analyser;
    if (!analyser) return;
    const data = new Float32Array(analyser.fftSize);
    let last = 0;
    let envelope = 0;
    const tick = (time: number) => {
      if (!this.#analyser || this.#sources.size === 0) {
        this.#levelFrame = undefined;
        return;
      }
      if (time - last >= 33) {
        last = time;
        analyser.getFloatTimeDomainData(data);
        let sum = 0;
        for (const sample of data) sum += sample * sample;
        const target = Math.min(
          1,
          Math.max(0, (Math.sqrt(sum / data.length) - 0.01) * 5)
        );
        envelope += (target - envelope) * (target > envelope ? 0.72 : 0.35);
        this.callbacks.onLevel(envelope);
      }
      this.#levelFrame = uiClock.frame(tick);
    };
    this.#levelFrame = uiClock.frame(tick);
  }
}

export type PetVoiceState = {
  audioLevel: number;
  error: string | null;
  mood: PetMood;
  phase: VoicePhase;
  start(): void;
  stop(): void;
  transcript: string;
};

/**
 * The continuous voice turn: wake, listen, send the committed words to the
 * pet's chat, speak the streaming reply sentence by sentence, then listen
 * again until the reader stops talking. Speaking over the pet cancels its
 * reply; the microphone is open only while the pet is awake.
 */
export function usePetVoice(chat: PetChat): PetVoiceState {
  const m = useTildeMessages();
  const [phase, setPhase] = useState<VoicePhase>("off");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [audioBusy, setAudioBusy] = useState(false);

  const phaseRef = useRef<VoicePhase>("off");
  const activeRef = useRef(false);
  const sessionGeneration = useRef(0);
  const wakeEnabledRef = useRef(false);
  const audioRef = useRef<PetAudioSession | null>(null);
  const chatRef = useRef(chat);
  chatRef.current = chat;
  const requestRef = useRef<string | null>(null);
  const speechBuffer = useRef("");
  const speechCounter = useRef(0);
  const pendingSpeech = useRef(new Set<string>());
  const lastDraft = useRef("");
  const replyDone = useRef(false);
  const lastHeardAt = useRef(uiClock.now());
  const silenceTimer = useRef<CancelUiTimer | undefined>(undefined);
  const audioBusyRef = useRef(false);

  const setPhaseBoth = useCallback((next: VoicePhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const endSession = useCallback(() => {
    activeRef.current = false;
    sessionGeneration.current += 1;
    requestRef.current = null;
    speechBuffer.current = "";
    lastDraft.current = "";
    replyDone.current = false;
    pendingSpeech.current.clear();
    audioRef.current?.setSending(false);
    audioRef.current?.stop();
    audioRef.current = null;
    if (silenceTimer.current) {
      silenceTimer.current();
      silenceTimer.current = undefined;
    }
    void bridge()
      .petVoice.endListening()
      .catch(() => undefined);
    setPhaseBoth(wakeEnabledRef.current ? "dormant" : "off");
    setTranscript("");
    setAudioLevel(0);
    setAudioBusy(false);
  }, [setPhaseBoth]);

  const beginListening = useCallback(() => {
    if (!activeRef.current) return;
    const generation = sessionGeneration.current;
    lastHeardAt.current = uiClock.now();
    setTranscript("");
    setPhaseBoth("connecting");
    audioRef.current?.bufferWhileConnecting();
    void bridge()
      .petVoice.startListening()
      .then((status) => {
        if (generation !== sessionGeneration.current) return;
        if (!status.configured || status.phase !== "listening") {
          setError(
            status.error ||
              (status.configured
                ? m.pet_speech_start_failed()
                : m.pet_speech_key_missing())
          );
          endSession();
          return;
        }
        lastHeardAt.current = uiClock.now();
        setPhaseBoth("listening");
        audioRef.current?.setSending(true);
      })
      .catch(() => {
        if (generation !== sessionGeneration.current) return;
        setError(m.pet_speech_start_failed());
        endSession();
      });
    silenceTimer.current?.();
    silenceTimer.current = uiClock.every(1_000, () => {
      const timeout = phaseRef.current === "listening" ? idleEndMs : replyTimeoutMs;
      if (uiClock.now() - lastHeardAt.current >= timeout) endSession();
    });
  }, [endSession, m, setPhaseBoth]);

  const speakSegments = useCallback(
    (text: string, final: boolean) => {
      const { rest, segments } = speechSegments(text, final);
      for (const segment of segments) {
        const spoken = plainSpeech(segment);
        for (let start = 0; start < spoken.length; ) {
          let end = Math.min(start + 2_000, spoken.length);
          if (end < spoken.length && /[\uD800-\uDBFF]/u.test(spoken[end - 1]!))
            end -= 1;
          const chunk = spoken.slice(start, end);
          start = end;
          if (!hasSpokenWords(chunk)) continue;
          const requestId = `pet-tts-${++speechCounter.current}`;
          pendingSpeech.current.add(requestId);
          void bridge()
            .petVoice.speak({ requestId, text: chunk })
            .catch(() => {
              if (!pendingSpeech.current.has(requestId)) return;
              setError(m.pet_speech_failed());
              endSession();
            });
        }
      }
      speechBuffer.current = rest;
    },
    [endSession, m]
  );

  const finishSpeaking = useCallback(() => {
    if (
      (phaseRef.current !== "thinking" && phaseRef.current !== "speaking") ||
      !replyDone.current ||
      pendingSpeech.current.size > 0 ||
      audioBusyRef.current
    )
      return;
    requestRef.current = null;
    beginListening();
  }, [beginListening]);

  const start = useCallback(() => {
    if (activeRef.current) return;
    activeRef.current = true;
    const generation = ++sessionGeneration.current;
    setPhaseBoth("connecting");
    setError(null);
    void (async () => {
      const status = await bridge()
        .petVoice.status()
        .catch(() => undefined);
      if (generation !== sessionGeneration.current) return;
      wakeEnabledRef.current = status?.wakeEnabled === true;
      if (!status?.configured) {
        setError(m.pet_speech_key_missing());
        endSession();
        return;
      }
      const audio = new PetAudioSession({
        canInterrupt: () =>
          phaseRef.current === "speaking" || phaseRef.current === "thinking",
        onBargeIn: () => {
          void bridge()
            .petVoice.cancelSpeech()
            .catch(() => undefined);
          audio.stopPlayback();
          pendingSpeech.current.clear();
          requestRef.current = null;
          speechBuffer.current = "";
          lastDraft.current = "";
          replyDone.current = false;
          beginListening();
        },
        onBusy: (busy) => {
          audioBusyRef.current = busy;
          setAudioBusy(busy);
        },
        onLevel: (level) => {
          if (level > 0) lastHeardAt.current = uiClock.now();
          setAudioLevel(level);
        },
        onPlaybackError: () => setError(m.pet_speech_failed()),
      });
      audioRef.current = audio;
      beginListening();
      try {
        await audio.start();
      } catch {
        if (generation !== sessionGeneration.current) return;
        setError(m.pet_mic_unavailable());
        endSession();
      }
    })();
  }, [beginListening, endSession, m, setPhaseBoth]);

  // The wake word, the recognizer's words and the synthesized reply segments.
  useEffect(() => {
    const bridgeApi = bridge();
    const offWake = bridgeApi.petVoice.onWake(() => {
      if (!activeRef.current) start();
    });
    const offAsr = bridgeApi.petVoice.onAsr((event) => {
      if (!activeRef.current) return;
      if (event.kind === "partial") {
        lastHeardAt.current = uiClock.now();
        setTranscript(event.text);
        return;
      }
      if (event.kind === "error") {
        setError(event.message || m.pet_asr_failed());
        endSession();
        return;
      }
      lastHeardAt.current = uiClock.now();
      const text = event.text.trim();
      if (!text) {
        endSession();
        return;
      }
      audioRef.current?.setSending(false);
      const id = crypto.randomUUID();
      requestRef.current = id;
      speechBuffer.current = "";
      lastDraft.current = "";
      replyDone.current = false;
      pendingSpeech.current.clear();
      setTranscript("");
      setPhaseBoth("thinking");
      void chatRef.current.send(text, id).catch((cause: unknown) => {
        if (requestRef.current !== id) return;
        setError(cause instanceof Error ? cause.message : m.pet_message_failed());
        endSession();
      });
    });
    const offTts = bridgeApi.petVoice.onTts((event) => {
      if (!pendingSpeech.current.has(event.requestId)) return;
      if (event.kind === "audio") {
        setPhaseBoth("speaking");
        audioRef.current?.play(event.audio);
        return;
      }
      if (event.kind === "error") {
        setError(event.message || m.pet_speech_failed());
      }
      pendingSpeech.current.delete(event.requestId);
      if (event.kind === "done" || event.kind === "error") finishSpeaking();
    });
    return () => {
      offWake();
      offAsr();
      offTts();
    };
  }, [endSession, finishSpeaking, m, setPhaseBoth, start]);

  // The reply streams into the chat: speak each finished sentence as it lands.
  useEffect(() => {
    const request = requestRef.current;
    if (!request || replyDone.current) return;
    const draft = chat.draftFor(request);
    const final = draft === undefined ? chat.replyFor(request) : undefined;
    const text = (final ?? draft)?.trimStart();
    if (!text) return;
    const emitted = lastDraft.current.length - speechBuffer.current.length;
    const prefix = lastDraft.current.slice(0, emitted);
    const isFinal = final !== undefined;
    if (text === lastDraft.current && !isFinal) return;
    lastHeardAt.current = uiClock.now();
    if (text.startsWith(prefix)) {
      speakSegments(text.slice(emitted), isFinal);
      lastDraft.current = text;
    }
    if (!isFinal) return;
    replyDone.current = true;
    finishSpeaking();
  }, [chat, finishSpeaking, speakSegments]);

  useEffect(() => finishSpeaking(), [audioBusy, finishSpeaking]);

  useEffect(() => {
    let mounted = true;
    void bridge()
      .petVoice.status()
      .then((status) => {
        if (!mounted || activeRef.current) return;
        wakeEnabledRef.current = status.wakeEnabled;
        setPhaseBoth(status.wakeEnabled ? "dormant" : "off");
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
      const wasActive = activeRef.current;
      activeRef.current = false;
      sessionGeneration.current += 1;
      audioRef.current?.stop();
      audioRef.current = null;
      silenceTimer.current?.();
      if (wasActive)
        void bridge()
          .petVoice.endListening()
          .catch(() => undefined);
    };
  }, [setPhaseBoth]);

  const mood: PetMood =
    phase === "listening" || phase === "connecting"
      ? "listening"
      : phase === "thinking"
        ? "thinking"
        : phase === "speaking"
          ? "speaking"
          : "idle";

  return {
    audioLevel,
    error,
    mood,
    phase,
    start,
    stop: endSession,
    transcript,
  };
}
