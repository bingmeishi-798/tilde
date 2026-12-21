import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { safeStorage } from "electron";
import { z } from "zod";
import type { PetVoiceConfig, PetVoiceProviderId, PetVoiceStore } from "./provider";
import { defaultPetVoiceProvider, petVoiceProviderIds } from "./provider";

const volcengineSchema = z
  .object({
    apiKey: z.string().min(8).max(512),
    asrResourceId: z.string().min(1).max(128),
    provider: z.literal("volcengine"),
    ttsResourceId: z.string().min(1).max(128),
    voice: z.string().min(1).max(128),
  })
  .strict();

const xfyunSchema = z
  .object({
    apiKey: z.string().min(8).max(512),
    apiSecret: z.string().min(8).max(512),
    appId: z.string().min(1).max(128),
    provider: z.literal("xfyun"),
    voice: z.string().min(1).max(128),
  })
  .strict();

const aliyunSchema = z
  .object({
    apiKey: z.string().min(8).max(512),
    provider: z.literal("aliyun"),
    voice: z.string().min(1).max(128),
  })
  .strict();

const configSchema = z.discriminatedUnion("provider", [
  volcengineSchema,
  xfyunSchema,
  aliyunSchema,
]);

const storeSchema = z
  .object({
    providers: z.partialRecord(z.enum(["volcengine", "xfyun", "aliyun"]), configSchema),
    selected: z.enum(["volcengine", "xfyun", "aliyun"]),
  })
  .strict();

const legacySchema = volcengineSchema.omit({ provider: true }).extend({
  apiKey: z.string().min(8).max(512),
});

/** The saved store, including the single-provider file earlier builds wrote. */
export function parsePetVoiceStore(value: unknown): PetVoiceStore {
  const parsed = storeSchema.safeParse(value);
  if (parsed.success)
    return {
      providers: parsed.data.providers,
      selected: parsed.data.selected,
    };
  const legacy = legacySchema.safeParse(value);
  if (legacy.success)
    return {
      providers: {
        volcengine: { ...legacy.data, provider: "volcengine" },
      },
      selected: "volcengine",
    };
  return { providers: {}, selected: defaultPetVoiceProvider };
}

/** Whether the store has a usable configuration for this provider. */
export function configuredProviderIds(store: PetVoiceStore): PetVoiceProviderId[] {
  return petVoiceProviderIds.filter((provider) => store.providers[provider]);
}

/**
 * The reader's speech provider credentials, encrypted with the operating
 * system's own store (DPAPI on Windows, the Keychain on macOS). Every provider
 * keeps its own key, so switching does not erase another provider's entry.
 * Main alone decrypts them; no renderer reads a key back.
 */
export class PetVoiceCredentials {
  constructor(private readonly filePath: string) {}

  async load(): Promise<PetVoiceStore> {
    let encrypted: Buffer;
    try {
      encrypted = await readFile(this.filePath);
    } catch {
      return { providers: {}, selected: defaultPetVoiceProvider };
    }
    if (!safeStorage.isEncryptionAvailable())
      return { providers: {}, selected: defaultPetVoiceProvider };
    try {
      return parsePetVoiceStore(
        JSON.parse(safeStorage.decryptString(encrypted)) as unknown
      );
    } catch {
      return { providers: {}, selected: defaultPetVoiceProvider };
    }
  }

  async save(config: PetVoiceConfig): Promise<PetVoiceStore> {
    const store = await this.load();
    return this.#write({
      providers: { ...store.providers, [config.provider]: config },
      selected: config.provider,
    });
  }

  async select(provider: PetVoiceProviderId): Promise<PetVoiceStore> {
    const store = await this.load();
    return this.#write({
      providers: store.providers,
      selected: provider,
    });
  }

  async clear(provider: PetVoiceProviderId): Promise<PetVoiceStore> {
    const store = await this.load();
    const providers = { ...store.providers };
    delete providers[provider];
    return this.#write({ providers, selected: store.selected });
  }

  async #write(store: PetVoiceStore): Promise<PetVoiceStore> {
    if (!safeStorage.isEncryptionAvailable())
      throw new Error("Encrypted storage is unavailable on this computer.");
    const validated = storeSchema.parse(store);
    const encrypted = safeStorage.encryptString(JSON.stringify(validated));
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.tmp`;
    await writeFile(temporary, encrypted, { mode: 0o600 });
    await rename(temporary, this.filePath);
    return { providers: validated.providers, selected: validated.selected };
  }
}

export { configSchema as petVoiceConfigSchema };
