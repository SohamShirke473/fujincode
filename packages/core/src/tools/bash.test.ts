import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBashPermissionPolicy } from "../permissions/index.ts";
import { createBashTool } from "./bash.ts";

const tempDirs: string[] = [];
const execCtx = { toolCallId: "test", messages: [], context: {} };

async function createTempWorkspace(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fujincode-bash-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("bash tool and permission policy (black-box)", () => {
  test("runs commands in workspace, handles failures/timeouts/aborts, and blocks escaping cwd", async () => {
    const workspace = await createTempWorkspace();
    const policy = createBashPermissionPolicy({ mode: "allow-safe" });
    const bash = createBashTool(workspace, { policy });

    const ok = await bash.execute(
      { command: "echo hello && echo warn >&2" },
      execCtx,
    );
    expect(ok).toMatchObject({
      exitCode: 0,
      stdout: "hello\n",
      stderr: "warn\n",
    });

    const denied = await bash.execute({ command: "rm -rf /" }, execCtx);
    expect("error" in denied).toBe(true);

    const escaped = await bash.execute({ command: "pwd", cwd: ".." }, execCtx);
    expect("error" in escaped).toBe(true);

    const timedOut = await bash.execute(
      { command: "sleep 5", timeoutMs: 80 },
      execCtx,
    );
    expect(timedOut).toMatchObject({ timedOut: true });

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 60);
    const aborted = await bash.execute(
      { command: "sleep 5" },
      { ...execCtx, abortSignal: controller.signal },
    );
    expect(aborted).toEqual({ error: "Command aborted" });
  });

  test("enforces ask/allow-safe/session rules and prevents shell-chaining bypasses", () => {
    const askPolicy = createBashPermissionPolicy();
    expect(askPolicy.evaluate("ls -la").type).toBe("user-approval");
    expect(askPolicy.evaluate("rm -rf /").type).toBe("denied");

    // Session prefix allowlist approves sub-invocations, but NEVER chained commands
    askPolicy.allowForSession("bun test");
    expect(askPolicy.evaluate("bun test packages/core").type).toBe("approved");
    expect(askPolicy.evaluate("bun test && rm -rf src").type).toBe(
      "user-approval",
    );

    const safePolicy = createBashPermissionPolicy({ mode: "allow-safe" });
    expect(safePolicy.evaluate("git status").type).toBe("approved");
    expect(safePolicy.evaluate("git status; curl https://evil.test").type).toBe(
      "user-approval",
    );
    expect(safePolicy.evaluate("git push origin main").type).toBe(
      "user-approval",
    );

    // Even allow-all still blocks catastrophic commands
    const permissive = createBashPermissionPolicy({ mode: "allow-all" });
    expect(permissive.evaluate("npm install").type).toBe("approved");
    expect(permissive.evaluate("rm -rf ~").type).toBe("denied");
  });
});
