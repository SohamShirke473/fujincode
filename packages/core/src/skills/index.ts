import { readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export type SkillSource = "project" | "user";

export interface Skill {
  readonly name: string;
  readonly description: string;
  /** Absolute path of the skill directory. */
  readonly directory: string;
  /** Absolute path of the SKILL.md file. */
  readonly filePath: string;
  readonly source: SkillSource;
}

export interface DiscoverSkillsOptions {
  readonly workspaceRoot: string;
  /** Defaults to the OS home directory. Pass `null` to skip user-level skills. */
  readonly homeDir?: string | null;
}

export interface ParsedSkillFile {
  readonly name: string;
  readonly description: string;
  readonly body: string;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const SKILL_NAME = /^[a-z0-9][a-z0-9_-]*$/i;
const MAX_DESCRIPTION_LENGTH = 1024;

/** Parses a SKILL.md file. Returns `null` when frontmatter is missing or invalid. */
export function parseSkillFile(raw: string): ParsedSkillFile | null {
  const match = FRONTMATTER.exec(raw.replace(/^\uFEFF/, ""));
  if (!match) return null;

  let meta: unknown;
  try {
    meta = Bun.YAML.parse(match[1] ?? "");
  } catch {
    return null;
  }
  if (typeof meta !== "object" || meta === null) return null;

  const { name, description } = meta as Record<string, unknown>;
  if (typeof name !== "string" || typeof description !== "string") return null;
  const trimmedName = name.trim();
  const trimmedDescription = description.trim();
  if (!SKILL_NAME.test(trimmedName) || !trimmedDescription) return null;

  return {
    name: trimmedName,
    description: trimmedDescription.slice(0, MAX_DESCRIPTION_LENGTH),
    body: (match[2] ?? "").trim(),
  };
}

async function scanRoot(root: string, source: SkillSource): Promise<Skill[]> {
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return [];
  }

  const skills: Skill[] = [];
  for (const entry of entries.sort()) {
    const filePath = join(root, entry, "SKILL.md");
    const file = Bun.file(filePath);
    if (!(await file.exists())) continue;
    try {
      const parsed = parseSkillFile(await file.text());
      if (!parsed) continue;
      skills.push({
        name: parsed.name,
        description: parsed.description,
        directory: await realpath(join(root, entry)),
        filePath,
        source,
      });
    } catch {
      // Skip unreadable skills.
    }
  }
  return skills;
}

/**
 * Discovers skills in `<workspace>/.agents/skills` and `~/.agents/skills`.
 * Project skills win over user skills with the same name.
 */
export async function discoverSkills(
  options: DiscoverSkillsOptions,
): Promise<Skill[]> {
  const home = options.homeDir === undefined ? homedir() : options.homeDir;
  const [project, user] = await Promise.all([
    scanRoot(join(options.workspaceRoot, ".agents", "skills"), "project"),
    home ? scanRoot(join(home, ".agents", "skills"), "user") : [],
  ]);

  const byName = new Map<string, Skill>();
  for (const skill of [...project, ...user]) {
    if (!byName.has(skill.name)) byName.set(skill.name, skill);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Reads a skill's markdown body (without frontmatter). */
export async function readSkillBody(skill: Skill): Promise<string | null> {
  try {
    const parsed = parseSkillFile(await Bun.file(skill.filePath).text());
    return parsed?.body ?? null;
  } catch {
    return null;
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Renders the system-prompt section advertising available skills. */
export function formatSkillsForPrompt(skills: readonly Skill[]): string {
  if (skills.length === 0) return "";
  const items = skills
    .map(
      (s) =>
        `  <skill>\n    <name>${escapeXml(s.name)}</name>\n    <description>${escapeXml(s.description)}</description>\n  </skill>`,
    )
    .join("\n");
  return [
    "Skills provide specialized instructions. When the task matches a skill's description, call the load_skill tool with its name BEFORE doing the work, then follow its instructions. Files referenced by a skill are relative to its directory and can be read with read_file.",
    `<available_skills>\n${items}\n</available_skills>`,
  ].join("\n\n");
}
