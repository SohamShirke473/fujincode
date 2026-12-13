#!/usr/bin/env bun
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  writeSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

type BunCompileTarget =
  | "bun-darwin-arm64"
  | "bun-darwin-x64"
  | "bun-linux-x64"
  | "bun-linux-arm64"
  | "bun-linux-x64-musl"
  | "bun-linux-arm64-musl"
  | "bun-windows-x64"
  | "bun-windows-arm64";

interface TargetSpec {
  readonly id: string;
  readonly bunTarget: BunCompileTarget;
  readonly opentuiPkg: string;
  readonly binaryName: string;
  readonly libc?: "glibc" | "musl";
}

const TARGETS: Record<string, TargetSpec> = {
  "darwin-arm64": {
    id: "darwin-arm64",
    bunTarget: "bun-darwin-arm64",
    opentuiPkg: "@opentui/core-darwin-arm64",
    binaryName: "fujin",
  },
  "darwin-x64": {
    id: "darwin-x64",
    bunTarget: "bun-darwin-x64",
    opentuiPkg: "@opentui/core-darwin-x64",
    binaryName: "fujin",
  },
  "linux-x64": {
    id: "linux-x64",
    bunTarget: "bun-linux-x64",
    opentuiPkg: "@opentui/core-linux-x64",
    binaryName: "fujin",
    libc: "glibc",
  },
  "linux-arm64": {
    id: "linux-arm64",
    bunTarget: "bun-linux-arm64",
    opentuiPkg: "@opentui/core-linux-arm64",
    binaryName: "fujin",
    libc: "glibc",
  },
  "linux-x64-musl": {
    id: "linux-x64-musl",
    bunTarget: "bun-linux-x64-musl",
    opentuiPkg: "@opentui/core-linux-x64-musl",
    binaryName: "fujin",
    libc: "musl",
  },
  "linux-arm64-musl": {
    id: "linux-arm64-musl",
    bunTarget: "bun-linux-arm64-musl",
    opentuiPkg: "@opentui/core-linux-arm64-musl",
    binaryName: "fujin",
    libc: "musl",
  },
  "windows-x64": {
    id: "windows-x64",
    bunTarget: "bun-windows-x64",
    opentuiPkg: "@opentui/core-win32-x64",
    binaryName: "fujin.exe",
  },
  "windows-arm64": {
    id: "windows-arm64",
    bunTarget: "bun-windows-arm64",
    opentuiPkg: "@opentui/core-win32-arm64",
    binaryName: "fujin.exe",
  },
};

const REPO_ROOT = resolve(import.meta.dir, "..");
const ENTRYPOINT = join(REPO_ROOT, "packages", "cli", "src", "index.tsx");

function detectHostTargetId(): string {
  const platform =
    process.platform === "win32"
      ? "windows"
      : process.platform === "darwin"
        ? "darwin"
        : "linux";
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const libcSuffix =
    platform === "linux" && process.env.OPENTUI_LIBC === "musl" ? "-musl" : "";
  return `${platform}-${arch}${libcSuffix}`;
}

function findOpentuiNativeDir(pkgName: string): string | null {
  try {
    const pkgJsonPath = Bun.resolveSync(
      `${pkgName}/package.json`,
      join(REPO_ROOT, "packages", "cli"),
    );
    return dirname(pkgJsonPath);
  } catch {
    // Fallback: scan Bun's cache directory
    const bunStore = join(REPO_ROOT, "node_modules", ".bun");
    if (!existsSync(bunStore)) return null;
    const prefix = `${pkgName.replace("/", "+")}@`;
    const match = readdirSync(bunStore).find((name) => name.startsWith(prefix));
    if (!match) return null;
    const candidate = join(
      bunStore,
      match,
      "node_modules",
      ...pkgName.split("/"),
    );
    return existsSync(candidate) ? candidate : null;
  }
}

function copyOpentuiNotices(spec: TargetSpec, destDir: string): void {
  const nativeDir = findOpentuiNativeDir(spec.opentuiPkg);
  if (!nativeDir) return;
  for (const filename of ["LICENSE-FFMPEG", "FFMPEG-SOURCE.md"]) {
    const src = join(nativeDir, filename);
    if (existsSync(src)) {
      copyFileSync(src, join(destDir, filename));
    }
  }
}

