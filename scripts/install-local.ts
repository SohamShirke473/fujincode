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

const isWindows = process.platform === "win32";

function defaultInstallDir(): string {
  if (process.env.FUJIN_INSTALL_DIR) return process.env.FUJIN_INSTALL_DIR;
  if (isWindows) {
    const localAppData = process.env.LOCALAPPDATA;
    return localAppData
      ? join(localAppData, "Programs", "Fujin")
      : join(homedir(), ".local", "bin");
  }
  return join(homedir(), ".local", "bin");
}

const installDir = defaultInstallDir();
mkdirSync(installDir, { recursive: true });

const { outfile, spec } = await buildBinary({ releaseLayout: false });

const primaryDest = join(installDir, spec.binaryName);
copyFileSync(outfile, primaryDest);
if (!isWindows) {
  chmodSync(primaryDest, 0o755);
}

if (isWindows) {
  // Symlinks need Developer Mode/admin on Windows; a copy just works.
  copyFileSync(primaryDest, join(installDir, "fujincode.exe"));
} else {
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
if (isWindows) {
  console.log(`Linked fujincode -> ${join(installDir, "fujincode.exe")}`);
} else {
  console.log(`Linked fujincode -> ${join(installDir, "fujincode")}`);
}

const pathDelimiter = isWindows ? ";" : ":";
const pathEntries = (process.env.PATH ?? "").split(pathDelimiter);
if (!pathEntries.includes(installDir) && existsSync(primaryDest)) {
  console.log("");
  console.log(`Note: ${installDir} is not in your PATH.`);
  if (isWindows) {
    console.log(
      "Add it via Settings → Environment Variables, or run in PowerShell:",
    );
    console.log(
      `  $p = [Environment]::GetEnvironmentVariable("Path", "User"); [Environment]::SetEnvironmentVariable("Path", "$p;${installDir}", "User")`,
    );
    console.log("Then open a new terminal and run: fujin");
  } else {
    console.log(`Add this to your shell profile (~/.zshrc or ~/.bashrc):`);
    console.log(`  export PATH="${installDir}:$PATH"`);
  }
}
