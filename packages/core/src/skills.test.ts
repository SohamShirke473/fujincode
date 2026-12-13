import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "@fujincode/shared";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import {
  buildSystemPrompt,
  COMPACTION_MARKER,
  compactConversation,
  createCodingAgent,
  runAgentTurn,
  shouldCompact,
  toModelMessages,
} from "./agent/index.ts";
import { discoverInstructions } from "./instructions/index.ts";
import { discoverSkills } from "./skills/index.ts";
import { createCodingTools } from "./tools/index.ts";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
  );
});

async function makeSkill(root: string, dir: string, content: string) {
  await mkdir(join(root, ".agents", "skills", dir), { recursive: true });
  await writeFile(join(root, ".agents", "skills", dir, "SKILL.md"), content);
}

test("discovers project + user skills, project wins, invalid skipped", async () => {
  const ws = await mkdtemp(join(tmpdir(), "fj-ws-"));
  const home = await mkdtemp(join(tmpdir(), "fj-home-"));
  dirs.push(ws, home);
  await makeSkill(
    ws,
    "a",
    "---\nname: alpha\ndescription: 'Project: alpha'\n---\nPROJECT BODY",
  );
  await makeSkill(
    home,
    "a",
    "---\nname: alpha\ndescription: user alpha\n---\nUSER BODY",
  );
  await makeSkill(
    home,
    "b",
    "---\nname: beta\ndescription: user beta\n---\nBETA BODY",
  );
  await makeSkill(ws, "bad", "no frontmatter");

  const skills = await discoverSkills({ workspaceRoot: ws, homeDir: home });
  expect(skills.map((s) => `${s.name}:${s.source}`)).toEqual([
    "alpha:project",
    "beta:user",
  ]);

  expect(
    buildSystemPrompt({ agent: "plan", workspaceRoot: ws, skills }),
  ).toContain("<name>beta</name>");

  const tools = createCodingTools(ws, {
    agent: "plan",
    skills,
  }) as unknown as Record<
    "load_skill" | "read_file",
    { execute: (...args: unknown[]) => Promise<Record<string, string>> }
  >;
  const loaded = await tools.load_skill.execute({ name: "alpha" }, {} as never);
  expect(loaded.content).toBe("PROJECT BODY");
  const missing = await tools.load_skill.execute({ name: "nope" }, {} as never);
  expect(missing.error).toContain("alpha, beta");

  // user-level skill files are readable outside the workspace
  const read = await tools.read_file.execute(
    { path: join(skills[1]?.directory ?? "", "SKILL.md") },
    {} as never,
  );
  expect(read.content).toContain("BETA BODY");
});

const msg = (role: Message["role"], text: string): Message =>
  ({ role, parts: [{ type: "text", text }] }) as Message;

test("compaction summary replaces older history in model messages", async () => {
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: "Goal: fix bug" }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    }),
  });
  const history = [msg("user", "fix the bug"), msg("assistant", "done")];
  const summary = await compactConversation({ model, messages: history });
  expect(summary).toBe(`${COMPACTION_MARKER}\nGoal: fix bug`);

  const next = [...history, msg("system", summary ?? ""), msg("user", "next")];
  const modelMessages = toModelMessages(next);
  expect(modelMessages).toHaveLength(2);
  expect(JSON.stringify(modelMessages[0])).toContain("Goal: fix bug");

  const big = Array.from({ length: 6 }, () => msg("user", "x".repeat(200_000)));
  expect(shouldCompact({ messages: big, modelId: "gpt-4o" })).toBe(true);
  expect(shouldCompact({ messages: history, modelId: "gpt-4o" })).toBe(false);
});

test("AGENTS.md files are injected into the system prompt", async () => {
  const ws = await mkdtemp(join(tmpdir(), "fj-agents-"));
  const home = await mkdtemp(join(tmpdir(), "fj-home-"));
  dirs.push(ws, home);
  await mkdir(join(home, ".agents"), { recursive: true });
  await writeFile(join(home, ".agents", "AGENTS.md"), "USER RULE");
  await writeFile(join(ws, "AGENTS.md"), "PROJECT RULE");
  const files = await discoverInstructions({
    workspaceRoot: ws,
    homeDir: home,
  });
  const prompt = buildSystemPrompt({
    agent: "build",
    workspaceRoot: ws,
    instructionFiles: files,
  });
  expect(prompt.indexOf("USER RULE")).toBeGreaterThan(-1);
  expect(prompt.indexOf("USER RULE")).toBeLessThan(
    prompt.indexOf("PROJECT RULE"),
  );
});

test("AGENTS.md still reaches the model after compaction", async () => {
  const ws = await mkdtemp(join(tmpdir(), "fj-agents-"));
  dirs.push(ws);
  await writeFile(join(ws, "AGENTS.md"), "ALWAYS USE BUN");
  const instructionFiles = await discoverInstructions({
    workspaceRoot: ws,
    homeDir: null,
  });
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "text-start" as const, id: "t" },
          { type: "text-delta" as const, id: "t", delta: "ok" },
          { type: "text-end" as const, id: "t" },
          {
            type: "finish" as const,
            finishReason: { unified: "stop" as const, raw: "stop" },
            usage: {
              inputTokens: {
                total: 1,
                noCache: 1,
                cacheRead: 0,
                cacheWrite: 0,
              },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
          },
        ],
      }),
    }),
  });
  const compacted = toModelMessages([
    msg("user", "old"),
    msg("assistant", "old reply"),
    msg("system", `${COMPACTION_MARKER}\nGoal: x`),
    msg("user", "next"),
  ]);
  await runAgentTurn({
    codingAgent: createCodingAgent({
      workspaceRoot: ws,
      model,
      instructionFiles,
    }),
    messages: compacted,
  });
  const prompt = JSON.stringify(model.doStreamCalls[0]?.prompt);
  expect(prompt).toContain("ALWAYS USE BUN");
  expect(prompt).toContain("Goal: x");
  expect(prompt).not.toContain("old reply");
});
