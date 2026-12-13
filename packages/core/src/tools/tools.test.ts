import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBashPermissionPolicy } from "../permissions/index.ts";
import {
  createBashTool,
  createFileTools,
  createUnifiedDiff,
  createWebFetchTool,
  createWebSearchTool,
  resolveShellInvocation,
} from "./index.ts";

const isWindows = process.platform === "win32";
const sleepCommand = isWindows ? "Start-Sleep -Seconds 5" : "sleep 5";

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
    let symlinkOk = true;
    try {
      await symlink(join(outside, "secret.txt"), join(workspace, "leak.txt"));
    } catch (err) {
      // Windows requires Developer Mode/admin for symlinks.
      if (!isWindows) throw err;
      symlinkOk = false;
    }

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
    expect(edited).toMatchObject({
      path: "src/app.ts",
      replacements: 1,
      additions: 1,
      deletions: 1,
    });
    expect("diff" in edited && edited.diff).toContain("-const b = 2;");
    expect("diff" in edited && edited.diff).toContain("+const b = 42;");

    const overwritten = await tools.write_file.execute(
      {
        path: "src/app.ts",
        content: "const a = 1;\nconst b = 42;\nconst c = 3;\n",
      },
      ctx,
    );
    expect(overwritten).toMatchObject({
      created: false,
      additions: 1,
      deletions: 0,
    });
    expect("diff" in overwritten && overwritten.diff).toContain(
      "+const c = 3;",
    );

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
    if (symlinkOk) {
      expect(
        "error" in (await tools.read_file.execute({ path: "leak.txt" }, ctx)),
      ).toBe(true);
    }

    // CRLF files: \n oldText still matches, CRLF endings are preserved
    await Bun.write(join(workspace, "crlf.txt"), "line1\r\nline2\r\nline3\r\n");
    const crlfEdited = await tools.edit_file.execute(
      {
        path: "crlf.txt",
        oldText: "line1\nline2",
        newText: "changed\nline2",
        replaceAll: false,
      },
      ctx,
    );
    expect(crlfEdited).toMatchObject({ replacements: 1 });
    expect(await Bun.file(join(workspace, "crlf.txt")).text()).toBe(
      "changed\r\nline2\r\nline3\r\n",
    );
    expect(
      "error" in
        (await tools.write_file.execute(
          { path: "../pwn.txt", content: "x" },
          ctx,
        )),
    ).toBe(true);

    // Binary files are rejected cleanly and unified diff contextLines=0 preserves anchor lines
    await Bun.write(
      join(workspace, "bin.dat"),
      new Uint8Array([0x89, 0x50, 0x00, 0x4e]),
    );
    expect(
      "error" in (await tools.read_file.execute({ path: "bin.dat" }, ctx)),
    ).toBe(true);
    expect(
      "error" in
        (await tools.edit_file.execute(
          { path: "bin.dat", oldText: "P", newText: "Q", replaceAll: false },
          ctx,
        )),
    ).toBe(true);

    const zeroCtxInsert = createUnifiedDiff(
      "a.txt",
      "1\n2\n3\n",
      "1\n2\nX\n3\n",
      0,
    );
    expect(zeroCtxInsert.diff).toContain("@@ -2,0 +3,1 @@");
    const zeroCtxDelete = createUnifiedDiff("a.txt", "1\n2\n3\n", "1\n3\n", 0);
    expect(zeroCtxDelete.diff).toContain("@@ -2,1 +1,0 @@");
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
      "error" in (await bash.execute({ command: "rm -r -f /" }, ctx)),
    ).toBe(true);
    expect("error" in (await bash.execute({ command: "rm -rf ~/" }, ctx))).toBe(
      true,
    );
    expect(
      "error" in (await bash.execute({ command: "pwd", cwd: ".." }, ctx)),
    ).toBe(true);

    const startedAt = Date.now();
    expect(
      await bash.execute(
        { command: `${sleepCommand}; echo late`, timeoutMs: 80 },
        ctx,
      ),
    ).toMatchObject({ timedOut: true });
    expect(Date.now() - startedAt).toBeLessThan(1000);

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 60);
    expect(
      await bash.execute(
        { command: sleepCommand },
        { ...ctx, abortSignal: controller.signal },
      ),
    ).toEqual({ error: "Command aborted" });

    // Windows destructive commands are denied regardless of host platform
    expect(policy.evaluate("Remove-Item -Recurse -Force C:\\").type).toBe(
      "denied",
    );
    expect(policy.evaluate("rmdir /s /q C:\\").type).toBe("denied");
    expect(policy.evaluate("format D:").type).toBe("denied");
    expect(policy.evaluate("Stop-Computer").type).toBe("denied");
    expect(policy.evaluate("Get-ChildItem").type).toBe("approved");

    // Safe-readonly hardening blocks dangerous flags on git/bun even in allow-safe
    expect(policy.evaluate("git diff --output=/tmp/out").type).toBe(
      "user-approval",
    );
    expect(policy.evaluate("git branch -D main").type).toBe("user-approval");
    expect(policy.evaluate("bun test --preload ./evil.ts").type).toBe(
      "user-approval",
    );

    // Prefix allowlist must NOT approve chained, backgrounded, or newline-split commands
    policy.allowForSession("bun test");
    policy.allowForSession("cat foo bar");
    expect(policy.evaluate("bun test packages/core").type).toBe("approved");
    expect(policy.evaluate("bun test && rm -rf src").type).toBe(
      "user-approval",
    );
    expect(policy.evaluate("ls & rm -rf src").type).toBe("user-approval");
    expect(policy.evaluate("cat foo\nbar").type).toBe("user-approval");
    expect(policy.evaluate("git push origin main").type).toBe("user-approval");
  });

  test("shell resolution picks sh, PowerShell, or FUJIN_SHELL override", () => {
    expect(
      resolveShellInvocation("echo hi", { platform: "linux", env: {} }).argv,
    ).toEqual(["sh", "-c", "echo hi"]);
    expect(
      resolveShellInvocation("echo hi", {
        platform: "win32",
        env: {},
        which: () => "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
      }).argv,
    ).toEqual([
      "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "echo hi",
    ]);
    expect(
      resolveShellInvocation("echo hi", {
        platform: "win32",
        env: {},
        which: () => null,
      }).argv,
    ).toEqual([
      "powershell.exe",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "echo hi",
    ]);
    expect(
      resolveShellInvocation("echo hi", {
        platform: "win32",
        env: { FUJIN_SHELL: "C:\\Program Files\\Git\\bin\\bash.exe" },
      }).argv,
    ).toEqual(["C:\\Program Files\\Git\\bin\\bash.exe", "-c", "echo hi"]);
  });

  test("web_fetch blocks SSRF/redirects, strips whitespace-closing scripts, and web_search aligns results", async () => {
    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("duckduckgo.com")) {
        return new Response(
          [
            `<a class="result__a" href="//duckduckgo.com/l/?kh=-1&amp;uddg=https%3A%2F%2Fbun.sh%2F%2525">Bun</a>`,
            `<a href="https://example.org" class="result__a">NoSnippet</a>`,
            `<a class="result__a" href="https://ziglang.org">Zig</a><span class="result__snippet">Systems lang</span>`,
          ].join(""),
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      if (url === "https://redir.example/start") {
        return new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/" },
        });
      }
      return new Response(
        "<html><script>x()</script ><body><h1>Docs</h1><p>Hello &amp; hi</p></body></html>",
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
    expect(
      "error" in
        (await webFetch.execute({ url: "http://127.0.0.1:8080" }, ctx)),
    ).toBe(true);
    expect(
      "error" in
        (await webFetch.execute({ url: "https://redir.example/start" }, ctx)),
    ).toBe(true);

    const webSearch = createWebSearchTool({ fetch: mockFetch });
    expect(
      await webSearch.execute({ query: "bun", maxResults: 5 }, ctx),
    ).toEqual({
      query: "bun",
      results: [
        { title: "Bun", url: "https://bun.sh/%25", snippet: "" },
        { title: "NoSnippet", url: "https://example.org/", snippet: "" },
        {
          title: "Zig",
          url: "https://ziglang.org/",
          snippet: "Systems lang",
        },
      ],
    });
  });
});
