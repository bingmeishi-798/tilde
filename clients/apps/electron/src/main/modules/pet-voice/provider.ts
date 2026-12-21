export type PetVoiceProviderId = "volcengine" | "xfyun" | "aliyun";

export type VolcengineSpeechConfig = {
  apiKey: string;
  asrResourceId: string;
  provider: "volcengine";
  ttsResourceId: string;
  voice: string;
};

export type XfyunSpeechConfig = {
  apiKey: string;
  apiSecret: string;
  appId: string;
  provider: "xfyun";
  voice: string;
};

export type AliyunSpeechConfig = {
  apiKey: string;
  provider: "aliyun";
  voice: string;
};

export type PetVoiceConfig =
  | VolcengineSpeechConfig
  | XfyunSpeechConfig
  | AliyunSpeechConfig;

export type PetVoiceStore = {
  providers: Partial<Record<PetVoiceProviderId, PetVoiceConfig>>;
  selected: PetVoiceProviderId;
};

export type AsrEvent =
  | { kind: "partial"; text: string }
  | { kind: "final"; text: string }
  | { kind: "error"; message: string };

export interface AsrSessionLike {
  start(): Promise<void>;
  send(pcm: Uint8Array): void;
  finish(): void;
  close(): void;
}

export interface SpeechProvider {
  createAsr(config: PetVoiceConfig, onEvent: (event: AsrEvent) => void): AsrSessionLike;
  synthesize(
    config: PetVoiceConfig,
    text: string,
    signal: AbortSignal
  ): Promise<string>;
}

export const defaultPetVoiceProvider: PetVoiceProviderId = "volcengine";
export const petVoiceProviderIds: readonly PetVoiceProviderId[] = [
  "volcengine",
  "xfyun",
  "aliyun",
];
