import type { PetVoiceProviderId, PetVoiceStatus } from "@tilde/native-bridge";
import { getNativeBridge } from "@tilde/native-bridge";
import { useTildeMessages } from "@tilde/i18n/react";
import { Button } from "@tilde/ui/components/Button";
import { InputField } from "@tilde/ui/components/input";
import type { SettingsCategoryDefinition } from "@tilde/ui/components/settings";
import type { SettingsPanelItem } from "@tilde/ui/components/settings-panel";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  useTildeClientSettings,
  useTildeClientSettingsPending,
} from "../tildeClientSettings";
import { playBase64Audio, recordPcm16 } from "./testAudio";

const bridge = () => getNativeBridge();

type VoiceInfo = Pick<
  PetVoiceStatus,
  "configured" | "configuredProviders" | "error" | "phase" | "provider" | "wakeWord"
>;

type VoiceFields = {
  aliyun: { apiKey: string; voice: string };
  volcengine: { apiKey: string; ttsResourceId: string; voice: string };
  xfyun: { apiKey: string; apiSecret: string; appId: string; voice: string };
};

const initialFields: VoiceFields = {
  aliyun: { apiKey: "", voice: "longxiaochun_v2" },
  volcengine: {
    apiKey: "",
    ttsResourceId: "seed-tts-2.0",
    voice: "zh_female_vv_uranus_bigtts",
  },
  xfyun: { apiKey: "", apiSecret: "", appId: "", voice: "xiaoyan" },
};

function errorText(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  return message.slice(0, 200);
}

function providerLabel(
  provider: PetVoiceProviderId,
  m: ReturnType<typeof useTildeMessages>
): string {
  switch (provider) {
    case "volcengine":
      return m.settings_desktop_pet_provider_volcengine();
    case "xfyun":
      return m.settings_desktop_pet_provider_xfyun();
    case "aliyun":
      return m.settings_desktop_pet_provider_aliyun();
  }
}

/**
 * Settings › Desktop pet: whether the pet runs, whether its wake word listens,
 * its name, size and picture, and the keys of each speech provider. Every
 * provider keeps its own encrypted key; switching only changes which one Main
 * uses for the next turn.
 */
