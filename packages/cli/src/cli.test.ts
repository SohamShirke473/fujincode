import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLI_VERSION, parseCliArgs } from "./cli.ts";

test("handles --version, --help, --continue, and --model flags", () => {
  expect(parseCliArgs(["--version"])).toEqual({
    action: "version",
    text: `fujin v${CLI_VERSION}`,
  });
  expect(parseCliArgs(["-v"])).toEqual({
    action: "version",
    text: `fujin v${CLI_VERSION}`,
  });

  const help = parseCliArgs(["--help"]);
  expect(help.action).toBe("help");
  if (help.action === "help") {
    expect(help.text).toContain("Usage:");
    expect(help.text).toContain("--model");
    expect(help.text).toContain("--continue");
  }

  expect(
    parseCliArgs(["-c", "--model", "openrouter/anthropic/claude-sonnet-4.6"]),
  ).toEqual({
    action: "launch",
    workspaceDir: undefined,
    initialProviderId: "openrouter",
    initialModelId: "anthropic/claude-sonnet-4.6",
    continueLast: true,
  });

  expect(parseCliArgs(["--model=google/gemini-2.5-pro"])).toEqual({
    action: "launch",
    workspaceDir: undefined,
    initialProviderId: "google",
    initialModelId: "gemini-2.5-pro",
    continueLast: false,
  });
});

test("resolves valid target directory and rejects invalid paths or flags", () => {
  const dir = mkdtempSync(join(tmpdir(), "fujin-cli-args-"));
  const file = join(dir, "file.txt");
  writeFileSync(file, "hi");

  try {
    expect(parseCliArgs([dir])).toEqual({
      action: "launch",
      workspaceDir: dir,
      initialProviderId: undefined,
      initialModelId: undefined,
      continueLast: false,
    });

    const missingDir = parseCliArgs(["./does-not-exist-xyz"], dir);
    expect(missingDir.action).toBe("error");

    const fileTarget = parseCliArgs([file]);
    expect(fileTarget.action).toBe("error");

    const badModel = parseCliArgs(["--model", "no-slash"]);
    expect(badModel.action).toBe("error");

    const unknownFlag = parseCliArgs(["--unknown"]);
    expect(unknownFlag.action).toBe("error");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
