import type { KnownProviderId, ProviderKind } from "@fujincode/shared";

export interface ProviderCatalogEntry {
  readonly id: KnownProviderId;
  readonly kind: ProviderKind;
  readonly name: string;
  readonly envVars: readonly string[];
  readonly defaultModel: string;
  readonly models: readonly string[];
  readonly requiresApiKey: boolean;
  readonly defaultBaseURL?: string;
  readonly defaultHeaders?: Readonly<Record<string, string>>;
}

export const PROVIDER_CATALOG: Record<KnownProviderId, ProviderCatalogEntry> = {
  openai: {
    id: "openai",
    kind: "openai",
    name: "OpenAI",
    envVars: ["OPENAI_API_KEY"],
    defaultModel: "gpt-6.3-astra",
    models: [
      "gpt-6.3-astra",
      "gpt-6.2-sol",
      "gpt-5.4",
      "gpt-5.4-mini",
      "gpt-5.1-codex",
      "gpt-4.1",
    ],
    requiresApiKey: true,
  },
  anthropic: {
    id: "anthropic",
    kind: "anthropic",
    name: "Anthropic",
    envVars: ["ANTHROPIC_API_KEY"],
    defaultModel: "claude-sonnet-5-5",
    models: [
      "claude-sonnet-5-5",
      "claude-opus-5-5",
      "claude-haiku-5-5",
      "claude-sonnet-4-6",
      "claude-opus-4-6",
      "claude-haiku-4-5",
    ],
    requiresApiKey: true,
  },
  google: {
    id: "google",
    kind: "google",
    name: "Google Gemini",
    envVars: ["GOOGLE_GENERATIVE_AI_API_KEY", "GEMINI_API_KEY"],
    defaultModel: "gemini-4-neon",
    models: [
      "gemini-4-neon",
      "gemini-3.8-flash",
      "gemini-3.5-flash",
      "gemini-2.5-pro",
      "gemini-2.5-flash",
    ],
    requiresApiKey: true,
  },
  openrouter: {
    id: "openrouter",
    kind: "openai-compatible",
    name: "OpenRouter",
    envVars: ["OPENROUTER_API_KEY"],
    defaultBaseURL: "https://openrouter.ai/api/v1",
    defaultHeaders: {
      "HTTP-Referer": "https://fujincode.dev",
      "X-Title": "FujinCode",
    },
    defaultModel: "anthropic/claude-sonnet-4.6",
    models: [
      "anthropic/claude-sonnet-4.6",
      "google/gemini-2.5-pro",
      "google/gemini-2.5-flash",
      "openai/gpt-5.4",
    ],
    requiresApiKey: true,
  },
};

export function isKnownProviderId(value: string): value is KnownProviderId {
  return Object.hasOwn(PROVIDER_CATALOG, value);
}

export function getCatalogEntry(
  providerId: string,
): ProviderCatalogEntry | undefined {
  if (!isKnownProviderId(providerId)) {
    return undefined;
  }
  return PROVIDER_CATALOG[providerId];
}
