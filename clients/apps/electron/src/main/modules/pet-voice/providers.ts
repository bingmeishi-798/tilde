import { AliyunAsrSession, synthesizeAliyun } from "./aliyun";
import type { SpeechProvider } from "./provider";
import { synthesizeVolcengine, VolcengineAsrSession } from "./volcengine";
import { synthesizeXfyun, XfyunAsrSession } from "./xfyun";

export const petVoiceProviders: Record<
  "volcengine" | "xfyun" | "aliyun",
  SpeechProvider
> = {
  aliyun: {
    createAsr: (config, onEvent) =>
      new AliyunAsrSession(
        config.provider === "aliyun" ? config : raise("aliyun"),
        onEvent
      ),
    synthesize: (config, text, signal) =>
      synthesizeAliyun(
        config.provider === "aliyun" ? config : raise("aliyun"),
        text,
        signal
      ),
  },
  volcengine: {
    createAsr: (config, onEvent) =>
      new VolcengineAsrSession(
        config.provider === "volcengine" ? config : raise("volcengine"),
        onEvent
      ),
    synthesize: (config, text, signal) =>
      synthesizeVolcengine(
        config.provider === "volcengine" ? config : raise("volcengine"),
        text,
        signal
      ),
  },
  xfyun: {
    createAsr: (config, onEvent) =>
      new XfyunAsrSession(
        config.provider === "xfyun" ? config : raise("xfyun"),
        onEvent
      ),
    synthesize: (config, text, signal) =>
      synthesizeXfyun(
        config.provider === "xfyun" ? config : raise("xfyun"),
        text,
        signal
      ),
  },
};

function raise(provider: string): never {
  throw new Error(`The selected provider is not ${provider}.`);
}
