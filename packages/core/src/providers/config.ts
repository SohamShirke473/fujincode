import { chmod, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  BUILTIN_PROVIDER_IDS,
  type ModelSelection,
  ModelSelectionSchema,
  type OpenAICompatibleProviderConfig,
  OpenAICompatibleProviderConfigSchema,
  type ProvidersConfig,
  type ProvidersConfigInput,
  ProvidersConfigSchema,
} from "@fujincode/shared";
import { isKnownProviderId, PROVIDER_CATALOG } from "./catalog.ts";
import { InvalidProviderConfigError, UnknownProviderError } from "./errors.ts";

const BUILTIN_SET: ReadonlySet<string> = new Set(BUILTIN_PROVIDER_IDS);
const SECRET_FILE_MODE = 0o600;

export const DEFAULT_PROVIDERS_CONFIG: ProvidersConfig =
  ProvidersConfigSchema.parse({});

export function getProvidersConfigPath(): string {
  return join(homedir(), ".fujincode", "providers.json");
}

function formatZodIssues(
  issues: readonly { path: PropertyKey[]; message: string }[],
): string {
  return issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    })
    .join("; ");
}

/**
 * Loads BYOK provider configuration from disk.
 * Returns `DEFAULT_PROVIDERS_CONFIG` if the file does not exist yet.
 * Throws `InvalidProviderConfigError` if the file exists but is malformed,
 * preventing accidental overwrite of saved credentials.
 */
export async function loadProvidersConfig(
  filePath = getProvidersConfigPath(),
): Promise<ProvidersConfig> {
  const file = Bun.file(filePath);
  if (!(await file.exists())) {
    return {
      version: 1,
      providers: {},
      customProviders: {},
    };
  }

  let raw: unknown;
  try {
    raw = await file.json();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new InvalidProviderConfigError(
      `Failed to parse provider config at "${filePath}": ${reason}`,
    );
  }

  const parsed = ProvidersConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new InvalidProviderConfigError(
      `Invalid provider config at "${filePath}": ${formatZodIssues(parsed.error.issues)}`,
    );
  }

  return parsed.data;
}

/**
 * Validates and persists provider configuration to disk with `0600` permissions
 * so API keys are readable only by the current user.
 */
export async function saveProvidersConfig(
  config: ProvidersConfigInput,
  filePath = getProvidersConfigPath(),
): Promise<ProvidersConfig> {
  const parsed = ProvidersConfigSchema.safeParse(config);
  if (!parsed.success) {
    throw new InvalidProviderConfigError(
      `Invalid provider config: ${formatZodIssues(parsed.error.issues)}`,
    );
  }

  for (const [key, provider] of Object.entries(parsed.data.customProviders)) {
    if (BUILTIN_SET.has(key) || BUILTIN_SET.has(provider.id)) {
      throw new InvalidProviderConfigError(
        `Custom provider ID "${key}" conflicts with a built-in provider.`,
        key,
      );
    }
    if (key !== provider.id) {
      throw new InvalidProviderConfigError(
        `Custom provider key "${key}" must match provider.id "${provider.id}".`,
        key,
      );
    }
  }

  await mkdir(dirname(filePath), { recursive: true });
  await Bun.write(filePath, `${JSON.stringify(parsed.data, null, 2)}\n`);
  await chmod(filePath, SECRET_FILE_MODE);
  return parsed.data;
}

/**
 * Sets or updates the stored API key for a built-in, preset, or custom provider.
 */
export async function setProviderApiKey(
  providerId: string,
  apiKey: string,
  filePath = getProvidersConfigPath(),
): Promise<ProvidersConfig> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new InvalidProviderConfigError(
      `API key for provider "${providerId}" cannot be empty.`,
      providerId,
    );
  }

  const config = await loadProvidersConfig(filePath);

  if (isKnownProviderId(providerId)) {
    const existing = config.providers[providerId] ?? {};
    config.providers[providerId] = {
      ...existing,
      apiKey: trimmedKey,
    };
    return saveProvidersConfig(config, filePath);
  }

  const custom = config.customProviders[providerId];
  if (!custom) {
    const available = [
      ...Object.keys(PROVIDER_CATALOG),
      ...Object.keys(config.customProviders),
    ];
    throw new UnknownProviderError(providerId, available);
  }

  config.customProviders[providerId] = {
    ...custom,
    apiKey: trimmedKey,
  };
  return saveProvidersConfig(config, filePath);
}

