import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { createBashPermissionPolicy } from "../permissions/index.ts";
import {
  createCodingAgent,
  generateSessionTitle,
  runAgentTurn,
  toModelMessages,
} from "./index.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

const textStep = (text: string) => ({
  stream: simulateReadableStream({
    chunks: [
      { type: "text-start" as const, id: "t1" },
      { type: "text-delta" as const, id: "t1", delta: text },
      { type: "text-end" as const, id: "t1" },
      {
        type: "finish" as const,
        finishReason: { unified: "stop" as const, raw: "stop" },
        usage,
      },
    ],
  }),
});

const toolStep = (
  id: string,
  toolName: string,
  input: Record<string, unknown>,
) => ({
  stream: simulateReadableStream({
    chunks: [
      {
        type: "tool-call" as const,
        toolCallId: id,
        toolName,
        input: JSON.stringify(input),
      },
      {
        type: "finish" as const,
        finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
        usage,
      },
    ],
  }),
});

describe("AI coding agent loop", () => {
  test("runs multi-step tool loop and returns assembled text, parts, and usage", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "fujincode-agent-"));
    tempDirs.push(workspace);
    await Bun.write(join(workspace, "hello.txt"), "FujinCode v1");

    const model = new MockLanguageModelV4({
      doStream: [
        toolStep("c1", "read_file", { path: "hello.txt" }),
        textStep("File says FujinCode v1."),
      ],
    });

    const result = await runAgentTurn({
      codingAgent: createCodingAgent({ workspaceRoot: workspace, model }),
      prompt: "Read hello.txt",
    });

    expect(result.status).toBe("complete");
    expect(result.text).toBe("File says FujinCode v1.");
    expect(result.usage.inputTokens).toBe(20);
    expect(result.parts.some((p) => p.type === "tool-result")).toBe(true);
  });

  test("pauses on unapproved bash commands and executes once approved", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "fujincode-agent-"));
    tempDirs.push(workspace);
    const marker = join(workspace, "ran.txt");

    // Without approval handler -> pauses, command does NOT execute
    const paused = await runAgentTurn({
      codingAgent: createCodingAgent({
        workspaceRoot: workspace,
        model: new MockLanguageModelV4({
          doStream: [
            toolStep("b1", "bash", { command: `echo ok > "${marker}"` }),
          ],
        }),
        bashPolicy: createBashPermissionPolicy({ mode: "ask" }),
      }),
      prompt: "Run bash",
    });
    expect(paused.stoppedBy).toBe("approval");
    expect(await Bun.file(marker).exists()).toBe(false);

    // With approval handler -> executes and finishes
    const resumed = await runAgentTurn({
      codingAgent: createCodingAgent({
        workspaceRoot: workspace,
        model: new MockLanguageModelV4({
          doStream: [
            toolStep("b2", "bash", { command: `echo ok > "${marker}"` }),
            textStep("Done."),
          ],
        }),
        bashPolicy: createBashPermissionPolicy({ mode: "ask" }),
      }),
      prompt: "Run bash",
      onApprovalRequest: () => ({ approved: true }),
    });
    expect(resumed.text).toBe("Done.");
    expect(await Bun.file(marker).text()).toBe("ok\n");
  });

  test("gates plan mode to read-only tools, respects abort, and converts stored history", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "fujincode-agent-"));
    tempDirs.push(workspace);
    const planAgent = createCodingAgent({
      workspaceRoot: workspace,
      agent: "plan",
      model: new MockLanguageModelV4({ doStream: [textStep("Plan")] }),
    });

    expect(Object.keys(planAgent.tools).sort()).toEqual([
      "read_file",
      "search_files",
      "web_fetch",
      "web_search",
    ]);

    const ac = new AbortController();
    ac.abort();
    const aborted = await runAgentTurn({
      codingAgent: planAgent,
      prompt: "Cancel",
      abortSignal: ac.signal,
    });
    expect(aborted.status).toBe("aborted");

    const history = toModelMessages([
      { role: "user", parts: [{ type: "text", text: "Hi" }] },
      {
        role: "assistant",
        parts: [
          {
            type: "tool-call",
            toolCallId: "1",
            toolName: "read_file",
            state: "output-available",
            input: {},
          },
          {
            type: "tool-result",
            toolCallId: "1",
            toolName: "read_file",
            output: { content: "x" },
          },
          { type: "text", text: "Done" },
        ],
      },
      { role: "error", parts: [{ type: "error", message: "skip" }] },
    ]);
    expect(history.map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
    ]);

    const title = await generateSessionTitle({
      model: new MockLanguageModelV4({
        doGenerate: {
          content: [
            {
              type: "text",
              text: '<think>considering options</think>\nTitle: "**Fix Auth Middleware.**"',
            },
          ],
          finishReason: { unified: "stop", raw: "stop" },
          usage,
          warnings: [],
        },
      }),
      prompt: "Please fix my auth middleware",
    });
    expect(title).toBe("Fix Auth Middleware");
  });

  test("replays aborted tool calls and system history safely without crashing", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "fujincode-agent-"));
    tempDirs.push(workspace);

    const history = toModelMessages([
      { role: "system", parts: [{ type: "text", text: "Extra context" }] },
      { role: "user", parts: [{ type: "text", text: "Run command" }] },
      {
        role: "assistant",
        parts: [
          {
            type: "tool-call",
            toolCallId: "aborted-call",
            toolName: "bash",
            state: "input-available",
            input: { command: "sleep 10" },
          },
        ],
      },
    ]);

    const result = await runAgentTurn({
      codingAgent: createCodingAgent({
        workspaceRoot: workspace,
        model: new MockLanguageModelV4({ doStream: [textStep("Recovered.")] }),
      }),
      messages: history,
      prompt: "Continue",
    });

    expect(result.status).toBe("complete");
    expect(result.text).toBe("Recovered.");
  });

  test("preserves per-block providerMetadata, step usage on error, and batched allowForSession", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "fujincode-agent-"));
    tempDirs.push(workspace);
    await Bun.write(join(workspace, "a.txt"), "alpha");

    type StreamChunk =
      Awaited<
        ReturnType<MockLanguageModelV4["doStream"]>
      >["stream"] extends ReadableStream<infer T>
        ? T
        : never;

    const metadataChunks: StreamChunk[] = [
      {
        type: "reasoning-start",
        id: "r1",
        providerMetadata: { anthropic: { signature: "sig-1" } },
      },
      { type: "reasoning-delta", id: "r1", delta: "First" },
      { type: "reasoning-end", id: "r1" },
      {
        type: "reasoning-start",
        id: "r2",
        providerMetadata: { anthropic: { redactedData: "redacted-2" } },
      },
      { type: "reasoning-end", id: "r2" },
      {
        type: "text-start",
        id: "t1",
        providerMetadata: { google: { thoughtSignature: "ts-1" } },
      },
      { type: "text-delta", id: "t1", delta: "Done" },
      { type: "text-end", id: "t1" },
      {
        type: "finish",
        finishReason: { unified: "stop", raw: "stop" },
        usage,
      },
    ];

    const metadataModel = new MockLanguageModelV4({
      doStream: [
        {
          stream: simulateReadableStream({
            chunks: metadataChunks,
          }),
        },
      ],
    });

    const metaResult = await runAgentTurn({
      codingAgent: createCodingAgent({
        workspaceRoot: workspace,
        model: metadataModel,
      }),
      prompt: "Think",
    });
    expect(metaResult.parts).toEqual([
      {
        type: "reasoning",
        text: "First",
        providerMetadata: { anthropic: { signature: "sig-1" } },
      },
      {
        type: "reasoning",
        text: "",
        providerMetadata: { anthropic: { redactedData: "redacted-2" } },
      },
      {
        type: "text",
        text: "Done",
        providerMetadata: { google: { thoughtSignature: "ts-1" } },
      },
    ]);

    const errorAfterStepModel = new MockLanguageModelV4({
      doStream: [
        toolStep("c1", "read_file", { path: "a.txt" }),
        {
          stream: simulateReadableStream({
            chunks: [
              { type: "error" as const, error: new Error("stream boom") },
            ],
          }),
        },
      ],
    });
    const errored = await runAgentTurn({
      codingAgent: createCodingAgent({
        workspaceRoot: workspace,
        model: errorAfterStepModel,
      }),
      prompt: "Read then fail",
    });
    expect(errored.status).toBe("error");
    expect(errored.usage.inputTokens).toBe(10);
    expect(errored.usage.outputTokens).toBe(5);

    let promptCount = 0;
    const batchedApprovalModel = new MockLanguageModelV4({
      doStream: [
        {
          stream: simulateReadableStream({
            chunks: [
              {
                type: "tool-call" as const,
                toolCallId: "b1",
                toolName: "bash",
                input: JSON.stringify({ command: "pwd" }),
              },
              {
                type: "tool-call" as const,
                toolCallId: "b2",
                toolName: "bash",
                input: JSON.stringify({ command: "pwd" }),
              },
              {
                type: "finish" as const,
                finishReason: {
                  unified: "tool-calls" as const,
                  raw: "tool_calls",
                },
                usage,
              },
            ],
          }),
        },
        textStep("Both ran."),
      ],
    });
    const approved = await runAgentTurn({
      codingAgent: createCodingAgent({
        workspaceRoot: workspace,
        model: batchedApprovalModel,
        bashPolicy: createBashPermissionPolicy({ mode: "ask" }),
      }),
      prompt: "Run pwd twice",
      onApprovalRequest: () => {
        promptCount += 1;
        return { approved: true, allowForSession: "pwd" };
      },
    });
    expect(approved.status).toBe("complete");
    expect(promptCount).toBe(1);
  });
});
