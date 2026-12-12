import { statSync } from "node:fs";
import { resolve } from "node:path";
import pkg from "../package.json" with { type: "json" };

export const CLI_VERSION = pkg.version;

export interface ParsedCliLaunch {
  action: "launch";
  workspaceDir?: string;
  initialProviderId?: string;
  initialModelId?: string;
  continueLast: boolean;
}

export type ParsedCliResult =
  | { action: "version"; text: string }
  | { action: "help"; text: string }
  | { action: "error"; message: string }
  | ParsedCliLaunch;

export function formatHelpText(): string {
  return [
    `FujinCode v${CLI_VERSION} — BYOK terminal AI coding agent`,
    "",
    "Usage:",
    "  fujin [directory] [options]",
    "",
    "Options:",
    "  -m, --model <provider/model>  Use a specific provider/model for this launch",
    "  -c, --continue                Resume the latest session for this workspace",
    "  -v, --version                 Print version and exit",
    "  -h, --help                    Show this help message",
    "",
    "Examples:",
    "  fujin",
    "  fujin ./my-project",
    "  fujin --continue",
    "  fujin --model google/gemini-2.5-pro",
    "  fujin --model openrouter/anthropic/claude-sonnet-4.6",
    "",
    "Environment:",
    "  GEMINI_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY",
    "  OPENAI_API_KEY, ANTHROPIC_API_KEY, OPENROUTER_API_KEY",
    "  (Or run /settings inside FujinCode to configure keys & custom endpoints)",
  ].join("\n");
}

function parseModelFlag(
  raw: string,
): { providerId: string; modelId: string } | null {
  const slashIndex = raw.indexOf("/");
  if (slashIndex <= 0 || slashIndex === raw.length - 1) {
    return null;
  }
  const providerId = raw.slice(0, slashIndex).trim();
  const modelId = raw.slice(slashIndex + 1).trim();
  if (!providerId || !modelId) {
    return null;
  }
  return { providerId, modelId };
}

export function parseCliArgs(
  argv: readonly string[],
  cwd: string = process.cwd(),
): ParsedCliResult {
  let workspaceArg: string | undefined;
  let initialProviderId: string | undefined;
  let initialModelId: string | undefined;
  let continueLast = false;
  let stopFlags = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";

    if (!stopFlags && arg === "--") {
      stopFlags = true;
      continue;
    }

    if (!stopFlags && (arg === "-v" || arg === "--version")) {
      return { action: "version", text: `fujin v${CLI_VERSION}` };
    }

    if (!stopFlags && (arg === "-h" || arg === "--help")) {
      return { action: "help", text: formatHelpText() };
    }

    if (!stopFlags && (arg === "-c" || arg === "--continue")) {
      continueLast = true;
      continue;
    }

    if (!stopFlags && (arg === "-m" || arg === "--model")) {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        return {
          action: "error",
          message:
            "Missing value for --model. Expected format: <provider>/<model> (e.g. google/gemini-2.5-pro).",
        };
      }
      const parsed = parseModelFlag(next);
      if (!parsed) {
        return {
          action: "error",
          message: `Invalid --model "${next}". Expected format: <provider>/<model> (e.g. google/gemini-2.5-pro).`,
        };
      }
      initialProviderId = parsed.providerId;
      initialModelId = parsed.modelId;
      i++;
      continue;
    }

    if (!stopFlags && arg.startsWith("--model=")) {
      const raw = arg.slice("--model=".length);
      const parsed = parseModelFlag(raw);
      if (!parsed) {
        return {
          action: "error",
          message: `Invalid --model "${raw}". Expected format: <provider>/<model> (e.g. google/gemini-2.5-pro).`,
        };
      }
      initialProviderId = parsed.providerId;
      initialModelId = parsed.modelId;
      continue;
    }

    if (!stopFlags && arg.startsWith("-")) {
      return {
        action: "error",
        message: `Unknown option: ${arg}\nRun \`fujin --help\` for usage.`,
      };
    }

    if (workspaceArg !== undefined) {
      return {
        action: "error",
        message: `Unexpected argument: ${arg}\nRun \`fujin --help\` for usage.`,
      };
    }

    workspaceArg = arg;
  }

  let workspaceDir: string | undefined;
  if (workspaceArg !== undefined) {
    const resolved = resolve(cwd, workspaceArg);
    try {
      const stats = statSync(resolved);
      if (!stats.isDirectory()) {
        return {
          action: "error",
          message: `Not a directory: ${workspaceArg}`,
        };
      }
    } catch {
      return {
        action: "error",
        message: `Directory not found: ${workspaceArg}`,
      };
    }
    workspaceDir = resolved;
  }

  return {
    action: "launch",
    workspaceDir,
    initialProviderId,
    initialModelId,
    continueLast,
  };
}
