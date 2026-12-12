import { homedir } from "node:os";
import { join } from "node:path";
import type { ProviderKind, ProvidersConfig } from "@fujincode/shared";
import { z } from "zod";
import { isKnownProviderId, PROVIDER_CATALOG } from "./catalog.ts";
import {
  DEFAULT_PROVIDERS_CONFIG,
  withFileLock,
  writeFileAtomic,
} from "./config.ts";
import {
  InvalidProviderConfigError,
  MissingApiKeyError,
  UnknownProviderError,
} from "./errors.ts";
import { resolveProviderApiKey } from "./registry.ts";

const DEFAULT_FETCH_TIMEOUT_MS = 12_000;
const ANTHROPIC_API_VERSION = "2023-06-01";
const MAX_GEMINI_PAGES = 5;
const MAX_ANTHROPIC_PAGES = 10;

const DEFAULT_NATIVE_BASE_URLS: Record<
  Exclude<ProviderKind, "openai-compatible">,
  string
> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta",
};

const NON_CHAT_OPENAI_PATTERN =
  /^(text-embedding|embedding|whisper|tts-|dall-e|gpt-image|chatgpt-image|gpt-transcribe|gpt-realtime|omni-moderation|text-moderation|babbage|davinci|sora)|-(realtime|transcribe|tts|audio-preview)/i;

const CachedProviderModelsSchema = z.object({
  models: z.array(z.string().min(1)),
  baseURL: z.string().min(1),
  fetchedAt: z.number().int().nonnegative(),
});

export const ModelsCacheSchema = z.object({
  version: z.literal(1).default(1),
  providers: z.record(z.string(), CachedProviderModelsSchema).default({}),
});

export type CachedProviderModels = z.infer<typeof CachedProviderModelsSchema>;
export type ModelsCache = z.infer<typeof ModelsCacheSchema>;

export const EMPTY_MODELS_CACHE: ModelsCache = {
  version: 1,
  providers: {},
};

export interface FetchProviderModelsOptions {
  readonly config?: ProvidersConfig;
  readonly env?: Record<string, string | undefined>;
  readonly apiKey?: string;
  readonly baseURL?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
  readonly abortSignal?: AbortSignal;
}

export function getModelsCachePath(): string {
  return join(homedir(), ".fujincode", "models-cache.json");
}

export async function loadModelsCache(
  filePath = getModelsCachePath(),
): Promise<ModelsCache> {
  try {
    const file = Bun.file(filePath);
    if (!(await file.exists())) {
      return { version: 1, providers: {} };
    }
    const raw: unknown = await file.json();
    const parsed = ModelsCacheSchema.safeParse(raw);
    return parsed.success ? parsed.data : { version: 1, providers: {} };
  } catch {
    return { version: 1, providers: {} };
  }
}

async function saveModelsCacheUnlocked(
  cache: ModelsCache,
  filePath: string,
): Promise<ModelsCache> {
  const validated = ModelsCacheSchema.parse(cache);
  await writeFileAtomic(filePath, `${JSON.stringify(validated, null, 2)}\n`);
  return validated;
}

export async function saveModelsCache(
  cache: ModelsCache,
  filePath = getModelsCachePath(),
): Promise<ModelsCache> {
  return withFileLock(filePath, () => saveModelsCacheUnlocked(cache, filePath));
}

export function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export function resolveProviderBaseURL(
  providerId: string,
  config: ProvidersConfig = DEFAULT_PROVIDERS_CONFIG,
  baseURLOverride?: string,
): string | undefined {
  const custom = config.customProviders[providerId];
  if (custom) {
    return stripTrailingSlash(baseURLOverride ?? custom.baseURL);
  }
  if (!isKnownProviderId(providerId)) {
    return baseURLOverride ? stripTrailingSlash(baseURLOverride) : undefined;
  }
  const entry = PROVIDER_CATALOG[providerId];
  const providerCfg = config.providers[providerId];
  const raw =
    baseURLOverride ??
    providerCfg?.baseURL ??
    entry.defaultBaseURL ??
    (entry.kind !== "openai-compatible"
      ? DEFAULT_NATIVE_BASE_URLS[entry.kind]
      : undefined);
  return raw ? stripTrailingSlash(raw) : undefined;
}

function buildModelsUrl(baseURL: string): URL {
  const url = new URL(baseURL);
  const cleanPath = url.pathname.replace(/\/+$/, "");
  url.pathname = `${cleanPath}/models`;
  return url;
}

