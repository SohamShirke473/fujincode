import { basename, posix } from "node:path";

export type BashPermissionMode = "ask" | "allow-safe" | "allow-all";

export type BashPermissionDecision =
  | { readonly type: "approved"; readonly reason?: string }
  | { readonly type: "denied"; readonly reason: string }
  | { readonly type: "user-approval"; readonly reason?: string };

export interface BashPermissionPolicyOptions {
  readonly mode?: BashPermissionMode;
  readonly allowPrefixes?: readonly string[];
  readonly denyPatterns?: readonly RegExp[];
}

export interface BashPermissionPolicy {
  readonly mode: BashPermissionMode;
  evaluate(command: string): BashPermissionDecision;
  allowForSession(commandOrPrefix: string): void;
  denyForSession(commandOrPrefix: string): void;
  clearSessionRules(): void;
}

const DESTRUCTIVE_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly reason: string;
}> = [
  {
    pattern:
      /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)\s+(\/|~|\$HOME)(\s|$|\*)/,
    reason:
      "Blocked destructive recursive delete targeting root or home directory",
  },
  {
    pattern: /\bmkfs(\.[a-z0-9]+)?\b/,
    reason: "Blocked filesystem formatting command (mkfs)",
  },
  {
    pattern: /\bdd\b[^\n]*\bof=\/dev\//,
    reason: "Blocked raw device write (dd to /dev/*)",
  },
  {
    pattern: /:\(\)\s*\{\s*:\|:&\s*\}\s*;?\s*:/,
    reason: "Blocked fork bomb pattern",
  },
  {
    pattern:
      /\b(shutdown(\.exe)?\b[^\n]*(\/(s|r|p|h|a)\b|-h\b|-r\b|-s\b)|reboot|poweroff|halt|stop-computer|restart-computer)\b/i,
    reason: "Blocked system power control command",
  },
  {
    // Windows drive-root / home recursive deletes (PowerShell + cmd forms).
    // Segment-level checks refine this, but the raw pattern blocks `allow-all`.
    pattern:
      /\b(remove-item|rm|ri|del|erase|rmdir|rd)\b[^\n]*\s([a-z]:\\(\*|\s|$)|%userprofile%(%|\\|\s|$)|%homepath%|~\\?(\s|$|\*)|\$env:(userprofile|home)\b|\$home\b)/i,
    reason:
      "Blocked destructive delete targeting a drive root or home directory",
  },
  {
    pattern:
      /\b(format\s+[a-z]:|format-volume|clear-disk|initialize-disk|diskpart)\b/i,
    reason: "Blocked disk formatting command",
  },
  {
    pattern: /\bchmod\s+(-[a-zA-Z]*R[a-zA-Z]*\s+)?777\s+\/(\s|$)/,
    reason: "Blocked recursive chmod 777 on root directory",
  },
];

const SAFE_READONLY_PREFIXES = [
  "ls",
  "pwd",
  "cat",
  "head",
  "tail",
  "wc",
  "which",
  "echo",
  // PowerShell equivalents (cmdlets are case-insensitive; prefix match is too)
  "get-childitem",
  "get-location",
  "get-content",
  "get-item",
  "select-string",
  "test-path",
  "git status",
  "git diff",
  "git log",
  "git branch",
  "bun test",
  "bun run typecheck",
  "bun run verify",
] as const;

// Rejects chaining, backgrounding, pipes, command substitution, newlines, and redirection from matching prefix allowlists
const SHELL_OPERATOR_PATTERN = /(?:&&|\|\||[;|`&\n\r<>]|\$\()/;

function normalizeCommand(command: string): string {
  return command.trim().replace(/[ \t]+/g, " ");
}

function matchesPrefix(command: string, prefix: string): boolean {
  const normalizedPrefix = normalizeCommand(prefix);
  if (!normalizedPrefix) return false;
  // Case-insensitive: PowerShell cmdlets/aliases are case-insensitive.
  const lowerCommand = command.toLowerCase();
  const lowerPrefix = normalizedPrefix.toLowerCase();
  return (
    lowerCommand === lowerPrefix || lowerCommand.startsWith(`${lowerPrefix} `)
  );
}

export function hasShellOperators(command: string): boolean {
  return SHELL_OPERATOR_PATTERN.test(command);
}

/**
 * Splits a shell command into segments (across `;`, `&`, `&&`, `|`, `||`, newlines)
 * and unquotes tokens per segment so quoting/escapes/split-flags cannot evade checks.
 */
function splitShellSegments(command: string): string[][] {
  const segments: string[][] = [];
  let tokens: string[] = [];
  let current = "";
  let hasToken = false;
  let inSingle = false;
  let inDouble = false;

  const pushToken = () => {
    if (hasToken) {
      tokens.push(current);
      current = "";
      hasToken = false;
    }
  };

  const pushSegment = () => {
    pushToken();
    if (tokens.length > 0) {
      segments.push(tokens);
      tokens = [];
    }
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command[i] ?? "";

    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      } else if (ch === "\\") {
        const next = command[i + 1];
        if (next === "\n") {
          i++;
        } else if (
          next === '"' ||
          next === "\\" ||
          next === "$" ||
          next === "`"
        ) {
          current += next;
          i++;
        } else {
          current += ch;
        }
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      hasToken = true;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      hasToken = true;
      continue;
    }

    if (ch === "\\") {
      const next = command[i + 1];
      if (next === "\n") {
        i++;
      } else if (next !== undefined) {
        current += next;
        hasToken = true;
        i++;
      }
      continue;
    }

    if (ch === "\n" || ch === "\r" || ch === ";") {
      pushSegment();
      continue;
    }

    if (ch === "&" || ch === "|") {
      pushSegment();
      if (command[i + 1] === ch) {
        i++;
      }
      continue;
    }

    if (ch === " " || ch === "\t") {
      pushToken();
      continue;
    }

    current += ch;
    hasToken = true;
  }

  pushSegment();
  return segments;
}

