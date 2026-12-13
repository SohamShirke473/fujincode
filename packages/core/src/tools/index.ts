import type { AgentId } from "@fujincode/shared";
import type { Skill } from "../skills/index.ts";
import { type BashToolOptions, createBashTool } from "./bash.ts";
import { createEditFileTool } from "./edit-file.ts";
import { createLoadSkillTool } from "./load-skill.ts";
import { createReadFileTool } from "./read-file.ts";
import { createSearchFilesTool } from "./search-files.ts";
import { createWebFetchTool, type WebFetchToolOptions } from "./web-fetch.ts";
import {
  createWebSearchTool,
  type WebSearchToolOptions,
} from "./web-search.ts";
import { createWriteFileTool } from "./write-file.ts";

export {
  type BashToolOptions,
  createBashTool,
  resolveShellInvocation,
  type ShellInvocation,
} from "./bash.ts";
export { createUnifiedDiff, type UnifiedDiffResult } from "./diff.ts";
export { createEditFileTool } from "./edit-file.ts";
export { createLoadSkillTool } from "./load-skill.ts";
export { createReadFileTool } from "./read-file.ts";
export { createSearchFilesTool } from "./search-files.ts";
export { describeShell, type ShellKind } from "./shell.ts";
export {
  createWebFetchTool,
  htmlToText,
  type WebFetchToolOptions,
} from "./web-fetch.ts";
export {
  createWebSearchTool,
  type WebSearchAdapter,
  type WebSearchResult,
  type WebSearchToolOptions,
} from "./web-search.ts";
export { createWriteFileTool } from "./write-file.ts";

export interface CodingToolsOptions {
  readonly agent?: AgentId;
  readonly bash?: BashToolOptions;
  readonly webFetch?: WebFetchToolOptions;
  readonly webSearch?: WebSearchToolOptions;
  readonly skills?: readonly Skill[];
}

export function createFileTools(workspaceRoot: string) {
  return {
    read_file: createReadFileTool(workspaceRoot),
    write_file: createWriteFileTool(workspaceRoot),
    edit_file: createEditFileTool(workspaceRoot),
    search_files: createSearchFilesTool(workspaceRoot),
  };
}

export function createReadOnlyTools(
  workspaceRoot: string,
  options: Pick<CodingToolsOptions, "webFetch" | "webSearch" | "skills"> = {},
) {
  const skills = options.skills ?? [];
  return {
    read_file: createReadFileTool(
      workspaceRoot,
      skills.map((s) => s.directory),
    ),
    ...(skills.length > 0 ? { load_skill: createLoadSkillTool(skills) } : {}),
    search_files: createSearchFilesTool(workspaceRoot),
    web_fetch: createWebFetchTool(options.webFetch),
    web_search: createWebSearchTool(options.webSearch),
  };
}

export function createBuildTools(
  workspaceRoot: string,
  options: Omit<CodingToolsOptions, "agent"> = {},
) {
  return {
    ...createReadOnlyTools(workspaceRoot, options),
    write_file: createWriteFileTool(workspaceRoot),
    edit_file: createEditFileTool(workspaceRoot),
    bash: createBashTool(workspaceRoot, options.bash),
  };
}

export function createCodingTools(
  workspaceRoot: string,
  options: CodingToolsOptions = {},
) {
  if (options.agent === "plan") {
    return createReadOnlyTools(workspaceRoot, options);
  }
  return createBuildTools(workspaceRoot, options);
}