function uniqueSorted(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function resolveFetchTarget(
  providerId: string,
  options: FetchProviderModelsOptions,
): {
  kind: ProviderKind;
  baseURL: string;
  apiKey?: string;
  headers: Record<string, string>;
} {
  const config = options.config ?? DEFAULT_PROVIDERS_CONFIG;
  const env = options.env ?? process.env;

  const custom = config.customProviders[providerId];
  if (custom) {
    const keyInfo = resolveProviderApiKey(providerId, {
      config,
      env,
      apiKey: options.apiKey,
    });
    if (custom.apiKeyEnvVar && !keyInfo.apiKey) {
      throw new MissingApiKeyError(providerId, [custom.apiKeyEnvVar]);
    }
    const baseURL = resolveProviderBaseURL(providerId, config, options.baseURL);
    if (!baseURL) {
      throw new InvalidProviderConfigError(
        `Provider "${providerId}" requires a baseURL to fetch models.`,
        providerId,
      );
    }
    return {
      kind: "openai-compatible",
      baseURL,
      apiKey: keyInfo.apiKey,
      headers: { ...(custom.headers ?? {}) },
    };
  }

  if (!isKnownProviderId(providerId)) {
    throw new UnknownProviderError(providerId, [
      ...Object.keys(PROVIDER_CATALOG),
      ...Object.keys(config.customProviders),
    ]);
  }

  const entry = PROVIDER_CATALOG[providerId];
  const providerCfg = config.providers[providerId];
  const keyInfo = resolveProviderApiKey(providerId, {
    config,
    env,
    apiKey: options.apiKey,
  });

  if (entry.requiresApiKey && !keyInfo.apiKey) {
    throw new MissingApiKeyError(providerId, entry.envVars);
  }

  const baseURL = resolveProviderBaseURL(providerId, config, options.baseURL);
  if (!baseURL) {
    throw new InvalidProviderConfigError(
      `Provider "${providerId}" requires a baseURL to fetch models.`,
      providerId,
    );
  }

  return {
    kind: entry.kind,
    baseURL,
    apiKey: keyInfo.apiKey,
    headers: {
      ...(entry.defaultHeaders ?? {}),
      ...(providerCfg?.headers ?? {}),
    },
  };
}

function buildSignal(
  timeoutMs: number,
  abortSignal?: AbortSignal,
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return abortSignal ? AbortSignal.any([abortSignal, timeout]) : timeout;
}

async function fetchGoogleModels(params: {
  baseURL: string;
  apiKey?: string;
  headers: Record<string, string>;
  fetchImpl: typeof globalThis.fetch;
  timeoutMs: number;
  abortSignal?: AbortSignal;
}): Promise<string[]> {
  const models: string[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_GEMINI_PAGES; page++) {
    const url = buildModelsUrl(params.baseURL);
    url.searchParams.set("pageSize", "200");
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const headers = new Headers(params.headers);
    if (params.apiKey && !headers.has("x-goog-api-key")) {
      headers.set("x-goog-api-key", params.apiKey);
    }

    const response = await params.fetchImpl(url.toString(), {
      headers,
      signal: buildSignal(params.timeoutMs, params.abortSignal),
    });

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
    }

    const body: unknown = await response.json();
    const record =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>)
        : {};
    const rawModels = Array.isArray(record.models) ? record.models : [];

    for (const item of rawModels) {
      if (typeof item !== "object" || item === null) continue;
      const itemRecord = item as Record<string, unknown>;
      const name =
        typeof itemRecord.name === "string" ? itemRecord.name.trim() : "";
      if (!name) continue;
      if (
        Array.isArray(itemRecord.supportedGenerationMethods) &&
        !itemRecord.supportedGenerationMethods.includes("generateContent")
      ) {
        continue;
      }
      models.push(name.replace(/^models\//, ""));
    }

    const nextPageToken =
      typeof record.nextPageToken === "string" ? record.nextPageToken : "";
    if (!nextPageToken || nextPageToken === pageToken) break;
    pageToken = nextPageToken;
  }

  return uniqueSorted(models);
}

async function fetchDataListModels(params: {
  kind: Exclude<ProviderKind, "google">;
  baseURL: string;
  apiKey?: string;
  headers: Record<string, string>;
  fetchImpl: typeof globalThis.fetch;
  timeoutMs: number;
  abortSignal?: AbortSignal;
}): Promise<string[]> {
  const headers = new Headers(params.headers);
  if (params.kind === "anthropic") {
    if (
      params.apiKey &&
      !headers.has("x-api-key") &&
      !headers.has("authorization")
    ) {
      headers.set("x-api-key", params.apiKey);
    }
    if (!headers.has("anthropic-version")) {
      headers.set("anthropic-version", ANTHROPIC_API_VERSION);
    }
  } else if (params.apiKey && !headers.has("authorization")) {
    headers.set("authorization", `Bearer ${params.apiKey}`);
  }

  const rawIds: string[] = [];
  const maxPages = params.kind === "anthropic" ? MAX_ANTHROPIC_PAGES : 1;
  let afterId: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const url = buildModelsUrl(params.baseURL);
    if (params.kind === "anthropic") {
      url.searchParams.set("limit", "100");
      if (afterId) {
        url.searchParams.set("after_id", afterId);
      }
    }

    const response = await params.fetchImpl(url.toString(), {
      headers,
      signal: buildSignal(params.timeoutMs, params.abortSignal),
    });

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
    }

    const body: unknown = await response.json();
    const record =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>)
        : {};
    const data = Array.isArray(record.data) ? record.data : [];

    for (const item of data) {
      if (typeof item !== "object" || item === null) continue;
      const id = (item as Record<string, unknown>).id;
      if (typeof id === "string" && id.trim()) {
        rawIds.push(id.trim());
      }
    }

    if (params.kind !== "anthropic") break;
    const hasMore = record.has_more === true;
    const lastId = typeof record.last_id === "string" ? record.last_id : "";
    if (!hasMore || !lastId || lastId === afterId) break;
    afterId = lastId;
  }

  const filtered =
    params.kind === "openai"
      ? rawIds.filter((id) => !NON_CHAT_OPENAI_PATTERN.test(id))
      : rawIds;

  return uniqueSorted(filtered);
}