const ENV_ASSIGNMENT_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*=/;

function stripLeadingEnvAndWrappers(tokens: string[]): string[] {
  let idx = 0;
  while (idx < tokens.length) {
    const token = tokens[idx] ?? "";
    if (ENV_ASSIGNMENT_PATTERN.test(token)) {
      idx++;
      continue;
    }
    if (token === "command" && idx + 1 < tokens.length) {
      idx++;
      while (idx < tokens.length && tokens[idx] === "-p") {
        idx++;
      }
      continue;
    }
    if (token === "env" && idx + 1 < tokens.length) {
      let nextIdx = idx + 1;
      while (nextIdx < tokens.length) {
        const arg = tokens[nextIdx] ?? "";
        if (ENV_ASSIGNMENT_PATTERN.test(arg) || arg === "-i" || arg === "-0") {
          nextIdx++;
          continue;
        }
        if (arg === "-u" || arg === "-C" || arg === "-S") {
          nextIdx += 2;
          continue;
        }
        break;
      }
      if (nextIdx < tokens.length) {
        idx = nextIdx;
        continue;
      }
    }
    break;
  }
  return tokens.slice(idx);
}

function isRootOrHomeTarget(target: string): boolean {
  if (!target) return false;
  if (
    target === "~" ||
    target === "~/" ||
    target === "~/*" ||
    target === "$HOME" ||
    target === "$HOME/" ||
    target === "$HOME/*" ||
    target === "$" + "{HOME}" ||
    target === "$" + "{HOME}/" ||
    target === "$" + "{HOME}/*"
  ) {
    return true;
  }
  if (!target.startsWith("/")) return false;
  const trimmed = target.endsWith("/*") ? target.slice(0, -1) : target;
  return posix.normalize(trimmed) === "/";
}

