import { resolveWorkspacePath } from "@fujincode/shared";
import { tool } from "ai";
import { z } from "zod";
import { createUnifiedDiff } from "./diff.ts";

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const BINARY_PROBE_BYTES = 8192;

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

        if (file.size > MAX_FILE_BYTES) {
          return {
            error: `File too large to edit (${file.size} bytes, max ${MAX_FILE_BYTES} bytes): ${path}`,
          };
        }

        const probe = new Uint8Array(
          await file.slice(0, BINARY_PROBE_BYTES).arrayBuffer(),
        );
        if (probe.includes(0)) {
          return { error: `Cannot edit binary file: ${path}` };
        }

        const current = await file.text();
        if (current.includes("\0")) {
          return { error: `Cannot edit binary file: ${path}` };
        }
        // CRLF tolerance: models usually emit \n, but Windows-authored files
        // are often \r\n. Retry the match/new text in the file's own EOL.
        let searchText = oldText;
        let replacementText = newText;
        if (!current.includes(oldText) && current.includes("\r\n")) {
          const crlfOld = oldText.replace(/\r?\n/g, "\r\n");
          if (current.includes(crlfOld)) {
            searchText = crlfOld;
            replacementText = newText.replace(/\r?\n/g, "\r\n");
          }
        }
        const parts = current.split(searchText);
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
          ? parts.join(replacementText)
          : `${parts[0]}${replacementText}${parts.slice(1).join(searchText)}`;

        await Bun.write(resolved, updated);
        const patch = createUnifiedDiff(path, current, updated);

        return {
          path,
          replacements: replaceAll ? occurrences : 1,
          diff: patch.diff,
          additions: patch.additions,
          deletions: patch.deletions,
          ...(patch.truncated ? { diffTruncated: true } : {}),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { error: `Failed to edit file: ${message}` };
      }
    },
  });
}