/**
 * Fetches live available model IDs from a provider's base URL.
 */
export async function fetchProviderModels(
  providerId: string,
  options: FetchProviderModelsOptions = {},
): Promise<{ models: string[]; baseURL: string }> {
  const target = resolveFetchTarget(providerId, options);
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;

  const models =
    target.kind === "google"
      ? await fetchGoogleModels({
          baseURL: target.baseURL,
          apiKey: target.apiKey,
          headers: target.headers,
          fetchImpl,
          timeoutMs,
          abortSignal: options.abortSignal,
        })
      : await fetchDataListModels({
          kind: target.kind,
          baseURL: target.baseURL,
          apiKey: target.apiKey,
          headers: target.headers,
          fetchImpl,
          timeoutMs,
          abortSignal: options.abortSignal,
        });

  return { models, baseURL: target.baseURL };
}

/**
 * Fetches live models for all specified (or configured) providers and saves
 * them to `~/.fujincode/models-cache.json`. Individual provider fetch failures
 * are collected in `errors` without failing the rest.
 */
export async function refreshModelsCache(
  options: FetchProviderModelsOptions & {
    readonly providerIds?: readonly string[];
    readonly cachePath?: string;
  } = {},
): Promise<{
  cache: ModelsCache;
  errors: Record<string, string>;
}> {
  const config = options.config ?? DEFAULT_PROVIDERS_CONFIG;
  const env = options.env ?? process.env;
  const cachePath = options.cachePath ?? getModelsCachePath();
  const errors: Record<string, string> = {};

  const targetIds = options.providerIds ?? [
    ...Object.keys(PROVIDER_CATALOG),
    ...Object.keys(config.customProviders),
  ];

  const results = await Promise.all(
    targetIds.map(async (providerId) => {
      const expectedBaseURL = resolveProviderBaseURL(
        providerId,
        config,
        options.baseURL,
      );
      try {
        const { models, baseURL } = await fetchProviderModels(providerId, {
          ...options,
          config,
          env,
        });
        return {
          providerId,
          models,
          baseURL,
          failed: false as const,
        };
      } catch (error) {
        if (!(error instanceof MissingApiKeyError)) {
          errors[providerId] =
            error instanceof Error ? error.message : String(error);
        }
        return {
          providerId,
          models: [] as string[],
          baseURL: expectedBaseURL,
          failed: true as const,
        };
      }
    }),
  );

  const saved = await withFileLock(cachePath, async () => {
    const cache = await loadModelsCache(cachePath);

    for (const result of results) {
      if (!result.failed && result.models.length > 0) {
        cache.providers[result.providerId] = {
          models: result.models,
          baseURL: result.baseURL,
          fetchedAt: Date.now(),
        };
        continue;
      }

      const existing = cache.providers[result.providerId];
      if (
        existing &&
        result.baseURL &&
        stripTrailingSlash(existing.baseURL) !== result.baseURL
      ) {
        delete cache.providers[result.providerId];
      }
    }

    if (!options.providerIds) {
      for (const cachedId of Object.keys(cache.providers)) {
        const expected = resolveProviderBaseURL(cachedId, config);
        const existing = cache.providers[cachedId];
        if (
          !expected ||
          !existing ||
          stripTrailingSlash(existing.baseURL) !== expected
        ) {
          delete cache.providers[cachedId];
        }
      }
    }

    return saveModelsCacheUnlocked(cache, cachePath);
  });

  return { cache: saved, errors };
}
