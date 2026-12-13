import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { resolveWorkspacePath } from "@fujincode/shared";
import { tool } from "ai";
import { z } from "zod";

const MAX_CONTENT_LENGTH = 20_000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const BINARY_PROBE_BYTES = 8192;

async function hasNullBytePrefix(
  file: ReturnType<typeof Bun.file>,
): Promise<boolean> {
  const probe = new Uint8Array(
    await file.slice(0, BINARY_PROBE_BYTES).arrayBuffer(),
  );
  return probe.includes(0);
}

/**
 * Resolves an absolute path inside one of `roots` (e.g. skill directories that
 * live outside the workspace). Returns `null` when it is not inside any root.
 */
async function resolveInRoots(
  roots: readonly string[],
  path: string,
): Promise<string | null> {
  if (!isAbsolute(path)) return null;
  let canonical: string;
  try {
    canonical = await realpath(resolve(path));
  } catch {
    return null;
  }
  for (const root of roots) {
    const rel = relative(root, canonical);
    if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) {
      return canonical;
    }
  }
  return null;
}

export function createReadFileTool(
  workspaceRoot: string,
  extraReadRoots: readonly string[] = [],
) {
  return tool({
    description:
      "Read the contents of a file in the workspace (or an absolute path inside a loaded skill directory). Supports optional 1-indexed startLine/endLine and truncates very large files.",
    inputSchema: z.object({
      path: z.string().min(1).describe("Relative path to the file to read"),
      startLine: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Optional 1-indexed start line"),
      endLine: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Optional 1-indexed end line (inclusive)"),
    }),
    execute: async ({ path, startLine, endLine }) => {
      try {
        const resolved =
          (await resolveInRoots(extraReadRoots, path)) ??
          (await resolveWorkspacePath(workspaceRoot, path));
        const file = Bun.file(resolved);

        if (!(await file.exists())) {
          return { error: `File not found: ${path}` };
        }

        if (file.size > MAX_FILE_BYTES) {
          return {
            error: `File too large to read (${file.size} bytes, max ${MAX_FILE_BYTES} bytes): ${path}`,
          };
        }

        if (await hasNullBytePrefix(file)) {
          return { error: `Cannot read binary file: ${path}` };
        }

        const raw = await file.text();
        if (raw.includes("\0")) {
          return { error: `Cannot read binary file: ${path}` };
        }
        let content = raw;
        let totalLines: number | undefined;

        if (startLine !== undefined || endLine !== undefined) {
          const lines = raw.split(/\r?\n/);
          totalLines = lines.length;
          const start = Math.max(1, startLine ?? 1);
          const end = Math.min(lines.length, endLine ?? lines.length);
          content = lines
            .slice(start - 1, end)
            .map((line, i) => `${start + i}: ${line}`)
            .join("\n");
        }

        if (content.length > MAX_CONTENT_LENGTH) {
          return {
            content: content.slice(0, MAX_CONTENT_LENGTH),
            truncated: true,
            totalLength: content.length,
            ...(totalLines !== undefined ? { totalLines } : {}),
          };
        }

        return {
          content,
          ...(totalLines !== undefined ? { totalLines } : {}),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { error: `Failed to read file: ${message}` };
      }
    },
  });
}