function isWindowsRootOrHomeTarget(target: string): boolean {
  const t = target
    .replace(/^['"]|['"]$/g, "")
    .trim()
    .toLowerCase();
  if (!t) return false;
  if (
    t === "~" ||
    t === "~\\" ||
    t === "~\\*" ||
    t === "%userprofile%" ||
    t === "%userprofile%\\" ||
    t === "%userprofile%\\*" ||
    t === "%homepath%" ||
    t === "$env:userprofile" ||
    t === "$env:home" ||
    t === "$home" ||
    t === "\\" ||
    t === "\\*"
  ) {
    return true;
  }
  // Bare drive root: C:, C:\, C:\*
  return /^[a-z]:\\?\*?$/.test(t);
}

function checkWindowsDestructiveSegment(effective: string[]): string | null {
  const rawCmd = effective[0];
  if (!rawCmd) return null;
  const cmd = (rawCmd.split(/[\\/]/).pop() ?? "")
    .toLowerCase()
    .replace(/\.exe$/, "");
  const args = effective.slice(1);
  const lowerArgs = args.map((a) => a.toLowerCase());

  if (
    cmd === "shutdown" ||
    cmd === "stop-computer" ||
    cmd === "restart-computer"
  ) {
    return "Blocked system power control command";
  }
  if (
    cmd === "format" ||
    cmd === "format-volume" ||
    cmd === "clear-disk" ||
    cmd === "initialize-disk" ||
    cmd === "diskpart"
  ) {
    return "Blocked disk formatting command";
  }

  if (
    cmd === "remove-item" ||
    cmd === "rm" ||
    cmd === "ri" ||
    cmd === "del" ||
    cmd === "erase" ||
    cmd === "rmdir" ||
    cmd === "rd"
  ) {
    const hasRecursive =
      lowerArgs.includes("-recurse") ||
      lowerArgs.includes("-r") ||
      lowerArgs.includes("/s");
    const hasForce =
      lowerArgs.includes("-force") ||
      lowerArgs.includes("-f") ||
      lowerArgs.includes("/f") ||
      lowerArgs.includes("/q");
    const targets = args.filter(
      (a) => !a.startsWith("-") && !a.startsWith("/"),
    );
    if (hasRecursive && hasForce && targets.some(isWindowsRootOrHomeTarget)) {
      return "Blocked destructive recursive delete targeting a drive root or home directory";
    }
    // `del /f /s <root>` style without explicit recurse token
    if (
      targets.some(isWindowsRootOrHomeTarget) &&
      (lowerArgs.includes("/s") || lowerArgs.includes("-recurse"))
    ) {
      return "Blocked destructive recursive delete targeting a drive root or home directory";
    }
  }

  return null;
}

function checkDestructiveSegment(tokens: string[]): string | null {
  const effective = stripLeadingEnvAndWrappers(tokens);
  const rawCmd = effective[0];
  if (!rawCmd) return null;

  const windowsReason = checkWindowsDestructiveSegment(effective);
  if (windowsReason) return windowsReason;

  const cmd = basename(rawCmd);
  const args = effective.slice(1);

  if (cmd === "rm") {
    let hasRecursive = false;
    let hasForce = false;
    let afterDoubleDash = false;
    const targets: string[] = [];

    for (const arg of args) {
      if (!afterDoubleDash && arg === "--") {
        afterDoubleDash = true;
        continue;
      }
      if (!afterDoubleDash && arg.startsWith("--")) {
        if (arg === "--recursive") hasRecursive = true;
        if (arg === "--force") hasForce = true;
        continue;
      }
      if (!afterDoubleDash && arg.startsWith("-") && arg.length > 1) {
        if (arg.includes("r") || arg.includes("R")) hasRecursive = true;
        if (arg.includes("f")) hasForce = true;
        continue;
      }
      targets.push(arg);
    }

    if (hasRecursive && hasForce && targets.some(isRootOrHomeTarget)) {
      return "Blocked destructive recursive delete targeting root or home directory";
    }
  }

  if (/^mkfs(\.[a-z0-9]+)?$/.test(cmd)) {
    return "Blocked filesystem formatting command (mkfs)";
  }

  if (cmd === "dd" && args.some((arg) => arg.startsWith("of=/dev/"))) {
    return "Blocked raw device write (dd to /dev/*)";
  }

  if (
    cmd === "shutdown" ||
    cmd === "reboot" ||
    cmd === "poweroff" ||
    cmd === "halt"
  ) {
    return "Blocked system power control command";
  }

  if (cmd === "chmod") {
    let afterDoubleDash = false;
    const positional: string[] = [];
    for (const arg of args) {
      if (!afterDoubleDash && arg === "--") {
        afterDoubleDash = true;
        continue;
      }
      if (!afterDoubleDash && arg.startsWith("-") && arg.length > 1) {
        continue;
      }
      positional.push(arg);
    }
    const mode = positional[0] ?? "";
    const targets = positional.slice(1);
    if (
      (/^[0-7]?777$/.test(mode) || mode === "a+rwx") &&
      targets.some((t) => t.startsWith("/") && isRootOrHomeTarget(t))
    ) {
      return "Blocked recursive chmod 777 on root directory";
    }
  }

  return null;
}

const GIT_BRANCH_VALUE_FLAGS = new Set([
  "--contains",
  "--no-contains",
  "--merged",
  "--no-merged",
  "--points-at",
  "--sort",
  "--format",
  "--color",
  "--abbrev",
  "--list",
]);

function isSafeReadonlySegment(tokens: string[]): boolean {
  const [cmd, sub, ...rest] = tokens;
  if (!cmd) return false;

  if (cmd === "git" && (sub === "diff" || sub === "log")) {
    for (const arg of rest) {
      if (
        arg === "--output" ||
        arg.startsWith("--output=") ||
        arg === "--ext-diff" ||
        arg.startsWith("--ext-diff=")
      ) {
        return false;
      }
    }
    return true;
  }

  if (cmd === "git" && sub === "branch") {
    let expectFlagValue = false;
    for (const arg of rest) {
      if (expectFlagValue) {
        expectFlagValue = false;
        continue;
      }
      if (arg === "--") {
        return false;
      }
      if (arg.startsWith("--")) {
        const flagName = arg.split("=")[0] ?? arg;
        if (
          flagName === "--delete" ||
          flagName === "--move" ||
          flagName === "--copy" ||
          flagName === "--force" ||
          flagName === "--set-upstream-to" ||
          flagName === "--unset-upstream" ||
          flagName === "--edit-description" ||
          flagName === "--track" ||
          flagName === "--no-track" ||
          flagName === "--create-reflog"
        ) {
          return false;
        }
        if (!arg.includes("=") && GIT_BRANCH_VALUE_FLAGS.has(flagName)) {
          expectFlagValue = true;
        }
        continue;
      }
      if (arg.startsWith("-") && arg.length > 1) {
        if (/[dDmMcCfltu]/.test(arg.slice(1))) {
          return false;
        }
        continue;
      }
      // Positional arg creates/renames a branch unless following a read-only filter flag
      return false;
    }
    return true;
  }

  if (cmd === "bun" && sub === "test") {
    for (const arg of rest) {
      if (
        arg === "--preload" ||
        arg.startsWith("--preload=") ||
        arg === "-r" ||
        arg === "--eval" ||
        arg === "-e" ||
        arg === "-p"
      ) {
        return false;
      }
    }
    return true;
  }

  return true;
}

/**
 * Creates a bash command permission policy compatible with AI SDK v7 `toolApproval`.
 * Destructive commands are always denied. Shell chaining/redirection cannot bypass prefix allowlists.
 */
export function createBashPermissionPolicy(
  options: BashPermissionPolicyOptions = {},
): BashPermissionPolicy {
  const mode: BashPermissionMode = options.mode ?? "ask";
  const staticAllowPrefixes = (options.allowPrefixes ?? [])
    .map(normalizeCommand)
    .filter(Boolean);
  const customDenyPatterns = options.denyPatterns ?? [];

  const sessionAllowed = new Set<string>();
  const sessionDenied = new Set<string>();

  return {
    mode,

    evaluate(rawCommand: string): BashPermissionDecision {
      const command = normalizeCommand(rawCommand);
      if (!command) {
        return { type: "denied", reason: "Command cannot be empty" };
      }

      const collapsedCommand = rawCommand.trim().replace(/\s+/g, " ");
      for (const rule of DESTRUCTIVE_PATTERNS) {
        if (
          rule.pattern.test(rawCommand) ||
          rule.pattern.test(collapsedCommand)
        ) {
          return { type: "denied", reason: rule.reason };
        }
      }

      const segments = splitShellSegments(rawCommand);
      for (const segment of segments) {
        const destructiveReason = checkDestructiveSegment(segment);
        if (destructiveReason) {
          return { type: "denied", reason: destructiveReason };
        }
      }

      for (const pattern of customDenyPatterns) {
        if (pattern.test(rawCommand) || pattern.test(command)) {
          return { type: "denied", reason: "Command blocked by deny policy" };
        }
      }

      for (const denied of sessionDenied) {
        if (matchesPrefix(command, denied)) {
          return {
            type: "denied",
            reason: `Command denied for this session (${denied})`,
          };
        }
        for (const segment of segments) {
          const rawSeg = segment.join(" ");
          const strippedSeg = stripLeadingEnvAndWrappers(segment).join(" ");
          if (
            matchesPrefix(rawSeg, denied) ||
            matchesPrefix(strippedSeg, denied)
          ) {
            return {
              type: "denied",
              reason: `Command denied for this session (${denied})`,
            };
          }
        }
      }

      const compound = hasShellOperators(rawCommand);

      if (sessionAllowed.has(command)) {
        return { type: "approved", reason: "Allowed for this session" };
      }

      if (!compound) {
        for (const allowed of sessionAllowed) {
          if (matchesPrefix(command, allowed)) {
            return {
              type: "approved",
              reason: `Allowed for this session (${allowed})`,
            };
          }
        }

        for (const prefix of staticAllowPrefixes) {
          if (matchesPrefix(command, prefix)) {
            return {
              type: "approved",
              reason: `Allowed by policy (${prefix})`,
            };
          }
        }

        if (mode === "allow-safe") {
          const segmentTokens = segments[0] ?? [];
          for (const safePrefix of SAFE_READONLY_PREFIXES) {
            if (
              matchesPrefix(command, safePrefix) &&
              isSafeReadonlySegment(segmentTokens)
            ) {
              return { type: "approved", reason: "Safe read-only command" };
            }
          }
        }
      }

      if (mode === "allow-all") {
        return { type: "approved" };
      }

      return {
        type: "user-approval",
        reason: "Shell command requires user approval",
      };
    },

    allowForSession(commandOrPrefix: string): void {
      const normalized = normalizeCommand(commandOrPrefix);
      if (!normalized) return;
      sessionDenied.delete(normalized);
      sessionAllowed.add(normalized);
    },

    denyForSession(commandOrPrefix: string): void {
      const normalized = normalizeCommand(commandOrPrefix);
      if (!normalized) return;
      sessionAllowed.delete(normalized);
      sessionDenied.add(normalized);
    },

    clearSessionRules(): void {
      sessionAllowed.clear();
      sessionDenied.clear();
    },
  };
}
