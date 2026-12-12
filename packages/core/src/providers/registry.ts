import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type {
  ModelSelection,
  OpenAICompatibleProviderConfig,
  ProviderKind,
  ProvidersConfig,
} from "@fujincode/shared";
import type { LanguageModel } from "ai";
import {
  getCatalogEntry,
  isKnownProviderId,
  PROVIDER_CATALOG,
} from "./catalog.ts";
import {
  DEFAULT_PROVIDERS_CONFIG,
  getProvidersConfigPath,
  loadProvidersConfig,
} from "./config.ts";
import {
  InvalidProviderConfigError,
  MissingApiKeyError,
  UnknownProviderError,
} from "./errors.ts";
import {
  type ModelsCache,
  resolveProviderBaseURL,
  stripTrailingSlash,
} from "./models.ts";

export type ApiKeySource = "override" | "config" | "env" | "none";

export interface ResolvedApiKey {
  readonly apiKey: string | undefined;
  readonly source: ApiKeySource;
  readonly envVarUsed?: string;
}

export interface ProviderStatus {
  readonly id: string;
  readonly name: string;
  readonly kind: ProviderKind;
  readonly isCustom: boolean;
  readonly configured: boolean;
  readonly requiresApiKey: boolean;
  readonly apiKeySource: ApiKeySource;
  readonly envVars: readonly string[];
  readonly defaultModel?: string;
  readonly models: readonly string[];
  readonly baseURL?: string;
}

export interface ResolveModelOptions {
  readonly providerId: string;
  readonly modelId?: string;
  readonly config?: ProvidersConfig;
  readonly env?: Record<string, string | undefined>;
  readonly apiKey?: string;
  readonly baseURL?: string;
  readonly headers?: Record<string, string>;
  readonly fetch?: typeof globalThis.fetch;
}

export interface ResolvedModel {
  readonly providerId: string;
  readonly providerKind: ProviderKind;
  readonly modelId: string;
  readonly model: LanguageModel;
  readonly apiKeySource: ApiKeySource;
}

function normalizeNonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function mergeHeaders(
  ...sources: Array<Readonly<Record<string, string>> | undefined>
): Record<string, string> | undefined {
  const merged: Record<string, string> = {};
  for (const source of sources) {
    if (!source) continue;
    for (const [key, value] of Object.entries(source)) {
      merged[key] = value;
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function getAvailableProviderIds(config: ProvidersConfig): string[] {
  const ids = new Set<string>(Object.keys(PROVIDER_CATALOG));
  for (const id of Object.keys(config.customProviders)) {
    ids.add(id);
  }
  return [...ids];
}

function resolveKeyFromSources(params: {
  overrideKey?: string;
  configKey?: string;
  envVars: readonly string[];
  env: Record<string, string | undefined>;
}): ResolvedApiKey {
  const override = normalizeNonEmpty(params.overrideKey);
  if (override) {
    return { apiKey: override, source: "override" };
  }

  const fromConfig = normalizeNonEmpty(params.configKey);
  if (fromConfig) {
    return { apiKey: fromConfig, source: "config" };
  }

  for (const envVar of params.envVars) {
    const fromEnv = normalizeNonEmpty(params.env[envVar]);
    if (fromEnv) {
      return { apiKey: fromEnv, source: "env", envVarUsed: envVar };
    }
  }

  return { apiKey: undefined, source: "none" };
}

/**
 * Resolves the API key for a provider using BYOK precedence:
 * explicit override > saved config > environment variables.
 */
export function resolveProviderApiKey(
  providerId: string,
  options: {
    config?: ProvidersConfig;
    env?: Record<string, string | undefined>;
    apiKey?: string;
  } = {},
): ResolvedApiKey {
  const config = options.config ?? DEFAULT_PROVIDERS_CONFIG;
  const env = options.env ?? process.env;

  const custom = config.customProviders[providerId];
  if (custom) {
    const envVars = custom.apiKeyEnvVar ? [custom.apiKeyEnvVar] : [];
    return resolveKeyFromSources({
      overrideKey: options.apiKey,
      configKey: custom.apiKey,
      envVars,
      env,
    });
  }

  const catalogEntry = getCatalogEntry(providerId);
  if (catalogEntry) {
    const providerCfg = config.providers[catalogEntry.id];
    return resolveKeyFromSources({
      overrideKey: options.apiKey,
      configKey: providerCfg?.apiKey,
      envVars: catalogEntry.envVars,
      env,
    });
  }

  throw new UnknownProviderError(providerId, getAvailableProviderIds(config));
}

function buildCustomStatus(
  custom: OpenAICompatibleProviderConfig,
  env: Record<string, string | undefined>,
  cachedModels?: readonly string[],
): ProviderStatus {
  const envVars = custom.apiKeyEnvVar ? [custom.apiKeyEnvVar] : [];
  const keyInfo = resolveKeyFromSources({
    configKey: custom.apiKey,
    envVars,
    env,
  });
  const requiresApiKey = Boolean(custom.apiKeyEnvVar);
  const configured = !requiresApiKey || Boolean(keyInfo.apiKey);

  const models =
    cachedModels && cachedModels.length > 0
      ? cachedModels
      : (custom.models ?? (custom.defaultModel ? [custom.defaultModel] : []));

  return {
    id: custom.id,
    name: custom.name,
    kind: "openai-compatible",
    isCustom: true,
    configured,
    requiresApiKey,
    apiKeySource: keyInfo.source,
    envVars,
    defaultModel: custom.defaultModel ?? models[0],
    models,
    baseURL: custom.baseURL,
  };
}

function getMatchingCachedModels(
  providerId: string,
  config: ProvidersConfig,
  modelsCache?: ModelsCache,
): readonly string[] | undefined {
  const cached = modelsCache?.providers[providerId];
  if (!cached || cached.models.length === 0) {
    return undefined;
  }
  const currentBaseURL = resolveProviderBaseURL(providerId, config);
  if (!currentBaseURL) {
    return undefined;
  }
  return stripTrailingSlash(cached.baseURL) === currentBaseURL
    ? cached.models
    : undefined;
}

/**
 * Lists all known (built-in + preset) and custom OpenAI-compatible providers
 * along with their current BYOK configuration status.
 * When `modelsCache` is provided, live fetched models override static defaults.
 */
export function listProviders(
  config: ProvidersConfig = DEFAULT_PROVIDERS_CONFIG,
  env: Record<string, string | undefined> = process.env,
  modelsCache?: ModelsCache,
): ProviderStatus[] {
  const statuses: ProviderStatus[] = [];
  const handled = new Set<string>();

  for (const entry of Object.values(PROVIDER_CATALOG)) {
    const cachedModels = getMatchingCachedModels(entry.id, config, modelsCache);
    const customOverride = config.customProviders[entry.id];
    if (customOverride) {
      statuses.push(buildCustomStatus(customOverride, env, cachedModels));
      handled.add(entry.id);
      continue;
    }

    const providerCfg = config.providers[entry.id];
    const keyInfo = resolveKeyFromSources({
      configKey: providerCfg?.apiKey,
      envVars: entry.envVars,
      env,
    });

    const hasCached = Boolean(cachedModels && cachedModels.length > 0);
    const models = hasCached
      ? (cachedModels as readonly string[])
      : entry.models;

    let defaultModel = providerCfg?.defaultModel ?? entry.defaultModel;
    if (!providerCfg?.defaultModel && hasCached) {
      const cachedSet = new Set(models);
      if (!cachedSet.has(defaultModel)) {
        defaultModel =
          entry.models.find((m) => cachedSet.has(m)) ??
          models[0] ??
          entry.defaultModel;
      }
    }

    statuses.push({
      id: entry.id,
      name: entry.name,
      kind: entry.kind,
      isCustom: false,
      configured: Boolean(keyInfo.apiKey),
      requiresApiKey: entry.requiresApiKey,
      apiKeySource: keyInfo.source,
      envVars: entry.envVars,
      defaultModel,
      models,
      baseURL: providerCfg?.baseURL ?? entry.defaultBaseURL,
    });
    handled.add(entry.id);
  }

  for (const custom of Object.values(config.customProviders)) {
    if (handled.has(custom.id)) continue;
    const cachedModels = getMatchingCachedModels(
      custom.id,
      config,
      modelsCache,
    );
    statuses.push(buildCustomStatus(custom, env, cachedModels));
  }

  return statuses;
}

/**
 * Resolves the active default `(providerId, modelId)` selection.
 * Uses explicit `config.defaultProvider` / `config.defaultModel` if valid;
 * otherwise picks the first provider with a configured key (or keyless custom provider).
 */
export function resolveDefaultSelection(
  config: ProvidersConfig = DEFAULT_PROVIDERS_CONFIG,
  env: Record<string, string | undefined> = process.env,
  modelsCache?: ModelsCache,
): ModelSelection | null {
  const statuses = listProviders(config, env, modelsCache);

  if (config.defaultProvider) {
    const explicit = statuses.find((s) => s.id === config.defaultProvider);
    const modelId = config.defaultModel ?? explicit?.defaultModel;
    if (explicit?.configured && modelId) {
      return {
        providerId: explicit.id,
        modelId,
      };
    }
  }

  const firstConfigured = statuses.find((s) => s.configured && s.defaultModel);
  if (firstConfigured?.defaultModel) {
    return {
      providerId: firstConfigured.id,
      modelId: firstConfigured.defaultModel,
    };
  }

  return null;
}

/**
 * Resolves a `(providerId, modelId)` pair into a ready-to-use AI SDK `LanguageModel`.
 */
export function resolveModel(options: ResolveModelOptions): ResolvedModel {
  const config = options.config ?? DEFAULT_PROVIDERS_CONFIG;
  const env = options.env ?? process.env;
  const { providerId } = options;

  const custom = config.customProviders[providerId];
  if (custom) {
    const envVars = custom.apiKeyEnvVar ? [custom.apiKeyEnvVar] : [];
    const keyInfo = resolveKeyFromSources({
      overrideKey: options.apiKey,
      configKey: custom.apiKey,
      envVars,
      env,
    });

    if (custom.apiKeyEnvVar && !keyInfo.apiKey) {
      throw new MissingApiKeyError(providerId, envVars);
    }

    const modelId =
      normalizeNonEmpty(options.modelId) ??
      custom.defaultModel ??
      custom.models?.[0];
    if (!modelId) {
      throw new InvalidProviderConfigError(
        `No model ID specified and custom provider "${providerId}" has no defaultModel configured.`,
        providerId,
      );
    }

    const provider = createOpenAICompatible({
      name: custom.id,
      baseURL: options.baseURL ?? custom.baseURL,
      apiKey: keyInfo.apiKey,
      headers: mergeHeaders(custom.headers, options.headers),
      includeUsage: true,
      fetch: options.fetch,
    });

    return {
      providerId,
      providerKind: "openai-compatible",
      modelId,
      model: provider.chatModel(modelId),
      apiKeySource: keyInfo.source,
    };
  }

  if (!isKnownProviderId(providerId)) {
    throw new UnknownProviderError(providerId, getAvailableProviderIds(config));
  }

  const entry = PROVIDER_CATALOG[providerId];
  const providerCfg = config.providers[providerId];
  const keyInfo = resolveKeyFromSources({
    overrideKey: options.apiKey,
    configKey: providerCfg?.apiKey,
    envVars: entry.envVars,
    env,
  });

  if (entry.requiresApiKey && !keyInfo.apiKey) {
    throw new MissingApiKeyError(providerId, entry.envVars);
  }

  const modelId =
    normalizeNonEmpty(options.modelId) ??
    providerCfg?.defaultModel ??
    entry.defaultModel;
  const baseURL =
    options.baseURL ?? providerCfg?.baseURL ?? entry.defaultBaseURL;
  const headers = mergeHeaders(
    entry.defaultHeaders,
    providerCfg?.headers,
    options.headers,
  );

  let model: LanguageModel;

  switch (entry.kind) {
    case "openai": {
      const openai = createOpenAI({
        apiKey: keyInfo.apiKey,
        baseURL,
        headers,
        fetch: options.fetch,
      });
      model = openai(modelId);
      break;
    }
    case "anthropic": {
      const anthropic = createAnthropic({
        apiKey: keyInfo.apiKey,
        baseURL,
        headers,
        fetch: options.fetch,
      });
      model = anthropic(modelId);
      break;
    }
    case "google": {
      const google = createGoogle({
        apiKey: keyInfo.apiKey,
        baseURL,
        headers,
        fetch: options.fetch,
      });
      model = google(modelId);
      break;
    }
    case "openai-compatible": {
      if (!baseURL) {
        throw new InvalidProviderConfigError(
          `Provider "${providerId}" requires a baseURL.`,
          providerId,
        );
      }
      const compatible = createOpenAICompatible({
        name: entry.id,
        baseURL,
        apiKey: keyInfo.apiKey,
        headers,
        includeUsage: true,
        fetch: options.fetch,
      });
      model = compatible.chatModel(modelId);
      break;
    }
  }

  return {
    providerId,
    providerKind: entry.kind,
    modelId,
    model,
    apiKeySource: keyInfo.source,
  };
}

/**
 * Convenience helper that loads `~/.fujincode/providers.json` (or `configPath`)
 * and resolves the requested (or default) model.
 */
export async function loadAndResolveModel(
  options: Omit<ResolveModelOptions, "providerId" | "config"> & {
    providerId?: string;
    configPath?: string;
  } = {},
): Promise<ResolvedModel> {
  const config = await loadProvidersConfig(
    options.configPath ?? getProvidersConfigPath(),
  );
  const env = options.env ?? process.env;

  let providerId = options.providerId;
  let modelId = options.modelId;

  if (!providerId) {
    const selection = resolveDefaultSelection(config, env);
    if (!selection) {
      throw new MissingApiKeyError(
        "default",
        Object.values(PROVIDER_CATALOG).flatMap((entry) => entry.envVars),
      );
    }
    providerId = selection.providerId;
    modelId = modelId ?? selection.modelId;
  }

  return resolveModel({
    providerId,
    modelId,
    config,
    env,
    apiKey: options.apiKey,
    baseURL: options.baseURL,
    headers: options.headers,
    fetch: options.fetch,
  });
}
