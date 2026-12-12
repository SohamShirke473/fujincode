import { z } from "zod";

export const BUILTIN_PROVIDER_IDS = ["openai", "anthropic", "google"] as const;
export const BuiltInProviderIdSchema = z.enum(BUILTIN_PROVIDER_IDS);
export type BuiltInProviderId = z.infer<typeof BuiltInProviderIdSchema>;

export const PRESET_COMPATIBLE_PROVIDER_IDS = ["openrouter"] as const;
export const PresetCompatibleProviderIdSchema = z.enum(
  PRESET_COMPATIBLE_PROVIDER_IDS,
);
export type PresetCompatibleProviderId = z.infer<
  typeof PresetCompatibleProviderIdSchema
>;

export const PROVIDER_IDS = [
  ...BUILTIN_PROVIDER_IDS,
  ...PRESET_COMPATIBLE_PROVIDER_IDS,
] as const;
export const KnownProviderIdSchema = z.enum(PROVIDER_IDS);
export type KnownProviderId = z.infer<typeof KnownProviderIdSchema>;

export const CustomProviderIdSchema = z
  .string()
  .min(1)
  .regex(
    /^[a-z0-9][a-z0-9-_]*$/,
    "Provider ID must be lowercase alphanumeric and may contain '-' or '_'",
  );

export const ProviderIdSchema = z.string().min(1);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const ProviderKindSchema = z.enum([
  "openai",
  "anthropic",
  "google",
  "openai-compatible",
]);
export type ProviderKind = z.infer<typeof ProviderKindSchema>;

const HttpUrlSchema = z.url().refine(
  (value) => {
    try {
      const protocol = new URL(value).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  },
  { message: "Base URL must use http:// or https://" },
);

export const BuiltInProviderConfigSchema = z.object({
  apiKey: z.string().trim().min(1).optional(),
  baseURL: HttpUrlSchema.optional(),
  headers: z.record(z.string(), z.string()).optional(),
  defaultModel: z.string().min(1).optional(),
});
export type BuiltInProviderConfig = z.infer<typeof BuiltInProviderConfigSchema>;

export const OpenAICompatibleProviderConfigSchema = z.object({
  id: CustomProviderIdSchema,
  type: z.literal("openai-compatible").default("openai-compatible"),
  name: z.string().min(1),
  baseURL: HttpUrlSchema,
  apiKey: z.string().trim().min(1).optional(),
  apiKeyEnvVar: z.string().min(1).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  defaultModel: z.string().min(1).optional(),
  models: z.array(z.string().min(1)).optional(),
});
export type OpenAICompatibleProviderConfig = z.infer<
  typeof OpenAICompatibleProviderConfigSchema
>;

export const ModelSelectionSchema = z.object({
  providerId: ProviderIdSchema,
  modelId: z.string().min(1),
});
export type ModelSelection = z.infer<typeof ModelSelectionSchema>;

export const ProvidersConfigSchema = z.object({
  version: z.literal(1).default(1),
  defaultProvider: ProviderIdSchema.optional(),
  defaultModel: z.string().min(1).optional(),
  providers: z
    .object({
      openai: BuiltInProviderConfigSchema.optional(),
      anthropic: BuiltInProviderConfigSchema.optional(),
      google: BuiltInProviderConfigSchema.optional(),
      openrouter: BuiltInProviderConfigSchema.optional(),
    })
    .default({}),
  customProviders: z
    .record(CustomProviderIdSchema, OpenAICompatibleProviderConfigSchema)
    .default({}),
});
export type ProvidersConfig = z.infer<typeof ProvidersConfigSchema>;
export type ProvidersConfigInput = z.input<typeof ProvidersConfigSchema>;

export const DEFAULT_PROVIDER: KnownProviderId = "anthropic";
export const DEFAULT_MODEL = "claude-sonnet-5-5";
