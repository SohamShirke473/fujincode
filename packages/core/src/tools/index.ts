import { createEditFileTool } from "./edit-file.ts";
import { createReadFileTool } from "./read-file.ts";
import { createSearchFilesTool } from "./search-files.ts";
import { createWriteFileTool } from "./write-file.ts";

export { type BashToolOptions, createBashTool } from "./bash.ts";
export { createEditFileTool } from "./edit-file.ts";
export { createReadFileTool } from "./read-file.ts";
export { createSearchFilesTool } from "./search-files.ts";
export { createWriteFileTool } from "./write-file.ts";

export function createFileTools(workspaceRoot: string) {
  return {
    read_file: createReadFileTool(workspaceRoot),
    write_file: createWriteFileTool(workspaceRoot),
    edit_file: createEditFileTool(workspaceRoot),
    search_files: createSearchFilesTool(workspaceRoot),
  };
}
