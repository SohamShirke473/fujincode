import { resolveWorkspacePath } from "@fujincode/shared";
import { tool } from "ai";
import { z } from "zod";

export function createEditFileTool(workspaceRoot: string) {
  return tool({
    description:
      "Edit an existing file by replacing an exact text match. Fails if oldText is missing or matches multiple times unless replaceAll is true.",
    inputSchema: z.object({
      path: z.string().min(1).describe("Relative path to the file to edit"),
      oldText: z.string().min(1).describe("Exact text to find and replace"),
      newText: z.string().describe("Replacement text"),
      replaceAll: z
        .boolean()
        .optional()
        .default(false)
        .describe(
          "Replace all occurrences instead of requiring a single match",
        ),
    }),
    execute: async ({ path, oldText, newText, replaceAll }) => {
      try {
        const resolved = await resolveWorkspacePath(workspaceRoot, path);
        const file = Bun.file(resolved);

        if (!(await file.exists())) {
          return { error: `File not found: ${path}` };
        }

        const current = await file.text();
        const parts = current.split(oldText);
        const occurrences = parts.length - 1;

        if (occurrences === 0) {
          return { error: `Target text not found in ${path}` };
        }
        if (occurrences > 1 && !replaceAll) {
          return {
            error: `Target text matched ${occurrences} times in ${path}. Provide more context or set replaceAll: true.`,
          };
        }

        const updated = replaceAll
          ? parts.join(newText)
          : `${parts[0]}${newText}${parts.slice(1).join(oldText)}`;

        await Bun.write(resolved, updated);
        return { path, replacements: replaceAll ? occurrences : 1 };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { error: `Failed to edit file: ${message}` };
      }
    },
  });
}
