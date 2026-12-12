import { expect, test } from "bun:test";
import {
  createDb,
  listMessagesBySession,
  listSessionsByWorkspace,
} from "@fujincode/db";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { RouterProvider } from "react-router";
import { createAppRouter } from "./router.tsx";

const isolatedOptions = {
  env: {},
  providersConfigPath: "/tmp/fujincode-test-nonexistent-providers.json",
  modelsCachePath: "/tmp/fujincode-test-nonexistent-models-cache.json",
};

test("streams reply + tool call, saves to SQLite, and reloads persisted session", async () => {
  const { db, sqlite } = createDb(":memory:");
  let finishStream: (() => void) | null = null;

  const router = createAppRouter({
    ...isolatedOptions,
    db,
    workspaceRoot: "/tmp/fujin-test-ws",
    createSessionId: () => "sess-123",
    respond: async ({ onEvent }) => {
      onEvent({
        type: "tool-call",
        toolCallId: "t1",
        toolName: "read_file",
        input: { path: "README.md" },
      });
      onEvent({
        type: "tool-result",
        toolCallId: "t1",
        toolName: "read_file",
        output: { content: "# Fujin" },
        isError: false,
      });
      onEvent({ type: "text-delta", text: "Streaming " });

      await new Promise<void>((resolve) => {
        finishStream = resolve;
      });

      onEvent({ type: "text-delta", text: "complete!" });
      return {
        text: "Streaming complete!",
        parts: [
          {
            type: "tool-call",
            toolCallId: "t1",
            toolName: "read_file",
            state: "output-available",
            input: { path: "README.md" },
          },
          {
            type: "tool-result",
            toolCallId: "t1",
            toolName: "read_file",
            output: { content: "# Fujin" },
          },
          { type: "text", text: "Streaming complete!" },
        ],
        status: "complete",
        finishReason: "stop",
        usage: { inputTokens: 12, outputTokens: 8 },
        pendingApprovals: [],
        responseMessages: [],
      };
    },
  });

  const setup = await testRender(<RouterProvider router={router} />, {
    width: 90,
    height: 24,
    exitOnCtrlC: false,
  });

  try {
    await setup.renderOnce();
    await act(async () => {
      await setup.mockInput.typeText("inspect readme");
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await Bun.sleep(30);
    });
    await setup.renderOnce();

    // Streaming delta & inline tool call render live before completion
    const midFrame = setup.captureCharFrame();
    expect(router.state.location.pathname).toBe("/sessions/sess-123");
    expect(midFrame).toContain("read_file");
    expect(midFrame).toContain("Streaming ");

    await act(async () => {
      finishStream?.();
      await Bun.sleep(30);
    });
    await setup.renderOnce();

    const doneFrame = setup.captureCharFrame();
    expect(doneFrame).toContain("Streaming complete!");

    // Session & messages are persisted in SQLite
    const savedSessions = listSessionsByWorkspace(db, "/tmp/fujin-test-ws");
    expect(savedSessions).toHaveLength(1);
    expect(savedSessions[0]?.title).toBe("inspect readme");
    expect(listMessagesBySession(db, "sess-123")).toHaveLength(2);

    // Navigating away and back restores persisted conversation from SQLite
    await act(async () => {
      await router.navigate("/");
      await router.navigate("/sessions/sess-123");
      await Bun.sleep(30);
    });
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("Streaming complete!");
  } finally {
    act(() => {
      setup.renderer.destroy();
    });
    sqlite.close();
  }
});

test("prompts with BashApprovalDialog and forwards approval decision to agent loop", async () => {
  let decisionApproved: boolean | undefined;

  const router = createAppRouter({
    ...isolatedOptions,
    dbPath: ":memory:",
    createSessionId: () => "sess-bash",
    respond: async ({ onApprovalRequest, onEvent }) => {
      const decision = await onApprovalRequest({
        approvalId: "appr-1",
        toolCallId: "c1",
        toolName: "bash",
        input: { command: "echo approved-from-ui" },
      });
      decisionApproved = decision.approved;
      const text = decision.approved ? "Ran command." : "Command denied.";
      onEvent({ type: "text-delta", text });
      return {
        text,
        parts: [{ type: "text", text }],
        status: "complete",
        finishReason: "stop",
        usage: {},
        pendingApprovals: [],
        responseMessages: [],
      };
    },
  });

  const setup = await testRender(<RouterProvider router={router} />, {
    width: 90,
    height: 24,
    exitOnCtrlC: false,
  });

  try {
    await setup.renderOnce();
    await act(async () => {
      await setup.mockInput.typeText("run echo");
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await Bun.sleep(30);
    });
    await setup.renderOnce();

    expect(setup.captureCharFrame()).toContain("echo approved-from-ui");

    await act(async () => {
      setup.mockInput.pressKey("y");
      await Bun.sleep(30);
    });
    await setup.renderOnce();

    expect(decisionApproved).toBe(true);
    expect(setup.captureCharFrame()).toContain("Ran command.");
  } finally {
    act(() => {
      setup.renderer.destroy();
    });
  }
});

test("handles responder errors and carries Tab-switched plan agent into new session", async () => {
  const seenAgents: string[] = [];
  const router = createAppRouter({
    ...isolatedOptions,
    dbPath: ":memory:",
    createSessionId: () => "sess-err",
    respond: async ({ agent }) => {
      seenAgents.push(agent);
      throw new Error("Missing API key — run /settings");
    },
  });

  const setup = await testRender(<RouterProvider router={router} />, {
    width: 90,
    height: 24,
    exitOnCtrlC: false,
  });

  try {
    await setup.renderOnce();
    await act(async () => {
      setup.mockInput.pressTab();
      await Bun.sleep(20);
    });
    await act(async () => {
      await setup.mockInput.typeText("plan this");
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await Bun.sleep(30);
    });
    await setup.renderOnce();

    const frame = setup.captureCharFrame();
    expect(seenAgents).toEqual(["plan"]);
    expect(frame).toContain("[plan]");
    expect(frame).toContain("Missing API key");
  } finally {
    act(() => {
      setup.renderer.destroy();
    });
  }
});

