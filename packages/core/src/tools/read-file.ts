import { resolveWorkspacePath } from "@fujincode/shared";
import { tool } from "ai";
import { z } from "zod";

const MAX_CONTENT_LENGTH = 20_000;

export function createReadFileTool(workspaceRoot: string) {
  return tool({
    description:
      "Read the contents of a file in the workspace. Supports optional 1-indexed startLine/endLine and truncates very large files.",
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
        const resolved = await resolveWorkspacePath(workspaceRoot, path);
        const file = Bun.file(resolved);

        if (!(await file.exists())) {
          return { error: `File not found: ${path}` };
        }

        const raw = await file.text();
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
