import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { createBashPermissionPolicy } from "../permissions/index.ts";
import { createCodingAgent, runAgentTurn, toModelMessages } from "./index.ts";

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
  });
});