test("renders diffs, written code, bash command output, and markdown cleanly", async () => {
  const router = createAppRouter({
    ...isolatedOptions,
    dbPath: ":memory:",
    createSessionId: () => "sess-rich",
    respond: async () => ({
      text: "## Done\nUpdated `app.ts` cleanly.",
      parts: [
        {
          type: "tool-call",
          toolCallId: "e1",
          toolName: "edit_file",
          state: "output-available",
          input: { path: "src/app.ts", oldText: "a = 1", newText: "a = 2" },
        },
        {
          type: "tool-result",
          toolCallId: "e1",
          toolName: "edit_file",
          output: {
            path: "src/app.ts",
            replacements: 1,
            additions: 1,
            deletions: 1,
            diff: "--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;\n",
          },
        },
        {
          type: "tool-call",
          toolCallId: "w1",
          toolName: "write_file",
          state: "output-available",
          input: { path: "src/new.ts", content: "export const ok = true;\n" },
        },
        {
          type: "tool-result",
          toolCallId: "w1",
          toolName: "write_file",
          output: {
            path: "src/new.ts",
            created: true,
            additions: 1,
            deletions: 0,
          },
        },
        {
          type: "tool-call",
          toolCallId: "b1",
          toolName: "bash",
          state: "output-available",
          input: { command: "bun test" },
        },
        {
          type: "tool-result",
          toolCallId: "b1",
          toolName: "bash",
          output: { exitCode: 0, stdout: "3 pass\n", stderr: "" },
        },
        { type: "text", text: "## Done\nUpdated `app.ts` cleanly." },
      ],
      status: "complete",
      finishReason: "stop",
      usage: { inputTokens: 10, outputTokens: 20 },
      pendingApprovals: [],
      responseMessages: [],
    }),
  });

  const setup = await testRender(<RouterProvider router={router} />, {
    width: 90,
    height: 40,
    exitOnCtrlC: false,
  });

  try {
    await setup.renderOnce();
    await act(async () => {
      await setup.mockInput.typeText("update app");
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await Bun.sleep(40);
    });
    await setup.renderOnce();

    const frame = setup.captureCharFrame();
    expect(frame).toContain("edit_file src/app.ts");
    expect(frame).toContain("const a = 2;");
    expect(frame).toContain("write_file src/new.ts");
    expect(frame).toContain("export const ok = true;");
    expect(frame).toContain("$ bun test");
    expect(frame).toContain("3 pass");
    expect(frame).toContain("Done");
  } finally {
    act(() => {
      setup.renderer.destroy();
    });
  }
});

test("renders >35-line diffs without parse errors and handles sequential bash approvals", async () => {
  const longDiff = [
    "--- a/src/large.ts",
    "+++ b/src/large.ts",
    "@@ -1,1 +1,40 @@",
    "-const before = 0;",
    ...Array.from(
      { length: 40 },
      (_, idx) => `+const line${idx + 1} = ${idx + 1};`,
    ),
    "",
  ].join("\n");

  const decisions: boolean[] = [];
  const router = createAppRouter({
    ...isolatedOptions,
    dbPath: ":memory:",
    createSessionId: () => "sess-long-diff",
    respond: async ({ onApprovalRequest }) => {
      const first = await onApprovalRequest({
        approvalId: "appr-a",
        toolCallId: "b-a",
        toolName: "bash",
        input: { command: "echo first" },
      });
      const second = await onApprovalRequest({
        approvalId: "appr-b",
        toolCallId: "b-b",
        toolName: "bash",
        input: { command: "echo second" },
      });
      decisions.push(first.approved, second.approved);
      return {
        text: "Updated large file.",
        parts: [
          {
            type: "tool-call",
            toolCallId: "e-long",
            toolName: "edit_file",
            state: "output-available",
            input: { path: "src/large.ts" },
          },
          {
            type: "tool-result",
            toolCallId: "e-long",
            toolName: "edit_file",
            output: {
              path: "src/large.ts",
              additions: 40,
              deletions: 1,
              diff: longDiff,
            },
          },
        ],
        status: "complete",
        finishReason: "stop",
        usage: {},
        pendingApprovals: [],
        responseMessages: [],
      };
    },
  });

  const setup = await testRender(<RouterProvider router={router} />, {
    width: 90,
    height: 45,
    exitOnCtrlC: false,
  });

  try {
    await setup.renderOnce();
    await act(async () => {
      await setup.mockInput.typeText("apply large edit");
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await Bun.sleep(30);
    });
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("echo first");

    await act(async () => {
      setup.mockInput.pressKey("y");
      await Bun.sleep(30);
    });
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("echo second");

    await act(async () => {
      setup.mockInput.pressKey("y");
      await Bun.sleep(40);
    });
    await setup.renderOnce();

    const frame = setup.captureCharFrame();
    expect(decisions).toEqual([true, true]);
    expect(frame).not.toContain("Error parsing diff");
    expect(frame).toContain("const line1 = 1;");
    expect(frame).toContain("(+9 more diff lines)");
  } finally {
    act(() => {
      setup.renderer.destroy();
    });
  }
});
