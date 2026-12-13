import type { AgentId } from "@fujincode/shared";
import {
  formatInstructionsForPrompt,
  type InstructionFile,
} from "../instructions/index.ts";
import { formatSkillsForPrompt, type Skill } from "../skills/index.ts";
import { describeShell } from "../tools/shell.ts";

export interface SystemPromptOptions {
  readonly agent: AgentId;
  readonly workspaceRoot: string;
  readonly skills?: readonly Skill[];
  readonly instructionFiles?: readonly InstructionFile[];
}

export function buildSystemPrompt({
  agent,
  workspaceRoot,
  skills = [],
  instructionFiles = [],
}: SystemPromptOptions): string {
  const base = [
    "You are FujinCode, a concise and practical AI coding assistant running inside the user's terminal.",
    `Workspace root: ${workspaceRoot}`,
    `Shell: ${describeShell()}.`,
    "All file paths are relative to the workspace root and restricted to this workspace.",
    "Use search_files and read_file to inspect the codebase before making assumptions.",
    "Use web_search and web_fetch when you need external documentation or references.",
  ];
  const instructionsSection = formatInstructionsForPrompt(instructionFiles);
  if (instructionsSection) base.push(instructionsSection);
  const skillsSection = formatSkillsForPrompt(skills);
  if (skillsSection) base.push(skillsSection);

  if (agent === "plan") {
    return [
      ...base,
      "Mode: PLAN (read-only). You cannot modify files or run shell commands.",
      "Inspect the codebase and present a clear, step-by-step implementation plan with exact file paths.",
    ].join("\n\n");
  }

  return [
    ...base,
    "Mode: BUILD. You can read, write, edit, search files, browse the web, and execute shell commands.",
    "Prefer targeted edit_file updates over rewriting entire files with write_file.",
    "If a bash command is denied by the user or policy, do not retry the same command; explain what happened and suggest an alternative.",
    "Verify changes (for example by running tests or typechecks) when appropriate.",
  ].join("\n\n");
}
