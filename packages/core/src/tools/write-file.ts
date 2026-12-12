import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { resolveWorkspacePath } from "@fujincode/shared";
import { tool } from "ai";
import { z } from "zod";
import { createUnifiedDiff, splitLines } from "./diff.ts";

export function createWriteFileTool(workspaceRoot: string) {
  return tool({
    description:
      "Create a new file or overwrite an existing file in the workspace. Parent directories are created automatically.",
    inputSchema: z.object({
      path: z.string().min(1).describe("Relative path to the file to write"),
      content: z.string().describe("Full file content to write"),
    }),
    execute: async ({ path, content }) => {
      try {
        const resolved = await resolveWorkspacePath(workspaceRoot, path);
        const file = Bun.file(resolved);
        const existed = await file.exists();
        const previous = existed ? await file.text() : "";

        await mkdir(dirname(resolved), { recursive: true });
        await Bun.write(resolved, content);

        const bytesWritten = Buffer.byteLength(content);
        if (!existed) {
          return {
            path,
            created: true,
            bytesWritten,
            additions: splitLines(content).length,
            deletions: 0,
          };
        }

        const patch = createUnifiedDiff(path, previous, content);
        return {
          path,
          created: false,
          bytesWritten,
          diff: patch.diff,
          additions: patch.additions,
          deletions: patch.deletions,
          ...(patch.truncated ? { diffTruncated: true } : {}),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { error: `Failed to write file: ${message}` };
      }
    },
  });
}
