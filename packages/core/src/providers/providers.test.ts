import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateText } from "ai";
import {
  InvalidProviderConfigError,
  listProviders,
  loadAndResolveModel,
  loadProvidersConfig,
  MissingApiKeyError,
  refreshModelsCache,
  removeProviderApiKey,
  resolveDefaultSelection,
  resolveModel,
  setDefaultModelSelection,
  setProviderApiKey,
  UnknownProviderError,
  upsertCustomProvider,
} from "./index.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("BYOK providers", () => {
  test("persists keys (0600), enforces override > config > env, and guards corrupt config", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fujincode-providers-"));
    tempDirs.push(dir);
    const configPath = join(dir, "providers.json");

    await setProviderApiKey("google", "file-key", configPath);
    await upsertCustomProvider(
      {
        id: "ollama",
        name: "Ollama",
        baseURL: "http://localhost:11434/v1",
        defaultModel: "qwen2.5-coder",
      },
      configPath,
    );

    // NTFS has no POSIX mode bits; the file relies on the profile ACL there.
    if (process.platform !== "win32") {
      expect((await stat(configPath)).mode & 0o777).toBe(0o600);
    }

    const fromConfig = await loadAndResolveModel({
      configPath,
      providerId: "google",
      env: { GEMINI_API_KEY: "env-key" },
    });
    expect(fromConfig.apiKeySource).toBe("config");

    const fromOverride = await loadAndResolveModel({
      configPath,
      providerId: "google",
      apiKey: "override-key",
      env: { GEMINI_API_KEY: "env-key" },
    });
    expect(fromOverride.apiKeySource).toBe("override");

    expect(
      resolveDefaultSelection(undefined, { OPENROUTER_API_KEY: "sk-or-test" })
        ?.providerId,
    ).toBe("openrouter");

    await Bun.write(configPath, "{ broken");
    await expect(loadProvidersConfig(configPath)).rejects.toThrow(
      InvalidProviderConfigError,
    );
  });

  test("wires auth headers and endpoints for OpenAI, Anthropic, Google, OpenRouter, and custom providers", async () => {
    const probes = [
      {
        providerId: "openai",
        env: { OPENAI_API_KEY: "sk-openai" },
        url: "api.openai.com",
        header: ["authorization", "Bearer sk-openai"] as const,
      },
      {
        providerId: "anthropic",
        env: { ANTHROPIC_API_KEY: "sk-ant" },
        url: "api.anthropic.com",
        header: ["x-api-key", "sk-ant"] as const,
      },
      {
        providerId: "google",
        env: { GEMINI_API_KEY: "AIza-key" },
        url: "generativelanguage.googleapis.com",
        header: ["x-goog-api-key", "AIza-key"] as const,
      },
      {
        providerId: "openrouter",
        env: { OPENROUTER_API_KEY: "sk-or" },
        url: "https://openrouter.ai/api/v1/chat/completions",
        header: ["authorization", "Bearer sk-or"] as const,
      },
    ];

    for (const p of probes) {
      let req: { url: string; headers: Headers } | undefined;
      const mockFetch = (async (
        input: string | URL | Request,
        init?: RequestInit,
      ) => {
        req = {
          url: typeof input === "string" ? input : input.toString(),
          headers: new Headers(init?.headers),
        };
        return new Response("{}", { status: 400 });
      }) as unknown as typeof globalThis.fetch;

      const { model } = resolveModel({
        providerId: p.providerId,
        env: p.env,
        fetch: mockFetch,
      });
      await generateText({ model, prompt: "hi", maxRetries: 0 }).catch(
        () => {},
      );

      expect(req?.url).toContain(p.url);
      expect(req?.headers.get(p.header[0])).toBe(p.header[1]);
    }

    // Keyless custom OpenAI-compatible provider resolves without API key
    const local = resolveModel({
      providerId: "ollama",
      config: {
        version: 1,
        providers: {},
        customProviders: {
          ollama: {
            id: "ollama",
            type: "openai-compatible",
            name: "Ollama",
            baseURL: "http://localhost:11434/v1",
            defaultModel: "qwen2.5-coder",
          },
        },
      },
      env: {},
    });
    expect(local.apiKeySource).toBe("none");

    expect(() => resolveModel({ providerId: "openai", env: {} })).toThrow(
      MissingApiKeyError,
    );
    expect(() => resolveModel({ providerId: "unknown", env: {} })).toThrow(
      UnknownProviderError,
    );
  });

  test("fetches and caches live models from provider base URLs and updates default selection", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fujincode-models-"));
    tempDirs.push(dir);
    const cachePath = join(dir, "models-cache.json");

    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "models/gemini-2.5-flash",
                supportedGenerationMethods: ["generateContent"],
              },
              {
                name: "models/text-embedding-004",
                supportedGenerationMethods: ["embedContent"],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          data: [{ id: "google/gemini-2.5-pro" }, { id: "openai/gpt-5.4" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof globalThis.fetch;

    const env = {
      GEMINI_API_KEY: "AIza-live",
      OPENROUTER_API_KEY: "sk-or-live",
    };
    const { cache, errors } = await refreshModelsCache({
      env,
      cachePath,
      providerIds: ["google", "openrouter"],
      fetch: mockFetch,
    });

    expect(errors).toEqual({});
    expect(cache.providers.google?.models).toEqual(["gemini-2.5-flash"]);
    expect(cache.providers.openrouter?.models).toEqual([
      "google/gemini-2.5-pro",
      "openai/gpt-5.4",
    ]);

    const providers = listProviders(undefined, env, cache);
    const google = providers.find((p) => p.id === "google");
    expect(google?.models).toEqual(["gemini-2.5-flash"]);
    expect(google?.defaultModel).toBe("gemini-2.5-flash");
  });

  test("serializes concurrent config writes, validates schemas, and falls back when default provider loses its key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fujincode-concurrent-"));
    tempDirs.push(dir);
    const configPath = join(dir, "providers.json");

    await Promise.all([
      setProviderApiKey("openai", "sk-openai-1", configPath),
      setProviderApiKey("anthropic", "sk-ant-1", configPath),
      upsertCustomProvider(
        {
          id: "vllm",
          name: "vLLM",
          baseURL: "http://localhost:8000/v1",
          defaultModel: "qwen",
        },
        configPath,
      ),
    ]);
    await setDefaultModelSelection(
      { providerId: "anthropic", modelId: "claude-sonnet-5-5" },
      configPath,
    );

    const saved = await loadProvidersConfig(configPath);
    expect(saved.providers.openai?.apiKey).toBe("sk-openai-1");
    expect(saved.providers.anthropic?.apiKey).toBe("sk-ant-1");
    expect(saved.customProviders.vllm?.baseURL).toBe(
      "http://localhost:8000/v1",
    );
    if (process.platform !== "win32") {
      expect((await stat(configPath)).mode & 0o777).toBe(0o600);
    }

    // Removing the default provider's key falls back to another configured provider
    const afterRemove = await removeProviderApiKey("anthropic", configPath);
    expect(resolveDefaultSelection(afterRemove, {})?.providerId).toBe("openai");

    // Reserved preset IDs, whitespace-only keys, and non-HTTP URLs are rejected
    await expect(
      upsertCustomProvider(
        {
          id: "openrouter",
          name: "OpenRouter",
          baseURL: "https://example.com/v1",
        },
        configPath,
      ),
    ).rejects.toThrow(InvalidProviderConfigError);
    await expect(
      upsertCustomProvider(
        {
          id: "bad-url",
          name: "Bad",
          baseURL: "file:///etc/passwd",
          apiKey: "   ",
        },
        configPath,
      ),
    ).rejects.toThrow(InvalidProviderConfigError);
  });

  test("paginates Anthropic models, invalidates stale cache on baseURL change, and preserves query/headers", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fujincode-models-edge-"));
    tempDirs.push(dir);
    const cachePath = join(dir, "models-cache.json");
    const seenAuth: string[] = [];

    const mockFetch = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const headers = new Headers(init?.headers);
      if (url.hostname === "api.anthropic.com") {
        const afterId = url.searchParams.get("after_id");
        if (!afterId) {
          return new Response(
            JSON.stringify({
              data: [{ id: "claude-page-1" }],
              has_more: true,
              last_id: "claude-page-1",
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            data: [{ id: "claude-page-2" }],
            has_more: false,
          }),
          { status: 200 },
        );
      }

      seenAuth.push(headers.get("authorization") ?? "");
      if (
        url.pathname.endsWith("/models") &&
        url.searchParams.get("api-version") === "2024"
      ) {
        return new Response(
          JSON.stringify({
            data: [{ id: "proxy-model-1" }, { id: "gpt-4o-realtime-preview" }],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof globalThis.fetch;

    const initialConfig = {
      version: 1 as const,
      providers: {
        anthropic: { apiKey: "sk-ant" },
        openai: {
          apiKey: "sk-openai",
          baseURL: "https://proxy.example.com/v1?api-version=2024",
          headers: { authorization: "Bearer custom-token" },
        },
      },
      customProviders: {},
    };

    const { cache, errors } = await refreshModelsCache({
      config: initialConfig,
      env: {},
      cachePath,
      providerIds: ["anthropic", "openai"],
      fetch: mockFetch,
    });
    expect(errors).toEqual({});
    expect(cache.providers.anthropic?.models).toEqual([
      "claude-page-1",
      "claude-page-2",
    ]);
    expect(cache.providers.openai?.models).toEqual(["proxy-model-1"]);
    expect(seenAuth).toEqual(["Bearer custom-token"]);

    // Changing baseURL invalidates matching in listProviders and purges stale cache on failed refresh
    const changedConfig = {
      ...initialConfig,
      providers: {
        ...initialConfig.providers,
        openai: {
          apiKey: "sk-openai",
          baseURL: "https://other.example.com/v1",
        },
      },
    };
    const listedAfterChange = listProviders(changedConfig, {}, cache);
    expect(
      listedAfterChange.find((p) => p.id === "openai")?.models,
    ).not.toContain("proxy-model-1");

    const refreshedAfterFail = await refreshModelsCache({
      config: changedConfig,
      env: {},
      cachePath,
      providerIds: ["openai"],
      fetch: mockFetch,
    });
    expect(refreshedAfterFail.errors.openai).toContain("404");
    expect(refreshedAfterFail.cache.providers.openai).toBeUndefined();
  });
});
