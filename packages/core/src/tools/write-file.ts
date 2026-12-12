import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { resolveWorkspacePath } from "@fujincode/shared";
import { tool } from "ai";
import { z } from "zod";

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
        const created = !(await Bun.file(resolved).exists());

        await mkdir(dirname(resolved), { recursive: true });
        await Bun.write(resolved, content);

        return { path, created, bytesWritten: Buffer.byteLength(content) };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { error: `Failed to write file: ${message}` };
      }
    },
  });
}
