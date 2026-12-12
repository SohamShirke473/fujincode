#!/usr/bin/env bun
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { createDb, listSessionsByWorkspace } from "@fujincode/db";
import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { RouterProvider } from "react-router";
import { parseCliArgs } from "./cli.ts";
import { createAppRouter } from "./router.tsx";

// Prevent AI SDK and Node/Bun warnings from writing raw stderr text over the OpenTUI screen
(globalThis as { AI_SDK_LOG_WARNINGS?: boolean }).AI_SDK_LOG_WARNINGS = false;
process.on("warning", () => {});

const parsed = parseCliArgs(process.argv.slice(2));

if (parsed.action === "version" || parsed.action === "help") {
  console.log(parsed.text);
  process.exit(0);
}

if (parsed.action === "error") {
  console.error(parsed.message);
  process.exit(1);
}

const targetDir = parsed.workspaceDir ?? process.cwd();
if (parsed.workspaceDir) {
  process.chdir(parsed.workspaceDir);
}

let initialEntries: string[] | undefined;
if (parsed.continueLast) {
  let canonicalWorkspace = resolve(targetDir);
  try {
    canonicalWorkspace = realpathSync(canonicalWorkspace);
  } catch {
    // Keep resolved path
  }
  const { db, sqlite } = createDb();
  try {
    const latest = listSessionsByWorkspace(db, canonicalWorkspace, 1)[0];
    if (latest) {
      initialEntries = [`/sessions/${latest.id}`];
    }
  } finally {
    sqlite.close();
  }
}

const router = createAppRouter({
  initialEntries,
  workspaceRoot: targetDir,
  initialProviderId: parsed.initialProviderId,
  initialModelId: parsed.initialModelId,
});
const renderer = await createCliRenderer({ exitOnCtrlC: false });

createRoot(renderer).render(<RouterProvider router={router} />);
