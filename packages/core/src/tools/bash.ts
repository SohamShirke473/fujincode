import { resolveWorkspacePath } from "@fujincode/shared";
import { tool } from "ai";
import { z } from "zod";
import type { BashPermissionPolicy } from "../permissions/bash-policy.ts";

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_LENGTH = 20_000;

export interface BashToolOptions {
  readonly policy?: BashPermissionPolicy;
  readonly defaultTimeoutMs?: number;
}

function truncateOutput(text: string): { value: string; truncated: boolean } {
  if (text.length <= MAX_OUTPUT_LENGTH) {
    return { value: text, truncated: false };
  }
  return { value: text.slice(0, MAX_OUTPUT_LENGTH), truncated: true };
}

export function createBashTool(
  workspaceRoot: string,
  options: BashToolOptions = {},
) {
  const defaultTimeout = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;

  return tool({
    description:
      "Execute a shell command inside the workspace. Returns exitCode, stdout, and stderr.",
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

      let timedOut = false;
      let aborted = false;

      const proc = Bun.spawn(["sh", "-c", command], {
        cwd: resolvedCwd,
        stdout: "pipe",
        stderr: "pipe",
      });

      const onAbort = () => {
        aborted = true;
        proc.kill();
      };

      const effectiveTimeout = Math.min(
        timeoutMs ?? defaultTimeout,
        MAX_TIMEOUT_MS,
      );
      const timer = setTimeout(() => {
        timedOut = true;
        proc.kill();
      }, effectiveTimeout);

      abortSignal?.addEventListener("abort", onAbort, { once: true });

      try {
        const [rawStdout, rawStderr, exitCode] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);

        if (aborted) {
          return { error: "Command aborted" };
        }

        const stdout = truncateOutput(rawStdout);
        const stderr = truncateOutput(rawStderr);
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
        abortSignal?.removeEventListener("abort", onAbort);
      }
    },
  });
}
