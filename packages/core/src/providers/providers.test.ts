import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateText } from "ai";
import {
  InvalidProviderConfigError,
  loadAndResolveModel,
  loadProvidersConfig,
  MissingApiKeyError,
  resolveDefaultSelection,
  resolveModel,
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

    expect((await stat(configPath)).mode & 0o777).toBe(0o600);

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
});