export function useDesktopPetSettingsCategory(
  active: boolean
): SettingsCategoryDefinition {
  const m = useTildeMessages();
  const clientSettings = useTildeClientSettings();
  const clientSettingsPending = useTildeClientSettingsPending();
  const settings = clientSettings.settings;
  const [voice, setVoice] = useState<VoiceInfo>({
    configured: false,
    configuredProviders: [],
    error: null,
    phase: "off",
    provider: "volcengine",
    wakeWord: "小猪小猪",
  });
  const [provider, setProvider] = useState<PetVoiceProviderId>("volcengine");
  const [fields, setFields] = useState<VoiceFields>(initialFields);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [name, setName] = useState(settings.desktopPetName);
  const [wakeWord, setWakeWord] = useState(settings.desktopPetWakeWord);
  const [message, setMessage] = useState("");
  const [testing, setTesting] = useState<"tts" | "asr" | null>(null);
  const [testResult, setTestResult] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const applyStatus = useCallback((status: PetVoiceStatus) => {
    setVoice({
      configured: status.configured,
      configuredProviders: status.configuredProviders,
      error: status.error,
      phase: status.phase,
      provider: status.provider,
      wakeWord: status.wakeWord,
    });
    setProvider(status.provider);
  }, []);

  useEffect(() => {
    setName(settings.desktopPetName);
  }, [settings.desktopPetName]);

  useEffect(() => {
    setWakeWord(settings.desktopPetWakeWord);
  }, [settings.desktopPetWakeWord]);

  const refresh = useCallback(async () => {
    const [image, status] = await Promise.all([
      bridge()
        .desktopPet.image()
        .catch(() => undefined),
      bridge()
        .petVoice.status()
        .catch(() => undefined),
    ]);
    if (image) setImagePreview(image.dataUrl);
    if (status) applyStatus(status);
  }, [applyStatus]);

  useEffect(() => {
    if (active) void refresh();
  }, [active, refresh]);

  const saveName = useCallback(async () => {
    const next = name.trim();
    if (!next) return;
    try {
      await clientSettings.update({ desktopPetName: next });
      await bridge().desktopPet.configure({ name: next });
      setMessage(m.settings_desktop_pet_saved());
    } catch {
      setMessage(m.settings_desktop_pet_save_failed());
    }
  }, [clientSettings, m, name]);

  const saveWakeWord = async () => {
    const word = wakeWord.trim();
    if (!/^\p{Script=Han}{2,12}$/u.test(word)) {
      setMessage(m.settings_desktop_pet_wake_invalid());
      return;
    }
    try {
      applyStatus(await bridge().petVoice.setWakeWord({ word }));
      setMessage(m.settings_desktop_pet_saved());
    } catch {
      setMessage(m.settings_desktop_pet_wake_invalid());
    }
  };

  const choosePicture = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await bridge().desktopPet.setImage({ bytes, fileName: file.name });
        const image = await bridge().desktopPet.image();
        setImagePreview(image.dataUrl);
        setMessage(m.settings_desktop_pet_saved());
      } catch {
        setMessage(m.settings_desktop_pet_save_failed());
      }
    },
    [m]
  );

  const patchFields = <P extends PetVoiceProviderId>(
    id: P,
    patch: Partial<VoiceFields[P]>
  ) => {
    setFields((current) => ({
      ...current,
      [id]: { ...current[id], ...patch },
    }));
  };

  const credentialsInput = () => {
    switch (provider) {
      case "volcengine":
        return {
          apiKey: fields.volcengine.apiKey.trim(),
          asrResourceId: "volc.seedasr.sauc.duration",
          provider: "volcengine" as const,
          ttsResourceId:
            fields.volcengine.ttsResourceId.trim() ||
            initialFields.volcengine.ttsResourceId,
          voice: fields.volcengine.voice.trim() || "zh_female_vv_uranus_bigtts",
        };
      case "xfyun":
        return {
          apiKey: fields.xfyun.apiKey.trim(),
          apiSecret: fields.xfyun.apiSecret.trim(),
          appId: fields.xfyun.appId.trim(),
          provider: "xfyun" as const,
          voice: fields.xfyun.voice.trim() || "xiaoyan",
        };
      case "aliyun":
        return {
          apiKey: fields.aliyun.apiKey.trim(),
          provider: "aliyun" as const,
          voice: fields.aliyun.voice.trim() || "longxiaochun_v2",
        };
    }
  };

  const canSave =
    provider === "volcengine"
      ? fields.volcengine.apiKey.trim().length >= 8
      : provider === "xfyun"
        ? fields.xfyun.appId.trim() !== "" &&
          fields.xfyun.apiKey.trim().length >= 8 &&
          fields.xfyun.apiSecret.trim().length >= 8
        : fields.aliyun.apiKey.trim().length >= 8;

  const saveCredentials = () => {
    const input = credentialsInput();
    if (!input.apiKey) return;
    void bridge()
      .petVoice.setCredentials(input)
      .then((status) => {
        applyStatus(status);
        setFields((current) => {
          const next = {
            ...current,
            [provider]: { ...current[provider], apiKey: "" },
          };
          return provider === "xfyun"
            ? { ...next, xfyun: { ...current.xfyun, apiKey: "", apiSecret: "" } }
            : next;
        });
        setMessage(m.settings_desktop_pet_saved());
      })
      .catch(() => setMessage(m.settings_desktop_pet_save_failed()));
  };

  const testSynthesis = () => {
    if (testing) return;
    setTesting("tts");
    setTestResult(m.settings_desktop_pet_voice_testing());
    void bridge()
      .petVoice.testSynthesis({ text: m.settings_desktop_pet_voice_test_text() })
      .then(({ audio, error }) => {
        if (error) throw new Error(error);
        return playBase64Audio(audio);
      })
      .then(() => setTestResult(m.settings_desktop_pet_voice_test_ok()))
      .catch((cause: unknown) =>
        setTestResult(
          m.settings_desktop_pet_voice_test_failed({
            message: errorText(cause),
          })
        )
      )
      .finally(() => setTesting(null));
  };

  const testRecognition = () => {
    if (testing) return;
    setTesting("asr");
    setTestResult(m.settings_desktop_pet_voice_recording());
    void recordPcm16(3_000)
      .then((pcm) => bridge().petVoice.testRecognition({ pcm }))
      .then(({ error, text }) => {
        if (error) throw new Error(error);
        setTestResult(
          text.trim() === ""
            ? m.settings_desktop_pet_voice_test_empty()
            : m.settings_desktop_pet_voice_test_recognized({ text: text.trim() })
        );
      })
      .catch((cause: unknown) =>
        setTestResult(
          m.settings_desktop_pet_voice_test_failed({
            message: errorText(cause),
          })
        )
      )
      .finally(() => setTesting(null));
  };

  const rows: SettingsPanelItem[] = [
    {
      control: {
        checked: settings.desktopPetEnabled,
        disabled: clientSettingsPending,
        onChange: (event) => {
          const enabled = event.target.checked;
          void clientSettings
            .update({
              desktopPetEnabled: enabled,
              ...(enabled ? {} : { desktopPetWakeEnabled: false }),
            })
            .then(() =>
              Promise.all([
                bridge().desktopPet.setEnabled({ enabled }),
                enabled
                  ? Promise.resolve(undefined)
                  : bridge().petVoice.setWakeEnabled({ enabled: false }),
              ])
            )
            .catch(() => setMessage(m.settings_desktop_pet_save_failed()));
        },
        type: "toggle",
      },
      description: `${m.settings_desktop_pet_enabled_description()} ${
        bridge().os === "windows"
          ? m.settings_desktop_pet_shortcut_hint()
          : m.settings_desktop_pet_chord_shortcut_hint()
      }`,
      id: "desktop-pet.enabled",
      title: m.settings_desktop_pet_enabled_title(),
    },
    {
      control: {
        checked: settings.desktopPetWakeEnabled && settings.desktopPetEnabled,
        disabled: clientSettingsPending || !settings.desktopPetEnabled,
        onChange: (event) => {
          const enabled = event.target.checked;
          void clientSettings
            .update({ desktopPetWakeEnabled: enabled })
            .then(() => bridge().petVoice.setWakeEnabled({ enabled }))
            .catch(() => setMessage(m.settings_desktop_pet_save_failed()));
        },
        type: "toggle",
      },
      description: m.settings_desktop_pet_wake_description({
        word: settings.desktopPetWakeWord,
      }),
      id: "desktop-pet.wake",
      title: m.settings_desktop_pet_wake_title(),
    },
    {
      content: (
        <div className="flex items-end gap-2 py-1">
          <InputField
            aria-label={m.settings_desktop_pet_wake_word_title()}
            onChange={(event) => setWakeWord(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing)
                void saveWakeWord();
            }}
            value={wakeWord}
          />
          <Button hierarchy="secondary-gray" onPress={() => void saveWakeWord()}>
            {m.settings_desktop_pet_voice_save()}
          </Button>
        </div>
      ),
      description: m.settings_desktop_pet_wake_word_description(),
      id: "desktop-pet.wake-word",
      layout: "field",
      title: m.settings_desktop_pet_wake_word_title(),
    },
    {
      content: (
        <div className="py-1">
          <div className="flex items-end gap-2">
            <InputField
              aria-label={m.settings_desktop_pet_name_title()}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing)
                  void saveName();
              }}
              value={name}
            />
            <Button hierarchy="secondary-gray" onPress={() => void saveName()}>
              {m.settings_desktop_pet_voice_save()}
            </Button>
          </div>
        </div>
      ),
      description: m.settings_desktop_pet_name_description(),
      id: "desktop-pet.name",
      layout: "field",
      title: m.settings_desktop_pet_name_title(),
    },
    {
      control: {
        items: [
          { id: "160", label: "160" },
          { id: "220", label: "220" },
          { id: "300", label: "300" },
        ],
        onChange: (id) => {
          const size = Number(id);
          void clientSettings
            .update({ desktopPetSize: size })
            .then(() => bridge().desktopPet.configure({ size }))
            .catch(() => setMessage(m.settings_desktop_pet_save_failed()));
        },
        type: "segmented",
        value: String(
          [160, 220, 300].reduce((nearest, size) =>
            Math.abs(size - settings.desktopPetSize) <
            Math.abs(nearest - settings.desktopPetSize)
              ? size
              : nearest
          )
        ),
      },
      description: m.settings_desktop_pet_size_description(),
      id: "desktop-pet.size",
      title: m.settings_desktop_pet_size_title(),
    },
    {
      content: (
        <div className="py-1">
          <div className="flex items-center gap-3">
            {imagePreview ? (
              <img
                alt=""
                className="size-16 rounded-lg object-contain"
                src={imagePreview}
              />
            ) : (
              <span className="text-sm text-tertiary">
                {m.settings_desktop_pet_picture_none()}
              </span>
            )}
            <input
              accept="image/png,image/jpeg"
              className="hidden"
              onChange={(event) => {
                void choosePicture(event.target.files?.[0]);
                event.target.value = "";
              }}
              ref={fileInput}
              type="file"
            />
            <Button
              hierarchy="secondary-gray"
              onPress={() => fileInput.current?.click()}
            >
              {m.settings_desktop_pet_picture_choose()}
            </Button>
          </div>
        </div>
      ),
      description: m.settings_desktop_pet_picture_description(),
      id: "desktop-pet.picture",
      layout: "field",
      title: m.settings_desktop_pet_picture_title(),
    },
    {
      control: {
        items: [
          {
            id: "volcengine",
            label: m.settings_desktop_pet_provider_volcengine(),
          },
          { id: "xfyun", label: m.settings_desktop_pet_provider_xfyun() },
          { id: "aliyun", label: m.settings_desktop_pet_provider_aliyun() },
        ],
        onChange: (id) => {
          const next = id as PetVoiceProviderId;
          setProvider(next);
          void bridge()
            .petVoice.setProvider({ provider: next })
            .then(applyStatus)
            .catch(() => setMessage(m.settings_desktop_pet_save_failed()));
        },
        type: "segmented",
        value: provider,
      },
      description: m.settings_desktop_pet_provider_description(),
      id: "desktop-pet.provider",
      title: m.settings_desktop_pet_provider_title(),
    },
    ...(message
      ? [
          {
            id: "desktop-pet.message",
            title: message,
          } satisfies SettingsPanelItem,
        ]
      : []),
    {
      content: (
        <div className="flex flex-col gap-2 py-2">
          {provider === "xfyun" ? (
            <InputField
              aria-label={m.settings_desktop_pet_voice_appid_label()}
              autoComplete="off"
              onChange={(event) => patchFields("xfyun", { appId: event.target.value })}
              placeholder={m.settings_desktop_pet_voice_appid_label()}
              value={fields.xfyun.appId}
            />
          ) : null}
          <InputField
            aria-label={
              provider === "aliyun"
                ? m.settings_desktop_pet_voice_aliyun_key_label()
                : m.settings_desktop_pet_voice_key_label()
            }
            autoComplete="off"
            onChange={(event) => patchFields(provider, { apiKey: event.target.value })}
            placeholder={
              provider === "aliyun"
                ? m.settings_desktop_pet_voice_aliyun_key_label()
                : m.settings_desktop_pet_voice_key_placeholder()
            }
            type="password"
            value={fields[provider].apiKey}
          />
          {provider === "xfyun" ? (
            <InputField
              aria-label={m.settings_desktop_pet_voice_secret_label()}
              autoComplete="off"
              onChange={(event) =>
                patchFields("xfyun", { apiSecret: event.target.value })
              }
              placeholder={m.settings_desktop_pet_voice_secret_label()}
              type="password"
              value={fields.xfyun.apiSecret}
            />
          ) : null}
          <InputField
            label={m.settings_desktop_pet_voice_voice_label()}
            onChange={(event) => patchFields(provider, { voice: event.target.value })}
            value={fields[provider].voice}
          />
          {provider === "volcengine" ? (
            <InputField
              hint={m.settings_desktop_pet_voice_tts_resource_hint()}
              label={m.settings_desktop_pet_voice_tts_resource_label()}
              maxLength={128}
              onChange={(event) =>
                patchFields("volcengine", { ttsResourceId: event.target.value })
              }
              value={fields.volcengine.ttsResourceId}
            />
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button hierarchy="primary" isDisabled={!canSave} onPress={saveCredentials}>
              {m.settings_desktop_pet_voice_save()}
            </Button>
            {voice.configured ? (
              <>
                <Button
                  hierarchy="secondary-gray"
                  isDisabled={testing !== null}
                  onPress={testSynthesis}
                >
                  {m.settings_desktop_pet_voice_test_synthesis()}
                </Button>
                <Button
                  hierarchy="secondary-gray"
                  isDisabled={testing !== null || !settings.desktopPetEnabled}
                  onPress={testRecognition}
                >
                  {m.settings_desktop_pet_voice_test_recognition()}
                </Button>
                <Button
                  hierarchy="secondary-gray"
                  onPress={() => {
                    void bridge()
                      .petVoice.clearCredentials()
                      .then((status) => {
                        applyStatus(status);
                        setMessage(m.settings_desktop_pet_saved());
                      })
                      .catch(() => setMessage(m.settings_desktop_pet_save_failed()));
                  }}
                >
                  {m.settings_desktop_pet_voice_clear()}
                </Button>
              </>
            ) : null}
            <span className="text-sm text-secondary">
              {voice.configured
                ? m.settings_desktop_pet_voice_configured()
                : m.settings_desktop_pet_voice_not_configured()}
            </span>
            <span className="text-sm text-tertiary">
              {voice.configuredProviders.length === 0
                ? m.settings_desktop_pet_voice_none_configured()
                : m.settings_desktop_pet_voice_configured_providers({
                    providers: voice.configuredProviders
                      .map((id) => providerLabel(id, m))
                      .join("、"),
                  })}
            </span>
          </div>
          {testResult ? (
            <span className="text-sm text-secondary">{testResult}</span>
          ) : null}
          {voice.error ? (
            <span className="text-sm text-error-primary">{voice.error}</span>
          ) : null}
        </div>
      ),
      description: m.settings_desktop_pet_voice_description(),
      id: "desktop-pet.voice",
      layout: "field",
      title: m.settings_desktop_pet_voice_title(),
    },
  ];

  return {
    icon: "desktop-pet",
    id: "desktop-pet",
    label: m.settings_desktop_pet(),
    sections: [
      {
        description: m.settings_desktop_pet_note(),
        id: "desktop-pet.main",
        items: rows,
        title: m.settings_desktop_pet_section(),
      },
    ],
  };
}
