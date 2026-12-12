import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileTools } from "./index.ts";

const tempDirs: string[] = [];

const execCtx = { toolCallId: "test", messages: [], context: {} };

async function createTempWorkspace(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fujincode-tools-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("file and search tools (black-box)", () => {
  test("creates, reads, edits, and searches files inside a workspace", async () => {
    const workspace = await createTempWorkspace();
    const tools = createFileTools(workspace);

    // Write nested file + ignored dependency file
    const written = await tools.write_file.execute(
      {
        path: "src/app.ts",
        content: "const a = 1;\nconst b = 2;\nconst c = 1;\n",
      },
      execCtx,
    );
    expect(written).toMatchObject({ path: "src/app.ts", created: true });

    await tools.write_file.execute(
      { path: "node_modules/pkg/index.ts", content: "const a = 1;\n" },
      execCtx,
    );

    // Read line slice
    const slice = await tools.read_file.execute(
      { path: "src/app.ts", startLine: 2, endLine: 3 },
      execCtx,
    );
    expect(slice).toMatchObject({
      content: "2: const b = 2;\n3: const c = 1;",
      totalLines: 4,
    });

    // Ambiguous edit fails cleanly; unique edit succeeds
    const ambiguous = await tools.edit_file.execute(
      {
        path: "src/app.ts",
        oldText: "= 1;",
        newText: "= 9;",
        replaceAll: false,
      },
      execCtx,
    );
    expect("error" in ambiguous).toBe(true);

    const edited = await tools.edit_file.execute(
      {
        path: "src/app.ts",
        oldText: "const b = 2;",
        newText: "const b = 42;",
        replaceAll: false,
      },
      execCtx,
    );
    expect(edited).toEqual({ path: "src/app.ts", replacements: 1 });

    // Search skips node_modules for both glob listing and content search
    const listed = await tools.search_files.execute(
      { glob: "**/*.ts", isRegex: false, maxResults: 50 },
      execCtx,
    );
    expect(listed).toEqual({ files: ["src/app.ts"] });

    const found = await tools.search_files.execute(
      { query: "b = 42", isRegex: false, maxResults: 50 },
      execCtx,
    );
    expect(found).toEqual({
      matches: [{ path: "src/app.ts", line: 2, text: "const b = 42;" }],
    });
  });

  test("blocks path traversal and symlink escapes outside the workspace", async () => {
    const workspace = await createTempWorkspace();
    const outside = await createTempWorkspace();
    const secretFile = join(outside, "secret.txt");
    await Bun.write(secretFile, "top-secret");
    await symlink(secretFile, join(workspace, "leak.txt"));

    const tools = createFileTools(workspace);

    const readEscape = await tools.read_file.execute(
      { path: "../secret.txt" },
      execCtx,
    );
    const readSymlink = await tools.read_file.execute(
      { path: "leak.txt" },
      execCtx,
    );
    const writeEscape = await tools.write_file.execute(
      { path: "../pwn.txt", content: "nope" },
      execCtx,
    );
    const editEscape = await tools.edit_file.execute(
      { path: "leak.txt", oldText: "top", newText: "no", replaceAll: false },
      execCtx,
    );
    const searchEscape = await tools.search_files.execute(
      { query: "top-secret", isRegex: false, maxResults: 50 },
      execCtx,
    );

    expect("error" in readEscape).toBe(true);
    expect("error" in readSymlink).toBe(true);
    expect("error" in writeEscape).toBe(true);
    expect("error" in editEscape).toBe(true);
    expect(searchEscape).toEqual({ matches: [] });
  });
});
