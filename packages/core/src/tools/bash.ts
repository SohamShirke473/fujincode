import { resolveWorkspacePath } from "@fujincode/shared";
import { tool } from "ai";
import { z } from "zod";
import type { BashPermissionPolicy } from "../permissions/bash-policy.ts";
import { describeShell, resolveShellInvocation } from "./shell.ts";

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_LENGTH = 20_000;
const SIGKILL_GRACE_MS = 250;
const PIPE_CLOSE_GRACE_MS = 200;

export interface BashToolOptions {
  readonly policy?: BashPermissionPolicy;
  readonly defaultTimeoutMs?: number;
  /** sh-style shell executable (e.g. Git Bash `bash`); overrides `FUJIN_SHELL`. */
  readonly shell?: string;
}

export { resolveShellInvocation, type ShellInvocation } from "./shell.ts";

async function readStreamBounded(
  stream: ReadableStream<Uint8Array>,
  maxChars: number,
  cancelSignal: Promise<void>,
): Promise<{ value: string; truncated: boolean }> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let value = "";
  let truncated = false;
  let cancelled = false;

  void cancelSignal.then(() => {
    cancelled = true;
    return reader.cancel().catch(() => {});
  });

  try {
    while (!cancelled) {
      const { value: chunk, done } = await reader.read();
      if (done) break;
      if (truncated || chunk.byteLength === 0) continue;

      const decoded = decoder.decode(chunk, { stream: true });
      if (value.length + decoded.length > maxChars) {
        value += decoded.slice(0, maxChars - value.length);
        truncated = true;
      } else {
        value += decoded;
      }
    }

    if (!cancelled && !truncated) {
      const tail = decoder.decode();
      if (tail) {
        if (value.length + tail.length > maxChars) {
          value += tail.slice(0, maxChars - value.length);
          truncated = true;
        } else {
          value += tail;
        }
      }
    }
  } catch {
    // Ignore read errors after forced stream cancellation on timeout/abort
  } finally {
    reader.releaseLock();
  }

  return { value, truncated };
}

export function createBashTool(
  workspaceRoot: string,
  options: BashToolOptions = {},
) {
  const defaultTimeout = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;

  return tool({
    description: `Execute a shell command inside the workspace. Shell: ${describeShell({ shell: options.shell })}. Returns exitCode, stdout, and stderr.`,
    inputSchema: z.object({
      command: z.string().min(1).describe("Shell command to execute"),
      cwd: z
        .string()
        .optional()
        .describe("Optional working directory relative to the workspace root"),
      timeoutMs: z
        .number()
        .int()
        .positive()
        .max(MAX_TIMEOUT_MS)
        .optional()
        .describe(
          "Command timeout in milliseconds (default 30000, max 120000)",
        ),
    }),
    execute: async ({ command, cwd, timeoutMs }, { abortSignal }) => {
      if (options.policy) {
        const decision = options.policy.evaluate(command);
        if (decision.type === "denied") {
          return { error: decision.reason };
        }
      }

      if (abortSignal?.aborted) {
        return { error: "Command aborted" };
      }

      let resolvedCwd: string;
      try {
        resolvedCwd = await resolveWorkspacePath(workspaceRoot, cwd ?? ".");
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { error: `Invalid working directory: ${message}` };
      }

      if (abortSignal?.aborted) {
        return { error: "Command aborted" };
      }

      let timedOut = false;
      let aborted = false;
      let sigkillTimer: ReturnType<typeof setTimeout> | undefined;
      let pipeGraceTimer: ReturnType<typeof setTimeout> | undefined;
      let resolveCancelPipes: (() => void) | undefined;
      const cancelPipesPromise = new Promise<void>((resolve) => {
        resolveCancelPipes = resolve;
      });

      const invocation = resolveShellInvocation(command, {
        shell: options.shell,
      });
      const proc = Bun.spawn([...invocation.argv], {
        cwd: resolvedCwd,
        stdout: "pipe",
        stderr: "pipe",
        // POSIX: own process group so the whole tree can be signalled.
        // Windows: taskkill /T handles the tree (see sendSignal).
        detached: process.platform !== "win32",
      });

      const sendSignal = (signal: "SIGTERM" | "SIGKILL") => {
        if (process.platform === "win32") {
          if (proc.pid > 0) {
            try {
              // Terminate the shell and every process it spawned.
              Bun.spawnSync(
                ["taskkill", "/pid", String(proc.pid), "/t", "/f"],
                { stdout: "ignore", stderr: "ignore" },
              );
              return;
            } catch {
              // taskkill unavailable/failed; fall back to direct kill
            }
          }
          try {
            proc.kill();
          } catch {
            // Process may have already exited
          }
          return;
        }
        if (proc.pid > 0) {
          try {
            process.kill(-proc.pid, signal);
            return;
          } catch {
            // Process group may already be gone; fall back to direct kill
          }
        }
        try {
          proc.kill(signal);
        } catch {
          // Process may have already exited
        }
      };

      const killProcessTree = () => {
        sendSignal("SIGTERM");
        if (!sigkillTimer) {
          sigkillTimer = setTimeout(() => {
            sendSignal("SIGKILL");
          }, SIGKILL_GRACE_MS);
          sigkillTimer.unref?.();
        }
      };

      const onAbort = () => {
        aborted = true;
        killProcessTree();
      };

      const effectiveTimeout = Math.min(
        timeoutMs ?? defaultTimeout,
        MAX_TIMEOUT_MS,
      );
      const timer = setTimeout(() => {
        timedOut = true;
        killProcessTree();
      }, effectiveTimeout);

      abortSignal?.addEventListener("abort", onAbort, { once: true });
      if (abortSignal?.aborted && !aborted) {
        onAbort();
      }

      const exitPromise = proc.exited.then((code) => {
        if (timedOut || aborted) {
          pipeGraceTimer = setTimeout(() => {
            resolveCancelPipes?.();
          }, PIPE_CLOSE_GRACE_MS);
          pipeGraceTimer.unref?.();
        }
        return code;
      });

      try {
        const [stdout, stderr, exitCode] = await Promise.all([
          readStreamBounded(proc.stdout, MAX_OUTPUT_LENGTH, cancelPipesPromise),
          readStreamBounded(proc.stderr, MAX_OUTPUT_LENGTH, cancelPipesPromise),
          exitPromise,
        ]);

        if (aborted) {
          return { error: "Command aborted" };
        }

        const truncated = stdout.truncated || stderr.truncated;

        return {
          exitCode,
          stdout: stdout.value,
          stderr: stderr.value,
          ...(timedOut ? { timedOut } : {}),
          ...(truncated ? { truncated } : {}),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { error: `Command failed: ${message}` };
      } finally {
        clearTimeout(timer);
        if (sigkillTimer) clearTimeout(sigkillTimer);
        if (pipeGraceTimer) clearTimeout(pipeGraceTimer);
        resolveCancelPipes?.();
        abortSignal?.removeEventListener("abort", onAbort);
      }
    },
  });
}
