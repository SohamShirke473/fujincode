import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

export class WorkspaceBoundaryError extends Error {
  readonly workspaceRoot: string;
  readonly targetPath: string;

  constructor(workspaceRoot: string, targetPath: string) {
    super(
      `Path "${targetPath}" resolves outside the workspace root "${workspaceRoot}"`,
    );
    this.name = "WorkspaceBoundaryError";
    this.workspaceRoot = workspaceRoot;
    this.targetPath = targetPath;
  }
}

/**
 * Resolves the canonical filesystem path for the workspace launch directory.
 */
export async function resolveWorkspaceRoot(
  cwd: string = process.cwd(),
): Promise<string> {
  return realpath(resolve(cwd));
}

async function resolveCanonicalPath(candidatePath: string): Promise<string> {
  try {
    return await realpath(candidatePath);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      const parent = dirname(candidatePath);
      if (parent === candidatePath) {
        return candidatePath;
      }
      const canonicalParent = await resolveCanonicalPath(parent);
      const leaf = relative(parent, candidatePath);
      return join(canonicalParent, leaf);
    }
    throw error;
  }
}

/**
 * Resolves `targetPath` relative to `workspaceRoot`, follows symlinks, and
 * throws `WorkspaceBoundaryError` if the resulting path escapes `workspaceRoot`.
 */
export async function resolveWorkspacePath(
  workspaceRoot: string,
  targetPath: string,
): Promise<string> {
  const canonicalRoot = await resolveWorkspaceRoot(workspaceRoot);
  const candidate = resolve(canonicalRoot, targetPath);
  const canonicalTarget = await resolveCanonicalPath(candidate);

  const rel = relative(canonicalRoot, canonicalTarget);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new WorkspaceBoundaryError(canonicalRoot, targetPath);
  }

  return canonicalTarget;
}

export async function isWithinWorkspace(
  workspaceRoot: string,
  targetPath: string,
): Promise<boolean> {
  try {
    await resolveWorkspacePath(workspaceRoot, targetPath);
    return true;
  } catch (error) {
    if (error instanceof WorkspaceBoundaryError) {
      return false;
    }
    throw error;
  }
}
