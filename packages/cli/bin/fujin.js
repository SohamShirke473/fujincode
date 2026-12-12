#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const binDir = dirname(fileURLToPath(import.meta.url));
const distEntry = join(binDir, "..", "dist", "index.js");
const srcEntry = join(binDir, "..", "src", "index.tsx");

if (existsSync(distEntry)) {
  await import(distEntry);
} else {
  await import(srcEntry);
}
