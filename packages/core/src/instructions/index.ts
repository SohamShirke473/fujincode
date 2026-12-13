import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export interface InstructionFile {
  readonly path: string;
  readonly content: string;
  readonly source: "user" | "project";
}

export interface DiscoverInstructionsOptions {
  readonly workspaceRoot: string;
  /** Defaults to the OS home directory. Pass `null` to skip user-level instructions. */
  readonly homeDir?: string | null;
}

const MAX_FILE_CHARS = 20_000;

async function readIfExists(path: string): Promise<string | null> {
  try {
    const file = Bun.file(path);
    if (!(await file.exists())) return null;
    const text = (await file.text()).trim();
    return text ? text.slice(0, MAX_FILE_CHARS) : null;
  } catch {
    return null;
  }
}

/**
 * Finds AGENTS.md files: `~/.agents/AGENTS.md` (user), then every AGENTS.md from
 * the git root (or filesystem root) down to the workspace root. Ordered from
 * most general to most specific.
 */
export async function discoverInstructions(
  options: DiscoverInstructionsOptions,
): Promise<InstructionFile[]> {
  const home = options.homeDir === undefined ? homedir() : options.homeDir;
  const result: InstructionFile[] = [];

  if (home) {
    const path = join(home, ".agents", "AGENTS.md");
    const content = await readIfExists(path);
    if (content) result.push({ path, content, source: "user" });
  }

  const dirs: string[] = [];
  let dir = resolve(options.workspaceRoot);
  while (true) {
    dirs.unshift(dir);
    if (
      await stat(join(dir, ".git")).then(
        () => true,
        () => false,
      )
    )
      break;
    const parent = dirname(dir);
    if (parent === dir || parent === home) break;
    dir = parent;
  }
  for (const d of dirs) {
    const path = join(d, "AGENTS.md");
    const content = await readIfExists(path);
    if (content) result.push({ path, content, source: "project" });
  }
  return result;
}

export function formatInstructionsForPrompt(
  files: readonly InstructionFile[],
): string {
  if (files.length === 0) return "";
  const blocks = files.map(
    (f) => `<instructions path="${f.path}">\n${f.content}\n</instructions>`,
  );
  return [
    "The user's AGENTS.md instructions apply to this workspace. Follow them (more specific files take precedence).",
    ...blocks,
  ].join("\n\n");
}
