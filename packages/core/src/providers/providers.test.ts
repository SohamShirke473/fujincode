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

async function createTempConfigPath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fujincode-providers-"));
  tempDirs.push(dir);
  return join(dir, "providers.json");
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

function createMockFetch(body: unknown) {
  const calls: Array<{ url: string; headers: Headers }> = [];
  const mockFetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    calls.push({ url, headers: new Headers(init?.headers) });
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof globalThis.fetch;

  return { mockFetch, calls };
}

describe("BYOK providers (black-box)", () => {
  test("persists keys with 0600 permissions, respects precedence, and guards corrupt config", async () => {
    const configPath = await createTempConfigPath();

    await setProviderApiKey("google", "file-gemini-key", configPath);
    await upsertCustomProvider(
      {
        id: "ollama",
        name: "Ollama",
        baseURL: "http://localhost:11434/v1",
        defaultModel: "qwen2.5-coder",
      },
      configPath,
    );

    const fileStats = await stat(configPath);
    expect(fileStats.mode & 0o777).toBe(0o600);

    // Config file beats env var; explicit override beats config file
    const fromConfig = await loadAndResolveModel({
      configPath,
      providerId: "google",
      env: { GEMINI_API_KEY: "env-gemini-key" },
    });
    expect(fromConfig.apiKeySource).toBe("config");

    const fromOverride = await loadAndResolveModel({
      configPath,
      providerId: "google",
      apiKey: "override-key",
      env: { GEMINI_API_KEY: "env-gemini-key" },
    });
    expect(fromOverride.apiKeySource).toBe("override");

    // Auto-selects a configured provider from env when no explicit default is set
    expect(
      resolveDefaultSelection(undefined, { OPENROUTER_API_KEY: "sk-or-test" }),
    ).toEqual({
      providerId: "openrouter",
      modelId: "anthropic/claude-sonnet-4.6",
    });

    // Corrupt config throws instead of silently wiping saved keys
    await Bun.write(configPath, "{ broken json");
    await expect(loadProvidersConfig(configPath)).rejects.toThrow(
      InvalidProviderConfigError,
    );
  });

  test("routes requests with the right auth and endpoints for OpenAI, Anthropic, Google, OpenRouter, and custom local providers", async () => {
    const cases = [
      {
        name: "openai",
        resolve: (mockFetch: typeof globalThis.fetch) =>
          resolveModel({
            providerId: "openai",
            modelId: "gpt-5.4",
            env: { OPENAI_API_KEY: "sk-openai" },
            fetch: mockFetch,
          }),
        body: {
          id: "resp_1",
          object: "response",
          created_at: 1700000000,
          model: "gpt-5.4",
          output: [
            {
              id: "msg_1",
              type: "message",
              role: "assistant",
              status: "completed",
              content: [{ type: "output_text", text: "ok", annotations: [] }],
            },
          ],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        },
        expectUrl: "api.openai.com",
        expectAuth: ["authorization", "Bearer sk-openai"] as const,
      },
      {
        name: "anthropic",
        resolve: (mockFetch: typeof globalThis.fetch) =>
          resolveModel({
            providerId: "anthropic",
            modelId: "claude-sonnet-5-5",
            env: { ANTHROPIC_API_KEY: "sk-ant" },
            fetch: mockFetch,
          }),
        body: {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5-5",
          content: [{ type: "text", text: "ok" }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
        expectUrl: "api.anthropic.com",
        expectAuth: ["x-api-key", "sk-ant"] as const,
      },
      {
        name: "google",
        resolve: (mockFetch: typeof globalThis.fetch) =>
          resolveModel({
            providerId: "google",
            modelId: "gemini-2.5-flash",
            env: { GEMINI_API_KEY: "AIza-test" },
            fetch: mockFetch,
          }),
        body: {
          candidates: [
            {
              content: { parts: [{ text: "ok" }], role: "model" },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 1,
            candidatesTokenCount: 1,
            totalTokenCount: 2,
          },
        },
        expectUrl: "generativelanguage.googleapis.com",
        expectAuth: ["x-goog-api-key", "AIza-test"] as const,
      },
      {
        name: "openrouter",
        resolve: (mockFetch: typeof globalThis.fetch) =>
          resolveModel({
            providerId: "openrouter",
            modelId: "google/gemini-2.5-flash",
            env: { OPENROUTER_API_KEY: "sk-or-test" },
            fetch: mockFetch,
          }),
        body: {
          id: "chatcmpl-1",
          object: "chat.completion",
          created: 1700000000,
          model: "google/gemini-2.5-flash",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: "ok" },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        },
        expectUrl: "https://openrouter.ai/api/v1/chat/completions",
        expectAuth: ["authorization", "Bearer sk-or-test"] as const,
      },
      {
        name: "custom-keyless-ollama",
        resolve: (mockFetch: typeof globalThis.fetch) =>
          resolveModel({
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
            fetch: mockFetch,
          }),
        body: {
          id: "chatcmpl-local",
          object: "chat.completion",
          created: 1700000000,
          model: "qwen2.5-coder",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: "ok" },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        },
        expectUrl: "http://localhost:11434/v1/chat/completions",
        expectAuth: ["authorization", null] as const,
      },
    ];

    for (const c of cases) {
      const { mockFetch, calls } = createMockFetch(c.body);
      const resolved = c.resolve(mockFetch);
      const result = await generateText({
        model: resolved.model,
        prompt: "hi",
      });

      expect(result.text).toBe("ok");
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toContain(c.expectUrl);
      expect(calls[0]?.headers.get(c.expectAuth[0])).toBe(c.expectAuth[1]);
    }
  });

  test("surfaces clear errors when a key is missing or a provider is unknown", () => {
    expect(() => resolveModel({ providerId: "openai", env: {} })).toThrow(
      MissingApiKeyError,
    );
    expect(() => resolveModel({ providerId: "unknown-one", env: {} })).toThrow(
      UnknownProviderError,
    );
  });
});
