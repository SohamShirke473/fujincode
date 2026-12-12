#!/usr/bin/env bun
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { buildBinary } from "./build-bin.ts";

const installDir =
  process.env.FUJIN_INSTALL_DIR ?? join(homedir(), ".local", "bin");
mkdirSync(installDir, { recursive: true });

const { outfile, spec } = await buildBinary({ releaseLayout: false });

const primaryDest = join(installDir, spec.binaryName);
copyFileSync(outfile, primaryDest);
if (process.platform !== "win32") {
  chmodSync(primaryDest, 0o755);
}

if (process.platform !== "win32") {
  const aliasDest = join(installDir, "fujincode");
  try {
    lstatSync(aliasDest);
    unlinkSync(aliasDest);
  } catch {
    // Alias does not exist yet
  }
  symlinkSync(spec.binaryName, aliasDest);
}

console.log(`Installed fujin -> ${primaryDest}`);
if (process.platform !== "win32") {
  console.log(`Linked fujincode -> ${join(installDir, "fujincode")}`);
}

const pathEntries = (process.env.PATH ?? "").split(":");
if (!pathEntries.includes(installDir) && existsSync(primaryDest)) {
  console.log("");
  console.log(`Note: ${installDir} is not in your PATH.`);
  console.log(`Add this to your shell profile (~/.zshrc or ~/.bashrc):`);
  console.log(`  export PATH="${installDir}:$PATH"`);
}
