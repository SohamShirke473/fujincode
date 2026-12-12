import { lstat, readlink, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const MAX_SYMLINK_DEPTH = 40;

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

async function resolveCanonicalPath(
  candidatePath: string,
  depth = 0,
): Promise<string> {
  try {
    return await realpath(candidatePath);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      // Inspect dangling symlinks with lstat/readlink so targets outside the
      // workspace cannot masquerade as local paths.
      try {
        const stat = await lstat(candidatePath);
        if (stat.isSymbolicLink()) {
          if (depth >= MAX_SYMLINK_DEPTH) {
            const loopError = new Error(
              `Too many levels of symbolic links: ${candidatePath}`,
            ) as NodeJS.ErrnoException;
            loopError.code = "ELOOP";
            throw loopError;
          }
          const linkTarget = await readlink(candidatePath);
          const nextCandidate = resolve(dirname(candidatePath), linkTarget);
          return resolveCanonicalPath(nextCandidate, depth + 1);
        }
      } catch (lstatError) {
        if (
          typeof lstatError !== "object" ||
          lstatError === null ||
          !("code" in lstatError) ||
          lstatError.code !== "ENOENT"
        ) {
          throw lstatError;
        }
      }

      const parent = dirname(candidatePath);
      if (parent === candidatePath) {
        return candidatePath;
      }
      const canonicalParent = await resolveCanonicalPath(parent, depth);
      const leaf = relative(parent, candidatePath);
      return join(canonicalParent, leaf);
    }
    throw error;
  }
}

function isOutsideWorkspace(rel: string): boolean {
  return (
    rel === ".." ||
    rel.startsWith(`..${sep}`) ||
    rel.startsWith("../") ||
    rel.startsWith("..\\") ||
    isAbsolute(rel)
  );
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
  if (isOutsideWorkspace(rel)) {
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
