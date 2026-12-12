import { join, relative } from "node:path";
import {
  isWithinWorkspace,
  resolveWorkspacePath,
  resolveWorkspaceRoot,
} from "@fujincode/shared";
import { tool } from "ai";
import { z } from "zod";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  ".next",
  "build",
  "coverage",
]);
const MAX_FILE_BYTES = 1024 * 1024;
const BINARY_PROBE_BYTES = 8192;
const MAX_LINE_LENGTH = 300;
const MAX_REGEX_LENGTH = 500;

function isIgnored(relPath: string): boolean {
  return relPath.split(/[\\/]/).some((part) => IGNORED_DIRS.has(part));
}

export function createSearchFilesTool(workspaceRoot: string) {
  return tool({
    description:
      "Search for files by glob pattern or search file contents by text/regex inside the workspace. Omit query to list matching files.",
    inputSchema: z.object({
      path: z
        .string()
        .optional()
        .describe("Optional subdirectory inside the workspace"),
      glob: z
        .string()
        .optional()
        .describe('Glob pattern for file paths (e.g. "**/*.ts")'),
      query: z
        .string()
        .optional()
        .describe("Optional text or regex to search inside files"),
      isRegex: z
        .boolean()
        .optional()
        .default(false)
        .describe("Treat query as a regex instead of plain text"),
      maxResults: z
        .number()
        .int()
        .positive()
        .max(200)
        .optional()
        .default(50)
        .describe("Maximum number of files or matches to return"),
    }),
    execute: async (
      { path, glob, query, isRegex, maxResults },
      { abortSignal },
    ) => {
      try {
        if (abortSignal?.aborted) {
          return { error: "Search aborted" };
        }

        const root = await resolveWorkspaceRoot(workspaceRoot);
        const searchDir = await resolveWorkspacePath(root, path ?? ".");
        const scanner = new Bun.Glob(glob ?? "**/*");

        if (!query) {
          const files: string[] = [];
          let truncated = false;

          for await (const entry of scanner.scan({
            cwd: searchDir,
            onlyFiles: true,
            dot: true,
          })) {
            if (abortSignal?.aborted) {
              return { error: "Search aborted" };
            }
            if (isIgnored(entry)) continue;
            const fullPath = join(searchDir, entry);
            if (!(await isWithinWorkspace(root, fullPath))) continue;

            if (files.length >= maxResults) {
              truncated = true;
              break;
            }
            files.push(relative(root, fullPath).replaceAll("\\", "/"));
          }

          files.sort();
          return { files, ...(truncated ? { truncated } : {}) };
        }

        if (isRegex && query.length > MAX_REGEX_LENGTH) {
          return {
            error: `Regex query too long (${query.length} chars, max ${MAX_REGEX_LENGTH})`,
          };
        }

        const regex = isRegex ? new RegExp(query, "i") : null;
        const needle = query.toLowerCase();
        const matches: Array<{ path: string; line: number; text: string }> = [];
        let truncated = false;

        for await (const entry of scanner.scan({
          cwd: searchDir,
          onlyFiles: true,
          dot: true,
        })) {
          if (abortSignal?.aborted) {
            return { error: "Search aborted" };
          }
          if (isIgnored(entry)) continue;
          const fullPath = join(searchDir, entry);
          if (!(await isWithinWorkspace(root, fullPath))) continue;

          let text: string;
          try {
            const file = Bun.file(fullPath);
            if (file.size > MAX_FILE_BYTES) continue;

            const probe = new Uint8Array(
              await file.slice(0, BINARY_PROBE_BYTES).arrayBuffer(),
            );
            if (probe.includes(0)) continue;

            text = await file.text();
            if (text.includes("\0")) continue;
          } catch {
            // Skip files that cannot be read or disappeared during scan
            continue;
          }

          const relPath = relative(root, fullPath).replaceAll("\\", "/");
          const lines = text.split(/\r?\n/);

          for (let i = 0; i < lines.length; i++) {
            if (i % 1000 === 0 && abortSignal?.aborted) {
              return { error: "Search aborted" };
            }
            const line = lines[i] ?? "";
            const hit = regex
              ? regex.test(line)
              : line.toLowerCase().includes(needle);
            if (!hit) continue;

            if (matches.length >= maxResults) {
              truncated = true;
              return { matches, truncated };
            }

            matches.push({
              path: relPath,
              line: i + 1,
              text:
                line.length > MAX_LINE_LENGTH
                  ? `${line.slice(0, MAX_LINE_LENGTH)}...`
                  : line,
            });
          }
        }

        return { matches, ...(truncated ? { truncated } : {}) };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { error: `Search failed: ${message}` };
      }
    },
  });
}