/**
 * Removes the stored API key for a built-in, preset, or custom provider.
 */
export async function removeProviderApiKey(
  providerId: string,
  filePath = getProvidersConfigPath(),
): Promise<ProvidersConfig> {
  const config = await loadProvidersConfig(filePath);

  if (isKnownProviderId(providerId)) {
    const existing = config.providers[providerId];
    if (existing) {
      const { apiKey: _removed, ...rest } = existing;
      if (Object.keys(rest).length === 0) {
        delete config.providers[providerId];
      } else {
        config.providers[providerId] = rest;
      }
    }
    return saveProvidersConfig(config, filePath);
  }

  const custom = config.customProviders[providerId];
  if (!custom) {
    const available = [
      ...Object.keys(PROVIDER_CATALOG),
      ...Object.keys(config.customProviders),
    ];
    throw new UnknownProviderError(providerId, available);
  }

  const { apiKey: _removed, ...rest } = custom;
  config.customProviders[providerId] = rest;
  return saveProvidersConfig(config, filePath);
}

/**
 * Adds or updates a custom OpenAI-compatible provider definition.
 */
export async function upsertCustomProvider(
  provider: Omit<OpenAICompatibleProviderConfig, "type"> & {
    type?: "openai-compatible";
  },
  filePath = getProvidersConfigPath(),
): Promise<ProvidersConfig> {
  const parsed = OpenAICompatibleProviderConfigSchema.safeParse({
    ...provider,
    type: "openai-compatible",
  });
  if (!parsed.success) {
    throw new InvalidProviderConfigError(
      `Invalid custom provider "${provider.id}": ${formatZodIssues(parsed.error.issues)}`,
      provider.id,
    );
  }

  if (BUILTIN_SET.has(parsed.data.id)) {
    throw new InvalidProviderConfigError(
      `Custom provider ID "${parsed.data.id}" is reserved for a built-in provider.`,
      parsed.data.id,
    );
  }

  const config = await loadProvidersConfig(filePath);
  config.customProviders[parsed.data.id] = parsed.data;
  return saveProvidersConfig(config, filePath);
}

/**
 * Removes a custom OpenAI-compatible provider definition.
 */
export async function removeCustomProvider(
  providerId: string,
  filePath = getProvidersConfigPath(),
): Promise<ProvidersConfig> {
  const config = await loadProvidersConfig(filePath);
  delete config.customProviders[providerId];

  if (config.defaultProvider === providerId) {
    delete config.defaultProvider;
    delete config.defaultModel;
  }

  return saveProvidersConfig(config, filePath);
}

/**
 * Persists the user's preferred default provider and model selection.
 */
export async function setDefaultModelSelection(
  selection: ModelSelection,
  filePath = getProvidersConfigPath(),
): Promise<ProvidersConfig> {
  const parsed = ModelSelectionSchema.safeParse(selection);
  if (!parsed.success) {
    throw new InvalidProviderConfigError(
      `Invalid model selection: ${formatZodIssues(parsed.error.issues)}`,
    );
  }

  const config = await loadProvidersConfig(filePath);
  const { providerId, modelId } = parsed.data;
  if (!isKnownProviderId(providerId) && !config.customProviders[providerId]) {
    const available = [
      ...Object.keys(PROVIDER_CATALOG),
      ...Object.keys(config.customProviders),
    ];
    throw new UnknownProviderError(providerId, available);
  }

  config.defaultProvider = providerId;
  config.defaultModel = modelId;
  return saveProvidersConfig(config, filePath);
}
