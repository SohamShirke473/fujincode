import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isWithinWorkspace,
  resolveWorkspacePath,
  resolveWorkspaceRoot,
  WorkspaceBoundaryError,
} from "./workspace.ts";

let rootDir = "";
let outsideDir = "";

beforeEach(async () => {
  rootDir = await mkdtemp(join(tmpdir(), "fujin-ws-root-"));
  outsideDir = await mkdtemp(join(tmpdir(), "fujin-ws-out-"));
});

afterEach(async () => {
  await rm(rootDir, { recursive: true, force: true });
  await rm(outsideDir, { recursive: true, force: true });
});

test("allows existing files and non-existent nested paths inside workspace", async () => {
  const canonicalRoot = await resolveWorkspaceRoot(rootDir);
  await writeFile(join(rootDir, "hello.txt"), "hi");

  const existing = await resolveWorkspacePath(rootDir, "hello.txt");
  expect(existing).toBe(join(canonicalRoot, "hello.txt"));

  const nested = await resolveWorkspacePath(rootDir, "src/new/file.ts");
  expect(nested).toBe(join(canonicalRoot, "src/new/file.ts"));
});

test("rejects parent directory traversal and absolute paths outside workspace", async () => {
  await expect(
    resolveWorkspacePath(rootDir, "../secret.txt"),
  ).rejects.toBeInstanceOf(WorkspaceBoundaryError);

  await expect(
    resolveWorkspacePath(rootDir, outsideDir),
  ).rejects.toBeInstanceOf(WorkspaceBoundaryError);

  expect(await isWithinWorkspace(rootDir, "../secret.txt")).toBe(false);
});

test("rejects symlinks pointing outside workspace", async () => {
  const secretFile = join(outsideDir, "secret.txt");
  await writeFile(secretFile, "top-secret");

  const escapeLink = join(rootDir, "escape.txt");
  await symlink(secretFile, escapeLink);

  await expect(
    resolveWorkspacePath(rootDir, "escape.txt"),
  ).rejects.toBeInstanceOf(WorkspaceBoundaryError);

  expect(await isWithinWorkspace(rootDir, "escape.txt")).toBe(false);
});

test("rejects dangling symlinks targeting outside workspace and allows '..'-prefixed local names", async () => {
  const canonicalRoot = await resolveWorkspaceRoot(rootDir);
  const danglingOutside = join(rootDir, "dangling-escape.txt");
  await symlink(join(outsideDir, "future-secret.txt"), danglingOutside);

  await expect(
    resolveWorkspacePath(rootDir, "dangling-escape.txt"),
  ).rejects.toBeInstanceOf(WorkspaceBoundaryError);
  expect(await isWithinWorkspace(rootDir, "dangling-escape.txt")).toBe(false);

  const dotDotFile = await resolveWorkspacePath(rootDir, "..env");
  expect(dotDotFile).toBe(join(canonicalRoot, "..env"));
});
