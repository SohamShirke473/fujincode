import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBashPermissionPolicy } from "../permissions/index.ts";
import {
  createBashTool,
  createFileTools,
  createWebFetchTool,
  createWebSearchTool,
} from "./index.ts";

const tempDirs: string[] = [];
const ctx = { toolCallId: "test", messages: [], context: {} };

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), "fujincode-tools-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("coding tools", () => {
  test("file & search tools work inside workspace and block traversal/symlink escapes", async () => {
    const workspace = await makeTempDir();
    const outside = await makeTempDir();
    await Bun.write(join(outside, "secret.txt"), "secret");
    await symlink(join(outside, "secret.txt"), join(workspace, "leak.txt"));

    const tools = createFileTools(workspace);
    await tools.write_file.execute(
      { path: "src/app.ts", content: "const a = 1;\nconst b = 2;\n" },
      ctx,
    );
    await tools.write_file.execute(
      { path: "node_modules/pkg/index.ts", content: "const a = 1;\n" },
      ctx,
    );

    const edited = await tools.edit_file.execute(
      {
        path: "src/app.ts",
        oldText: "b = 2",
        newText: "b = 42",
        replaceAll: false,
      },
      ctx,
    );
    expect(edited).toEqual({ path: "src/app.ts", replacements: 1 });

    const read = await tools.read_file.execute(
      { path: "src/app.ts", startLine: 2, endLine: 2 },
      ctx,
    );
    expect(read).toMatchObject({ content: "2: const b = 42;" });

    const search = await tools.search_files.execute(
      { query: "42", isRegex: false, maxResults: 10 },
      ctx,
    );
    expect(search).toEqual({
      matches: [{ path: "src/app.ts", line: 2, text: "const b = 42;" }],
    });

    // Traversal and symlink escapes are rejected
    expect(
      "error" in
        (await tools.read_file.execute({ path: "../secret.txt" }, ctx)),
    ).toBe(true);
    expect(
      "error" in (await tools.read_file.execute({ path: "leak.txt" }, ctx)),
    ).toBe(true);
    expect(
      "error" in
        (await tools.write_file.execute(
          { path: "../pwn.txt", content: "x" },
          ctx,
        )),
    ).toBe(true);
  });

  test("bash tool enforces cwd boundary, timeouts, aborts, and command permission policy", async () => {
    const workspace = await makeTempDir();
    const policy = createBashPermissionPolicy({ mode: "allow-safe" });
    const bash = createBashTool(workspace, { policy });

    expect(await bash.execute({ command: "echo hi" }, ctx)).toMatchObject({
      exitCode: 0,
      stdout: "hi\n",
    });
    expect("error" in (await bash.execute({ command: "rm -rf /" }, ctx))).toBe(
      true,
    );
    expect(
      "error" in (await bash.execute({ command: "pwd", cwd: ".." }, ctx)),
    ).toBe(true);
    expect(
      await bash.execute({ command: "sleep 5", timeoutMs: 80 }, ctx),
    ).toMatchObject({ timedOut: true });

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 60);
    expect(
      await bash.execute(
        { command: "sleep 5" },
        { ...ctx, abortSignal: controller.signal },
      ),
    ).toEqual({ error: "Command aborted" });

    // Prefix allowlist must NOT approve chained shell commands
    policy.allowForSession("bun test");
    expect(policy.evaluate("bun test packages/core").type).toBe("approved");
    expect(policy.evaluate("bun test && rm -rf src").type).toBe(
      "user-approval",
    );
    expect(policy.evaluate("git push origin main").type).toBe("user-approval");
  });

  test("web_fetch strips HTML/blocks unsafe schemes and web_search parses results", async () => {
    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("duckduckgo.com")) {
        return new Response(
          `<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fbun.sh">Bun</a><a class="result__snippet">Fast JS runtime</a>`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      return new Response(
        "<html><script>x()</script><body><h1>Docs</h1><p>Hello &amp; hi</p></body></html>",
        { status: 200, headers: { "content-type": "text/html" } },
      );
    }) as unknown as typeof globalThis.fetch;

    const webFetch = createWebFetchTool({ fetch: mockFetch });
    expect(
      await webFetch.execute({ url: "https://example.com" }, ctx),
    ).toMatchObject({
      content: "Docs\nHello & hi",
    });
    expect(
      "error" in (await webFetch.execute({ url: "file:///etc/passwd" }, ctx)),
    ).toBe(true);

    const webSearch = createWebSearchTool({ fetch: mockFetch });
    expect(
      await webSearch.execute({ query: "bun", maxResults: 5 }, ctx),
    ).toEqual({
      query: "bun",
      results: [
        { title: "Bun", url: "https://bun.sh", snippet: "Fast JS runtime" },
      ],
    });
  });
});