export async function buildBinary(options: {
  targetId?: string;
  outfile?: string;
  releaseLayout?: boolean;
}): Promise<{ outfile: string; outdir: string; spec: TargetSpec }> {
  const targetId = options.targetId ?? detectHostTargetId();
  const spec = TARGETS[targetId];
  if (!spec) {
    throw new Error(
      `Unsupported target "${targetId}". Supported targets: ${Object.keys(TARGETS).join(", ")}`,
    );
  }

  const outdir = options.releaseLayout
    ? join(REPO_ROOT, "dist", "release", `fujin-${spec.id}`)
    : join(REPO_ROOT, "dist", "bin");
  mkdirSync(outdir, { recursive: true });

  const outfile = options.outfile ?? join(outdir, spec.binaryName);

  const define: Record<string, string> = {};
  if (spec.libc) {
    define["process.env.OPENTUI_LIBC"] = JSON.stringify(spec.libc);
  }

  // Cross-compiling needs the target's OpenTUI native package installed,
  // which a plain `bun install` does not fetch (os/cpu-gated optional deps).
  if (!findOpentuiNativeDir(spec.opentuiPkg)) {
    let version = "0.9.13";
    try {
      const pkg = JSON.parse(
        readFileSync(
          join(
            REPO_ROOT,
            "packages",
            "cli",
            "node_modules",
            "@opentui",
            "core",
            "package.json",
          ),
          "utf8",
        ),
      ) as { version?: string };
      if (pkg.version) version = pkg.version;
    } catch {
      // Fall back to the pinned version above
    }
    throw new Error(
      `Missing native package ${spec.opentuiPkg} needed to build ${spec.id}. Install all platforms once:\n  bun install --os="*" --cpu="*" "@opentui/core@${version}" --no-save`,
    );
  }

  console.log(`Compiling ${spec.id} -> ${outfile}`);

  const result = await Bun.build({
    entrypoints: [ENTRYPOINT],
    minify: true,
    sourcemap: "none",
    define,
    compile: {
      target: spec.bunTarget,
      outfile,
    },
  });

  if (!result.success) {
    for (const log of result.logs) {
      console.error(log);
    }
    throw new Error(`Failed to compile binary for ${spec.id}`);
  }

  if (process.platform !== "win32" && !outfile.endsWith(".exe")) {
    chmodSync(outfile, 0o755);
  }

  if (options.releaseLayout) {
    copyOpentuiNotices(spec, outdir);
  }

  return { outfile, outdir, spec };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    const entry = CRC_TABLE[(crc ^ byte) & 0xff] ?? 0;
    crc = entry ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Writes a STORE-method zip of `folderDir` (named `folderName/` inside the
 * archive) with no external `zip` dependency — `zip` is not present on
 * Windows hosts or minimal CI images. Release binaries are already
 * compressed executables, so storing is fine.
 */
function writeZipArchive(
  zipPath: string,
  folderName: string,
  folderDir: string,
): void {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name));
      else if (entry.isFile()) files.push(join(dir, entry.name));
    }
  };
  walk(folderDir);
  files.sort();

  const fd = openSync(zipPath, "w");
  const central: Buffer[] = [];
  let offset = 0;
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1; // 2026-01-01

  for (const file of files) {
    const arcName = `${folderName}/${relative(folderDir, file).split(sep).join("/")}`;
    const nameBuf = Buffer.from(arcName, "utf8");
    const data = readFileSync(file);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(0, 8); // method: store
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    writeSync(fd, local);
    writeSync(fd, nameBuf);
    writeSync(fd, data);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4); // made by
    cen.writeUInt16LE(20, 6); // needed
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(0, 10);
    cen.writeUInt16LE(dosTime, 12);
    cen.writeUInt16LE(dosDate, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([cen, nameBuf]));

    offset += local.length + nameBuf.length + data.length;
  }

  const centralStart = offset;
  for (const chunk of central) {
    writeSync(fd, chunk);
    offset += chunk.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(offset - centralStart, 12);
  end.writeUInt32LE(centralStart, 16);
  writeSync(fd, end);
  return;
}

async function archiveRelease(
  outdir: string,
  targetId: string,
): Promise<string> {
  const releaseRoot = dirname(outdir);
  const folderName = `fujin-${targetId}`;
  if (targetId.startsWith("windows-")) {
    const zipPath = join(releaseRoot, `${folderName}.zip`);
    writeZipArchive(zipPath, folderName, outdir);
    return zipPath;
  }

  const tarPath = join(releaseRoot, `${folderName}.tar.gz`);
  const proc = Bun.spawn(
    ["tar", "-czf", tarPath, "-C", releaseRoot, folderName],
    {
      stdout: "inherit",
      stderr: "inherit",
    },
  );
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`tar failed with exit code ${code}`);
  }
  return tarPath;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const explicitTargets: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const next = args[i + 1];
    if (args[i] === "--target" && next) explicitTargets.push(next);
  }
  const buildAll = args.includes("--all");
  const shouldArchive = args.includes("--archive");
  const releaseLayout = buildAll || shouldArchive || explicitTargets.length > 0;

  const targetIds = buildAll
    ? Object.keys(TARGETS)
    : explicitTargets.length > 0
      ? explicitTargets
      : [detectHostTargetId()];

  for (const targetId of targetIds) {
    const { outfile, outdir } = await buildBinary({
      targetId,
      releaseLayout,
    });
    console.log(`Built: ${outfile}`);
    if (shouldArchive) {
      const archivePath = await archiveRelease(outdir, targetId);
      console.log(`Archived: ${archivePath}`);
    }
  }
}
